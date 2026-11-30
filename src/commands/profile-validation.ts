import * as path from 'node:path';
import { ExtensionContext, RelativePattern, Uri, workspace } from 'vscode';
import {
  prewarmProfileValidation,
  ProfileStatus,
  ValidateTestCaseOptions,
  ValidateTestCaseResponse,
  ValidationIssue,
} from '../cql-service/cqlService.validateTestCase';
import { cqlLanguageClientInstance } from '../cql-language-server/cqlLanguageClient';
import { ClientStatus } from '../extension.api';
import { loadTestConfig, resolveTestConfigPath, TestCaseValidationConfig } from '../helpers/cqlHelpers';
import * as log from '../log-services/logger';
import { CqlProject, CqlProjectEvents } from '../model/cqlProject';
import { CqlSolution } from '../model/cqlSolution';

/** What asked for validation; decides the profile mode. */
export type ValidationTrigger = 'explicit' | 'save' | 'preExecution';

export const WARMING_NOTICE =
  'Profile validation is starting; results include custom checks only. Run again shortly.';

export const DIAGNOSTIC_SOURCE_CORE = 'FHIR Validator';
export const DIAGNOSTIC_SOURCE_CUSTOM = 'CQL Test Case Validator';

export function isProfileValidationEnabled(config: TestCaseValidationConfig | undefined): boolean {
  return config?.profile === 'quick' || config?.profile === 'full';
}

/**
 * The wire options for profile validation. Explicit runs use the configured mode; validate-on-save
 * and the pre-execution check always use QUICK. Returns `{}` when profile validation is off.
 */
export function profileOptionsFor(
  config: TestCaseValidationConfig | undefined,
  trigger: ValidationTrigger,
): ValidateTestCaseOptions {
  if (!config || !isProfileValidationEnabled(config)) return {};
  const options: ValidateTestCaseOptions = {
    profile: trigger === 'explicit' && config.profile === 'full' ? 'FULL' : 'QUICK',
  };
  const list = (values: string[] | undefined) => (values ?? []).map(v => v.trim()).filter(v => v.length > 0);
  if (list(config.suppress).length > 0) options.suppressMessageIds = list(config.suppress);
  if (list(config.downgrade).length > 0) options.downgradeMessageIds = list(config.downgrade);
  if (list(config.packages).length > 0) options.packages = list(config.packages);
  return options;
}

export function diagnosticSourceFor(issue: ValidationIssue): string {
  return issue.source === 'core' ? DIAGNOSTIC_SOURCE_CORE : DIAGNOSTIC_SOURCE_CUSTOM;
}

/**
 * Combines profile status across responses (one per LS call): any FAILED or WARMING wins over RAN,
 * which wins over OFF. The message comes from the response that set the status.
 */
export function mergeProfileStatus(
  responses: Pick<ValidateTestCaseResponse, 'profileStatus' | 'profileMessage'>[],
): { profileStatus?: ProfileStatus; profileMessage?: string } {
  const rank: Record<ProfileStatus, number> = { OFF: 0, RAN: 1, WARMING: 2, FAILED: 3 };
  let best: { profileStatus?: ProfileStatus; profileMessage?: string } = {};
  for (const r of responses) {
    if (!r.profileStatus) continue;
    const current = best.profileStatus ? rank[best.profileStatus] : -1;
    if (rank[r.profileStatus] > current || (rank[r.profileStatus] === current && !best.profileMessage)) {
      const profileMessage = r.profileMessage ?? (rank[r.profileStatus] === current ? best.profileMessage : undefined);
      best = profileMessage ? { profileStatus: r.profileStatus, profileMessage } : { profileStatus: r.profileStatus };
    }
  }
  return best;
}

/** The notice to show for a response's profile status, if any. */
export function profileNotice(
  response: Pick<ValidateTestCaseResponse, 'profileStatus' | 'profileMessage'>,
): { kind: 'info' | 'warning'; message: string } | undefined {
  switch (response.profileStatus) {
    case 'WARMING':
      return { kind: 'info', message: WARMING_NOTICE };
    case 'FAILED':
      return {
        kind: 'warning',
        message: `Profile validation did not run: ${response.profileMessage ?? 'unknown error'}. Results include custom checks only.`,
      };
    case 'RAN':
      return response.profileMessage ? { kind: 'info', message: response.profileMessage } : undefined;
    default:
      return undefined;
  }
}

/** A sentence for the summary message counting suppressed FHIR Validator messages, or ''. */
export function suppressedSuffix(suppressedCount: number): string {
  return suppressedCount > 0
    ? ` ${suppressedCount} FHIR Validator message(s) were suppressed by the noise policy.`
    : '';
}

/** The prewarm request for a project, or undefined when its test config doesn't enable profiles. */
export function prewarmRequestFor(
  igRoot: string,
  config: TestCaseValidationConfig | undefined,
): { path: string; packages: string[] } | undefined {
  if (!isProfileValidationEnabled(config)) return undefined;
  return { path: path.join(igRoot, 'input', 'tests'), packages: profileOptionsFor(config, 'explicit').packages ?? [] };
}

/** Sends prewarm for [project] when its config enables profile validation. Never throws or blocks. */
export function prewarmProject(project: CqlProject): void {
  const testDir = Uri.file(path.join(project.igRoot, 'input', 'tests'));
  const request = prewarmRequestFor(project.igRoot, loadTestConfig(resolveTestConfigPath(testDir)).validation);
  if (!request) return;
  log.info(`Prewarming profile validation for ${project.name}`);
  prewarmProfileValidation(request.path, request.packages)
    .then(r => log.info(`Profile validation for ${project.name}: ${r.status}${r.message ? ` (${r.message})` : ''}`))
    .catch(err => log.warn(`Profile validation prewarm failed for ${project.name}`, err));
}

/**
 * Prewarms profile validation: for every project once the language server is running, again when a
 * project finishes loading, and whenever a project's test config.json / config.jsonc changes
 * (editor saves and the config editor's direct writes both reach the watcher).
 */
export function registerProfileValidationPrewarm(
  context: ExtensionContext,
  isServerRunning: () => boolean = () => cqlLanguageClientInstance.getClientStatus() === ClientStatus.Started,
): void {
  const solution = CqlSolution.getCurrent();
  for (const project of solution.projects) {
    const onLoaded = () => {
      if (isServerRunning()) prewarmProject(project);
    };
    project.on(CqlProjectEvents.LOADED, onLoaded);
    context.subscriptions.push({ dispose: () => project.off(CqlProjectEvents.LOADED, onLoaded) });

    const watcher = workspace.createFileSystemWatcher(
      new RelativePattern(Uri.file(project.igRoot), 'input/tests/config.{json,jsonc}'),
    );
    const onConfigChanged = () => {
      if (isServerRunning()) prewarmProject(project);
    };
    watcher.onDidChange(onConfigChanged);
    watcher.onDidCreate(onConfigChanged);
    context.subscriptions.push(watcher);
  }
}

/** Call once the language server has started: prewarms every project whose config enables it. */
export function prewarmAllProjects(): void {
  for (const project of CqlSolution.getCurrent().projects) {
    prewarmProject(project);
  }
}
