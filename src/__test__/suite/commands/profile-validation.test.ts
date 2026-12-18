import { expect } from 'chai';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import sinon from 'sinon';
import { Uri, workspace } from 'vscode';
import * as cqlClient from '../../../cql-language-server/cqlLanguageClient';
import { Commands } from '../../../commands/commands';
import {
  DIAGNOSTIC_SOURCE_CORE,
  DIAGNOSTIC_SOURCE_CUSTOM,
  diagnosticSourceFor,
  mergeProfileStatus,
  prewarmProject,
  prewarmRequestFor,
  profileNotice,
  profileOptionsFor,
  registerProfileValidationPrewarm,
  suppressedSuffix,
  WARMING_NOTICE,
} from '../../../commands/profile-validation';
import { CqlProjectEvents } from '../../../model/cqlProject';
import { CqlSolution } from '../../../model/cqlSolution';

suite('profile validation helpers', () => {
  test('profileOptionsFor maps config to wire options', () => {
    expect(profileOptionsFor(undefined, 'explicit')).to.deep.equal({});
    expect(profileOptionsFor({ profile: 'off', packages: ['a#1'] }, 'explicit')).to.deep.equal({});
    expect(profileOptionsFor({ onSave: true }, 'explicit')).to.deep.equal({});
    expect(
      profileOptionsFor(
        {
          profile: 'full',
          suppress: ['UNKNOWN_CODESYSTEM', ' '],
          downgrade: [' us-core-17 '],
          packages: ['hl7.fhir.us.qicore#6.0.0', ''],
        },
        'explicit',
      ),
    ).to.deep.equal({
      profile: 'FULL',
      suppressMessageIds: ['UNKNOWN_CODESYSTEM'],
      downgradeMessageIds: ['us-core-17'],
      packages: ['hl7.fhir.us.qicore#6.0.0'],
    });
  });

  test('mode per trigger: explicit uses the configured mode, save and pre-execution always QUICK', () => {
    const full = { profile: 'full' as const };
    const quick = { profile: 'quick' as const };
    expect(profileOptionsFor(full, 'explicit').profile).to.equal('FULL');
    expect(profileOptionsFor(full, 'save').profile).to.equal('QUICK');
    expect(profileOptionsFor(full, 'preExecution').profile).to.equal('QUICK');
    expect(profileOptionsFor(quick, 'explicit').profile).to.equal('QUICK');
  });

  test('diagnostic source: core issues are FHIR Validator, everything else the custom validator', () => {
    expect(diagnosticSourceFor({ severity: 'ERROR', code: 'X', message: 'm', source: 'core' })).to.equal(DIAGNOSTIC_SOURCE_CORE);
    expect(diagnosticSourceFor({ severity: 'ERROR', code: 'X', message: 'm', source: 'custom' })).to.equal(DIAGNOSTIC_SOURCE_CUSTOM);
    // older servers send no source
    expect(diagnosticSourceFor({ severity: 'ERROR', code: 'X', message: 'm' })).to.equal(DIAGNOSTIC_SOURCE_CUSTOM);
    expect(DIAGNOSTIC_SOURCE_CORE).to.equal('FHIR Validator');
    expect(DIAGNOSTIC_SOURCE_CUSTOM).to.equal('CQL Test Case Validator');
  });

  test('profileNotice: WARMING info, FAILED warning with message, RAN hint, OFF nothing', () => {
    expect(profileNotice({ profileStatus: 'WARMING' })).to.deep.equal({ kind: 'info', message: WARMING_NOTICE });
    const failed = profileNotice({ profileStatus: 'FAILED', profileMessage: 'no network' });
    expect(failed?.kind).to.equal('warning');
    expect(failed?.message).to.contain('no network');
    expect(profileNotice({ profileStatus: 'RAN', profileMessage: 'Profile x isn\'t loaded' })).to.deep.equal({
      kind: 'info',
      message: 'Profile x isn\'t loaded',
    });
    expect(profileNotice({ profileStatus: 'RAN' })).to.be.undefined;
    expect(profileNotice({ profileStatus: 'OFF' })).to.be.undefined;
    expect(profileNotice({})).to.be.undefined;
    expect(WARMING_NOTICE).to.equal(
      'Profile validation is starting; results include custom checks only. Run again shortly.',
    );
  });

  test('mergeProfileStatus prefers FAILED over WARMING over RAN over OFF', () => {
    expect(mergeProfileStatus([])).to.deep.equal({});
    expect(mergeProfileStatus([{ profileStatus: 'RAN' }, { profileStatus: 'WARMING', profileMessage: 'w' }])).to.deep.equal({
      profileStatus: 'WARMING',
      profileMessage: 'w',
    });
    expect(
      mergeProfileStatus([{ profileStatus: 'FAILED', profileMessage: 'f' }, { profileStatus: 'RAN', profileMessage: 'hint' }]),
    ).to.deep.equal({ profileStatus: 'FAILED', profileMessage: 'f' });
    expect(mergeProfileStatus([{ profileStatus: 'RAN' }, { profileStatus: 'RAN', profileMessage: 'hint' }])).to.deep.equal({
      profileStatus: 'RAN',
      profileMessage: 'hint',
    });
    expect(mergeProfileStatus([{}, { profileStatus: 'OFF' }])).to.deep.equal({ profileStatus: 'OFF' });
  });

  test('suppressedSuffix is empty for zero', () => {
    expect(suppressedSuffix(0)).to.equal('');
    expect(suppressedSuffix(3)).to.contain('3 FHIR Validator message(s) were suppressed');
  });

  /**
   * prewarmRequestFor(igRoot) → path = <igRoot>/input/tests, built with node's path.join:
   *
   * | Platform     | igRoot          | path (on that platform)       |
   * | ------------ | --------------- | ----------------------------- |
   * | POSIX        | /ws/ig          | /ws/ig/input/tests            |
   * | Windows `\`  | C:\ws\ig        | C:\ws\ig\input\tests          |
   * | Windows `/`  | C:/ws/ig        | C:\ws\ig\input\tests          |
   */
  test('prewarmRequestFor is only built when enabled and uses the tests folder (POSIX, C:\\, C:/)', () => {
    expect(prewarmRequestFor('/ws/ig', undefined)).to.be.undefined;
    expect(prewarmRequestFor('/ws/ig', { profile: 'off' })).to.be.undefined;
    expect(path.posix.join('/ws/ig', 'input', 'tests')).to.equal('/ws/ig/input/tests');
    expect(path.win32.join('C:\\ws\\ig', 'input', 'tests')).to.equal('C:\\ws\\ig\\input\\tests');
    expect(path.win32.join('C:/ws/ig', 'input', 'tests')).to.equal('C:\\ws\\ig\\input\\tests');
    for (const root of ['/ws/ig', 'C:\\ws\\ig', 'C:/ws/ig']) {
      const req = prewarmRequestFor(root, { profile: 'quick', packages: ['a#1'] });
      expect(req).to.deep.equal({ path: path.join(root, 'input', 'tests'), packages: ['a#1'] }, root);
    }
  });
});

