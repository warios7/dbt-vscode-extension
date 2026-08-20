import * as fs from "fs/promises";
import * as path from "path";
import { Uri, workspace } from "vscode";

type TableEdge = [string, string];
type ColumnEdge = [string, string, string?];

interface LineageExportData {
  selectedColumn?: string;
  collectColumns?: boolean;
  tableEdges?: TableEdge[];
  columnEdges?: ColumnEdge[];
  details?: Record<string, Record<string, unknown>>;
}

export interface LocalLineageExportResult {
  url: string;
  htmlPath: string;
  jsonPath: string;
  svgPath: string;
}

export class LocalLineageExportService {
  async export(req: {
    name: string;
    lineage_data: unknown;
  }): Promise<LocalLineageExportResult> {
    const workspaceFolder = workspace.workspaceFolders?.[0];
    if (!workspaceFolder) {
      throw new Error("Open a workspace folder before exporting lineage.");
    }

    const exportName = slugify(req.name || "lineage-export");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const exportDir = path.join(
      workspaceFolder.uri.fsPath,
      ".dbt-power-user",
      "lineage-exports",
      `${exportName}-${stamp}`,
    );
    await fs.mkdir(exportDir, { recursive: true });

    const data = normalizeLineageData(req.lineage_data);
    const svg = renderSvg(data);
    const html = renderHtml(req.name, data, svg);
    const json = JSON.stringify(data, null, 2);

    const htmlPath = path.join(exportDir, "lineage.html");
    const jsonPath = path.join(exportDir, "lineage.json");
    const svgPath = path.join(exportDir, "lineage.svg");
    await Promise.all([
      fs.writeFile(htmlPath, html, "utf8"),
      fs.writeFile(jsonPath, json, "utf8"),
      fs.writeFile(svgPath, svg, "utf8"),
    ]);

    return {
      url: Uri.file(htmlPath).toString(),
      htmlPath,
      jsonPath,
      svgPath,
    };
  }
}

function normalizeLineageData(data: unknown): LineageExportData {
  if (!data || typeof data !== "object") {
    return {};
  }
  const value = data as LineageExportData;
  return {
    selectedColumn: value.selectedColumn,
    collectColumns: value.collectColumns,
    tableEdges: Array.isArray(value.tableEdges) ? value.tableEdges : [],
    columnEdges: Array.isArray(value.columnEdges) ? value.columnEdges : [],
    details:
      value.details && typeof value.details === "object" ? value.details : {},
  };
}

