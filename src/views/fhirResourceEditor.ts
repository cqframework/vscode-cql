import { randomBytes } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { buildCqlIndex } from '../shared/planEditor/cqlIndex';
import type { DefinitionResolutions, SavedLayout } from '../shared/planEditor/graphTransform';
import { isQuestionnairePlanDef, planDefToQuestionnaire } from '../shared/planEditor/planDefToQuestionnaire';
import { resolveQuestionnaireValueSets } from '../resolveQuestionnaireValueSets';
import {
  buildDefinitionIndex,
  DefinitionIndexCache,
  definitionSearchRoot,
  lookupDefinition,
  resolvePlanDefinitionTargets,
} from '../resolvePlanDefinitionTargets';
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
 * `definitions` carries the host-side classification of each action's definitionCanonical (ADR-0002).
 */
export function planDefinitionUpdateMessage(
  planDef: any,
  savedLayout?: SavedLayout,
  definitions?: DefinitionResolutions,
) {
  return {
    type: 'UPDATE_DATA' as const,
    resourceType: 'PlanDefinition' as const,
    planDef,
    cqlIndex: buildCqlIndex(planDef),
    savedLayout,
    definitions,
    questionnaire: isQuestionnairePlanDef(planDef) ? planDefToQuestionnaire(planDef) : undefined,
  };
}

export type DocumentClassification =
  | { kind: 'planDef'; planDef: any }
  | { kind: 'questionnaire'; original: any; questionnaire: any; warnings: string[] }
  | { kind: 'invalid'; message: string }
  | { kind: 'unsupported'; message: string };

/** Parses a document's text and decides how the editor should present it. Pure apart from value-set resolution. */
export function classifyDocument(text: string, fsPath?: string): DocumentClassification {
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    log.error('Failed to parse JSON', err);
    return { kind: 'invalid', message: 'Invalid JSON' };
  }
  const resourceType = parsed?.resourceType;
  if (resourceType === 'PlanDefinition') return { kind: 'planDef', planDef: parsed };
  if (resourceType === 'Questionnaire') {
    const result = resolveQuestionnaireValueSets(parsed, fsPath ?? '');
    return { kind: 'questionnaire', original: parsed, questionnaire: result.questionnaire, warnings: result.warnings };
  }
  if (resourceType === 'QuestionnaireResponse') {
    return {
      kind: 'unsupported',
      message: 'QuestionnaireResponses cannot be viewed here. Open the Questionnaire instead.',
    };
  }
  log.warn(`Unsupported resourceType=${resourceType}, showing error`);
  return { kind: 'unsupported', message: 'Not a supported FHIR resource' };
}

/**
 * Like planDefinitionUpdateMessage, but reports a build failure instead of throwing. When
 * `documentFsPath` is given, definitionCanonicals are resolved against the local resources around it.
 */
