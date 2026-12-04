import { randomBytes } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { buildCqlIndex } from '../shared/planEditor/cqlIndex';
import type { SavedLayout } from '../shared/planEditor/graphTransform';
import { isQuestionnairePlanDef, planDefToQuestionnaire } from '../shared/planEditor/planDefToQuestionnaire';
import { resolveQuestionnaireValueSets } from '../resolveQuestionnaireValueSets';
import * as log from '../log-services/logger';
import { CqlSolution } from '../model/cqlSolution';

const LAYOUT_KEY_PREFIX = 'cql.fhirResource.layout:';

export const FHIR_RESOURCE_EDITOR_VIEW_TYPE = 'cql.fhirResource.editor';

/**
 * Folder, relative to the IG root, that saved QuestionnaireResponses go to. It sits under
 * `input/tests/` (test data, like `input/tests/results/`) rather than `input/resources/`, because
 * the IG Publisher loads `input/resources` folders and would publish the responses as IG artifacts.
 * It is listed in RESERVED_TEST_SUBDIRS so test-case discovery never treats it as a resource-type dir.
 */
export const QUESTIONNAIRE_RESPONSES_DIR = ['input', 'tests', 'questionnaire-responses'];

/**
 * Computes the path a QuestionnaireResponse should be saved to, given the path of the
 * Questionnaire/PlanDefinition being viewed. The output is always a `.json` file, in
 * `<igRoot>/input/tests/questionnaire-responses/` when an IG root is given, else next to the source.
 * A `Questionnaire-` prefix (case-insensitive) is swapped for `QuestionnaireResponse-`; any other
 * base name is prefixed with `QuestionnaireResponse-`.
 */
export function questionnaireResponsePath(
  sourcePath: string,
  igRoot?: string,
  p: path.PlatformPath = path,
): string {
  const dir = igRoot ? p.join(igRoot, ...QUESTIONNAIRE_RESPONSES_DIR) : p.dirname(sourcePath);
  const base = p.basename(sourcePath, p.extname(sourcePath));
  const name = /^Questionnaire-/i.test(base)
    ? base.replace(/^Questionnaire-/i, 'QuestionnaireResponse-')
    : `QuestionnaireResponse-${base}`;
  return p.join(dir, `${name}.json`);
}

/**
 * The UPDATE_DATA message for a PlanDefinition. It always carries the graph data. When the
 * PlanDefinition is questionnaire-style (see isQuestionnairePlanDef) it also carries the converted
 * Questionnaire, and the webview offers a Graph / Questionnaire toggle (defaulting to the graph).
 */
export function planDefinitionUpdateMessage(planDef: any, savedLayout?: SavedLayout) {
  return {
    type: 'UPDATE_DATA' as const,
    resourceType: 'PlanDefinition' as const,
    planDef,
    cqlIndex: buildCqlIndex(planDef),
    savedLayout,
    questionnaire: isQuestionnairePlanDef(planDef) ? planDefToQuestionnaire(planDef) : undefined,
  };
}

export function register(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      FHIR_RESOURCE_EDITOR_VIEW_TYPE,
      new FhirResourceEditorProvider(context),
      {
        webviewOptions: { retainContextWhenHidden: true },
      },
    ),
  );
}

