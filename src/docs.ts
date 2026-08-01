import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { projectRoot } from "./config";
import { DbtColumn } from "./types";

export interface DocumentationDraft {
  modelName: string;
  description: string;
  columns: DbtColumn[];
}

export async function collectDocumentationDraft(modelName: string, existing?: DocumentationDraft): Promise<DocumentationDraft | undefined> {
  const description = await vscode.window.showInputBox({
    title: `Documentation for ${modelName}`,
    prompt: "Model description",
    value: existing?.description ?? ""
  });
  if (description === undefined) {
    return undefined;
  }

  const columnText = await vscode.window.showInputBox({
    title: "Column documentation",
    prompt: "Columns as name: description, separated by commas",
    value: existing?.columns.map((column) => `${column.name}: ${column.description ?? ""}`).join(", ") ?? ""
  });
  if (columnText === undefined) {
    return undefined;
  }

  const columns = columnText
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [name, ...rest] = part.split(":");
      return { name: name.trim(), description: rest.join(":").trim() };
    })
    .filter((column) => column.name);

  return { modelName, description, columns };
}

export async function saveDocumentation(draft: DocumentationDraft): Promise<vscode.Uri> {
  const root = projectRoot();
  if (!root) {
    throw new Error("Open a dbt workspace before editing documentation.");
  }
  const schemaUri = await chooseSchemaYaml(root, draft.modelName);
  const current = await fs.readFile(schemaUri.fsPath, "utf8").catch(() => "version: 2\n\nmodels:\n");
  const next = upsertModelYaml(current, draft);
  await fs.writeFile(schemaUri.fsPath, next, "utf8");
  return schemaUri;
}

export async function generateModelFromEditor(uri?: vscode.Uri): Promise<vscode.Uri | undefined> {
  const editor = vscode.window.activeTextEditor;
  const root = projectRoot();
  if (!root) {
    throw new Error("Open a dbt workspace before generating a model.");
  }
  const sourceText = editor?.selection && !editor.selection.isEmpty ? editor.document.getText(editor.selection) : editor?.document.getText();
  const name = await vscode.window.showInputBox({
    title: "Generate dbt model",
    prompt: "New model name",
    value: uri ? path.basename(uri.fsPath, path.extname(uri.fsPath)).replace(/[^\w]+/g, "_") : ""
  });
  if (!name) {
    return undefined;
  }
  const modelsDir = vscode.Uri.file(path.join(root.fsPath, "models"));
  await fs.mkdir(modelsDir.fsPath, { recursive: true });
  const modelUri = vscode.Uri.file(path.join(modelsDir.fsPath, `${name}.sql`));
  const sql = sourceText?.trim()
    ? `{{ config(materialized='view') }}\n\n${sourceText.trim()}\n`
    : `{{ config(materialized='view') }}\n\nselect\n    *\nfrom {{ source('source_name', 'table_name') }}\n`;
  await fs.writeFile(modelUri.fsPath, sql, "utf8");
  const doc = await vscode.workspace.openTextDocument(modelUri);
  await vscode.window.showTextDocument(doc);
  return modelUri;
}

function upsertModelYaml(current: string, draft: DocumentationDraft): string {
  const block = renderModelBlock(draft);
  const modelPattern = new RegExp(`(^\\s{2}-\\s+name:\\s*${escapeRegExp(draft.modelName)}\\s*$[\\s\\S]*?)(?=^\\s{2}-\\s+name:|(?![\\s\\S]))`, "m");
  if (modelPattern.test(current)) {
    return current.replace(modelPattern, block);
  }
  const base = current.includes("models:") ? current.trimEnd() : `${current.trimEnd()}\n\nmodels:`;
  return `${base}\n${block}`;
}

function renderModelBlock(draft: DocumentationDraft): string {
  const lines = [
    `  - name: ${draft.modelName}`,
    `    description: "${quoteYaml(draft.description)}"`
  ];
  if (draft.columns.length) {
    lines.push("    columns:");
    for (const column of draft.columns) {
      lines.push(`      - name: ${column.name}`);
      lines.push(`        description: "${quoteYaml(column.description ?? "")}"`);
      if (column.dataType) {
        lines.push(`        data_type: ${column.dataType}`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

async function chooseSchemaYaml(root: vscode.Uri, modelName: string): Promise<vscode.Uri> {
  const options = await vscode.workspace.findFiles(new vscode.RelativePattern(root, "models/**/*.{yml,yaml}"), "{target,dbt_packages,node_modules}/**");
  const picked = options.find((uri) => path.basename(uri.fsPath).startsWith("schema")) ?? options[0];
  return picked ?? vscode.Uri.file(path.join(root.fsPath, "models", `${modelName}.yml`));
}

function quoteYaml(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
