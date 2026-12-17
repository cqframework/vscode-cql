import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  commands,
  Diagnostic,
  DiagnosticSeverity,
  ExtensionContext,
  languages,
  Position,
  ProgressLocation,
  Range,
  Uri,
  window,
  workspace,
} from 'vscode';
import { Commands } from './commands';
import {
  severityKind,
  TestCaseValidationResult,
  validateTestCase,
  ValidateTestCaseOptions,
  ValidateTestCaseResponse,
  ValidationIssue,
} from '../cql-service/cqlService.validateTestCase';
import {
  normalizeTestCaseKey,
  testCaseValidationStore,
  FileFindingsInput,
} from '../cql-explorer/testCaseValidationStore';
import { CqlSolution } from '../model/cqlSolution';
import { TestCase } from '../model/testCase';
import { getCqlPaths, getExcludedTestCases, loadTestConfig } from '../helpers/cqlHelpers';
import { isUnder } from '../helpers/fileHelper';
import * as log from '../log-services/logger';
import {
  diagnosticSourceFor,
  mergeProfileStatus,
  profileNotice,
  profileOptionsFor,
  registerProfileValidationPrewarm,
  suppressedSuffix,
  ValidationTrigger,
} from './profile-validation';

export const testCaseDiagnosticCollection = languages.createDiagnosticCollection('cql-test-cases');

export interface RunValidationOptions extends ValidateTestCaseOptions {
  silent?: boolean;
  /**
   * When set, only these test case folders are reported: other test cases returned by the LS
   * (e.g. siblings found when validating a parent folder) are dropped and their existing
   * diagnostics/badges are left untouched.
   */
  includeOnly?: Uri[];
  /** When set, an error from the LS is rethrown instead of being reported and swallowed. */
  rethrow?: boolean;
  /** What asked for validation; decides the profile validation mode. Defaults to `explicit`. */
  trigger?: ValidationTrigger;
}

export function register(context: ExtensionContext): void {
  context.subscriptions.push(
    testCaseDiagnosticCollection,
    commands.registerCommand(Commands.VALIDATE_TEST_CASE_COMMAND, async (uri?: Uri) => {
      let targetUri = uri;
      if (!targetUri) {
        const activeEditor = window.activeTextEditor;
        if (activeEditor) {
          const activeDocUri = activeEditor.document.uri;
          if (activeDocUri.fsPath.endsWith('.cql')) {
            const project = CqlSolution.getCurrent().findProjectForUri(activeDocUri);
            const lib = project?.Libraries.find(l => l.uri.fsPath === activeDocUri.fsPath);
            if (lib && lib.TestCases.length > 0) {
              const uniqueFolders = Array.from(
                new Set(lib.TestCases.map(tc => path.dirname(tc.uri.fsPath))),
              ).map(p => Uri.file(p));
              await runValidationAndReport(uniqueFolders);
              return;
            } else if (lib) {
              window.showInformationMessage('No test cases found for this CQL library.');
              return;
            }
          } else if (activeDocUri.fsPath.endsWith('.json')) {
            targetUri = activeDocUri;
          }
        }
      }
      if (!targetUri) {
        window.showWarningMessage(
          'Please select a test case folder or open a test case resource file to validate.',
        );
        return;
      }
      await runValidationAndReport(targetUri);
    }),
    workspace.onDidDeleteFiles(event => {
      for (const deletedUri of event.files) {
        const deletedPath = deletedUri.fsPath;
        const toDelete: Uri[] = [];
        testCaseDiagnosticCollection.forEach(diagUri => {
          if (isUnder(diagUri.fsPath, deletedPath)) {
            toDelete.push(diagUri);
          }
        });
        for (const u of toDelete) {
          testCaseDiagnosticCollection.delete(u);
        }
        testCaseValidationStore.clearUnder(deletedPath);
      }
    }),
  );

  registerValidateOnSave(context);
  registerProfileValidationPrewarm(context);
}

