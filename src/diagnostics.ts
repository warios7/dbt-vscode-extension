import * as vscode from "vscode";

export class DbtDiagnostics {
  private readonly collection = vscode.languages.createDiagnosticCollection("seamless-dbt");

  dispose(): void {
    this.collection.dispose();
  }

  validate(document: vscode.TextDocument): void {
    if (!document.fileName.endsWith(".sql")) {
      return;
    }
    const diagnostics: vscode.Diagnostic[] = [];
    const text = document.getText();
    addRegexDiagnostic(document, diagnostics, text, /select\s+\*/gi, "Avoid `select *` in committed dbt models; explicit columns make contracts and lineage clearer.");
    addRegexDiagnostic(document, diagnostics, text, /\bref\s*\(\s*["'][^"']+\.[^"']+["']\s*\)/gi, "Two-argument refs should be written as ref('package', 'model') for dbt compatibility.");
    addRegexDiagnostic(document, diagnostics, text, /\{\{\s*source\s*\(\s*["'][^"']+["']\s*\)\s*\}\}/gi, "source() expects both source name and table name.");
    addRegexDiagnostic(document, diagnostics, text, /\blimit\s+\d+\s*;?\s*$/gi, "A final LIMIT in a model may leak development-only behavior into production.");

    const open = (text.match(/\{\{/g) ?? []).length;
    const close = (text.match(/\}\}/g) ?? []).length;
    if (open !== close) {
      diagnostics.push(new vscode.Diagnostic(new vscode.Range(0, 0, 0, 0), "Jinja expression delimiters appear unbalanced.", vscode.DiagnosticSeverity.Warning));
    }
    this.collection.set(document.uri, diagnostics);
  }
}

function addRegexDiagnostic(document: vscode.TextDocument, diagnostics: vscode.Diagnostic[], text: string, regex: RegExp, message: string): void {
  for (const match of text.matchAll(regex)) {
    const start = document.positionAt(match.index ?? 0);
    const end = document.positionAt((match.index ?? 0) + match[0].length);
    diagnostics.push(new vscode.Diagnostic(new vscode.Range(start, end), message, vscode.DiagnosticSeverity.Information));
  }
}
