import * as vscode from "vscode";
import { DbtProjectIndex } from "./dbtIndex";

export class DbtCodeLensProvider implements vscode.CodeLensProvider {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.emitter.event;

  constructor(private readonly index: DbtProjectIndex) {
    this.index.onDidChange(() => this.emitter.fire());
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!document.fileName.endsWith(".sql")) {
      return [];
    }
    const modelName = this.index.modelNameFromUri(document.uri);
    if (!modelName) {
      return [];
    }
    const range = new vscode.Range(0, 0, 0, 0);
    return [
      lens(range, "Preview", "seamlessDbt.previewResults", document.uri),
      lens(range, "Run parents", "seamlessDbt.runParents", document.uri),
      lens(range, "Run children", "seamlessDbt.runChildren", document.uri),
      lens(range, "Test", "seamlessDbt.runTests", document.uri),
      lens(range, "Lineage", "seamlessDbt.showLineage", document.uri)
    ];
  }
}

function lens(range: vscode.Range, title: string, command: string, uri: vscode.Uri): vscode.CodeLens {
  return new vscode.CodeLens(range, { title, command, arguments: [uri] });
}