export function registerValidateOnSave(context: ExtensionContext): void {
  const saveDebounceTimers = new Map<string, NodeJS.Timeout>();

  context.subscriptions.push({
    dispose: () => {
      for (const timer of saveDebounceTimers.values()) {
        clearTimeout(timer);
      }
      saveDebounceTimers.clear();
    },
  });

  context.subscriptions.push(
    workspace.onDidSaveTextDocument(async doc => {
      if (!doc.fileName.endsWith('.json')) return;

      const fileUri = doc.uri;
      const project = CqlSolution.getCurrent().findProjectForUri(fileUri);
      if (!project) return;

      const cqlPaths = getCqlPaths(fileUri, true);
      if (!cqlPaths) return;

      if (isExcludedFromSaveValidation(cqlPaths.testDirectoryPath.fsPath, fileUri.fsPath)) return;

      const baseName = path.basename(fileUri.fsPath);
      if (baseName === 'config.json' || baseName === 'config.jsonc') return;

      const parentDir = path.dirname(fileUri.fsPath);
      if (parentDir.replace(/\\/g, '/') === cqlPaths.testDirectoryPath.fsPath.replace(/\\/g, '/')) {
        return;
      }

      const testConfig = loadTestConfig(cqlPaths.testConfigPath);
      if (!testConfig.validation?.onSave) return;

      // WORKAROUND(cql-language-server#175): a suite-level file (e.g. the Group) would expand
      // to the whole suite on every save, and the LS cannot check suite-level files anyway.
      const expanded = expandSuiteTarget(Uri.file(parentDir));
      if (
        expanded.length !== 1 ||
        normalizeTestCaseKey(expanded[0]) !== normalizeTestCaseKey(parentDir)
      ) {
        return;
      }

      const existingTimer = saveDebounceTimers.get(parentDir);
      if (existingTimer) {
        clearTimeout(existingTimer);
      }

      saveDebounceTimers.set(
        parentDir,
        setTimeout(async () => {
          saveDebounceTimers.delete(parentDir);
          try {
            await runValidationAndReport(Uri.file(parentDir), { silent: true, trigger: 'save' });
          } catch (err) {
            log.error(`Validate on save error for ${parentDir}`, err);
          }
        }, 500),
      );
    }),
  );
}

/**
 * True when `filePath` is outside `testDirPath`, or inside a `results` or `shared` folder below
 * it. Only segments relative to the tests directory are checked, so a project whose absolute path
 * happens to contain `/shared/` or `/results/` is still validated. Accepts POSIX, `C:\` and `C:/`
 * paths on any platform.
 */
export function isExcludedFromSaveValidation(testDirPath: string, filePath: string): boolean {
  if (!isUnder(filePath, testDirPath)) return true;
  const normDir = testDirPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const relative = filePath.replace(/\\/g, '/').slice(normDir.length);
  const segments = relative.split('/').filter(s => s.length > 0);
  return segments.some(s => s === 'results' || s === 'shared');
}

/**
 * The LS validates a single non-Bundle JSON file in isolation (no sibling resources), which
 * produces false ERR_NO_PATIENT / ERR_DANGLING_REFERENCE errors. Validate its test case folder
 * instead. Folders, Bundles and non-existent paths (reported by the LS) pass through unchanged.
 */
export function resolveValidationTarget(uri: Uri): Uri {
  const fsPath = uri.fsPath;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(fsPath);
  } catch {
    return uri;
  }
  if (stat.isDirectory() || !fsPath.toLowerCase().endsWith('.json')) {
    return uri;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(fsPath, 'utf-8'));
    if (parsed?.resourceType === 'Bundle') {
      return uri;
    }
  } catch {
    // unreadable or invalid JSON: validate the folder so the LS reports it in context
  }
  return Uri.file(path.dirname(fsPath));
}

/** Folder names the LS reserves; never treated as test case folders. */
const RESERVED_SUITE_SUBDIRS = new Set(['results', 'shared', '__MACOSX', '.git', '.cql-debug']);

function isPatientResource(resource: unknown): boolean {
  return (resource as { resourceType?: unknown } | undefined)?.resourceType === 'Patient';
}

function readJson(filePath: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return undefined;
  }
}

/** How many folder levels below the target `expandSuiteTarget` will descend. */
const MAX_SUITE_DEPTH = 5;

function listDir(dir: string): fs.Dirent[] | undefined {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
}

function isJsonFile(entry: fs.Dirent): boolean {
  return entry.isFile() && entry.name.toLowerCase().endsWith('.json');
}

