import { Event, EventEmitter, Uri } from 'vscode';
import { isUnder } from '../helpers/fileHelper';

export interface TestCaseValidationState {
  fsPath: string;
  errorCount: number;
  warningCount: number;
  validatedAt: Date;
}

/** Error/warning findings for one resource file inside a test case. */
export interface FileFindings {
  fsPath: string;
  errorCount: number;
  warningCount: number;
  /** Human-readable finding lines for tooltips (already capped by the consumer if desired). */
  messages: string[];
}

export interface FileFindingsInput {
  uriOrPath: Uri | string;
  errorCount: number;
  warningCount: number;
  messages: string[];
}

/** Icon choice for a resource file: errors win over warnings; otherwise the normal file icon. */
export type FileIconKind = 'error' | 'warning' | 'file';

export function fileIconKind(
  findings: { errorCount: number; warningCount: number } | undefined,
): FileIconKind {
  if (!findings) return 'file';
  if (findings.errorCount > 0) return 'error';
  if (findings.warningCount > 0) return 'warning';
  return 'file';
}

/**
 * Keys are produced by normalizeTestCaseKey:
 *   /a/b.json    -> file:///a/b.json
 *   C:\a\b.json -> file:///c%3a/a/b.json (lower-cased)
 *   C:/a/b.json  -> file:///c%3a/a/b.json (lower-cased)
 */
export function normalizeTestCaseKey(uriOrPath: Uri | string): string {
  const rawPath = typeof uriOrPath === 'string' ? uriOrPath : uriOrPath.fsPath;
  const normalizedPath = rawPath.replace(/\\/g, '/');
  const uri = Uri.file(normalizedPath);
  const isWin = process.platform === 'win32' || /^[a-zA-Z]:/.test(normalizedPath);
  return isWin ? uri.toString().toLowerCase() : uri.toString();
}

export class TestCaseValidationStore {
  private static _instance: TestCaseValidationStore;
  private readonly _store = new Map<string, TestCaseValidationState>();
  private readonly _files = new Map<string, FileFindings>();
  /** Test case key -> keys of the file findings recorded for it, so a re-run replaces them. */
  private readonly _filesByTestCase = new Map<string, string[]>();
  private readonly _onDidChange = new EventEmitter<string[]>();
  public readonly onDidChange: Event<string[]> = this._onDidChange.event;

  public static get instance(): TestCaseValidationStore {
    if (!TestCaseValidationStore._instance) {
      TestCaseValidationStore._instance = new TestCaseValidationStore();
    }
    return TestCaseValidationStore._instance;
  }

  public set(
    uriOrPath: Uri | string,
    state: { errorCount: number; warningCount: number; validatedAt?: Date },
  ): void {
    this.setMany([{ uriOrPath, ...state }]);
  }

  /** Writes all entries, then fires a single onDidChange with every affected key. */
  public setMany(
    entries: Array<{
      uriOrPath: Uri | string;
      errorCount: number;
      warningCount: number;
      validatedAt?: Date;
      files?: FileFindingsInput[];
    }>,
  ): void {
    const keys: string[] = [];
    for (const entry of entries) {
      const uri = typeof entry.uriOrPath === 'string' ? Uri.file(entry.uriOrPath) : entry.uriOrPath;
      const key = normalizeTestCaseKey(uri);
      this._store.set(key, {
        fsPath: uri.fsPath,
        errorCount: entry.errorCount,
        warningCount: entry.warningCount,
        validatedAt: entry.validatedAt ?? new Date(),
      });
      this.dropFiles(key);
      const fileKeys: string[] = [];
      for (const f of entry.files ?? []) {
        const fUri = typeof f.uriOrPath === 'string' ? Uri.file(f.uriOrPath) : f.uriOrPath;
        const fKey = normalizeTestCaseKey(fUri);
        this._files.set(fKey, {
          fsPath: fUri.fsPath,
          errorCount: f.errorCount,
          warningCount: f.warningCount,
          messages: f.messages,
        });
        fileKeys.push(fKey);
      }
      if (fileKeys.length > 0) this._filesByTestCase.set(key, fileKeys);
      keys.push(key);
    }
    if (keys.length > 0) {
      this._onDidChange.fire(keys);
    }
  }

  private dropFiles(testCaseKey: string): void {
    for (const fk of this._filesByTestCase.get(testCaseKey) ?? []) {
      this._files.delete(fk);
    }
    this._filesByTestCase.delete(testCaseKey);
  }

  /** Per-file findings from the most recent validation of the owning test case. */
  public getFileFindings(uriOrPath: Uri | string): FileFindings | undefined {
    return this._files.get(normalizeTestCaseKey(uriOrPath));
  }

  public get(uriOrPath: Uri | string): TestCaseValidationState | undefined {
    const key = normalizeTestCaseKey(uriOrPath);
    return this._store.get(key);
  }

  public delete(uriOrPath: Uri | string): boolean {
    const key = normalizeTestCaseKey(uriOrPath);
    const existed = this._store.delete(key);
    this.dropFiles(key);
    if (existed) {
      this._onDidChange.fire([key]);
    }
    return existed;
  }

  public clearUnder(parentUriOrPath: Uri | string): string[] {
    const parentPath =
      typeof parentUriOrPath === 'string' ? parentUriOrPath : parentUriOrPath.fsPath;
    const removed: string[] = [];
    for (const [key, state] of this._store.entries()) {
      if (isUnder(state.fsPath, parentPath)) {
        this._store.delete(key);
        this.dropFiles(key);
        removed.push(key);
      }
    }
    if (removed.length > 0) {
      this._onDidChange.fire(removed);
    }
    return removed;
  }

  public clear(): void {
    const allKeys = Array.from(this._store.keys());
    this._store.clear();
    this._files.clear();
    this._filesByTestCase.clear();
    if (allKeys.length > 0) {
      this._onDidChange.fire(allKeys);
    }
  }

  public get size(): number {
    return this._store.size;
  }
}

export const testCaseValidationStore = TestCaseValidationStore.instance;
