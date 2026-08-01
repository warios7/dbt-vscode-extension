import * as cp from "child_process";
import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { dbtBaseArgs, deferArgs, getConfig, projectRoot } from "./config";
import { PreviewResult } from "./types";

export class DbtRunner {
  private terminal?: vscode.Terminal;
  private output = vscode.window.createOutputChannel("Seamless dbt");

  dispose(): void {
    this.output.dispose();
  }

  runInTerminal(args: string[], title = "dbt"): void {
    const cmd = this.buildCommand(args);
    this.output.appendLine(`$ ${cmd}`);
    this.terminal ??= vscode.window.createTerminal({ name: "dbt" });
    this.terminal.show();
    this.terminal.sendText(cmd);
  }

  async capture(args: string[]): Promise<string> {
    const root = projectRoot();
    if (!root) {
      throw new Error("Open a dbt workspace before running commands.");
    }
    const cfg = getConfig();
    const fullArgs = [...dbtBaseArgs(), ...args];
    const cmd = this.quote(cfg.dbtCommand);
    const command = `${cmd} ${fullArgs.map(this.quote).join(" ")}`.trim();
    this.output.appendLine(`$ ${command}`);
    return new Promise((resolve, reject) => {
      cp.execFile(cfg.dbtCommand, fullArgs, { cwd: root.fsPath, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (stdout) {
          this.output.append(stdout);
        }
        if (stderr) {
          this.output.append(stderr);
        }
        if (error) {
          reject(new Error(`${command}\n${stderr || error.message}`));
          return;
        }
        resolve(stdout);
      });
    });
  }

  async preview(modelName: string): Promise<PreviewResult> {
    const limit = String(getConfig().previewLimit);
    const args = ["show", "--select", modelName, "--limit", limit, "--output", "json", ...deferArgs()];
    const raw = await this.capture(args);
    return parsePreview(raw, this.buildCommand(args), modelName);
  }

  async compiledSql(modelName: string): Promise<string> {
    await this.capture(["compile", "--select", modelName, ...deferArgs()]);
    const root = projectRoot();
    if (!root) {
      return "";
    }
    const candidates = await vscode.workspace.findFiles(new vscode.RelativePattern(root, `target/compiled/**/*.sql`), "{dbt_packages,node_modules}/**");
    const match = candidates.find((uri) => path.basename(uri.fsPath, ".sql") === modelName) ?? candidates[0];
    return match ? fs.readFile(match.fsPath, "utf8") : "";
  }

  dbtArgsForSelection(command: "run" | "test" | "show", selector: string, extra: string[] = []): string[] {
    return [command, "--select", selector, ...extra, ...deferArgs()];
  }

  private buildCommand(args: string[]): string {
    const cfg = getConfig();
    return [cfg.dbtCommand, ...dbtBaseArgs(), ...args].map(this.quote).join(" ");
  }

  private quote(value: string): string {
    if (/^[\w@%+=:,./-]+$/.test(value)) {
      return value;
    }
    return `'${value.replace(/'/g, "'\\''")}'`;
  }
}

export function parsePreview(raw: string, command: string, modelName?: string): PreviewResult {
  const jsonLines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{") || line.startsWith("["));
  const rows: Record<string, unknown>[] = [];
  for (const line of jsonLines) {
    try {
      const parsed = JSON.parse(line);
      if (Array.isArray(parsed)) {
        rows.push(...parsed);
      } else if (parsed?.data && Array.isArray(parsed.data)) {
        rows.push(...parsed.data);
      } else if (parsed && typeof parsed === "object" && !("info" in parsed)) {
        rows.push(parsed);
      }
    } catch {
      // Keep parsing other lines. dbt may print logs around JSON output.
    }
  }

  if (rows.length > 0) {
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    return {
      columns,
      rows: rows.map((row) => columns.map((column) => stringify(row[column]))),
      raw,
      modelName,
      command
    };
  }

  return parseTablePreview(raw, command, modelName);
}

function parseTablePreview(raw: string, command: string, modelName?: string): PreviewResult {
  const lines = raw.split(/\r?\n/).filter((line) => line.includes("|"));
  if (lines.length < 2) {
    return { columns: ["output"], rows: raw.split(/\r?\n/).filter(Boolean).map((line) => [line]), raw, modelName, command };
  }
  const cells = (line: string) => line.split("|").map((cell) => cell.trim()).filter(Boolean);
  const columns = cells(lines[0]);
  const rows = lines.slice(2).map(cells).filter((row) => row.length === columns.length);
  return { columns, rows, raw, modelName, command };
}

function stringify(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}