/** True when a JSON file directly in the folder holds a Patient (top-level or inside a Bundle). */
function holdsPatient(dir: string, entries: fs.Dirent[]): boolean {
  for (const entry of entries) {
    if (!isJsonFile(entry)) continue;
    const parsed = readJson(path.join(dir, entry.name)) as
      | { resourceType?: unknown; entry?: { resource?: unknown }[] }
      | undefined;
    if (!parsed) continue;
    if (isPatientResource(parsed)) return true;
    if (
      parsed.resourceType === 'Bundle' &&
      Array.isArray(parsed.entry) &&
      parsed.entry.some(e => isPatientResource(e?.resource))
    ) {
      return true;
    }
  }
  return false;
}

/** Case folders at or below `dir` (sorted), or `[]` when none were found. */
function collectCaseFolders(dir: string, entries: fs.Dirent[], depth: number): string[] {
  if (holdsPatient(dir, entries)) return [dir];
  if (depth >= MAX_SUITE_DEPTH) return [];

  const result: string[] = [];
  const subdirs = entries
    .filter(e => e.isDirectory() && !e.name.startsWith('.') && !RESERVED_SUITE_SUBDIRS.has(e.name))
    .map(e => e.name)
    .sort();
  for (const name of subdirs) {
    const sub = path.join(dir, name);
    const subEntries = listDir(sub);
    if (!subEntries) continue;
    const nested = collectCaseFolders(sub, subEntries, depth + 1);
    if (nested.length > 0) {
      result.push(...nested);
    } else if (subEntries.some(isJsonFile)) {
      // JSON but no Patient: still a test case, so the LS reports it (e.g. ERR_NO_PATIENT)
      result.push(sub);
    }
  }
  return result;
}

/**
 * Expands a suite (or any folder above test cases) into its test case folders so each can be
 * validated on its own.
 *
 * A folder is a real test case when a JSON file directly in it holds a Patient (top-level, or an
 * entry of a Bundle). Otherwise each subfolder (excluding reserved and dot-prefixed names) is
 * expanded recursively, up to 5 levels below `uri`, and contributes its case folders, or itself
 * when it has JSON but no case folders below it. Siblings are sorted at each level. Files,
 * non-existent paths and folders that produce nothing pass through as `[uri]`. Paths are only
 * built with `path.join` and `Uri.file`.
 */
// WORKAROUND(cql-language-server#175): discoverTestCases treats a folder with suite-level JSON (e.g. Group-*.json) as one test case. Remove once cql-language-server#175 is fixed.
export function expandSuiteTarget(uri: Uri): Uri[] {
  const dir = uri.fsPath;
  try {
    if (!fs.statSync(dir).isDirectory()) {
      return [uri];
    }
  } catch {
    return [uri];
  }
  const entries = listDir(dir);
  if (!entries) return [uri];
  const found = collectCaseFolders(dir, entries, 0);
  if (found.length === 0 || (found.length === 1 && found[0] === dir)) return [uri];
  return found.map(p => Uri.file(p));
}

export function resolveIssueTarget(
  issue: ValidationIssue,
  testCase?: TestCaseValidationResult,
): { fileUri: Uri; line: number } | undefined {
  const lineNum = issue.line && issue.line > 0 ? issue.line - 1 : 0;
  const targetPath = issue.filePath ?? testCase?.testCasePath;

  if (!targetPath) {
    log.error(`[Validation] ${issue.code}: ${issue.message}`);
    return undefined;
  }

  if (!fs.existsSync(targetPath)) {
    log.error(`[Validation] ${issue.code}: ${issue.message} (${targetPath})`);
    return undefined;
  }

  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    return { fileUri: Uri.file(targetPath), line: lineNum };
  }

  if (stat.isDirectory()) {
    try {
      const files = fs.readdirSync(targetPath);
      const patientFile = files.find(f => /^patient.*\.json$/i.test(f));
      if (patientFile) {
        return { fileUri: Uri.file(path.join(targetPath, patientFile)), line: 0 };
      }
      const firstJson = files.find(f => f.endsWith('.json'));
      if (firstJson) {
        return { fileUri: Uri.file(path.join(targetPath, firstJson)), line: 0 };
      }
    } catch (err) {
      log.error(`Error reading directory ${targetPath}`, err);
    }
  }

  log.error(`[Validation] ${issue.code}: ${issue.message} (${targetPath})`);
  return undefined;
}