export function safePlanDefinitionUpdateMessage(
  planDef: any,
  savedLayout?: SavedLayout,
  documentFsPath?: string,
  definitionCache?: DefinitionIndexCache,
): { ok: true; message: ReturnType<typeof planDefinitionUpdateMessage> } | { ok: false; error: string } {
  try {
    const definitions = documentFsPath
      ? resolvePlanDefinitionTargets(planDef, documentFsPath, definitionCache)
      : undefined;
    return { ok: true, message: planDefinitionUpdateMessage(planDef, savedLayout, definitions) };
  } catch (err) {
    log.error('Failed to build PlanDefinition update message', err);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Shape check for messages from the webview; the handler ignores anything that fails. */
export function isValidMessage(m: unknown): m is { type: string; [key: string]: any } {
  if (typeof m !== 'object' || m === null) return false;
  const msg = m as Record<string, unknown>;
  if (typeof msg.type !== 'string') return false;
  switch (msg.type) {
    case 'HIGHLIGHT_LINE':
      return typeof msg.path === 'string';
    case 'SAVE_RESPONSE':
      return typeof msg.questionnaireResponse === 'object' && msg.questionnaireResponse !== null;
    case 'OPEN_DEFINITION':
      return typeof msg.canonical === 'string' && msg.canonical.length > 0;
    case 'SAVE_LAYOUT':
      return (
        typeof msg.positions === 'object' &&
        msg.positions !== null &&
        (msg.viewport === undefined || (typeof msg.viewport === 'object' && msg.viewport !== null))
      );
    default:
      return true;
  }
}

/** A definition-index cache whose rebuilds are logged, so UAT can see them. */
export function createDefinitionIndexCache(): DefinitionIndexCache {
  return new DefinitionIndexCache(path, existsSync, buildDefinitionIndex, (dir, recursive) =>
    log.debug(`Rebuilding definition index for ${dir} (recursive=${recursive})`),
  );
}

/** The subset of `vscode.FileSystemWatcher` that the invalidation wiring uses. */
export interface WatcherLike {
  onDidCreate(listener: (uri: { fsPath: string }) => unknown): unknown;
  onDidChange(listener: (uri: { fsPath: string }) => unknown): unknown;
  onDidDelete(listener: (uri: { fsPath: string }) => unknown): unknown;
}

/**
 * Invalidates the cache from file events. Creates and deletes are taken for any path because moving,
 * copying or deleting a folder emits ONE event for the folder, not one per file, which a `*.json`
 * glob would miss. Changes only matter for `.json` files (a folder itself doesn't "change").
 */
export function wireDefinitionCacheInvalidation(watcher: WatcherLike, cache: DefinitionIndexCache): void {
  watcher.onDidCreate((uri) => cache.invalidate(uri.fsPath));
  watcher.onDidDelete((uri) => cache.invalidate(uri.fsPath));
  watcher.onDidChange((uri) => {
    if (uri.fsPath.toLowerCase().endsWith('.json')) cache.invalidate(uri.fsPath);
  });
}

export function register(context: vscode.ExtensionContext): void {
  const definitionCache = createDefinitionIndexCache();
  const watcher = vscode.workspace.createFileSystemWatcher('**');
  wireDefinitionCacheInvalidation(watcher, definitionCache);
  context.subscriptions.push(
    watcher,
    vscode.window.registerCustomEditorProvider(
      FHIR_RESOURCE_EDITOR_VIEW_TYPE,
      new FhirResourceEditorProvider(context, definitionCache),
      {
        webviewOptions: { retainContextWhenHidden: true },
      },
    ),
  );
}

export class FhirResourceEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly definitionCache: DefinitionIndexCache = createDefinitionIndexCache(),
  ) {}

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): Promise<void> {
    // Reopening the viewer always rescans once, for files the watcher can't see (e.g. outside the workspace).
    this.definitionCache.invalidateRootFor(document.uri.fsPath);
    const uri = document.uri.toString();
    log.debug(`resolveCustomTextEditor called for ${uri}`);

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview')],
    };

    let state = classifyDocument(document.getText(), document.uri.fsPath);
    // What the webview currently shows: a classified kind, or 'error' when an error page is displayed.
    let rendered: DocumentClassification['kind'] | 'error' = state.kind;
    let debounce: NodeJS.Timeout | undefined;

    const showError = (message: string) => {
      rendered = 'error';
      webviewPanel.webview.html = this.errorHtml(message);
    };

    const render = () => {
      rendered = state.kind;
      if (state.kind === 'planDef') {
        log.info(`Resolving PlanDefinition: ${state.planDef.id || 'unnamed'}`);
      } else if (state.kind === 'questionnaire') {
        for (const w of state.warnings) log.warn(w);
        log.info(`Resolving Questionnaire: ${state.original.id || 'unnamed'} (${state.warnings.length} warnings)`);
      }
      webviewPanel.webview.html =
        state.kind === 'planDef' || state.kind === 'questionnaire'
          ? this.getHtmlForWebview(webviewPanel.webview)
          : this.errorHtml(state.message);
    };

    /** Posts the current state to the webview; a build failure is logged and shown instead of leaving a blank view. */
    const postCurrent = () => {
      if (state.kind === 'questionnaire') {
        webviewPanel.webview.postMessage({
          type: 'UPDATE_DATA',
          resourceType: 'Questionnaire',
          questionnaire: state.questionnaire,
        });
      } else if (state.kind === 'planDef') {
        const built = safePlanDefinitionUpdateMessage(
          state.planDef,
          this.savedLayout(document),
          document.uri.fsPath,
          this.definitionCache,
        );
        if (built.ok) {
          webviewPanel.webview.postMessage(built.message);
        } else {
          showError(`Failed to build the PlanDefinition view: ${built.error}`);
        }
      }
    };

    render();

    const changeSubscription = vscode.workspace.onDidChangeTextDocument(e => {
      if (e.document.uri.toString() !== document.uri.toString()) return;
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        const next = classifyDocument(e.document.getText(), document.uri.fsPath);
        if (next.kind === 'invalid' && rendered !== 'invalid') {
          log.debug('Document edit produced invalid JSON, keeping current view');
          return;
        }
        state = next;
        if (next.kind !== rendered) {
          render();
        } else {
          postCurrent();
        }
      }, 200);
    });

    webviewPanel.webview.onDidReceiveMessage((message: unknown) => {
      if (!isValidMessage(message)) {
        log.warn(`Ignoring malformed webview message: ${JSON.stringify(message)?.slice(0, 200)}`);
        return;
      }
      switch (message.type) {
        case 'ready':
          postCurrent();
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
        case 'OPEN_DEFINITION':
          void this.openDefinition(document, message.canonical);
          break;
      }
    });

    webviewPanel.onDidDispose(() => {
      clearTimeout(debounce);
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
    if (existed) {
      const overwrite = await vscode.window.showWarningMessage(
        `${vscode.workspace.asRelativePath(responseUri)} already exists. Overwrite it?`,
        { modal: true },
        'Overwrite',
      );
      if (overwrite !== 'Overwrite') return;
    }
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

  /**
   * Opens the resource a definitionCanonical points at in this viewer, beside the current one
   * (ADR-0002 §2.3). An already-open target is just focused. Unresolved canonicals get a warning.
   * Not private so tests can drive it directly; the webview reaches it via `OPEN_DEFINITION`.
   */
  async openDefinition(document: vscode.TextDocument, canonical: string): Promise<void> {
    const entry = lookupDefinition(this.definitionCache.get(document.uri.fsPath), canonical);
    if (!entry) {
      const { dir } = definitionSearchRoot(document.uri.fsPath);
      const message = `${canonical} was not found in ${vscode.workspace.asRelativePath(vscode.Uri.file(dir))}`;
      log.warn(message);
      vscode.window.showWarningMessage(message);
      return;
    }
    try {
      await vscode.commands.executeCommand(
        'vscode.openWith',
        vscode.Uri.file(entry.fsPath),
        FHIR_RESOURCE_EDITOR_VIEW_TYPE,
        vscode.ViewColumn.Beside,
      );
    } catch (err) {
      log.error(`Failed to open ${entry.fsPath}`, err);
      vscode.window.showErrorMessage(
        `Failed to open ${entry.fsPath}: ${err instanceof Error ? err.message : String(err)}`,
      );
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
