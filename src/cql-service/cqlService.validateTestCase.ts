import { Uri } from 'vscode';
import { Commands } from '../commands/commands';
import { sendRequest } from '../cql-language-server/cqlLanguageClient';

/**
 * The language server serializes its severity enum (ERROR, WARNING, INFORMATION) as the ordinal
 * number (0, 1, 2); older/other servers may send the names. Accept both.
 */
export type ValidationSeverity = 0 | 1 | 2 | 'ERROR' | 'WARNING' | 'INFORMATION';

export type ValidationSeverityKind = 'error' | 'warning' | 'information';

/** Normalizes either wire form; unknown values are treated as errors. */
export function severityKind(sev: ValidationSeverity | unknown): ValidationSeverityKind {
  switch (sev) {
    case 1:
    case 'WARNING':
      return 'warning';
    case 2:
    case 'INFORMATION':
      return 'information';
    default:
      return 'error';
  }
}

export interface ValidationIssue {
  severity: ValidationSeverity;
  code: string;
  message: string;
  resourceType?: string;
  resourceId?: string;
  filePath?: string;
  jsonPath?: string;
  line?: number;
  /** `core` = HL7 FHIR Validator (profile validation); absent from older servers, meaning `custom`. */
  source?: 'custom' | 'core';
}

/** Profile validation outcome for a request or test case; absent from older servers, meaning `OFF`. */
export type ProfileStatus = 'OFF' | 'RAN' | 'WARMING' | 'FAILED';

export interface TestCaseValidationResult {
  testCasePath: string;
  testCaseName: string;
  patientId?: string;
  resourceCount: number;
  errorCount: number;
  warningCount: number;
  issues: ValidationIssue[];
  profileStatus?: ProfileStatus;
  profileMessage?: string;
  /** Core validator issues dropped by the noise policy. */
  suppressedCount?: number;
}

export interface ValidateTestCaseResponse {
  targetPath: string;
  testCaseCount: number;
  resourceCount: number;
  errorCount: number;
  warningCount: number;
  testCases: TestCaseValidationResult[];
  profileStatus?: ProfileStatus;
  profileMessage?: string;
}

export interface ValidateTestCaseOptions {
  checkReferences?: boolean;
  checkDuplicateIds?: boolean;
  checkPatientLinkage?: boolean;
  checkRequiredFields?: boolean;
  checkMadieStructure?: boolean;
  sharedDirs?: string[];
  /** Profile validation with the HL7 core engine; absent means `OFF`. */
  profile?: 'OFF' | 'QUICK' | 'FULL';
  suppressMessageIds?: string[];
  downgradeMessageIds?: string[];
  /** `id#version` FHIR packages loaded on top of the IG's dependsOn. */
  packages?: string[];
}

export interface PrewarmProfileValidationResponse {
  status: 'NOT_STARTED' | 'WARMING' | 'READY' | 'FAILED';
  message?: string;
}

export async function validateTestCase(
  targetPath: string | Uri,
  options?: ValidateTestCaseOptions,
): Promise<ValidateTestCaseResponse> {
  const pathStr = typeof targetPath === 'string' ? targetPath : targetPath.fsPath;
  const request = {
    path: pathStr,
    options: options ?? {},
  };
  return (await sendRequest(Commands.VALIDATE_TEST_CASE, [request])) as ValidateTestCaseResponse;
}

/** Asks the LS to start building the profile validator for the IG containing `path`; returns at once. */
export async function prewarmProfileValidation(
  path: string,
  packages: string[],
): Promise<PrewarmProfileValidationResponse> {
  return (await sendRequest(Commands.PREWARM_PROFILE_VALIDATION, [
    { path, packages },
  ])) as PrewarmProfileValidationResponse;
}