export function mergeResponses(
  responses: ValidateTestCaseResponse[],
  excludedMap?: Map<string, string>,
  includeOnly?: Set<string>,
): ValidateTestCaseResponse {
  if (responses.length === 0) {
    return {
      targetPath: '',
      testCaseCount: 0,
      resourceCount: 0,
      errorCount: 0,
      warningCount: 0,
      testCases: [],
    };
  }

  const allTestCases: TestCaseValidationResult[] = [];
  for (const resp of responses) {
    for (const tc of resp.testCases) {
      if (excludedMap && excludedMap.has(tc.testCaseName)) {
        continue;
      }
      if (includeOnly && !includeOnly.has(normalizeTestCaseKey(tc.testCasePath))) {
        continue;
      }
      allTestCases.push(tc);
    }
  }

  const totalResources = allTestCases.reduce((sum, tc) => sum + tc.resourceCount, 0);
  const totalErrors = allTestCases.reduce((sum, tc) => sum + tc.errorCount, 0);
  const totalWarnings = allTestCases.reduce((sum, tc) => sum + tc.warningCount, 0);

  return {
    targetPath: responses.map(r => r.targetPath).join(', '),
    testCaseCount: allTestCases.length,
    resourceCount: totalResources,
    errorCount: totalErrors,
    warningCount: totalWarnings,
    testCases: allTestCases,
    ...mergeProfileStatus(responses),
  };
}

