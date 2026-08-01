import * as vscode from "vscode";
import { deferArgs, getConfig, projectRoot } from "./config";
import { DbtProjectIndex } from "./dbtIndex";
import { DbtRunner } from "./dbtRunner";
import { DbtDiagnostics } from "./diagnostics";
import { collectDocumentationDraft, generateModelFromEditor, saveDocumentation } from "./docs";
import { WebviewManager } from "./webviews";

export function registerCommands(
  context: vscode.ExtensionContext,
  index: DbtProjectIndex,
  runner: DbtRunner,
  webviews: WebviewManager,
  diagnostics: DbtDiagnostics
): void {
  const command = (name: string, handler: (...args: any[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(`seamlessDbt.${name}`, async (...args) => {
      try {
        await handler(...args);
      } catch (error) {
        vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      }
    }));

  command("refreshIndex", async () => {
    const idx = await index.refresh();
    vscode.window.showInformationMessage(`Indexed ${idx.models.size} models, ${idx.macros.size} macros, ${idx.sources.size} sources, and ${idx.docs.size} docs.`);
  });

  command("previewResults", async (uri?: vscode.Uri) => {
    const model = await modelName(index, uri);
    if (!model) {
      return;
    }
    webviews.showPreview(await runner.preview(model));
  });

  command("exportPreviewCsv", () => webviews.exportLastPreview());

  command("showLineage", async (uri?: vscode.Uri) => {
    const idx = await index.ensure();
    webviews.showLineage(idx, await modelName(index, uri, false));
  });

  command("generateModel", (uri?: vscode.Uri) => generateModelFromEditor(uri));

  command("editDocumentation", async (uri?: vscode.Uri) => {
    const idx = await index.ensure();
    const model = await modelName(index, uri);
    if (!model) {
      return;
    }
    const existing = idx.models.get(model);
    const draft = await collectDocumentationDraft(model, {
      modelName: model,
      description: existing?.description ?? "",
      columns: existing?.columns ?? []
    });
    if (!draft) {
      return;
    }
    const saved = await saveDocumentation(draft);
    await index.refresh();
    vscode.window.showInformationMessage(`Saved docs to ${vscode.workspace.asRelativePath(saved)}.`);
  });

  command("runParents", async (uri?: vscode.Uri) => runSelector(index, runner, "run", `+${await requiredModel(index, uri)}`));
  command("runChildren", async (uri?: vscode.Uri) => runSelector(index, runner, "run", `${await requiredModel(index, uri)}+`));
  command("runTests", async (uri?: vscode.Uri) => runSelector(index, runner, "test", await requiredModel(index, uri)));

  command("showCompiledPreview", async (uri?: vscode.Uri) => {
    const model = await requiredModel(index, uri);
    webviews.showCompiled(model, await runner.compiledSql(model));
  });

  command("explainCode", async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return;
    }
    const text = editor.selection.isEmpty ? editor.document.getText() : editor.document.getText(editor.selection);
    webviews.showExplanation("dbt Code Explanation", explainDbtCode(text));
  });

  command("runHealthCheck", async () => {
    const idx = await index.refresh();
    const messages = [
      idx.manifestUri ? "Manifest found for rich lineage and definitions." : "No target/manifest.json found. Run `dbt parse` or `dbt compile` for richer metadata.",
      idx.models.size ? `${idx.models.size} model(s) indexed.` : "No models found under the dbt project.",
      idx.sources.size ? `${idx.sources.size} source(s) indexed.` : "No sources found in YAML.",
      getConfig().enableDeferToProd ? `Prod defer enabled with state path ${getConfig().prodStatePath}.` : "Prod defer is disabled.",
      "Running `dbt debug` in the dbt terminal."
    ];
    runner.runInTerminal(["debug"], "dbt debug");
    webviews.showExplanation("dbt Health Check", `<ul>${messages.map((message) => `<li>${escapeHtml(message)}</li>`).join("")}</ul>`);
  });

  command("validateSql", () => {
    const editor = vscode.window.activeTextEditor;
    if (editor) {
      diagnostics.validate(editor.document);
      vscode.window.showInformationMessage("SQL validation refreshed.");
    }
  });

  command("viewLogs", async () => {
    const root = projectRoot();
    if (!root) {
      throw new Error("Open a dbt workspace before viewing logs.");
    }
    await webviews.showLogs(root);
  });
}

async function runSelector(index: DbtProjectIndex, runner: DbtRunner, dbtCommand: "run" | "test", selector: string): Promise<void> {
  await index.ensure();
  runner.runInTerminal([dbtCommand, "--select", selector, ...deferArgs()], `dbt ${dbtCommand}`);
}

async function modelName(index: DbtProjectIndex, uri?: vscode.Uri, prompt = true): Promise<string | undefined> {
  await index.ensure();
  const fromUri = uri ? index.modelNameFromUri(uri) : vscode.window.activeTextEditor ? index.modelNameFromUri(vscode.window.activeTextEditor.document.uri) : undefined;
  if (fromUri || !prompt) {
    return fromUri;
  }
  const names = [...(index.current()?.models.keys() ?? [])].sort();
  return vscode.window.showQuickPick(names, { title: "Choose a dbt model" });
}

async function requiredModel(index: DbtProjectIndex, uri?: vscode.Uri): Promise<string> {
  const model = await modelName(index, uri);
  if (!model) {
    throw new Error("Choose a dbt model first.");
  }
  return model;
}

function explainDbtCode(text: string): string {
  const facts: string[] = [];
  if (/\bref\s*\(/.test(text)) {
    facts.push("Uses `ref()`, so dbt will build dependency ordering and substitute the referenced model relation at compile time.");
  }
  if (/\bsource\s*\(/.test(text)) {
    facts.push("Uses `source()`, which ties raw objects to source freshness, documentation, and lineage.");
  }
  if (/\{\%\s*(for|if|set|macro)\b/.test(text)) {
    facts.push("Contains Jinja control flow or macros. Review the compiled SQL preview to confirm the generated query shape.");
  }
  if (/\{\{\s*config\s*\(/.test(text)) {
    facts.push("Defines model configuration inline. Project or folder-level config may still override some behavior.");
  }
  if (/\bselect\s+\*/i.test(text)) {
    facts.push("Selects all columns. Consider naming columns explicitly for stable contracts, cleaner docs, and clearer downstream impact.");
  }
  if (!facts.length) {
    facts.push("This looks like plain SQL with no obvious dbt-specific constructs in the selected text.");
  }
  return `<ul>${facts.map((fact) => `<li>${escapeHtml(fact)}</li>`).join("")}</ul>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}
