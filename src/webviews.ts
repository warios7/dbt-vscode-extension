import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { DbtIndex, DbtResource, PreviewResult } from "./types";

export class WebviewManager {
  private lastPreview?: PreviewResult;

  constructor(private readonly context: vscode.ExtensionContext) {}

  showPreview(result: PreviewResult): void {
    this.lastPreview = result;
    const panel = vscode.window.createWebviewPanel("seamlessDbt.preview", `dbt Preview${result.modelName ? `: ${result.modelName}` : ""}`, vscode.ViewColumn.Beside, {
      enableScripts: true
    });
    panel.webview.html = page("Preview Results", previewHtml(result));
  }

  async exportLastPreview(): Promise<void> {
    if (!this.lastPreview) {
      vscode.window.showInformationMessage("Run a dbt preview before exporting CSV.");
      return;
    }
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? this.context.extensionPath, `${this.lastPreview.modelName ?? "dbt-preview"}.csv`)),
      filters: { CSV: ["csv"] }
    });
    if (!target) {
      return;
    }
    const csv = [
      this.lastPreview.columns.map(csvCell).join(","),
      ...this.lastPreview.rows.map((row) => row.map(csvCell).join(","))
    ].join("\n");
    await fs.writeFile(target.fsPath, csv, "utf8");
    vscode.window.showInformationMessage(`Exported ${this.lastPreview.rows.length} rows.`);
  }

  showLineage(index: DbtIndex, modelName?: string): void {
    const panel = vscode.window.createWebviewPanel("seamlessDbt.lineage", `dbt Lineage${modelName ? `: ${modelName}` : ""}`, vscode.ViewColumn.Beside, {
      enableScripts: true
    });
    panel.webview.html = page("Lineage", lineageHtml(index, modelName));
  }

  showCompiled(modelName: string, sql: string): void {
    const panel = vscode.window.createWebviewPanel("seamlessDbt.compiled", `Compiled: ${modelName}`, vscode.ViewColumn.Beside, {});
    panel.webview.html = page("Compiled SQL", `<pre>${escapeHtml(sql || "No compiled SQL found.")}</pre>`);
  }

  async showLogs(root: vscode.Uri): Promise<void> {
    const logPath = path.join(root.fsPath, "logs", "dbt.log");
    const text = await fs.readFile(logPath, "utf8").catch(() => "No logs/dbt.log file found yet.");
    const panel = vscode.window.createWebviewPanel("seamlessDbt.logs", "dbt Logs", vscode.ViewColumn.Beside, {});
    panel.webview.html = page("dbt Logs", `<pre>${escapeHtml(tail(text, 1500))}</pre>`);
  }

  showExplanation(title: string, body: string): void {
    const panel = vscode.window.createWebviewPanel("seamlessDbt.explain", title, vscode.ViewColumn.Beside, {});
    panel.webview.html = page(title, `<div class="prose">${body}</div>`);
  }
}

function previewHtml(result: PreviewResult): string {
  const head = result.columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("");
  const rows = result.rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("");
  return `
    <div class="toolbar">
      <input id="filter" placeholder="Filter rows" autofocus />
      <span>${result.rows.length} rows</span>
    </div>
    <table id="grid"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
    <script>
      const filter = document.getElementById('filter');
      const rows = [...document.querySelectorAll('#grid tbody tr')];
      filter.addEventListener('input', () => {
        const q = filter.value.toLowerCase();
        for (const row of rows) row.hidden = !row.innerText.toLowerCase().includes(q);
      });
    </script>
  `;
}

function lineageHtml(index: DbtIndex, modelName?: string): string {
  const models = [...index.models.values()];
  const selected = modelName ? models.find((model) => model.name === modelName) : undefined;
  const visible = selected ? neighborhood(index, selected) : models;
  const width = Math.max(900, visible.length * 170);
  const height = Math.max(360, visible.length * 80);
  const positioned = visible.map((node, i) => ({ node, x: 80 + (i % 5) * 170, y: 70 + Math.floor(i / 5) * 110 }));
  const byId = new Map(positioned.map((entry) => [entry.node.id, entry]));
  const links = positioned.flatMap((entry) => (entry.node.dependsOn ?? []).map((id) => [byId.get(id), entry]).filter(([from]) => from) as Array<[typeof entry, typeof entry]>);
  const columnRows = selected?.columns?.map((column) => `<li><strong>${escapeHtml(column.name)}</strong>${column.description ? ` - ${escapeHtml(column.description)}` : ""}</li>`).join("") ?? "";

  return `
    <svg viewBox="0 0 ${width} ${height}" role="img">
      <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"></path></marker></defs>
      ${links.map(([from, to]) => `<line x1="${from.x + 112}" y1="${from.y + 24}" x2="${to.x}" y2="${to.y + 24}" marker-end="url(#arrow)"></line>`).join("")}
      ${positioned.map(({ node, x, y }) => `<g class="${node.name === modelName ? "selected" : ""}"><rect x="${x}" y="${y}" width="136" height="48" rx="6"></rect><text x="${x + 12}" y="${y + 29}">${escapeHtml(node.name)}</text></g>`).join("")}
    </svg>
    ${selected ? `<h2>Columns</h2><ul>${columnRows || "<li>No column metadata found.</li>"}</ul>` : ""}
  `;
}

function neighborhood(index: DbtIndex, selected: DbtResource): DbtResource[] {
  const seen = new Set<string>([selected.id]);
  const queue = [selected.id];
  while (queue.length) {
    const id = queue.shift()!;
    const node = index.resourcesById.get(id);
    for (const next of [...(node?.dependsOn ?? []), ...(node?.children ?? [])]) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen].map((id) => index.resourcesById.get(id)).filter((node): node is DbtResource => !!node && node.kind === "model");
}

function page(title: string, body: string): string {
  return `<!doctype html>
  <html>
  <head>
    <meta charset="utf-8" />
    <style>
      body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 18px; }
      h1 { font-size: 20px; margin: 0 0 16px; }
      h2 { font-size: 15px; margin-top: 22px; }
      .toolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
      input { width: min(420px, 100%); padding: 7px 9px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border); }
      table { border-collapse: collapse; width: 100%; font-size: 12px; }
      th, td { border: 1px solid var(--vscode-panel-border); padding: 6px 8px; text-align: left; vertical-align: top; }
      th { position: sticky; top: 0; background: var(--vscode-editorWidget-background); }
      pre { white-space: pre-wrap; line-height: 1.45; }
      svg { width: 100%; height: min(72vh, 760px); }
      line { stroke: var(--vscode-descriptionForeground); stroke-width: 1.5; }
      marker path { fill: var(--vscode-descriptionForeground); }
      rect { fill: var(--vscode-editorWidget-background); stroke: var(--vscode-panel-border); }
      .selected rect { stroke: var(--vscode-focusBorder); stroke-width: 2; }
      text { fill: var(--vscode-foreground); font-size: 13px; }
      .prose { max-width: 880px; line-height: 1.55; }
    </style>
  </head>
  <body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}

function tail(value: string, lines: number): string {
  const split = value.split(/\r?\n/);
  return split.slice(Math.max(0, split.length - lines)).join("\n");
}