export async function runValidationAndReport(
  target: Uri | Uri[],
  options?: RunValidationOptions,
): Promise<ValidateTestCaseResponse | undefined> {
  const targetUris: Uri[] = [];
  const seenTargets = new Set<string>();
  for (const uri of Array.isArray(target) ? target : [target]) {
    const resolved = resolveValidationTarget(uri);
    const key = normalizeTestCaseKey(resolved);
    if (!seenTargets.has(key)) {
      seenTargets.add(key);
      targetUris.push(resolved);
    }
  }
  if (targetUris.length === 0) return undefined;

  // WORKAROUND(cql-language-server#175): send the LS test case folders, not suite folders.
  const lsTargets: Uri[] = [];
  const seenLsTargets = new Set<string>();
  for (const uri of targetUris.flatMap(expandSuiteTarget)) {
    const key = normalizeTestCaseKey(uri);
    if (!seenLsTargets.has(key)) {
      seenLsTargets.add(key);
      lsTargets.push(uri);
    }
  }

  let effectiveOptions: RunValidationOptions = { ...(options ?? {}) };
  let excludedMap: Map<string, string> | undefined = undefined;

  const firstUri = targetUris[0];
  const cqlPaths = getCqlPaths(firstUri, true);
  if (cqlPaths) {
    const testConfig = loadTestConfig(cqlPaths.testConfigPath);
    if (testConfig.validation?.options) {
      const configOpts = { ...testConfig.validation.options };
      if (configOpts.sharedDirs) {
        configOpts.sharedDirs = configOpts.sharedDirs.map(d =>
          path.resolve(cqlPaths.testDirectoryPath.fsPath, d),
        );
      }
      effectiveOptions = { ...configOpts, ...effectiveOptions };
    }
    effectiveOptions = {
      ...profileOptionsFor(testConfig.validation, options?.trigger ?? 'explicit'),
      ...effectiveOptions,
    };
    // If target looks like a library suite, check for exclusions
    const libraryName = path.basename(firstUri.fsPath);
    const exclusions = getExcludedTestCases(libraryName, testConfig.testCasesToExclude);
    if (exclusions.size > 0) {
      excludedMap = exclusions;
    }
  }

  const { silent, includeOnly, rethrow, ...lsOptions } = effectiveOptions;
  // `trigger` only selects the profile mode above; it is not part of the LS contract.
  delete lsOptions.trigger;
  const includeKeys = includeOnly ? new Set(includeOnly.map(normalizeTestCaseKey)) : undefined;
  const clearRoots = includeOnly ?? targetUris;

  const execute = async (): Promise<ValidateTestCaseResponse | undefined> => {
    try {
      const responses: ValidateTestCaseResponse[] = [];
      for (const uri of lsTargets) {
        log.info(`Validating test case resources at: ${uri.fsPath}`);
        const resp = await validateTestCase(uri, lsOptions);
        responses.push(resp);
      }

      const merged = mergeResponses(responses, excludedMap, includeKeys);

      // Scoped clear of existing diagnostics for validated targets
      const toDelete: Uri[] = [];
      testCaseDiagnosticCollection.forEach(diagUri => {
        for (const root of clearRoots) {
          if (isUnder(diagUri.fsPath, root.fsPath)) {
            toDelete.push(diagUri);
            break;
          }
        }
      });
      for (const u of toDelete) {
        testCaseDiagnosticCollection.delete(u);
      }

      // Group diagnostics by file URI
      const fileDiagnostics = new Map<string, Diagnostic[]>();
      const validatedAt = new Date();

      const storeEntries: Array<{
        uriOrPath: string;
        errorCount: number;
        warningCount: number;
        validatedAt: Date;
        files: FileFindingsInput[];
      }> = [];

      for (const tc of merged.testCases) {
        const perFile = new Map<string, FileFindingsInput>();
        for (const issue of tc.issues) {
          const resolved = resolveIssueTarget(issue, tc);
          if (!resolved) continue;

          const kind = severityKind(issue.severity);
          if (kind !== 'information') {
            const fileKey = normalizeTestCaseKey(resolved.fileUri);
            const f = perFile.get(fileKey) ?? {
              uriOrPath: resolved.fileUri,
              errorCount: 0,
              warningCount: 0,
              messages: [],
            };
            if (kind === 'error') f.errorCount++;
            else f.warningCount++;
            f.messages.push(`${kind === 'error' ? 'Error' : 'Warning'}: ${issue.message}`);
            perFile.set(fileKey, f);
          }

          const uriKey = resolved.fileUri.toString();
          const existing = fileDiagnostics.get(uriKey) ?? [];

          const range = new Range(
            new Position(resolved.line, 0),
            new Position(resolved.line, Number.MAX_SAFE_INTEGER),
          );

          const diag = new Diagnostic(range, issue.message, mapSeverity(issue.severity));
          diag.source = diagnosticSourceFor(issue);
          diag.code = issue.code;

          existing.push(diag);
          fileDiagnostics.set(uriKey, existing);
        }
        storeEntries.push({
          uriOrPath: tc.testCasePath,
          errorCount: tc.errorCount,
          warningCount: tc.warningCount,
          validatedAt,
          files: [...perFile.values()],
        });
      }

      testCaseValidationStore.setMany(storeEntries);

      for (const [uriStr, diags] of fileDiagnostics) {
        testCaseDiagnosticCollection.set(Uri.parse(uriStr), diags);
      }

      if (!silent) {
        const suppressed = suppressedSuffix(
          merged.testCases.reduce((sum, tc) => sum + (tc.suppressedCount ?? 0), 0),
        );
        const notice = profileNotice(merged);
        if (notice?.kind === 'warning') {
          log.warn(notice.message);
          window.showWarningMessage(notice.message);
        } else if (notice) {
          log.info(notice.message);
          window.showInformationMessage(notice.message);
        }
        if (merged.testCaseCount === 0) {
          const msg = `No test cases found under ${targetUris.map(u => u.fsPath).join(', ')}. Select a test case folder or a library's test folder.`;
          log.info(msg);
          window.showInformationMessage(msg);
        } else if (merged.errorCount > 0) {
          const msg = `Test case validation found ${merged.errorCount} error(s) and ${merged.warningCount} warning(s) across ${merged.testCaseCount} test case(s).${suppressed}`;
          log.warn(msg);
          window.showWarningMessage(msg, 'View Problems').then(action => {
            if (action === 'View Problems') {
              commands.executeCommand('workbench.actions.view.problems');
            }
          });
        } else if (merged.warningCount > 0) {
          const msg = `Test case validation passed with ${merged.warningCount} warning(s) across ${merged.testCaseCount} test case(s).${suppressed}`;
          log.info(msg);
          window.showInformationMessage(msg, 'View Problems').then(action => {
            if (action === 'View Problems') {
              commands.executeCommand('workbench.actions.view.problems');
            }
          });
        } else {
          const msg = `Validation passed: ${merged.testCaseCount} test case(s) and ${merged.resourceCount} resource(s) valid.${suppressed}`;
          log.info(msg);
          window.showInformationMessage(msg);
        }
      }

      return merged;
    } catch (error) {
      const errMsg = `Validation failed: ${error instanceof Error ? error.message : String(error)}`;
      log.error(errMsg, error);
      if (rethrow) {
        throw error;
      }
      if (!silent) {
        window.showErrorMessage(errMsg);
      }
      return undefined;
    }
  };

  if (silent) {
    return await execute();
  } else {
    return await window.withProgress(
      {
        location: ProgressLocation.Notification,
        title: 'Validating test cases\u2026',
        cancellable: false,
      },
      () => execute(),
    );
  }
}

