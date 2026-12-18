import { expect } from 'chai';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import sinon from 'sinon';
import {
  commands,
  Diagnostic,
  DiagnosticSeverity,
  Position,
  Range,
  Uri,
  window,
  workspace,
} from 'vscode';
import * as cqlClient from '../../../cql-language-server/cqlLanguageClient';
import { Commands } from '../../../commands/commands';
import {
  expandSuiteTarget,
  isExcludedFromSaveValidation,
  mapSeverity,
  mergeResponses,
  preExecutionCheck,
  registerValidateOnSave,
  resolveIssueTarget,
  resolveValidationTarget,
  runValidationAndReport,
  testCaseDiagnosticCollection,
} from '../../../commands/validate-test-case';
import {
  validateTestCase,
  ValidateTestCaseResponse,
  ValidationIssue,
} from '../../../cql-service/cqlService.validateTestCase';
import {
  normalizeTestCaseKey,
  testCaseValidationStore,
} from '../../../cql-explorer/testCaseValidationStore';
import { CqlSolution } from '../../../model/cqlSolution';
import { WARMING_NOTICE } from '../../../commands/profile-validation';
import { isUnder } from '../../../helpers/fileHelper';

suite('validate-test-case command', () => {
  suite('mapSeverity', () => {
    test('numeric ordinals', () => {
      expect(mapSeverity(0)).to.equal(DiagnosticSeverity.Error);
      expect(mapSeverity(1)).to.equal(DiagnosticSeverity.Warning);
      expect(mapSeverity(2)).to.equal(DiagnosticSeverity.Information);
    });
    test('string names', () => {
      expect(mapSeverity('ERROR')).to.equal(DiagnosticSeverity.Error);
      expect(mapSeverity('WARNING')).to.equal(DiagnosticSeverity.Warning);
      expect(mapSeverity('INFORMATION')).to.equal(DiagnosticSeverity.Information);
    });
    test('unknown defaults to Error', () => {
      expect(mapSeverity(7 as never)).to.equal(DiagnosticSeverity.Error);
      expect(mapSeverity('weird' as never)).to.equal(DiagnosticSeverity.Error);
    });
  });

  let sendRequestStub: sinon.SinonStub;
  let showInfoStub: sinon.SinonStub;
  let showWarningStub: sinon.SinonStub;
  let showErrorStub: sinon.SinonStub;
  let tmpDir: string;

  setup(() => {
    sendRequestStub = sinon.stub(cqlClient, 'sendRequest');
    showInfoStub = sinon.stub(window, 'showInformationMessage').resolves();
    showWarningStub = sinon.stub(window, 'showWarningMessage').resolves();
    showErrorStub = sinon.stub(window, 'showErrorMessage').resolves();
    testCaseDiagnosticCollection.clear();
    testCaseValidationStore.clear();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cql-val-test-'));
  });

  teardown(() => {
    sinon.restore();
    testCaseDiagnosticCollection.clear();
    testCaseValidationStore.clear();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('validateTestCase sends VALIDATE_TEST_CASE command to language server', async () => {
    const mockResponse: ValidateTestCaseResponse = {
      targetPath: '/path/to/test',
      testCaseCount: 1,
      resourceCount: 2,
      errorCount: 0,
      warningCount: 0,
      testCases: [
        {
          testCasePath: '/path/to/test/patient-1',
          testCaseName: 'patient-1',
          patientId: 'patient-1',
          resourceCount: 2,
          errorCount: 0,
          warningCount: 0,
          issues: [],
        },
      ],
    };
    sendRequestStub.resolves(mockResponse);

    const result = await validateTestCase('/path/to/test');
    expect(sendRequestStub.calledOnce).to.be.true;
    expect(sendRequestStub.firstCall.args[0]).to.equal(Commands.VALIDATE_TEST_CASE);
    expect(sendRequestStub.firstCall.args[1][0].path).to.equal('/path/to/test');
    expect(result).to.deep.equal(mockResponse);
  });

  test('runValidationAndReport sets diagnostics and shows warning when errors exist', async () => {
    const testFile = path.join(tmpDir, 'Encounter-1.json');
    fs.writeFileSync(testFile, '{}', 'utf-8');

    const mockResponse: ValidateTestCaseResponse = {
      targetPath: tmpDir,
      testCaseCount: 1,
      resourceCount: 1,
      errorCount: 1,
      warningCount: 1,
      testCases: [
        {
          testCasePath: tmpDir,
          testCaseName: 'test',
          patientId: 'pat-1',
          resourceCount: 1,
          errorCount: 1,
          warningCount: 1,
          issues: [
            {
              severity: 'ERROR',
              code: 'ERR_DANGLING_REFERENCE',
              message: 'Dangling reference: Encounter/missing',
              filePath: testFile,
              line: 5,
            },
            {
              severity: 'WARNING',
              code: 'WARN_MISSING_REQUIRED_FIELD',
              message: 'Condition is missing clinicalStatus',
              filePath: testFile,
              line: 1,
            },
          ],
        },
      ],
    };
    sendRequestStub.resolves(mockResponse);

    const uri = Uri.file(tmpDir);
    await runValidationAndReport(uri);

    const diags = testCaseDiagnosticCollection.get(Uri.file(testFile));
    expect(diags).to.be.an('array').with.lengthOf(2);
    expect(diags![0].message).to.equal('Dangling reference: Encounter/missing');
    expect(diags![0].severity).to.equal(DiagnosticSeverity.Error);
    expect(diags![0].range.start.line).to.equal(4); // 0-indexed

    expect(diags![1].severity).to.equal(DiagnosticSeverity.Warning);
    expect(showWarningStub.calledOnce).to.be.true;
  });

  test('runValidationAndReport shows information message on clean pass', async () => {
    const mockResponse: ValidateTestCaseResponse = {
      targetPath: '/path/to/clean',
      testCaseCount: 1,
      resourceCount: 3,
      errorCount: 0,
      warningCount: 0,
      testCases: [
        {
          testCasePath: '/path/to/clean',
          testCaseName: 'clean',
          patientId: 'pat-1',
          resourceCount: 3,
          errorCount: 0,
          warningCount: 0,
          issues: [],
        },
      ],
    };
    sendRequestStub.resolves(mockResponse);

    const uri = Uri.file('/path/to/clean');
    await runValidationAndReport(uri);

    expect(showInfoStub.calledOnce).to.be.true;
    expect(showInfoStub.firstCall.args[0]).to.include(
      'Validation passed: 1 test case(s) and 3 resource(s) valid.',
    );
  });

  test('resolveIssueTarget maps folder issue to Patient*.json, fallback first json, or undefined', () => {
    const folderWithPatient = path.join(tmpDir, 'case-with-patient');
    fs.mkdirSync(folderWithPatient);
    const patFile = path.join(folderWithPatient, 'Patient-1.json');
    fs.writeFileSync(patFile, '{}');
    fs.writeFileSync(path.join(folderWithPatient, 'Encounter.json'), '{}');

    const issue1: ValidationIssue = {
      severity: 'ERROR',
      code: 'ERR_NO_PATIENT',
      message: 'No patient resource found',
      filePath: folderWithPatient,
    };
    const target1 = resolveIssueTarget(issue1);
    expect(target1?.fileUri.fsPath).to.equal(Uri.file(patFile).fsPath);
    expect(target1?.line).to.equal(0);

    const folderWithOnlyEnc = path.join(tmpDir, 'case-only-enc');
    fs.mkdirSync(folderWithOnlyEnc);
    const encFile = path.join(folderWithOnlyEnc, 'Encounter.json');
    fs.writeFileSync(encFile, '{}');

    const issue2: ValidationIssue = {
      severity: 'WARNING',
      code: 'WARN_MADIE_MANIFEST_SYNC',
      message: 'Manifest out of sync',
      filePath: folderWithOnlyEnc,
    };
    const target2 = resolveIssueTarget(issue2);
    expect(target2?.fileUri.fsPath).to.equal(Uri.file(encFile).fsPath);
    expect(target2?.line).to.equal(0);

    const emptyFolder = path.join(tmpDir, 'case-empty');
    fs.mkdirSync(emptyFolder);
    const issue3: ValidationIssue = {
      severity: 'ERROR',
      code: 'ERR_PATH_NOT_FOUND',
      message: 'Empty folder',
      filePath: emptyFolder,
    };
    const target3 = resolveIssueTarget(issue3);
    expect(target3).to.be.undefined;

    const issue4: ValidationIssue = {
      severity: 'ERROR',
      code: 'ERR_PATH_NOT_FOUND',
      message: 'Nonexistent',
      filePath: path.join(tmpDir, 'nonexistent'),
    };
    const target4 = resolveIssueTarget(issue4);
    expect(target4).to.be.undefined;
  });

  test('scoped clear: validate A, then validate B; A diagnostics survive, re-validating A replaces them', async () => {
    const dirA = path.join(tmpDir, 'suiteA');
    const dirB = path.join(tmpDir, 'suiteB');
    fs.mkdirSync(dirA);
    fs.mkdirSync(dirB);
    const fileA = path.join(dirA, 'Patient-A.json');
    const fileB = path.join(dirB, 'Patient-B.json');
    fs.writeFileSync(fileA, '{}');
    fs.writeFileSync(fileB, '{}');

    sendRequestStub.onFirstCall().resolves({
      targetPath: dirA,
      testCaseCount: 1,
      resourceCount: 1,
      errorCount: 1,
      warningCount: 0,
      testCases: [
        {
          testCasePath: dirA,
          testCaseName: 'tcA',
          resourceCount: 1,
          errorCount: 1,
          warningCount: 0,
          issues: [
            { severity: 'ERROR', code: 'ERR1', message: 'Err A1', filePath: fileA, line: 1 },
          ],
        },
      ],
    });

    await runValidationAndReport(Uri.file(dirA), { silent: true });
    expect(testCaseDiagnosticCollection.get(Uri.file(fileA))).to.have.lengthOf(1);

    sendRequestStub.onSecondCall().resolves({
      targetPath: dirB,
      testCaseCount: 1,
      resourceCount: 1,
      errorCount: 1,
      warningCount: 0,
      testCases: [
        {
          testCasePath: dirB,
          testCaseName: 'tcB',
          resourceCount: 1,
          errorCount: 1,
          warningCount: 0,
          issues: [{ severity: 'ERROR', code: 'ERR2', message: 'Err B', filePath: fileB, line: 1 }],
        },
      ],
    });

    await runValidationAndReport(Uri.file(dirB), { silent: true });
    expect(testCaseDiagnosticCollection.get(Uri.file(fileA))).to.have.lengthOf(1);
    expect(testCaseDiagnosticCollection.get(Uri.file(fileB))).to.have.lengthOf(1);

    sendRequestStub.onThirdCall().resolves({
      targetPath: dirA,
      testCaseCount: 1,
      resourceCount: 1,
      errorCount: 0,
      warningCount: 0,
      testCases: [
        {
          testCasePath: dirA,
          testCaseName: 'tcA',
          resourceCount: 1,
          errorCount: 0,
          warningCount: 0,
          issues: [],
        },
      ],
    });

    await runValidationAndReport(Uri.file(dirA), { silent: true });
    expect(testCaseDiagnosticCollection.get(Uri.file(fileA))).to.have.lengthOf(0);
    expect(testCaseDiagnosticCollection.get(Uri.file(fileB))).to.have.lengthOf(1);
  });

  test('mergeResponses sums counts and filters out excluded test cases', () => {
    const resp1: ValidateTestCaseResponse = {
      targetPath: '/path/1',
      testCaseCount: 2,
      resourceCount: 4,
      errorCount: 2,
      warningCount: 1,
      testCases: [
        {
          testCasePath: '/path/1/tc1',
          testCaseName: 'tc1',
          resourceCount: 2,
          errorCount: 2,
          warningCount: 0,
          issues: [],
        },
        {
          testCasePath: '/path/1/tc2',
          testCaseName: 'tc2',
          resourceCount: 2,
          errorCount: 0,
          warningCount: 1,
          issues: [],
        },
      ],
    };
    const resp2: ValidateTestCaseResponse = {
      targetPath: '/path/2',
      testCaseCount: 1,
      resourceCount: 3,
      errorCount: 1,
      warningCount: 0,
      testCases: [
        {
          testCasePath: '/path/2/tc3',
          testCaseName: 'tc3',
          resourceCount: 3,
          errorCount: 1,
          warningCount: 0,
          issues: [],
        },
      ],
    };

    const excluded = new Map<string, string>([['tc1', 'Exclude reason']]);
    const merged = mergeResponses([resp1, resp2], excluded);

    expect(merged.testCaseCount).to.equal(2);
    expect(merged.testCases.map(t => t.testCaseName)).to.deep.equal(['tc2', 'tc3']);
    expect(merged.resourceCount).to.equal(5);
    expect(merged.errorCount).to.equal(1);
    expect(merged.warningCount).to.equal(1);
  });

  test('preExecutionCheck handles off, warn, and block modes across batch and interactive', async () => {
    const dummyCases = [{ name: 'tc1', path: Uri.file(tmpDir) }];

    const okOff = await preExecutionCheck(dummyCases, 'off', false);
    expect(okOff).to.be.true;
    expect(sendRequestStub.called).to.be.false;

    sendRequestStub.resolves({
      targetPath: tmpDir,
      testCaseCount: 1,
      resourceCount: 1,
      errorCount: 1,
      warningCount: 0,
      testCases: [
        {
          testCasePath: tmpDir,
          testCaseName: 'tc1',
          resourceCount: 1,
          errorCount: 1,
          warningCount: 0,
          issues: [
            {
              severity: 'ERROR',
              code: 'ERR',
              message: 'Test error',
              filePath: path.join(tmpDir, 'P.json'),
            },
          ],
        },
      ],
    });

    const okWarnBatch = await preExecutionCheck(dummyCases, 'warn', true);
    expect(okWarnBatch).to.be.true;

    // Dismissing the modal (VS Code's built-in Cancel) resolves undefined
    showWarningStub.resolves(undefined);
    const okWarnCancel = await preExecutionCheck(dummyCases, 'warn', false);
    expect(okWarnCancel).to.be.false;
    expect(showWarningStub.lastCall.args.slice(2)).to.deep.equal(['Run Anyway', 'View Problems']);

    showWarningStub.resolves('Run Anyway');
    const okWarnRun = await preExecutionCheck(dummyCases, 'warn', false);
    expect(okWarnRun).to.be.true;

    showWarningStub.resolves('View Problems');
    const execCmdStub = sinon.stub(commands, 'executeCommand').resolves();
    const okWarnView = await preExecutionCheck(dummyCases, 'warn', false);
    expect(okWarnView).to.be.false;
    expect(execCmdStub.calledWith('workbench.actions.view.problems')).to.be.true;
    execCmdStub.restore();

    let threw = false;
    try {
      await preExecutionCheck(dummyCases, 'block', true);
    } catch {
      threw = true;
    }
    expect(threw).to.be.true;

    const okBlockInteractive = await preExecutionCheck(dummyCases, 'block', false);
    expect(okBlockInteractive).to.be.false;
    expect(showErrorStub.called).to.be.true;
  });

  test('cross-platform path table: isUnder and normalizeTestCaseKey', () => {
    expect(
      isUnder('/ws/input/tests/measure/Lib/tc1/Patient.json', '/ws/input/tests/measure/Lib/tc1'),
    ).to.be.true;

    expect(
      isUnder('C:\\ws\\input\\tests\\Lib\\tc1\\Patient.json', 'C:\\ws\\input\\tests\\Lib\\tc1'),
    ).to.be.true;

    expect(
      isUnder('c:\\ws\\input\\tests\\lib\\tc1\\patient.json', 'C:\\ws\\input\\tests\\Lib\\tc1'),
    ).to.be.true;

    expect(isUnder('C:/ws/input/tests/Lib/tc1/Patient.json', 'C:\\ws\\input\\tests\\Lib\\tc1')).to
      .be.true;

    expect(
      isUnder('/ws/input/tests/measure/Lib/tc12/Patient.json', '/ws/input/tests/measure/Lib/tc1'),
    ).to.be.false;

    const k1 = normalizeTestCaseKey('C:\\ws\\input\\tests\\Lib\\tc1\\Patient.json');
    const k2 = normalizeTestCaseKey('C:/ws/input/tests/Lib/tc1/Patient.json');
    expect(k1).to.equal(k2);
  });

  test('on-save debounce triggers only one LS call for multiple saves in same folder', async () => {
    const clock = sinon.useFakeTimers();
    try {
      let saveHandler: ((doc: any) => Promise<void>) | undefined;
      sinon.stub(workspace, 'onDidSaveTextDocument').callsFake((cb: any) => {
        saveHandler = cb;
        return { dispose: () => {} };
      });

      const subscriptions: any[] = [];
      registerValidateOnSave({ subscriptions } as any);

      expect(saveHandler).to.not.be.undefined;

      const projectDir = path.join(tmpDir, 'proj');
      const testDir = path.join(projectDir, 'input', 'tests');
      const caseDir = path.join(testDir, 'Lib', 'tc1');
      fs.mkdirSync(caseDir, { recursive: true });

      const configPath = path.join(testDir, 'config.json');
      fs.writeFileSync(configPath, JSON.stringify({ validation: { onSave: true } }));

      sinon
        .stub(CqlSolution.getCurrent(), 'findProjectForUri')
        .returns({ igRoot: projectDir } as any);

      // Mock CqlSolution and getCqlPaths
      const doc1 = {
        fileName: path.join(caseDir, 'Encounter.json'),
        uri: Uri.file(path.join(caseDir, 'Encounter.json')),
      };
      const doc2 = {
        fileName: path.join(caseDir, 'Condition.json'),
        uri: Uri.file(path.join(caseDir, 'Condition.json')),
      };
      const doc3 = {
        fileName: path.join(caseDir, 'Patient.json'),
        uri: Uri.file(path.join(caseDir, 'Patient.json')),
      };

      sendRequestStub.resolves({
        targetPath: caseDir,
        testCaseCount: 1,
        resourceCount: 3,
        errorCount: 0,
        warningCount: 0,
        testCases: [],
      });

      // Fire save handler 3 times in quick succession
      void saveHandler!(doc1);
      clock.tick(100);
      void saveHandler!(doc2);
      clock.tick(100);
      void saveHandler!(doc3);

      expect(sendRequestStub.called).to.be.false;

      // Advance clock past 500ms debounce
      await clock.tickAsync(600);

      expect(sendRequestStub.calledOnce).to.be.true;
    } finally {
      clock.restore();
    }
  });

  /**
   * isExcludedFromSaveValidation(testDir, file) only looks at segments below the tests dir:
   *
   * | Platform     | testDir                      | file                                        | excluded |
   * | ------------ | ---------------------------- | ------------------------------------------- | -------- |
   * | POSIX        | /shared/results/p/tests      | /shared/results/p/tests/Lib/tc1/P.json      | false    |
   * | POSIX        | /ws/tests                    | /ws/tests/Lib/shared/P.json                 | true     |
   * | POSIX        | /ws/tests                    | /ws/tests/results/out.json                  | true     |
   * | POSIX        | /ws/tests                    | /ws/other/P.json                            | true     |
   * | Windows `\`  | C:\shared\p\tests              | C:\shared\p\tests\Lib\tc1\P.json               | false    |
   * | Windows `\`  | C:\ws\tests                   | c:\ws\tests\Lib\shared\P.json                 | true     |
   * | Windows `/`  | C:/results/p/tests           | C:/results/p/tests/Lib/tc1/P.json           | false    |
   * | Windows `/`  | C:/ws/tests                  | C:/ws/tests/results/out.json                | true     |
   */
  test('isExcludedFromSaveValidation checks only segments below the tests dir (POSIX, C:\\, C:/)', () => {
    const table: [string, string, boolean][] = [
      ['/shared/results/p/tests', '/shared/results/p/tests/Lib/tc1/P.json', false],
      ['/ws/tests', '/ws/tests/Lib/shared/P.json', true],
      ['/ws/tests', '/ws/tests/results/out.json', true],
      ['/ws/tests', '/ws/other/P.json', true],
      ['/ws/tests/', '/ws/tests/Lib/tc1/P.json', false],
      ['C:\\shared\\p\\tests', 'C:\\shared\\p\\tests\\Lib\\tc1\\P.json', false],
      ['C:\\ws\\tests', 'c:\\ws\\tests\\Lib\\shared\\P.json', true],
      ['C:/results/p/tests', 'C:/results/p/tests/Lib/tc1/P.json', false],
      ['C:/ws/tests', 'C:/ws/tests/results/out.json', true],
    ];
    for (const [testDir, file, expected] of table) {
      expect(isExcludedFromSaveValidation(testDir, file), `${testDir} | ${file}`).to.equal(
        expected,
      );
    }
  });

  test('on-save validates projects whose path contains shared/results, but skips those folders under tests', async () => {
    const clock = sinon.useFakeTimers();
    try {
      let saveHandler: ((doc: any) => Promise<void>) | undefined;
      sinon.stub(workspace, 'onDidSaveTextDocument').callsFake((cb: any) => {
        saveHandler = cb;
        return { dispose: () => {} };
      });
      registerValidateOnSave({ subscriptions: [] } as any);

      // The project itself lives under .../shared/results/ (outside the tests dir)
      const projectDir = path.join(tmpDir, 'shared', 'results', 'proj');
      const testDir = path.join(projectDir, 'input', 'tests');
      const caseDir = path.join(testDir, 'Lib', 'tc1');
      const sharedDir = path.join(testDir, 'Lib', 'shared');
      const resultsDir = path.join(testDir, 'results');
      for (const d of [caseDir, sharedDir, resultsDir]) {
        fs.mkdirSync(d, { recursive: true });
      }
      fs.writeFileSync(
        path.join(testDir, 'config.json'),
        JSON.stringify({ validation: { onSave: true } }),
      );
      sinon
        .stub(CqlSolution.getCurrent(), 'findProjectForUri')
        .returns({ igRoot: projectDir } as any);
      sendRequestStub.resolves(makeResponse(caseDir, []));

      const doc = (p: string) => ({ fileName: p, uri: Uri.file(p) });

      void saveHandler!(doc(path.join(sharedDir, 'Practitioner.json')));
      void saveHandler!(doc(path.join(resultsDir, 'out.json')));
      await clock.tickAsync(600);
      expect(sendRequestStub.called).to.be.false;

      void saveHandler!(doc(path.join(caseDir, 'Patient.json')));
      await clock.tickAsync(600);
      expect(sendRequestStub.calledOnce).to.be.true;
      expect(sendRequestStub.firstCall.args[1][0].path).to.equal(Uri.file(caseDir).fsPath);
    } finally {
      clock.restore();
    }
  });

  suite('preExecutionCheck when validation cannot run', () => {
    let dummyCases: { name: string; path: Uri }[];

    setup(() => {
      dummyCases = [{ name: 'tc1', path: Uri.file(tmpDir) }];
      sendRequestStub.rejects(new Error('LS unavailable'));
    });

    test('off makes no LS call', async () => {
      expect(await preExecutionCheck(dummyCases, 'off', false)).to.be.true;
      expect(sendRequestStub.called).to.be.false;
    });

    test('block + batch throws', async () => {
      let message = '';
      try {
        await preExecutionCheck(dummyCases, 'block', true);
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).to.equal('Execution blocked: validation could not run: LS unavailable');
    });

    test('block + interactive returns false unless Run Anyway is chosen', async () => {
      const execCmdStub = sinon.stub(commands, 'executeCommand').resolves();

      showErrorStub.resolves(undefined);
      expect(await preExecutionCheck(dummyCases, 'block', false)).to.be.false;
      expect(showErrorStub.lastCall.args).to.deep.equal([
        'Validation could not run: LS unavailable. Execution blocked.',
        'Run Anyway',
        'View Logs',
      ]);

      showErrorStub.resolves('View Logs');
      expect(await preExecutionCheck(dummyCases, 'block', false)).to.be.false;
      expect(execCmdStub.calledWith(Commands.OPEN_LOGS)).to.be.true;

      showErrorStub.resolves('Run Anyway');
      expect(await preExecutionCheck(dummyCases, 'block', false)).to.be.true;
    });

    test('warn returns true, with a non-modal warning only when interactive', async () => {
      expect(await preExecutionCheck(dummyCases, 'warn', true)).to.be.true;
      expect(showWarningStub.called).to.be.false;

      expect(await preExecutionCheck(dummyCases, 'warn', false)).to.be.true;
      expect(showWarningStub.calledOnce).to.be.true;
      expect(showWarningStub.firstCall.args).to.have.lengthOf(1);
    });
  });

  test('deleting a folder clears diagnostics and store entries under it', () => {
    const caseFolder = path.join(tmpDir, 'deleted-case');
    fs.mkdirSync(caseFolder);
    const patFile = path.join(caseFolder, 'Patient.json');
    fs.writeFileSync(patFile, '{}');

    testCaseValidationStore.set(caseFolder, { errorCount: 1, warningCount: 0 });
    testCaseDiagnosticCollection.set(Uri.file(patFile), [
      new Diagnostic(
        new Range(new Position(0, 0), new Position(0, 10)),
        'err',
        DiagnosticSeverity.Error,
      ),
    ]);

    expect(testCaseValidationStore.get(caseFolder)).to.not.be.undefined;
    expect(testCaseDiagnosticCollection.get(Uri.file(patFile))).to.have.lengthOf(1);

    // Simulate delete event handler logic
    const deletedPath = caseFolder;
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

    expect(testCaseValidationStore.get(caseFolder)).to.be.undefined;
    expect(testCaseDiagnosticCollection.get(Uri.file(patFile))).to.have.lengthOf(0);
  });
  function makeCase(
    casePath: string,
    errorCount: number,
    issues: ValidationIssue[] = [],
  ): ValidateTestCaseResponse['testCases'][number] {
    return {
      testCasePath: casePath,
      testCaseName: path.basename(casePath),
      resourceCount: 1,
      errorCount,
      warningCount: 0,
      issues,
    };
  }

  function makeResponse(
    targetPath: string,
    testCases: ValidateTestCaseResponse['testCases'],
  ): ValidateTestCaseResponse {
    return {
      targetPath,
      testCaseCount: testCases.length,
      resourceCount: testCases.length,
      errorCount: testCases.reduce((n, tc) => n + tc.errorCount, 0),
      warningCount: 0,
      testCases,
    };
  }

  suite('resolveValidationTarget', () => {
    test('folder is returned unchanged', () => {
      const uri = Uri.file(tmpDir);
      expect(resolveValidationTarget(uri).fsPath).to.equal(uri.fsPath);
    });

    test('non-Bundle resource JSON resolves to its test case folder', () => {
      const file = path.join(tmpDir, 'Encounter-1.json');
      fs.writeFileSync(file, JSON.stringify({ resourceType: 'Encounter', id: '1' }));
      expect(resolveValidationTarget(Uri.file(file)).fsPath).to.equal(Uri.file(tmpDir).fsPath);
    });

    test('Bundle JSON is returned unchanged', () => {
      const file = path.join(tmpDir, 'tc-bundle.json');
      fs.writeFileSync(file, JSON.stringify({ resourceType: 'Bundle', entry: [] }));
      expect(resolveValidationTarget(Uri.file(file)).fsPath).to.equal(Uri.file(file).fsPath);
    });

    test('invalid JSON resolves to its folder', () => {
      const file = path.join(tmpDir, 'Broken.json');
      fs.writeFileSync(file, '{ not json');
      expect(resolveValidationTarget(Uri.file(file)).fsPath).to.equal(Uri.file(tmpDir).fsPath);
    });

    test('non-existent path is returned unchanged so the LS reports it', () => {
      const missing = Uri.file(path.join(tmpDir, 'missing', 'Encounter.json'));
      expect(resolveValidationTarget(missing).fsPath).to.equal(missing.fsPath);
    });
  });

  test('runValidationAndReport on a resource JSON sends its folder to the LS', async () => {
    const file = path.join(tmpDir, 'Encounter-1.json');
    fs.writeFileSync(file, JSON.stringify({ resourceType: 'Encounter', id: '1' }));
    sendRequestStub.resolves(makeResponse(tmpDir, [makeCase(tmpDir, 0)]));

    await runValidationAndReport(Uri.file(file), { silent: true });

    expect(sendRequestStub.calledOnce).to.be.true;
    expect(sendRequestStub.firstCall.args[1][0].path).to.equal(Uri.file(tmpDir).fsPath);
    expect(testCaseValidationStore.get(tmpDir)).to.not.be.undefined;
  });

  test('runValidationAndReport dedupes JSON files from the same folder into one LS call', async () => {
    const a = path.join(tmpDir, 'Encounter-1.json');
    const b = path.join(tmpDir, 'Condition-1.json');
    fs.writeFileSync(a, JSON.stringify({ resourceType: 'Encounter' }));
    fs.writeFileSync(b, JSON.stringify({ resourceType: 'Condition' }));
    sendRequestStub.resolves(makeResponse(tmpDir, [makeCase(tmpDir, 0)]));

    await runValidationAndReport([Uri.file(a), Uri.file(b)], { silent: true });

    expect(sendRequestStub.calledOnce).to.be.true;
  });

  test('runValidationAndReport does not send extension-only options to the LS', async () => {
    sendRequestStub.resolves(makeResponse(tmpDir, [makeCase(tmpDir, 0)]));

    await runValidationAndReport(Uri.file(tmpDir), {
      silent: true,
      includeOnly: [Uri.file(tmpDir)],
      checkReferences: false,
    });

    const sentOptions = sendRequestStub.firstCall.args[1][0].options;
    expect(sentOptions).to.deep.equal({ checkReferences: false });
  });

  test('preExecutionCheck sends each selected case folder (not the parent) and ignores unselected test cases', async () => {
    const suiteDir = path.join(tmpDir, 'LibA');
    const [tc1, tc2, tc3, tc4] = ['tc1', 'tc2', 'tc3', 'tc4'].map(n => {
      const dir = path.join(suiteDir, n);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'Patient.json'), JSON.stringify({ resourceType: 'Patient' }));
      return dir;
    });
    const tc4File = path.join(tc4, 'Patient.json');

    sendRequestStub.callsFake(async (_cmd: string, args: any[]) => {
      const p: string = args[0].path;
      if (p === Uri.file(tc4).fsPath) {
        return makeResponse(p, [
          makeCase(tc4, 2, [
            { severity: 'ERROR', code: 'ERR_NO_PATIENT', message: 'x', filePath: tc4File, line: 1 },
          ]),
        ]);
      }
      return makeResponse(p, [makeCase(p, 0)]);
    });

    const ok = await preExecutionCheck(
      [tc1, tc2, tc3].map(p => ({ name: path.basename(p), path: Uri.file(p) })),
      'block',
      false,
    );

    expect(ok).to.be.true;
    expect(sendRequestStub.callCount).to.equal(3);
    expect(sendRequestStub.getCalls().map(c => c.args[1][0].path)).to.deep.equal(
      [tc1, tc2, tc3].map(p => Uri.file(p).fsPath),
    );
    expect(testCaseValidationStore.get(tc1)).to.not.be.undefined;
    expect(testCaseValidationStore.get(tc4)).to.be.undefined;
    expect(testCaseDiagnosticCollection.get(Uri.file(tc4File)) ?? []).to.have.lengthOf(0);
  });

  suite('suite folder workaround (cql-language-server#175)', () => {
    function writeJson(file: string, body: object): void {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(body));
    }

    /** A suite with a Group plus the named case folders, each holding a Patient. */
    function makeSuite(root: string, cases: string[]): string[] {
      const suiteDir = path.join(root, 'Suite');
      writeJson(path.join(suiteDir, 'Group-Suite.json'), { resourceType: 'Group' });
      return cases.map(n => {
        const dir = path.join(suiteDir, n);
        writeJson(path.join(dir, `Patient-${n}.json`), { resourceType: 'Patient', id: n });
        return dir;
      });
    }

    const sentPaths = () => sendRequestStub.getCalls().map(c => c.args[1][0].path as string);

    /**
     * expandSuiteTarget is filesystem based, so only host-native paths can be exercised. It builds
     * paths solely with path.join / Uri.file (no string concatenation with '/'), so the expected
     * behaviour per path format is the same:
     *
     * | Input suite path     | Case subfolder returned                      |
     * | -------------------- | -------------------------------------------- |
     * | /path/suite          | Uri.file('/path/suite/<case>')               |
     * | C:\path\suite        | Uri.file('C:\path\suite\<case>')             |
     * | C:/path\suite        | Uri.file('C:/path\suite/<case>' via join)    |
     */
    suite('expandSuiteTarget', () => {
      test('suite with a Group and case subfolders returns the sorted case folders', () => {
        const [, b] = makeSuite(tmpDir, ['bbb', 'aaa']);
        const result = expandSuiteTarget(Uri.file(path.dirname(b)));
        expect(result.map(u => u.fsPath)).to.deep.equal(
          ['aaa', 'bbb'].map(n => Uri.file(path.join(tmpDir, 'Suite', n)).fsPath),
        );
      });

      test('results, shared, reserved and dot-prefixed subfolders are skipped', () => {
        const [only] = makeSuite(tmpDir, ['case1']);
        const suiteDir = path.dirname(only);
        for (const n of ['results', 'shared', '__MACOSX', '.git', '.cql-debug', '.hidden']) {
          writeJson(path.join(suiteDir, n, 'x.json'), { resourceType: 'Patient' });
        }
        expect(expandSuiteTarget(Uri.file(suiteDir)).map(u => u.fsPath)).to.deep.equal([
          Uri.file(only).fsPath,
        ]);
      });

      test('subfolders without JSON are not case folders', () => {
        const [only] = makeSuite(tmpDir, ['case1']);
        const suiteDir = path.dirname(only);
        fs.mkdirSync(path.join(suiteDir, 'empty'));
        writeJson(path.join(suiteDir, 'notes', 'a.txt'), {});
        expect(expandSuiteTarget(Uri.file(suiteDir)).map(u => u.fsPath)).to.deep.equal([
          Uri.file(only).fsPath,
        ]);
      });

      test('a case folder with a Patient and a nested JSON subfolder returns itself', () => {
        const caseDir = path.join(tmpDir, 'case');
        writeJson(path.join(caseDir, 'Patient.json'), { resourceType: 'Patient' });
        writeJson(path.join(caseDir, 'nested', 'Obs.json'), { resourceType: 'Observation' });
        expect(expandSuiteTarget(Uri.file(caseDir)).map(u => u.fsPath)).to.deep.equal([
          Uri.file(caseDir).fsPath,
        ]);
      });

      test('a case folder whose Patient is inside a Bundle returns itself', () => {
        const caseDir = path.join(tmpDir, 'case');
        writeJson(path.join(caseDir, 'bundle.json'), {
          resourceType: 'Bundle',
          entry: [{ resource: { resourceType: 'Patient' } }],
        });
        writeJson(path.join(caseDir, 'sub', 'x.json'), {});
        fs.writeFileSync(path.join(caseDir, 'broken.json'), '{ not json');
        expect(expandSuiteTarget(Uri.file(caseDir)).map(u => u.fsPath)).to.deep.equal([
          Uri.file(caseDir).fsPath,
        ]);
      });

      test('a measure folder with 2 suites returns all 4 case folders, sorted', () => {
        const measure = path.join(tmpDir, 'measure');
        const all = ['SuiteB', 'SuiteA'].flatMap(n =>
          makeSuite(path.join(measure, n), ['c2', 'c1']),
        );
        expect(all).to.have.lengthOf(4);
        const expected = ['SuiteA', 'SuiteB'].flatMap(n =>
          ['c1', 'c2'].map(c => Uri.file(path.join(measure, n, 'Suite', c)).fsPath),
        );
        expect(expandSuiteTarget(Uri.file(measure)).map(u => u.fsPath)).to.deep.equal(expected);
      });

      test('a folder with no Patient and no subfolders returns itself', () => {
        const caseDir = path.join(tmpDir, 'broken');
        writeJson(path.join(caseDir, 'Observation.json'), { resourceType: 'Observation' });
        expect(expandSuiteTarget(Uri.file(caseDir)).map(u => u.fsPath)).to.deep.equal([
          Uri.file(caseDir).fsPath,
        ]);
      });

      test('a suite case folder missing its Patient is still returned', () => {
        const [c1] = makeSuite(tmpDir, ['c1']);
        const c2 = path.join(path.dirname(c1), 'c2');
        writeJson(path.join(c2, 'Observation.json'), { resourceType: 'Observation' });
        expect(expandSuiteTarget(Uri.file(path.dirname(c1))).map(u => u.fsPath)).to.deep.equal(
          [c1, c2].map(p => Uri.file(p).fsPath),
        );
      });

      test('does not descend more than 5 levels below the target', () => {
        const deep = path.join(tmpDir, 'a', 'b', 'c', 'd', 'e', 'f');
        writeJson(path.join(deep, 'Patient.json'), { resourceType: 'Patient' });
        const top = Uri.file(path.join(tmpDir, 'a'));
        // case folder sits 5 levels below 'a': reachable
        expect(expandSuiteTarget(top).map(u => u.fsPath)).to.deep.equal([Uri.file(deep).fsPath]);
        // one level deeper is out of reach, so nothing is produced and the target is returned
        const deeper = Uri.file(path.join(tmpDir, 'z'));
        writeJson(path.join(tmpDir, 'z', 'b', 'c', 'd', 'e', 'f', 'g', 'Patient.json'), {
          resourceType: 'Patient',
        });
        expect(expandSuiteTarget(deeper).map(u => u.fsPath)).to.deep.equal([deeper.fsPath]);
      });

      test('a file, an empty dir and a non-existent path return themselves', () => {
        const file = path.join(tmpDir, 'Group.json');
        writeJson(file, { resourceType: 'Group' });
        const empty = path.join(tmpDir, 'empty');
        fs.mkdirSync(empty);
        const missing = path.join(tmpDir, 'missing');
        for (const p of [file, empty, missing]) {
          expect(
            expandSuiteTarget(Uri.file(p)).map(u => u.fsPath),
            p,
          ).to.deep.equal([Uri.file(p).fsPath]);
        }
      });
    });

    test('runValidationAndReport on a suite folder makes one LS call per case folder', async () => {
      const cases = makeSuite(tmpDir, ['c1', 'c2']);
      const suiteDir = path.dirname(cases[0]);
      sendRequestStub.callsFake(async (_c: string, args: any[]) =>
        makeResponse(args[0].path, [makeCase(args[0].path, 0)]),
      );

      const merged = await runValidationAndReport(Uri.file(suiteDir), { silent: true });

      expect(sentPaths()).to.deep.equal(cases.map(c => Uri.file(c).fsPath));
      expect(sentPaths()).to.not.include(Uri.file(suiteDir).fsPath);
      expect(merged?.testCaseCount).to.equal(2);
    });

    test('runValidationAndReport on the suite-level Group file validates per case and clears its stale diagnostics', async () => {
      const cases = makeSuite(tmpDir, ['c1', 'c2']);
      const suiteDir = path.dirname(cases[0]);
      const groupFile = path.join(suiteDir, 'Group-Suite.json');
      testCaseDiagnosticCollection.set(Uri.file(groupFile), [
        new Diagnostic(new Range(0, 0, 0, 1), 'stale ERR_NO_PATIENT', DiagnosticSeverity.Error),
      ]);
      sendRequestStub.callsFake(async (_c: string, args: any[]) =>
        makeResponse(args[0].path, [makeCase(args[0].path, 0)]),
      );

      await runValidationAndReport(Uri.file(groupFile), { silent: true });

      expect(sentPaths()).to.deep.equal(cases.map(c => Uri.file(c).fsPath));
      expect(testCaseDiagnosticCollection.get(Uri.file(groupFile)) ?? []).to.have.lengthOf(0);
    });

    test('preExecutionCheck with 2 selected cases in one suite sends exactly those folders and blocks on an error', async () => {
      const cases = makeSuite(tmpDir, ['c1', 'c2', 'c3']);
      const [c1, c2] = cases;
      const c2File = path.join(c2, 'Patient-c2.json');
      sendRequestStub.callsFake(async (_c: string, args: any[]) => {
        const p: string = args[0].path;
        if (p === Uri.file(c2).fsPath) {
          return makeResponse(p, [
            makeCase(c2, 1, [
              { severity: 'ERROR', code: 'ERR_X', message: 'bad', filePath: c2File, line: 1 },
            ]),
          ]);
        }
        return makeResponse(p, [makeCase(p, 0)]);
      });

      const ok = await preExecutionCheck(
        [c1, c2].map(p => ({ name: path.basename(p), path: Uri.file(p) })),
        'block',
        false,
      );

      expect(ok).to.be.false;
      expect(sentPaths()).to.deep.equal([c1, c2].map(p => Uri.file(p).fsPath));
      expect(showErrorStub.calledOnce).to.be.true;
    });

    test('on-save of a Group file with onSave off makes no LS call', async () => {
      const clock = sinon.useFakeTimers();
      try {
        let saveHandler: ((doc: any) => Promise<void>) | undefined;
        sinon.stub(workspace, 'onDidSaveTextDocument').callsFake((cb: any) => {
          saveHandler = cb;
          return { dispose: () => {} };
        });
        registerValidateOnSave({ subscriptions: [] } as any);
        const projectDir = path.join(tmpDir, 'proj');
        const cases = makeSuite(path.join(projectDir, 'input', 'tests', 'measure'), ['c1']);
        const suiteDir = path.dirname(cases[0]);
        writeJson(path.join(projectDir, 'input', 'tests', 'config.json'), {
          validation: { onSave: false },
        });
        sinon
          .stub(CqlSolution.getCurrent(), 'findProjectForUri')
          .returns({ igRoot: projectDir } as any);
        const file = path.join(suiteDir, 'Group-Suite.json');
        void saveHandler!({ fileName: file, uri: Uri.file(file) });
        await clock.tickAsync(600);
        expect(sendRequestStub.called).to.be.false;
      } finally {
        clock.restore();
      }
    });

    test('on-save of a suite-level Group file makes no LS call, a case file still does', async () => {
      const clock = sinon.useFakeTimers();
      try {
        let saveHandler: ((doc: any) => Promise<void>) | undefined;
        sinon.stub(workspace, 'onDidSaveTextDocument').callsFake((cb: any) => {
          saveHandler = cb;
          return { dispose: () => {} };
        });
        registerValidateOnSave({ subscriptions: [] } as any);

        const projectDir = path.join(tmpDir, 'proj');
        const testDir = path.join(projectDir, 'input', 'tests', 'measure');
        const cases = makeSuite(testDir, ['c1', 'c2']);
        const suiteDir = path.dirname(cases[0]);
        writeJson(path.join(projectDir, 'input', 'tests', 'config.json'), {
          validation: { onSave: true },
        });
        sinon
          .stub(CqlSolution.getCurrent(), 'findProjectForUri')
          .returns({ igRoot: projectDir } as any);
        sendRequestStub.callsFake(async (_c: string, args: any[]) =>
          makeResponse(args[0].path, [makeCase(args[0].path, 0)]),
        );
        const doc = (p: string) => ({ fileName: p, uri: Uri.file(p) });

        void saveHandler!(doc(path.join(suiteDir, 'Group-Suite.json')));
        await clock.tickAsync(600);
        expect(sendRequestStub.called).to.be.false;

        void saveHandler!(doc(path.join(cases[0], 'Patient-c1.json')));
        await clock.tickAsync(600);
        expect(sentPaths()).to.deep.equal([Uri.file(cases[0]).fsPath]);
      } finally {
        clock.restore();
      }
    });
  });

  test('includeOnly leaves diagnostics of unselected test cases untouched', async () => {
    const suiteDir = path.join(tmpDir, 'LibB');
    const tc1 = path.join(suiteDir, 'tc1');
    const tc2 = path.join(suiteDir, 'tc2');
    fs.mkdirSync(tc1, { recursive: true });
    fs.mkdirSync(tc2, { recursive: true });
    const tc1File = path.join(tc1, 'Patient.json');
    const tc2File = path.join(tc2, 'Patient.json');
    fs.writeFileSync(tc1File, '{}');
    fs.writeFileSync(tc2File, '{}');

    const stale = new Diagnostic(new Range(0, 0, 0, 1), 'stale', DiagnosticSeverity.Error);
    testCaseDiagnosticCollection.set(Uri.file(tc1File), [stale]);
    testCaseDiagnosticCollection.set(Uri.file(tc2File), [stale]);

    sendRequestStub.resolves(makeResponse(suiteDir, [makeCase(tc1, 0), makeCase(tc2, 0)]));

    await runValidationAndReport(Uri.file(suiteDir), {
      silent: true,
      includeOnly: [Uri.file(tc1)],
    });

    expect(testCaseDiagnosticCollection.get(Uri.file(tc1File)) ?? []).to.have.lengthOf(0);
    expect(testCaseDiagnosticCollection.get(Uri.file(tc2File))).to.have.lengthOf(1);
  });

  test('runValidationAndReport reports "No test cases found" when nothing was discovered', async () => {
    sendRequestStub.resolves(makeResponse(tmpDir, []));

    await runValidationAndReport(Uri.file(tmpDir));

    expect(showInfoStub.calledOnce).to.be.true;
    expect(showInfoStub.firstCall.args[0]).to.include('No test cases found under');
    expect(showInfoStub.firstCall.args[0]).to.not.include('Validation passed');
  });

  test('runValidationAndReport updates the store with a single change event', async () => {
    const cases = Array.from({ length: 25 }, (_, i) => makeCase(path.join(tmpDir, `tc${i}`), 0));
    sendRequestStub.resolves(makeResponse(tmpDir, cases));
    const listener = sinon.spy();
    const sub = testCaseValidationStore.onDidChange(listener);
    try {
      await runValidationAndReport(Uri.file(tmpDir), { silent: true });
    } finally {
      sub.dispose();
    }
    expect(listener.calledOnce).to.be.true;
    expect(listener.firstCall.args[0]).to.have.lengthOf(25);
  });

  suite('profile validation', () => {
    function projectWithConfig(validation: object): { projectDir: string; caseDir: string } {
      const projectDir = path.join(tmpDir, 'proj');
      const caseDir = path.join(projectDir, 'input', 'tests', 'Lib', 'tc1');
      fs.mkdirSync(caseDir, { recursive: true });
      fs.writeFileSync(
        path.join(projectDir, 'input', 'tests', 'config.json'),
        JSON.stringify({ validation }),
      );
      sinon
        .stub(CqlSolution.getCurrent(), 'findProjectForUri')
        .returns({ igRoot: projectDir } as any);
      return { projectDir, caseDir };
    }

    test('config maps to wire options; save and pre-execution force QUICK; caller options win', async () => {
      const { caseDir } = projectWithConfig({
        profile: 'full',
        packages: ['hl7.fhir.us.qicore#6.0.0'],
        suppress: ['UNKNOWN_CODESYSTEM'],
        downgrade: ['us-core-17'],
      });
      sendRequestStub.resolves(makeResponse(caseDir, [makeCase(caseDir, 0)]));

      await runValidationAndReport(Uri.file(caseDir), { silent: true });
      expect(sendRequestStub.lastCall.args[1][0].options).to.deep.equal({
        profile: 'FULL',
        packages: ['hl7.fhir.us.qicore#6.0.0'],
        suppressMessageIds: ['UNKNOWN_CODESYSTEM'],
        downgradeMessageIds: ['us-core-17'],
      });

      await runValidationAndReport(Uri.file(caseDir), { silent: true, trigger: 'save' });
      expect(sendRequestStub.lastCall.args[1][0].options.profile).to.equal('QUICK');
      expect(sendRequestStub.lastCall.args[1][0].options).to.not.have.property('trigger');

      await runValidationAndReport(Uri.file(caseDir), { silent: true, profile: 'OFF' });
      expect(sendRequestStub.lastCall.args[1][0].options.profile).to.equal('OFF');
    });

    test('no profile in config sends no profile options', async () => {
      const { caseDir } = projectWithConfig({ onSave: true });
      sendRequestStub.resolves(makeResponse(caseDir, [makeCase(caseDir, 0)]));
      await runValidationAndReport(Uri.file(caseDir), { silent: true });
      expect(sendRequestStub.lastCall.args[1][0].options).to.deep.equal({});
    });

    test('core issues get the FHIR Validator diagnostic source; the summary counts suppressed issues', async () => {
      const { caseDir } = projectWithConfig({ profile: 'quick' });
      const file = path.join(caseDir, 'Encounter.json');
      fs.writeFileSync(file, '{}');
      sendRequestStub.resolves({
        ...makeResponse(caseDir, [
          {
            ...makeCase(caseDir, 2, [
              {
                severity: 'ERROR',
                code: 'Reference_REF_CantResolve',
                message: 'core',
                filePath: file,
                line: 2,
                source: 'core',
              },
              {
                severity: 'ERROR',
                code: 'ERR_NO_PATIENT',
                message: 'custom',
                filePath: file,
                line: 1,
                source: 'custom',
              },
            ]),
            suppressedCount: 4,
            profileStatus: 'RAN',
          },
        ]),
        profileStatus: 'RAN',
      });

      await runValidationAndReport(Uri.file(caseDir));
      const diags = testCaseDiagnosticCollection.get(Uri.file(file)) ?? [];
      const bySource = Object.fromEntries(diags.map(d => [String(d.code), d.source]));
      expect(bySource).to.deep.equal({
        Reference_REF_CantResolve: 'FHIR Validator',
        ERR_NO_PATIENT: 'CQL Test Case Validator',
      });
      expect(showWarningStub.lastCall.args[0]).to.contain(
        '4 FHIR Validator message(s) were suppressed',
      );
    });

    test('WARMING shows the information notice; FAILED shows a warning with the message', async () => {
      const { caseDir } = projectWithConfig({ profile: 'quick' });
      sendRequestStub.resolves({
        ...makeResponse(caseDir, [makeCase(caseDir, 0)]),
        profileStatus: 'WARMING',
      });
      await runValidationAndReport(Uri.file(caseDir));
      expect(showInfoStub.calledWith(WARMING_NOTICE)).to.be.true;

      sendRequestStub.resolves({
        ...makeResponse(caseDir, [makeCase(caseDir, 0)]),
        profileStatus: 'FAILED',
        profileMessage: 'Profile validation unavailable: no network',
      });
      await runValidationAndReport(Uri.file(caseDir));
      expect(showWarningStub.args.some(a => String(a[0]).includes('no network'))).to.be.true;
    });

    test('silent runs show no profile notice', async () => {
      const { caseDir } = projectWithConfig({ profile: 'quick' });
      sendRequestStub.resolves({
        ...makeResponse(caseDir, [makeCase(caseDir, 0)]),
        profileStatus: 'WARMING',
      });
      await runValidationAndReport(Uri.file(caseDir), { silent: true, trigger: 'save' });
      expect(showInfoStub.called).to.be.false;
    });

    test('block-mode pre-execution while WARMING decides from custom results and shows the notice', async () => {
      const { caseDir } = projectWithConfig({ profile: 'full' });
      sendRequestStub.resolves({
        ...makeResponse(caseDir, [makeCase(caseDir, 0)]),
        profileStatus: 'WARMING',
      });
      const ok = await preExecutionCheck(
        [{ name: 'tc1', path: Uri.file(caseDir) }],
        'block',
        false,
      );
      expect(ok).to.be.true;
      expect(showInfoStub.calledWith(WARMING_NOTICE)).to.be.true;
      expect(sendRequestStub.lastCall.args[1][0].options.profile).to.equal('QUICK');

      showInfoStub.resetHistory();
      sendRequestStub.resolves({
        ...makeResponse(caseDir, [
          makeCase(caseDir, 1, [{ severity: 'ERROR', code: 'ERR_NO_PATIENT', message: 'x' }]),
        ]),
        profileStatus: 'WARMING',
      });
      const blocked = await preExecutionCheck(
        [{ name: 'tc1', path: Uri.file(caseDir) }],
        'block',
        false,
      );
      expect(blocked).to.be.false;
      expect(showInfoStub.calledWith(WARMING_NOTICE)).to.be.true;

      // batch mode logs instead of showing the notice
      showInfoStub.resetHistory();
      sendRequestStub.resolves({
        ...makeResponse(caseDir, [makeCase(caseDir, 0)]),
        profileStatus: 'WARMING',
      });
      expect(await preExecutionCheck([{ name: 'tc1', path: Uri.file(caseDir) }], 'block', true)).to
        .be.true;
      expect(showInfoStub.called).to.be.false;
    });

    test('mergeResponses carries the profile status across responses', () => {
      const merged = mergeResponses([
        { ...makeResponse('/a', []), profileStatus: 'RAN' },
        { ...makeResponse('/b', []), profileStatus: 'WARMING', profileMessage: 'starting' },
      ]);
      expect(merged.profileStatus).to.equal('WARMING');
      expect(merged.profileMessage).to.equal('starting');
    });
  });
});
