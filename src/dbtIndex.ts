import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { projectRoot } from "./config";
import { DbtColumn, DbtIndex, DbtResource } from "./types";

const YAML_GLOB = "**/*.{yml,yaml}";
const SQL_GLOB = "**/*.sql";

export class DbtProjectIndex {
  private index?: DbtIndex;
  private readonly emitter = new vscode.EventEmitter<DbtIndex>();
  readonly onDidChange = this.emitter.event;

  current(): DbtIndex | undefined {
    return this.index;
  }

  async refresh(): Promise<DbtIndex> {
    const root = projectRoot();
    if (!root) {
      throw new Error("Open a workspace folder before using Seamless dbt.");
    }

    const fresh: DbtIndex = {
      projectRoot: root,
      models: new Map(),
      macros: new Map(),
      sources: new Map(),
      docs: new Map(),
      resourcesById: new Map(),
      generatedAt: Date.now()
    };

    await this.readManifest(fresh);
    await this.readFilesystem(fresh);
    this.linkChildren(fresh);
    this.index = fresh;
    this.emitter.fire(fresh);
    return fresh;
  }

  async ensure(): Promise<DbtIndex> {
    return this.index ?? this.refresh();
  }

  modelNameFromUri(uri: vscode.Uri): string | undefined {
    const idx = this.index;
    if (!idx) {
      return path.basename(uri.fsPath, ".sql");
    }
    for (const model of idx.models.values()) {
      if (model.uri?.fsPath === uri.fsPath) {
        return model.name;
      }
    }
    return uri.fsPath.endsWith(".sql") ? path.basename(uri.fsPath, ".sql") : undefined;
  }

  find(kind: "model" | "macro" | "source" | "doc", name: string, sourceName?: string): DbtResource | undefined {
    const idx = this.index;
    if (!idx) {
      return undefined;
    }
    if (kind === "source") {
      return idx.sources.get(`${sourceName}.${name}`) ?? idx.sources.get(name);
    }
    return idx[`${kind}s`].get(name);
  }

  private async readManifest(idx: DbtIndex): Promise<void> {
    const manifest = vscode.Uri.file(path.join(idx.projectRoot.fsPath, "target", "manifest.json"));
    try {
      const raw = await fs.readFile(manifest.fsPath, "utf8");
      const parsed = JSON.parse(raw);
      idx.manifestUri = manifest;

      for (const node of Object.values<any>(parsed.nodes ?? {})) {
        if (node.resource_type === "model") {
          const resource = this.fromManifestNode(node, "model", idx.projectRoot);
          this.add(idx, resource);
        }
      }
      for (const macro of Object.values<any>(parsed.macros ?? {})) {
        const resource = this.fromManifestNode(macro, "macro", idx.projectRoot);
        this.add(idx, resource);
      }
      for (const source of Object.values<any>(parsed.sources ?? {})) {
        const resource = this.fromManifestNode(source, "source", idx.projectRoot);
        resource.sourceName = source.source_name;
        this.add(idx, resource, `${source.source_name}.${source.name}`);
      }
      for (const doc of Object.values<any>(parsed.docs ?? {})) {
        const resource = this.fromManifestNode(doc, "doc", idx.projectRoot);
        this.add(idx, resource);
      }
    } catch {
      // A manifest is optional. Filesystem indexing still gives useful language features.
    }
  }

  private fromManifestNode(node: any, kind: DbtResource["kind"], root: vscode.Uri): DbtResource {
    const uri = node.original_file_path ? vscode.Uri.file(path.join(root.fsPath, node.original_file_path)) : undefined;
    const columns: DbtColumn[] = Object.values<any>(node.columns ?? {}).map((column) => ({
      name: column.name,
      description: column.description,
      dataType: column.data_type,
      tests: []
    }));
    return {
      id: node.unique_id ?? `${kind}.${node.package_name}.${node.name}`,
      name: node.name,
      kind,
      uri,
      range: new vscode.Range(0, 0, 0, 0),
      packageName: node.package_name,
      description: node.description,
      relationName: node.relation_name,
      columns,
      dependsOn: node.depends_on?.nodes ?? []
    };
  }

  private async readFilesystem(idx: DbtIndex): Promise<void> {
    const exclude = "{target,dbt_packages,logs,.venv,venv,node_modules}/**";
    const [sqlFiles, yamlFiles] = await Promise.all([
      vscode.workspace.findFiles(new vscode.RelativePattern(idx.projectRoot, SQL_GLOB), exclude),
      vscode.workspace.findFiles(new vscode.RelativePattern(idx.projectRoot, YAML_GLOB), exclude)
    ]);

    for (const uri of sqlFiles) {
      const rel = path.relative(idx.projectRoot.fsPath, uri.fsPath);
      const name = path.basename(uri.fsPath, ".sql");
      const content = await fs.readFile(uri.fsPath, "utf8").catch(() => "");
      if (rel.startsWith("macros/")) {
        for (const macro of findMacroDefinitions(content)) {
          this.add(idx, { id: `macro.local.${macro.name}`, name: macro.name, kind: "macro", uri, range: macro.range });
        }
      } else if (!idx.models.has(name)) {
        this.add(idx, { id: `model.local.${name}`, name, kind: "model", uri, range: new vscode.Range(0, 0, 0, 0), dependsOn: referencedIds(content) });
      }
    }

    for (const uri of yamlFiles) {
      const content = await fs.readFile(uri.fsPath, "utf8").catch(() => "");
      for (const source of findYamlSources(content, uri)) {
        this.add(idx, source, `${source.sourceName}.${source.name}`);
      }
      for (const doc of findYamlDocs(content, uri)) {
        this.add(idx, doc);
      }
      for (const model of findYamlModelDocs(content, uri)) {
        const existing = idx.models.get(model.name);
        if (existing) {
          existing.description ||= model.description;
          existing.columns = mergeColumns(existing.columns ?? [], model.columns ?? []);
        } else {
          this.add(idx, model);
        }
      }
    }
  }