export async function preExecutionCheck(
  testCases: TestCase[],
  mode: 'off' | 'warn' | 'block',
  batch: boolean,
): Promise<boolean> {
  if (mode === 'off') {
    return true;
  }

  const selected = testCases
    .map(tc => tc.path)
    .filter((p): p is Uri => p !== undefined && fs.existsSync(p.fsPath));

  if (selected.length === 0) {
    return true;
  }

  let response: ValidateTestCaseResponse | undefined;
  try {
    response = await runValidationAndReport(selected, {
      silent: true,
      includeOnly: selected,
      rethrow: true,
      trigger: 'preExecution',
    });
  } catch (error) {
    // Block mode fails closed: a validator failure must not let execution through unchecked
    const errMsg = error instanceof Error ? error.message : String(error);
    if (mode === 'block') {
      if (batch) {
        throw new Error(`Execution blocked: validation could not run: ${errMsg}`);
      }
      const action = await window.showErrorMessage(
        `Validation could not run: ${errMsg}. Execution blocked.`,
        'Run Anyway',
        'View Logs',
      );
      if (action === 'View Logs') {
        commands.executeCommand(Commands.OPEN_LOGS);
      }
      return action === 'Run Anyway';
    }
    log.warn(`Validation could not run: ${errMsg}. Proceeding with execution.`);
    if (!batch) {
      window.showWarningMessage(`Validation could not run: ${errMsg}. Proceeding with execution.`);
    }
    return true;
  }
  // While the profile engine warms up a block-mode check decides from the custom checks alone
  if (mode === 'block' && response?.profileStatus === 'WARMING') {
    const notice = profileNotice(response)!.message;
    log.info(notice);
    if (!batch) {
      window.showInformationMessage(notice);
    }
  }
  // undefined here means there were no targets to validate
  if (!response || response.errorCount === 0) {
    return true;
  }

  if (mode === 'warn') {
    if (batch) {
      log.warn(
        `Test case validation found ${response.errorCount} error(s) before batch execution.`,
      );
      return true;
    }
    const action = await window.showWarningMessage(
      `Test case validation found ${response.errorCount} error(s) and ${response.warningCount} warning(s). Proceed with execution?`,
      { modal: true },
      'Run Anyway',
      'View Problems',
    );
    if (action === 'Run Anyway') {
      return true;
    }
    if (action === 'View Problems') {
      commands.executeCommand('workbench.actions.view.problems');
    }
    return false;
  }

  if (mode === 'block') {
    if (batch) {
      throw new Error(
        `Execution blocked: test case validation failed with ${response.errorCount} error(s).`,
      );
    }
    const action = await window.showErrorMessage(
      `Execution blocked: test case validation failed with ${response.errorCount} error(s).`,
      'View Problems',
    );
    if (action === 'View Problems') {
      commands.executeCommand('workbench.actions.view.problems');
    }
    return false;
  }

  return true;
}

export function mapSeverity(sev: ValidationIssue['severity']): DiagnosticSeverity {
  switch (severityKind(sev)) {
    case 'warning':
      return DiagnosticSeverity.Warning;
    case 'information':
      return DiagnosticSeverity.Information;
    default:
      return DiagnosticSeverity.Error;
  }
}