suite('profile validation prewarm', () => {
  let sendRequestStub: sinon.SinonStub;
  let tmpDir: string;

  setup(() => {
    sendRequestStub = sinon.stub(cqlClient, 'sendRequest').resolves({ status: 'WARMING' });
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cql-prewarm-test-'));
  });

  teardown(() => {
    sinon.restore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function project(validation: object | undefined, name = 'proj'): any {
    const igRoot = path.join(tmpDir, name);
    const testDir = path.join(igRoot, 'input', 'tests');
    fs.mkdirSync(testDir, { recursive: true });
    fs.writeFileSync(
      path.join(testDir, 'config.json'),
      JSON.stringify({ testCasesToExclude: [], ...(validation ? { validation } : {}) }),
    );
    return Object.assign(new EventEmitter(), { igRoot, name });
  }

  test('prewarmProject sends prewarm with packages only when the config enables profiles', async () => {
    prewarmProject(project(undefined, 'off'));
    prewarmProject(project({ profile: 'off' }, 'off2'));
    expect(sendRequestStub.called).to.be.false;

    const p = project({ profile: 'quick', packages: ['hl7.fhir.us.qicore#6.0.0'] });
    prewarmProject(p);
    expect(sendRequestStub.calledOnce).to.be.true;
    expect(sendRequestStub.firstCall.args[0]).to.equal(Commands.PREWARM_PROFILE_VALIDATION);
    expect(sendRequestStub.firstCall.args[1]).to.deep.equal([
      { path: path.join(p.igRoot, 'input', 'tests'), packages: ['hl7.fhir.us.qicore#6.0.0'] },
    ]);
  });

  test('prewarmProject never throws when the LS rejects', async () => {
    sendRequestStub.rejects(new Error('not ready'));
    expect(() => prewarmProject(project({ profile: 'full' }))).to.not.throw();
    await new Promise(r => setTimeout(r, 0));
  });

  test('project load and config changes prewarm, only while the server runs and profiles are enabled', () => {
    const enabled = project({ profile: 'quick' }, 'enabled');
    const disabled = project(undefined, 'disabled');
    sinon.stub(CqlSolution, 'getCurrent').returns({ projects: [enabled, disabled] } as any);
    const changeHandlers = new Map<string, () => void>();
    sinon.stub(workspace, 'createFileSystemWatcher').callsFake((pattern: any) => {
      const base = typeof pattern.baseUri?.fsPath === 'string' ? pattern.baseUri.fsPath : String(pattern.base);
      return {
        onDidChange: (cb: () => void) => changeHandlers.set(base, cb),
        onDidCreate: () => ({ dispose: () => {} }),
        dispose: () => {},
      } as any;
    });
    let running = false;
    const subscriptions: any[] = [];
    registerProfileValidationPrewarm({ subscriptions } as any, () => running);

    enabled.emit(CqlProjectEvents.LOADED);
    expect(sendRequestStub.called, 'server not running yet').to.be.false;

    running = true;
    enabled.emit(CqlProjectEvents.LOADED);
    disabled.emit(CqlProjectEvents.LOADED);
    expect(sendRequestStub.callCount).to.equal(1);

    // config.json edited to enable profiles in the second project
    fs.writeFileSync(
      path.join(disabled.igRoot, 'input', 'tests', 'config.json'),
      JSON.stringify({ validation: { profile: 'full', packages: ['a#1'] } }),
    );
    changeHandlers.get(Uri.file(disabled.igRoot).fsPath)!();
    expect(sendRequestStub.callCount).to.equal(2);
    expect(sendRequestStub.secondCall.args[1][0].packages).to.deep.equal(['a#1']);

    subscriptions.forEach(s => s.dispose());
    enabled.emit(CqlProjectEvents.LOADED);
    expect(sendRequestStub.callCount, 'listener removed on dispose').to.equal(2);
  });
});