function renderSvg(data: LineageExportData): string {
  const nodes = collectNodes(data);
  const positions = layout(nodes);
  const width = Math.max(900, Math.min(2200, nodes.length * 190));
  const height = Math.max(420, Math.ceil(nodes.length / 4) * 150 + 120);
  const tableEdges = data.tableEdges ?? [];
  const columnEdges = data.columnEdges ?? [];

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="dbt lineage export">
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="#56616f" />
    </marker>
    <style>
      .bg { fill: #f8fafc; }
      .edge { stroke: #56616f; stroke-width: 1.7; fill: none; marker-end: url(#arrow); }
      .column-edge { stroke: #0f766e; stroke-width: 1.5; stroke-dasharray: 5 5; fill: none; marker-end: url(#arrow); }
      .node { fill: #ffffff; stroke: #cbd5e1; stroke-width: 1.2; }
      .node-title { fill: #111827; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: 13px; font-weight: 700; }
      .node-meta { fill: #475569; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: 11px; }
      .caption { fill: #334155; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: 14px; font-weight: 700; }
    </style>
  </defs>
  <rect class="bg" x="0" y="0" width="${width}" height="${height}" />
  <text class="caption" x="28" y="34">dbt lineage export${data.selectedColumn ? `: ${escapeXml(data.selectedColumn)}` : ""}</text>
  ${tableEdges.map(([source, target]) => renderEdge(source, target, positions, "edge")).join("\n  ")}
  ${columnEdges.map(([source, target]) => renderEdge(source, target, positions, "column-edge")).join("\n  ")}
  ${nodes.map((node) => renderNode(node, positions.get(node.id)!)).join("\n  ")}
</svg>`;
}

function renderHtml(name: string, data: LineageExportData, svg: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(name || "dbt lineage export")}</title>
  <style>
    :root { color-scheme: light dark; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #111827; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 20px; border-bottom: 1px solid #d7dee8; background: #ffffff; position: sticky; top: 0; z-index: 1; }
    h1 { font-size: 18px; margin: 0; }
    button { border: 1px solid #c8d1dc; background: #ffffff; color: #111827; border-radius: 6px; padding: 7px 10px; cursor: pointer; }
    main { padding: 18px; }
    .canvas { overflow: auto; border: 1px solid #d7dee8; background: #ffffff; }
    .canvas svg { display: block; min-width: 900px; }
    details { margin-top: 18px; }
    pre { overflow: auto; padding: 14px; border: 1px solid #d7dee8; background: #ffffff; }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(name || "dbt lineage export")}</h1>
    <div>
      <button id="download-json">Download JSON</button>
      <button id="download-svg">Download SVG</button>
      <button id="download-png">Download PNG</button>
    </div>
  </header>
  <main>
    <div class="canvas">${svg.replace(/^<\?xml[^>]*>\n/, "")}</div>
    <details>
      <summary>Raw lineage JSON</summary>
      <pre id="json">${escapeHtml(JSON.stringify(data, null, 2))}</pre>
    </details>
  </main>
  <script>
    const exportName = ${JSON.stringify(slugify(name || "lineage-export"))};
    const data = ${JSON.stringify(data)};
    const svg = document.querySelector("svg");
    const download = (filename, content, type) => {
      const url = URL.createObjectURL(new Blob([content], { type }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    };
    document.getElementById("download-json").onclick = () => download(exportName + ".json", JSON.stringify(data, null, 2), "application/json");
    document.getElementById("download-svg").onclick = () => download(exportName + ".svg", new XMLSerializer().serializeToString(svg), "image/svg+xml");
    document.getElementById("download-png").onclick = () => {
      const serialized = new XMLSerializer().serializeToString(svg);
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = svg.viewBox.baseVal.width || image.width;
        canvas.height = svg.viewBox.baseVal.height || image.height;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);
        URL.revokeObjectURL(image.src);
        canvas.toBlob((blob) => {
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = exportName + ".png";
          link.click();
          URL.revokeObjectURL(url);
        }, "image/png");
      };
      image.src = URL.createObjectURL(new Blob([serialized], { type: "image/svg+xml" }));
    };
  </script>
</body>
</html>`;
}

function collectNodes(data: LineageExportData) {
  const details = data.details ?? {};
  const ids = new Set<string>(Object.keys(details));
  for (const [source, target] of data.tableEdges ?? []) {
    ids.add(source);
    ids.add(target);
  }
  for (const [source, target] of data.columnEdges ?? []) {
    ids.add(tableIdFromColumn(source));
    ids.add(tableIdFromColumn(target));
  }
  return [...ids].map((id) => ({
    id,
    label: String(details[id]?.name ?? id),
    type: String(details[id]?.type ?? ""),
    columns: Array.isArray(details[id]?.columns)
      ? (details[id]?.columns as unknown[])
      : [],
  }));
}

function layout(nodes: ReturnType<typeof collectNodes>) {
  const positions = new Map<string, { x: number; y: number }>();
  nodes.forEach((node, index) => {
    positions.set(node.id, {
      x: 36 + (index % 4) * 210,
      y: 68 + Math.floor(index / 4) * 145,
    });
  });
  return positions;
}

function renderEdge(
  source: string,
  target: string,
  positions: Map<string, { x: number; y: number }>,
  className: string,
): string {
  const sourcePosition = positions.get(resolveNodeId(source, positions));
  const targetPosition = positions.get(resolveNodeId(target, positions));
  if (!sourcePosition || !targetPosition) {
    return "";
  }
  return `<path class="${className}" d="M ${sourcePosition.x + 164} ${sourcePosition.y + 40} C ${sourcePosition.x + 190} ${sourcePosition.y + 40}, ${targetPosition.x - 28} ${targetPosition.y + 40}, ${targetPosition.x} ${targetPosition.y + 40}" />`;
}

function renderNode(
  node: ReturnType<typeof collectNodes>[number],
  position: { x: number; y: number },
): string {
  const columnCount = node.columns.length;
  return `<g>
    <rect class="node" x="${position.x}" y="${position.y}" width="168" height="82" rx="7" />
    <text class="node-title" x="${position.x + 12}" y="${position.y + 26}">${escapeXml(truncate(node.label, 22))}</text>
    <text class="node-meta" x="${position.x + 12}" y="${position.y + 48}">${escapeXml(node.type || "dbt node")}</text>
    <text class="node-meta" x="${position.x + 12}" y="${position.y + 66}">${columnCount} column${columnCount === 1 ? "" : "s"}</text>
  </g>`;
}

function tableIdFromColumn(id: string): string {
  return id.startsWith("column.") ? id.slice(7).split(".").slice(0, -1).join(".") : id;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "lineage-export";
}

function truncate(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, length - 3)}...` : value;
}

function resolveNodeId(
  id: string,
  positions: Map<string, { x: number; y: number }>,
): string {
  if (positions.has(id)) {
    return id;
  }
  let candidate = tableIdFromColumn(id);
  while (candidate.includes(".")) {
    if (positions.has(candidate)) {
      return candidate;
    }
    candidate = candidate.split(".").slice(0, -1).join(".");
  }
  return id;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
      char
    ]!;
  });
}

function escapeXml(value: string): string {
  return escapeHtml(value);
}
