import { Event, EventEmitter, Uri } from 'vscode';
import { isUnder } from '../helpers/fileHelper';

export interface TestCaseValidationState {
  fsPath: string;
  errorCount: number;
  warningCount: number;
  validatedAt: Date;
}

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
      keys.push(key);
    }
    if (keys.length > 0) {
      this._onDidChange.fire(keys);
    }
  }

  public get(uriOrPath: Uri | string): TestCaseValidationState | undefined {
    const key = normalizeTestCaseKey(uriOrPath);
    return this._store.get(key);
  }

  public delete(uriOrPath: Uri | string): boolean {
    const key = normalizeTestCaseKey(uriOrPath);
    const existed = this._store.delete(key);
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
    if (allKeys.length > 0) {
      this._onDidChange.fire(allKeys);
    }
  }

  public get size(): number {
    return this._store.size;
  }
}

export const testCaseValidationStore = TestCaseValidationStore.instance;
