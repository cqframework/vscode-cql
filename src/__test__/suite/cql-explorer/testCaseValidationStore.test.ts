import { expect } from 'chai';
import { Uri } from 'vscode';
import {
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
});