  private add(idx: DbtIndex, resource: DbtResource, key = resource.name): void {
    idx.resourcesById.set(resource.id, resource);
    if (resource.kind === "model") {
      idx.models.set(key, resource);
    } else if (resource.kind === "macro") {
      idx.macros.set(key, resource);
    } else if (resource.kind === "source") {
      idx.sources.set(key, resource);
    } else if (resource.kind === "doc") {
      idx.docs.set(key, resource);
    }
  }

  private linkChildren(idx: DbtIndex): void {
    for (const resource of idx.resourcesById.values()) {
      resource.children = [];
    }
    for (const resource of idx.resourcesById.values()) {
      for (const parentId of resource.dependsOn ?? []) {
        idx.resourcesById.get(parentId)?.children?.push(resource.id);
      }
    }
  }
}

function referencedIds(content: string): string[] {
  const ids: string[] = [];
  for (const match of content.matchAll(/\bref\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    ids.push(`model.local.${match[1]}`);
  }
  return ids;
}

function findMacroDefinitions(content: string): Array<{ name: string; range: vscode.Range }> {
  return [...content.matchAll(/{%-?\s*macro\s+([A-Za-z_][\w]*)\s*\(/g)].map((match) => ({
    name: match[1],
    range: rangeAt(content, match.index ?? 0)
  }));
}

function findYamlSources(content: string, uri: vscode.Uri): DbtResource[] {
  const resources: DbtResource[] = [];
  const sourceBlocks = [...content.matchAll(/^\s{0,4}-\s+name:\s*([A-Za-z_][\w-]*)\s*$(?<body>[\s\S]*?)(?=^\s{0,4}-\s+name:|(?![\s\S]))/gm)];
  let activeSource: string | undefined;
  for (const block of sourceBlocks) {
    const name = block[1];
    const lineText = lineAt(content, block.index ?? 0);
    if (lineText.startsWith("  - name:") || lineText.startsWith("- name:")) {
      activeSource = name;
      continue;
    }
    if (activeSource && lineText.startsWith("    - name:")) {
      resources.push({
        id: `source.local.${activeSource}.${name}`,
        name,
        sourceName: activeSource,
        kind: "source",
        uri,
        range: rangeAt(content, block.index ?? 0),
        columns: findColumns(block.groups?.body ?? "")
      });
    }
  }
  return resources;
}

function findYamlDocs(content: string, uri: vscode.Uri): DbtResource[] {
  return [...content.matchAll(/\bdoc\s*\(\s*["']?([A-Za-z_][\w-]*)["']?\s*\)/g)].map((match) => ({
    id: `doc.local.${match[1]}`,
    name: match[1],
    kind: "doc",
    uri,
    range: rangeAt(content, match.index ?? 0)
  }));
}

function findYamlModelDocs(content: string, uri: vscode.Uri): DbtResource[] {
  const resources: DbtResource[] = [];
  for (const match of content.matchAll(/^\s{0,2}-\s+name:\s*([A-Za-z_][\w-]*)\s*$(?<body>[\s\S]*?)(?=^\s{0,2}-\s+name:|(?![\s\S]))/gm)) {
    resources.push({
      id: `model.doc.${match[1]}`,
      name: match[1],
      kind: "model",
      uri,
      range: rangeAt(content, match.index ?? 0),
      description: firstScalar(match.groups?.body ?? "", "description"),
      columns: findColumns(match.groups?.body ?? "")
    });
  }
  return resources;
}

function findColumns(content: string): DbtColumn[] {
  return [...content.matchAll(/^\s+-\s+name:\s*([A-Za-z_][\w-]*)(?<body>[\s\S]*?)(?=^\s+-\s+name:|(?![\s\S]))/gm)].map((match) => ({
    name: match[1],
    description: firstScalar(match.groups?.body ?? "", "description"),
    dataType: firstScalar(match.groups?.body ?? "", "data_type")
  }));
}

function firstScalar(content: string, key: string): string | undefined {
  const match = content.match(new RegExp(`^\\s+${key}:\\s*["']?(.+?)["']?\\s*$`, "m"));
  return match?.[1];
}

function mergeColumns(a: DbtColumn[], b: DbtColumn[]): DbtColumn[] {
  const byName = new Map(a.map((column) => [column.name, column]));
  for (const column of b) {
    byName.set(column.name, { ...byName.get(column.name), ...column });
  }
  return [...byName.values()];
}

function rangeAt(content: string, index: number): vscode.Range {
  const lines = content.slice(0, index).split(/\r?\n/);
  const line = lines.length - 1;
  const character = lines[lines.length - 1].length;
  return new vscode.Range(line, character, line, character);
}

function lineAt(content: string, index: number): string {
  const start = content.lastIndexOf("\n", index) + 1;
  const end = content.indexOf("\n", index);
  return content.slice(start, end === -1 ? undefined : end);
}