export class FhirResourceEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(private readonly context: vscode.ExtensionContext) {}

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): Promise<void> {
    const uri = document.uri.toString();
    log.debug(`resolveCustomTextEditor called for ${uri}`);

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview')],
    };

    let planDef: any;
    let questionnaire: any | undefined;
    try {
      planDef = JSON.parse(document.getText());
      log.debug(`JSON parsed successfully, resourceType=${planDef.resourceType}`);
    } catch (err) {
      log.error('Failed to parse JSON', err);
      webviewPanel.webview.html = this.errorHtml('Invalid JSON');
      return;
    }

    if (planDef.resourceType === 'PlanDefinition') {
      if (isQuestionnairePlanDef(planDef)) {
        log.info(
          `Resolving questionnaire-type PlanDefinition: ${planDef.id || 'unnamed'} (graph, with Questionnaire toggle)`,
        );
      } else {
        log.info(`Resolving PlanDefinition: ${planDef.id || 'unnamed'} (${planDef.action?.length ?? 0} actions)`);
      }
    } else if (planDef.resourceType === 'Questionnaire') {
      const result = resolveQuestionnaireValueSets(planDef, document.uri.fsPath);
      questionnaire = result.questionnaire;
      for (const w of result.warnings) log.warn(w);
      log.info(
        `Resolving Questionnaire: ${planDef.id || 'unnamed'} (${result.questionnaire.contained?.length ?? 0} contained ValueSets, ${result.warnings.length} warnings)`,
      );
    } else {
      log.warn(`Unsupported resourceType=${planDef.resourceType}, showing error`);
      webviewPanel.webview.html = this.errorHtml('Not a supported FHIR resource');
      return;
    }

    webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview);
    let debounce: NodeJS.Timeout | undefined;

    const changeSubscription = vscode.workspace.onDidChangeTextDocument(e => {
      if (e.document.uri.toString() !== document.uri.toString()) return;
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        try {
          const updated = JSON.parse(e.document.getText());
          if (updated.resourceType === 'PlanDefinition') {
            webviewPanel.webview.postMessage(planDefinitionUpdateMessage(updated, this.savedLayout(document)));
          } else if (updated.resourceType === 'Questionnaire') {
            const result = resolveQuestionnaireValueSets(updated, document.uri.fsPath);
            for (const w of result.warnings) log.warn(w);
            webviewPanel.webview.postMessage({
              type: 'UPDATE_DATA',
              resourceType: 'Questionnaire',
              questionnaire: result.questionnaire,
            });
          }
        } catch (err) {
          log.debug(`Document edit produced invalid JSON, ignoring: ${String(err)}`);
        }
      }, 200);
    });

    webviewPanel.webview.onDidReceiveMessage((message: any) => {
      switch (message.type) {
        case 'ready':
          if (questionnaire) {
            webviewPanel.webview.postMessage({
              type: 'UPDATE_DATA',
              resourceType: 'Questionnaire',
              questionnaire,
            });
          } else {
            webviewPanel.webview.postMessage(planDefinitionUpdateMessage(planDef, this.savedLayout(document)));
          }
          break;
        case 'HIGHLIGHT_LINE':
          this.revealJsonPath(document, message.path);
          break;
        case 'WARN':
          log.warn(`Webview warning: ${message.text}`);
          break;
        case 'LOG':
          log.info(`[webview] ${message.text}`);
          break;
        case 'SAVE_LAYOUT':
          void this.context.workspaceState.update(`${LAYOUT_KEY_PREFIX}${document.uri.toString()}`, {
            positions: message.positions,
            viewport: message.viewport,
          } satisfies SavedLayout);
          break;
        case 'SAVE_RESPONSE':
          this.saveQuestionnaireResponse(document, message.questionnaireResponse);
          break;
      }
    });

    webviewPanel.onDidDispose(() => {
      changeSubscription.dispose();
    });
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const distDir = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview');
    const htmlPath = vscode.Uri.joinPath(distDir, 'index.html');

    let html: string;
    try {
      html = readFileSync(htmlPath.fsPath, 'utf-8');
    } catch (err) {
      log.error('Failed to read webview HTML', err);
      return this.errorHtml('Webview assets not built. Run `npm run compile:webview`.');
    }

    const nonce = randomBytes(16).toString('base64');
    const baseUri = webview.asWebviewUri(distDir);

    // <base> must be the first element in <head> so relative URLs in <script>/<link> resolve.
    html = html.replace(
      '<head>',
      `<head>
      <base href="${baseUri}/">
      <meta http-equiv="Content-Security-Policy" content="
        default-src 'none';
        script-src 'nonce-${nonce}';
        style-src 'unsafe-inline' data:;
        style-src-elem 'unsafe-inline' data:;
        connect-src 'self' vscode-resource: https:;
        img-src data: https:;
        font-src data: https:;
      ">`,
    );

    // Acquires the VS Code API early so the bundle can reuse the same handle
    // (acquireVsCodeApi is single-use per webview). Stashed on window.__vscode__.
    const errorScript = `
<script>
(function() {
  try { window.__vscode__ = window.__vscode__ || acquireVsCodeApi(); } catch (e) {}
  function send(text) {
    try { window.__vscode__ && window.__vscode__.postMessage({ type: 'LOG', text: text }); } catch (e) {}
  }
  window.addEventListener('error', function(e) {
    send('[runtime-error] ' + (e.message || e.error || 'Unknown'));
  });
  window.addEventListener('unhandledrejection', function(e) {
    send('[runtime-error] Unhandled rejection: ' + (e.reason || 'Unknown'));
  });
})();
<\/script>`;
    html = html.replace('</head>', errorScript + '\n</head>');

    html = html.replace(/<script\b(?!\/)/g, `<script nonce="${nonce}" `);
    html = html.replace(/\bcrossorigin\b\s*/g, '');

    return html;
  }

  private errorHtml(message: string): string {
    return `<!DOCTYPE html>
<html>
<head>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
  <style>body { font-family: sans-serif; padding: 2em; color: var(--vscode-errorForeground, #d00); }</style>
</head>
<body>
  <p>${message}</p>
  <p>Close this tab to return to the default text editor.</p>
</body>
</html>`;
  }

  /** Not private so tests can drive it directly; the webview reaches it via `SAVE_RESPONSE`. */
  /**
   * The IG root of the CQL project that owns `uri`, or undefined when the file isn't in a real IG
   * (CqlSolution falls back to treating the workspace folder as a project, so require `ig.ini` or
   * `input/cql` before using it).
   */
  private savedLayout(document: vscode.TextDocument): SavedLayout | undefined {
    return this.context.workspaceState.get<SavedLayout>(`${LAYOUT_KEY_PREFIX}${document.uri.toString()}`);
  }

  resolveIgRoot(uri: vscode.Uri): string | undefined {
    const root = CqlSolution.getCurrent().findProjectForUri(uri)?.igRoot;
    if (!root) return undefined;
    return existsSync(path.join(root, 'ig.ini')) || existsSync(path.join(root, 'input', 'cql')) ? root : undefined;
  }

  async saveQuestionnaireResponse(document: vscode.TextDocument, response: any): Promise<void> {
    const sourcePath = document.uri.fsPath;
    const responsePath = questionnaireResponsePath(sourcePath, this.resolveIgRoot(document.uri));
    if (responsePath.toLowerCase() === sourcePath.toLowerCase()) {
      const message = `Refusing to save QuestionnaireResponse over source file ${sourcePath}`;
      log.error(message);
      vscode.window.showErrorMessage(message);
      return;
    }
    const responseUri = vscode.Uri.file(responsePath);
    const existed = await vscode.workspace.fs.stat(responseUri).then(
      () => true,
      () => false,
    );
    const content = JSON.stringify(response, null, 2);
    try {
      await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(responsePath)));
      await vscode.workspace.fs.writeFile(responseUri, Buffer.from(content, 'utf-8'));
    } catch (err) {
      log.error('Failed to save QuestionnaireResponse', err);
      vscode.window.showErrorMessage(
        `Failed to save QuestionnaireResponse to ${responsePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    log.info(`Saved QuestionnaireResponse to ${responsePath}`);
    const verb = existed ? 'Updated' : 'Saved';
    const choice = await vscode.window.showInformationMessage(
      `${verb} QuestionnaireResponse: ${vscode.workspace.asRelativePath(responseUri)}`,
      'Open',
      'Reveal in Explorer',
    );
    if (choice === 'Open') {
      await vscode.window.showTextDocument(responseUri, { preview: true, viewColumn: vscode.ViewColumn.Beside });
    } else if (choice === 'Reveal in Explorer') {
      await vscode.commands.executeCommand('revealInExplorer', responseUri);
    }
  }

  private revealJsonPath(document: vscode.TextDocument, jsonPath: string): void {
    if (!jsonPath) return;
    const text = document.getText();
    const escaped = jsonPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`"${escaped}"\\s*:`, 'g');
    const match = regex.exec(text);
    if (match) {
      const position = document.positionAt(match.index);
      const editor = vscode.window.visibleTextEditors.find(
        e => e.document.uri.toString() === document.uri.toString(),
      );
      editor?.revealRange(new vscode.Range(position, position));
    }
  }
}
