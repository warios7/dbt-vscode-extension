import * as vscode from "vscode";
import { DbtProjectIndex } from "./dbtIndex";

const FUNCTION_PATTERN = /\b(ref|source|doc)\s*\(([^)]*)$/;
const MACRO_PATTERN = /[{%{]\s*([A-Za-z_][\w.]*)?$/;

export function registerLanguageFeatures(context: vscode.ExtensionContext, index: DbtProjectIndex): void {
  const selector: vscode.DocumentSelector = [
    { language: "sql" },
    { language: "yaml" },
    { pattern: "**/*.{yml,yaml,sql}" }
  ];

  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(selector, new DbtCompletionProvider(index), "'", '"', "(", " "),
    vscode.languages.registerDefinitionProvider(selector, new DbtDefinitionProvider(index))
  );
}

class DbtCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly index: DbtProjectIndex) {}

  async provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.CompletionItem[]> {
    const idx = await this.index.ensure();
    const prefix = document.lineAt(position).text.slice(0, position.character);
    const functionMatch = prefix.match(FUNCTION_PATTERN);

    if (functionMatch?.[1] === "ref") {
      return [...idx.models.values()].map((model) => completion(model.name, vscode.CompletionItemKind.Module, model.description, model.name));
    }
    if (functionMatch?.[1] === "doc") {
      return [...idx.docs.values()].map((doc) => completion(doc.name, vscode.CompletionItemKind.Text, doc.description, doc.name));
    }
    if (functionMatch?.[1] === "source") {
      const args = functionMatch[2].split(",").map((part) => part.replace(/['"]/g, "").trim()).filter(Boolean);
      const sources = [...idx.sources.values()];
      if (args.length === 0) {
        return [...new Set(sources.map((source) => source.sourceName).filter(Boolean))].map((name) =>
          completion(name!, vscode.CompletionItemKind.Folder, "dbt source", name!)
        );
      }
      return sources
        .filter((source) => source.sourceName === args[0])
        .map((source) => completion(source.name, vscode.CompletionItemKind.Struct, source.description, source.name));
    }

    if (MACRO_PATTERN.test(prefix)) {
      return [...idx.macros.values()].map((macro) => completion(macro.name, vscode.CompletionItemKind.Function, macro.description, `${macro.name}()`));
    }

    return [];
  }
}

class DbtDefinitionProvider implements vscode.DefinitionProvider {
  constructor(private readonly index: DbtProjectIndex) {}

  async provideDefinition(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Definition | undefined> {
    await this.index.ensure();
    const line = document.lineAt(position).text;
    const call = callAt(line, position.character);
    if (!call) {
      return undefined;
    }
    const resource = this.index.find(call.kind, call.name, call.sourceName);
    if (!resource?.uri) {
      return undefined;
    }
    return new vscode.Location(resource.uri, resource.range ?? new vscode.Range(0, 0, 0, 0));
  }
}

function completion(label: string, kind: vscode.CompletionItemKind, detail: string | undefined, insertText: string): vscode.CompletionItem {
  const item = new vscode.CompletionItem(label, kind);
  item.detail = detail;
  item.insertText = insertText;
  return item;
}

function callAt(line: string, character: number): { kind: "model" | "source" | "doc" | "macro"; name: string; sourceName?: string } | undefined {
  const before = line.slice(0, character);
  const after = line.slice(character);
  const text = `${before}${after}`;
  for (const match of text.matchAll(/\b(ref|source|doc)\s*\(([^)]*)\)/g)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (character < start || character > end) {
      continue;
    }
    const args = match[2].split(",").map((part) => part.replace(/['"]/g, "").trim()).filter(Boolean);
    if (match[1] === "ref" && args[0]) {
      return { kind: "model", name: args.at(-1)! };
    }
    if (match[1] === "source" && args.length >= 2) {
      return { kind: "source", sourceName: args[0], name: args[1] };
    }
    if (match[1] === "doc" && args[0]) {
      return { kind: "doc", name: args[0] };
    }
  }
  const word = text.match(/{%-?\s*([A-Za-z_][\w]*)\s*\(/);
  return word ? { kind: "macro", name: word[1] } : undefined;
}
