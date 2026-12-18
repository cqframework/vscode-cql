import { expect } from 'chai';
import { Uri } from 'vscode';
import {
  fileIconKind,
  normalizeTestCaseKey,
  testCaseValidationStore,
  TestCaseValidationStore,
} from '../../../cql-explorer/testCaseValidationStore';

suite('TestCaseValidationStore', () => {
  setup(() => {
    testCaseValidationStore.clear();
  });

  teardown(() => {
    testCaseValidationStore.clear();
  });

  test('set and get validation state', () => {
    const uri = Uri.file('/path/to/testCase1');
    const now = new Date();
    testCaseValidationStore.set(uri, {
      errorCount: 2,
      warningCount: 1,
      validatedAt: now,
    });

    const state = testCaseValidationStore.get(uri);
    expect(state).to.not.be.undefined;
    expect(state?.errorCount).to.equal(2);
    expect(state?.warningCount).to.equal(1);
    expect(state?.validatedAt.getTime()).to.equal(now.getTime());
  });

  test('normalizeTestCaseKey handles string and Uri', () => {
    const uri = Uri.file('/path/to/tc1');
    expect(normalizeTestCaseKey(uri)).to.equal(normalizeTestCaseKey('/path/to/tc1'));
  });

  test('normalizeTestCaseKey treats Windows drive letter case-insensitively', () => {
    const k1 = normalizeTestCaseKey('C:\\ws\\input\\tests\\Lib\\tc1');
    const k2 = normalizeTestCaseKey('c:\\ws\\input\\tests\\Lib\\tc1');
    expect(k1).to.equal(k2);
  });

  test('onDidChange fires on set', done => {
    const uri = Uri.file('/path/to/tc2');
    const expectedKey = normalizeTestCaseKey(uri);

    const sub = testCaseValidationStore.onDidChange(keys => {
      sub.dispose();
      try {
        expect(keys).to.deep.equal([expectedKey]);
        done();
      } catch (err) {
        done(err);
      }
    });

    testCaseValidationStore.set(uri, { errorCount: 0, warningCount: 0 });
  });

  test('delete removes entry and fires onDidChange', done => {
    const uri = Uri.file('/path/to/tc3');
    testCaseValidationStore.set(uri, { errorCount: 1, warningCount: 0 });
    const expectedKey = normalizeTestCaseKey(uri);

    const sub = testCaseValidationStore.onDidChange(keys => {
      sub.dispose();
      try {
        expect(keys).to.deep.equal([expectedKey]);
        expect(testCaseValidationStore.get(uri)).to.be.undefined;
        done();
      } catch (err) {
        done(err);
      }
    });

    const deleted = testCaseValidationStore.delete(uri);
    expect(deleted).to.be.true;
  });

  test('clearUnder removes all test cases under parent directory', () => {
    testCaseValidationStore.set('/ws/input/tests/Lib/tc1', { errorCount: 1, warningCount: 0 });
    testCaseValidationStore.set('/ws/input/tests/Lib/tc2', { errorCount: 0, warningCount: 1 });
    testCaseValidationStore.set('/ws/input/tests/OtherLib/tc1', { errorCount: 0, warningCount: 0 });

    const removed = testCaseValidationStore.clearUnder('/ws/input/tests/Lib');
    expect(removed).to.have.length(2);
    expect(testCaseValidationStore.get('/ws/input/tests/Lib/tc1')).to.be.undefined;
    expect(testCaseValidationStore.get('/ws/input/tests/Lib/tc2')).to.be.undefined;
    expect(testCaseValidationStore.get('/ws/input/tests/OtherLib/tc1')).to.not.be.undefined;
  });

  test('clear empties the entire store', () => {
    testCaseValidationStore.set('/ws/input/tests/Lib/tc1', { errorCount: 1, warningCount: 0 });
    testCaseValidationStore.set('/ws/input/tests/OtherLib/tc1', { errorCount: 0, warningCount: 0 });
    expect(testCaseValidationStore.size).to.equal(2);

    testCaseValidationStore.clear();
    expect(testCaseValidationStore.size).to.equal(0);
  });

  test('setMany writes all entries and fires onDidChange once with every key', () => {
    const events: string[][] = [];
    const sub = testCaseValidationStore.onDidChange(keys => events.push(keys));
    try {
      testCaseValidationStore.setMany(
        Array.from({ length: 25 }, (_, i) => ({
          uriOrPath: `/ws/input/tests/Lib/tc${i}`,
          errorCount: i % 2,
          warningCount: 0,
        })),
      );
    } finally {
      sub.dispose();
    }

    expect(events).to.have.lengthOf(1);
    expect(events[0]).to.have.lengthOf(25);
    expect(testCaseValidationStore.size).to.equal(25);
    expect(testCaseValidationStore.get('/ws/input/tests/Lib/tc1')?.errorCount).to.equal(1);
  });

  test('setMany with no entries does not fire onDidChange', () => {
    let fired = false;
    const sub = testCaseValidationStore.onDidChange(() => (fired = true));
    testCaseValidationStore.setMany([]);
    sub.dispose();
    expect(fired).to.be.false;
  });

  suite('per-file findings', () => {
    // Expected lookups (all resolve to the same entry per platform format):
    //   macOS/Linux  /a/b.json
    //   Windows      C:\\a\\b.json
    //   Windows      C:/a/b.json
    const paths = ['/a/b.json', 'C:\\a\\b.json', 'C:/a/b.json'];
    for (const p of paths) {
      test(`stores and looks up ${p}`, () => {
        testCaseValidationStore.setMany([
          {
            uriOrPath: '/a',
            errorCount: 1,
            warningCount: 0,
            files: [{ uriOrPath: p, errorCount: 1, warningCount: 0, messages: ['m'] }],
          },
        ]);
        expect(testCaseValidationStore.getFileFindings(p)?.errorCount).to.equal(1);
      });
    }

    test('windows backslash and forward slash resolve to the same entry', () => {
      testCaseValidationStore.setMany([
        {
          uriOrPath: 'C:\\a',
          errorCount: 0,
          warningCount: 1,
          files: [{ uriOrPath: 'C:\\a\\b.json', errorCount: 0, warningCount: 1, messages: ['w'] }],
        },
      ]);
      expect(testCaseValidationStore.getFileFindings('c:/a/b.json')?.warningCount).to.equal(1);
    });

    test('re-validation replaces, delete/clearUnder/clear remove', () => {
      const entry = (files: string[]) => ({
        uriOrPath: '/tc',
        errorCount: 0,
        warningCount: 0,
        files: files.map(f => ({ uriOrPath: f, errorCount: 1, warningCount: 0, messages: [] })),
      });
      testCaseValidationStore.setMany([entry(['/tc/a.json'])]);
      testCaseValidationStore.setMany([entry(['/tc/b.json'])]);
      expect(testCaseValidationStore.getFileFindings('/tc/a.json')).to.be.undefined;
      expect(testCaseValidationStore.getFileFindings('/tc/b.json')).to.not.be.undefined;
      testCaseValidationStore.delete('/tc');
      expect(testCaseValidationStore.getFileFindings('/tc/b.json')).to.be.undefined;
      testCaseValidationStore.setMany([entry(['/tc/a.json'])]);
      testCaseValidationStore.clearUnder('/tc');
      expect(testCaseValidationStore.getFileFindings('/tc/a.json')).to.be.undefined;
      testCaseValidationStore.setMany([entry(['/tc/a.json'])]);
      testCaseValidationStore.clear();
      expect(testCaseValidationStore.getFileFindings('/tc/a.json')).to.be.undefined;
    });
  });

  suite('fileIconKind', () => {
    test('rule table', () => {
      expect(fileIconKind({ errorCount: 1, warningCount: 0 })).to.equal('error');
      expect(fileIconKind({ errorCount: 0, warningCount: 2 })).to.equal('warning');
      expect(fileIconKind({ errorCount: 1, warningCount: 2 })).to.equal('error');
      expect(fileIconKind({ errorCount: 0, warningCount: 0 })).to.equal('file');
      expect(fileIconKind(undefined)).to.equal('file');
    });
  });
});
