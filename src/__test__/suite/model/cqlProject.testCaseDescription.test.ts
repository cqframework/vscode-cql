import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'chai';
import * as sinon from 'sinon';
import { Uri, workspace } from 'vscode';
import { CqlLibrary, CqlLibraryEvents, CqlProject, CqlProjectEvents } from '../../../model/cqlProject';

const CQM_URL = 'http://hl7.org/fhir/uv/cqm/StructureDefinition/cqm-testCaseDescription';
const CQFM_URL = 'http://hl7.org/fhir/us/cqfmeasures/StructureDefinition/cqfm-testCaseDescription';

const LIB_NAME = 'DescLib';

function measureReport(...exts: Array<[string, string]>): string {
  return JSON.stringify({
    resourceType: 'MeasureReport',
    extension: exts.map(([url, text]) => ({ url, valueMarkdown: text })),
  });
}

suite('CqlProject test case description (cqm/cqfm)', () => {
  let igRoot: string;
  let project: CqlProject;
  let lib: CqlLibrary;

  const caseDir = (id: string) => path.join(igRoot, 'input', 'tests', 'measure', LIB_NAME, id);

  function writeCase(id: string, mrContent?: string, mrName = 'MeasureReport-1.json'): void {
    fs.mkdirSync(caseDir(id), { recursive: true });
    fs.writeFileSync(path.join(caseDir(id), 'Patient-1.json'), '{"resourceType":"Patient"}');
    if (mrContent !== undefined) {
      fs.writeFileSync(path.join(caseDir(id), mrName), mrContent);
    }
  }

  async function load(): Promise<void> {
    await project.loadTestCasesForLibrary(lib);
  }

  const descriptionOf = (id: string) =>
    lib.TestCases.find(tc => tc.uri.fsPath === Uri.file(caseDir(id)).fsPath)?.description;

  setup(async () => {
    igRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cql-desc-'));
    fs.mkdirSync(path.join(igRoot, 'input', 'cql'), { recursive: true });
    // CqlProject has no dispose(); stub watcher creation (before construction) so no
    // real OS watchers hold handles on igRoot (Windows ENOTEMPTY on teardown).
    const noopDisposable = { dispose() {} };
    sinon.stub(workspace, 'createFileSystemWatcher').callsFake(
      () =>
        ({
          onDidCreate: () => noopDisposable,
          onDidChange: () => noopDisposable,
          onDidDelete: () => noopDisposable,
          dispose() {},
        }) as unknown as ReturnType<typeof workspace.createFileSystemWatcher>,
    );
    project = new CqlProject(igRoot, []);
    // Let the unawaited initial library/test scan settle so nothing touches igRoot after teardown.
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 5000);
      project.once(CqlProjectEvents.SCAN_COMPLETE, () => {
        clearTimeout(timer);
        resolve();
      });
    });
    lib = new CqlLibrary(Uri.file(path.join(igRoot, 'input', 'cql', `${LIB_NAME}.cql`)));
  });

  teardown(() => {
    sinon.restore();
    fs.rmSync(igRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  suite('initial load', () => {
    test('cqm-only MeasureReport yields the cqm description', async () => {
      writeCase('c1', measureReport([CQM_URL, 'cqm text']));
      await load();
      expect(descriptionOf('c1')).to.equal('cqm text');
    });

    test('cqfm-only MeasureReport yields the cqfm description', async () => {
      writeCase('c1', measureReport([CQFM_URL, 'cqfm text']));
      await load();
      expect(descriptionOf('c1')).to.equal('cqfm text');
    });

    test('cqm wins when both extensions are present', async () => {
      writeCase('c1', measureReport([CQFM_URL, 'cqfm text'], [CQM_URL, 'cqm text']));
      await load();
      expect(descriptionOf('c1')).to.equal('cqm text');
    });

    test('MeasureReport with neither extension yields undefined', async () => {
      writeCase('c1', measureReport(['http://example.org/other', 'x']));
      await load();
      expect(lib.TestCases).to.have.length(1);
      expect(descriptionOf('c1')).to.be.undefined;
    });

    test('no MeasureReport yields undefined', async () => {
      writeCase('c1');
      await load();
      expect(lib.TestCases).to.have.length(1);
      expect(descriptionOf('c1')).to.be.undefined;
    });

    test('malformed JSON MeasureReport yields undefined and the test case still loads', async () => {
      // Contains the extension URL so the loader attempts JSON.parse.
      writeCase('c1', `{"extension":[{"url":"${CQM_URL}", "valueMarkdown": `);
      await load();
      expect(lib.testCaseLoadState).to.equal('loaded');
      expect(lib.TestCases).to.have.length(1);
      expect(descriptionOf('c1')).to.be.undefined;
    });
  });

  suite('file watcher onDidChange', () => {
    type Handler = (uri: Uri) => Promise<void> | void;
    let change: Handler;

    setup(async () => {
      writeCase('c1', measureReport([CQFM_URL, 'cqfm text']));
      await load();
      (project as unknown as { _libraries: Map<string, CqlLibrary> })._libraries.set(
        lib.uri.fsPath,
        lib,
      );

      // Capture the registered handler instead of relying on a real FS watcher.
      const fake = {
        onDidCreate: () => {},
        onDidDelete: () => {},
        onDidChange: (h: Handler) => {
          change = h;
        },
      };
      const p = project as unknown as {
        testCaseResourceWatcher: unknown;
        configureTestCaseResourceWatcher: () => void;
      };
      p.testCaseResourceWatcher = fake;
      p.configureTestCaseResourceWatcher();
    });

    test('changing MeasureReport from cqfm to cqm updates description and emits event', async () => {
      expect(descriptionOf('c1')).to.equal('cqfm text');
      const mr = path.join(caseDir('c1'), 'MeasureReport-1.json');
      fs.writeFileSync(mr, measureReport([CQM_URL, 'cqm text']));

      const emitted: unknown[] = [];
      lib.on(CqlLibraryEvents.TESTCASE_DESCRIPTION_CHANGED, tc => emitted.push(tc));

      await change(Uri.file(mr));

      expect(descriptionOf('c1')).to.equal('cqm text');
      expect(emitted).to.have.length(1);
      expect(emitted[0]).to.equal(lib.TestCases[0]);
    });

    test('changing MeasureReport to remove the description clears it and emits event', async () => {
      const mr = path.join(caseDir('c1'), 'MeasureReport-1.json');
      fs.writeFileSync(mr, measureReport());
      let count = 0;
      lib.on(CqlLibraryEvents.TESTCASE_DESCRIPTION_CHANGED, () => count++);

      await change(Uri.file(mr));

      expect(descriptionOf('c1')).to.be.undefined;
      expect(count).to.equal(1);
    });

    test('changing a non-MeasureReport file does not emit description event', async () => {
      let count = 0;
      lib.on(CqlLibraryEvents.TESTCASE_DESCRIPTION_CHANGED, () => count++);

      await change(Uri.file(path.join(caseDir('c1'), 'Patient-1.json')));

      expect(descriptionOf('c1')).to.equal('cqfm text');
      expect(count).to.equal(0);
    });
  });
});
