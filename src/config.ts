import * as path from "path";
import * as vscode from "vscode";

export interface SeamlessDbtConfig {
  dbtCommand: string;
  projectDir: string;
  profilesDir: string;
  enableDeferToProd: boolean;
  prodStatePath: string;
  previewLimit: number;
  autoCompilePreview: boolean;
  lineageDepth: number;
}

export function getConfig(): SeamlessDbtConfig {
  const cfg = vscode.workspace.getConfiguration("seamlessDbt");
  return {
    dbtCommand: cfg.get("dbtCommand", "dbt"),
    projectDir: cfg.get("projectDir", ""),
    profilesDir: cfg.get("profilesDir", ""),
    enableDeferToProd: cfg.get("enableDeferToProd", false),
    prodStatePath: cfg.get("prodStatePath", "target/prod"),
    previewLimit: cfg.get("previewLimit", 500),
    autoCompilePreview: cfg.get("autoCompilePreview", true),
    lineageDepth: cfg.get("lineageDepth", 2)
  };
}

export function workspaceRoot(): vscode.Uri | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri;
}

export function projectRoot(): vscode.Uri | undefined {
  const root = workspaceRoot();
  if (!root) {
    return undefined;
  }
  const projectDir = getConfig().projectDir.trim();
  return projectDir ? vscode.Uri.file(path.join(root.fsPath, projectDir)) : root;
}

export function dbtBaseArgs(): string[] {
  const cfg = getConfig();
  const args: string[] = [];
  if (cfg.projectDir.trim()) {
    args.push("--project-dir", cfg.projectDir.trim());
  }
  if (cfg.profilesDir.trim()) {
    args.push("--profiles-dir", cfg.profilesDir.trim());
  }
  return args;
}

export function deferArgs(): string[] {
  const cfg = getConfig();
  return cfg.enableDeferToProd ? ["--defer", "--state", cfg.prodStatePath] : [];
}
