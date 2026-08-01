import * as vscode from "vscode";
import { DbtCodeLensProvider } from "./codeLens";
import { getConfig } from "./config";
import { DbtProjectIndex } from "./dbtIndex";
import { DbtRunner } from "./dbtRunner";
import { DbtDiagnostics } from "./diagnostics";
import { registerCommands } from "./commands";
import { registerLanguageFeatures } from "./language";
import { WebviewManager } from "./webviews";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const index = new DbtProjectIndex();
  const runner = new DbtRunner();
  const webviews = new WebviewManager(context);
  const diagnostics = new DbtDiagnostics();

  context.subscriptions.push(runner, diagnostics);
  registerLanguageFeatures(context, index);
  registerCommands(context, index, runner, webviews, diagnostics);
  context.subscriptions.push(vscode.languages.registerCodeLensProvider([{ language: "sql" }, { pattern: "**/*.sql" }], new DbtCodeLensProvider(index)));

  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(async (document) => {
    diagnostics.validate(document);
    if (getConfig().autoCompilePreview && document.fileName.endsWith(".sql")) {
      const modelName = index.modelNameFromUri(document.uri);
      if (modelName) {
        runner.compiledSql(modelName).then((sql) => webviews.showCompiled(modelName, sql), () => undefined);
      }
    }
    if (/\.(sql|ya?ml)$/.test(document.fileName)) {
      index.refresh().then(undefined, () => undefined);
    }
  }));

  context.subscriptions.push(vscode.workspace.onDidOpenTextDocument((document) => diagnostics.validate(document)));
  vscode.workspace.textDocuments.forEach((document) => diagnostics.validate(document));

  index.refresh().then(
    (idx) => console.log(`Seamless dbt indexed ${idx.models.size} models.`),
    (error) => console.warn("Seamless dbt index skipped:", error)
  );
}

export function deactivate(): void {}
