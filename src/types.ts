import * as vscode from "vscode";

export type DbtResourceKind = "model" | "macro" | "source" | "doc" | "column";

export interface DbtResource {
  id: string;
  name: string;
  kind: DbtResourceKind;
  uri?: vscode.Uri;
  range?: vscode.Range;
  packageName?: string;
  description?: string;
  relationName?: string;
  sourceName?: string;
  columns?: DbtColumn[];
  dependsOn?: string[];
  children?: string[];
}

export interface DbtColumn {
  name: string;
  description?: string;
  dataType?: string;
  tests?: string[];
}

export interface DbtIndex {
  projectRoot: vscode.Uri;
  manifestUri?: vscode.Uri;
  models: Map<string, DbtResource>;
  macros: Map<string, DbtResource>;
  sources: Map<string, DbtResource>;
  docs: Map<string, DbtResource>;
  resourcesById: Map<string, DbtResource>;
  generatedAt: number;
}

export interface PreviewResult {
  columns: string[];
  rows: string[][];
  raw: string;
  modelName?: string;
  command: string;
}

export interface DbtCommandOptions {
  capture?: boolean;
  title?: string;
  extraArgs?: string[];
}
