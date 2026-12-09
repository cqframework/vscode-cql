import { expect } from 'chai';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import sinon from 'sinon';
import * as vscode from 'vscode';
import {
  classifyDocument,
  FhirResourceEditorProvider,
  isValidMessage,
  planDefinitionUpdateMessage,
  safePlanDefinitionUpdateMessage,
  questionnaireResponsePath,
} from '../../../views/fhirResourceEditor';

class FakeMemento implements vscode.Memento {
  private store = new Map<string, unknown>();

  get<T>(key: string, defaultValue?: T): T {
    return (this.store.has(key) ? this.store.get(key) : defaultValue) as T;
  }

  update(key: string, value: unknown): Promise<void> {
    this.store.set(key, value);
    return Promise.resolve();
  }

  keys(): readonly string[] {
    return [...this.store.keys()];
  }
}

function createFakePanel() {
  const viewStateListeners: Array<(e: { webviewPanel: vscode.WebviewPanel }) => void> = [];
  const disposeListeners: Array<() => void> = [];

  const panel = {
    active: true,
    webview: {
      options: {},
      html: '',
      asWebviewUri: (uri: vscode.Uri) => uri,
      onDidReceiveMessage: () => ({ dispose: () => undefined }),
      postMessage: () => Promise.resolve(true),
    },
    onDidChangeViewState: (cb: (e: { webviewPanel: vscode.WebviewPanel }) => void) => {
      viewStateListeners.push(cb);
      return { dispose: () => undefined };
    },
    onDidDispose: (cb: () => void) => {
      disposeListeners.push(cb);
      return { dispose: () => undefined };
    },
  } as unknown as vscode.WebviewPanel;

  return {
    panel,
    setActive(active: boolean) {
      (panel as unknown as { active: boolean }).active = active;
      viewStateListeners.forEach(cb => cb({ webviewPanel: panel }));
    },
    dispose() {
      disposeListeners.forEach(cb => cb());
    },
  };
}

function fakeDocument(uri: vscode.Uri, text: string): vscode.TextDocument {
  return { uri, getText: () => text } as unknown as vscode.TextDocument;
}

suite('FhirResourceEditorProvider', () => {
  function makeProvider() {
    const ext = vscode.extensions.getExtension('cqframework.cql')!;
    const context = {
      extensionUri: ext.extensionUri,
      workspaceState: new FakeMemento(),
    } as unknown as vscode.ExtensionContext;
    return new FhirResourceEditorProvider(context);
  }

  test('renders webview HTML for a PlanDefinition and cleans up on dispose', async () => {
    const provider = makeProvider();
    const uri = vscode.Uri.file('/fake/PlanDefinition-test.json');
    const document = fakeDocument(uri, JSON.stringify({ resourceType: 'PlanDefinition', id: 'test' }));
    const fake = createFakePanel();

    await provider.resolveCustomTextEditor(document, fake.panel, {} as vscode.CancellationToken);
    expect(fake.panel.webview.html).to.be.a('string').that.is.not.empty;
    expect(() => fake.dispose()).to.not.throw();
  });

  test('shows an error page for an unsupported resourceType', async () => {
    const provider = makeProvider();
    const uri = vscode.Uri.file('/fake/Patient-test.json');
    const document = fakeDocument(uri, JSON.stringify({ resourceType: 'Patient', id: 'test' }));
    const fake = createFakePanel();

    await provider.resolveCustomTextEditor(document, fake.panel, {} as vscode.CancellationToken);
    expect(fake.panel.webview.html).to.contain('Not a supported FHIR resource');
  });

  // Applies the edit, then polls until the webview HTML satisfies `until` (the
  // provider re-renders after a 200ms debounce, plus extension-host scheduling),
  // instead of sleeping a fixed time. Throws on timeout so the failure is explicit.
  async function replaceText(
    doc: vscode.TextDocument,
    text: string,
    panel: vscode.WebviewPanel,
    until: (html: string) => boolean
  ) {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(0, 0, doc.lineCount, 0), text);
    expect(await vscode.workspace.applyEdit(edit), 'applyEdit').to.equal(true);
    const deadline = Date.now() + 8000;
    while (!until(panel.webview.html)) {
      if (Date.now() > deadline) {
        throw new Error('webview HTML did not update within 8s of the edit');
      }
      await new Promise(r => setTimeout(r, 25));
    }
  }

  async function openTemp(content: string) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fhir-editor-'));
    const file = path.join(dir, 'Resource.json');
    fs.writeFileSync(file, content);
    return { dir, doc: await vscode.workspace.openTextDocument(vscode.Uri.file(file)) };
  }

  test('recovers after invalid JSON becomes valid', async function () {
    this.timeout(15000);
    const { dir, doc } = await openTemp('{');
    const fake = createFakePanel();
    try {
      await makeProvider().resolveCustomTextEditor(doc, fake.panel, {} as vscode.CancellationToken);
      const errorPage = fake.panel.webview.html;
      expect(errorPage).to.contain('Invalid JSON');
      await replaceText(
        doc,
        JSON.stringify({ resourceType: 'PlanDefinition', id: 'x' }),
        fake.panel,
        html => html !== errorPage
      );
      expect(fake.panel.webview.html).to.not.contain('Invalid JSON');
    } finally {
      fake.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('re-renders when resourceType changes from unsupported to PlanDefinition', async function () {
    this.timeout(15000);
    const { dir, doc } = await openTemp(JSON.stringify({ resourceType: 'Patient' }));
    const fake = createFakePanel();
    try {
      await makeProvider().resolveCustomTextEditor(doc, fake.panel, {} as vscode.CancellationToken);
      expect(fake.panel.webview.html).to.contain('Not a supported FHIR resource');
      await replaceText(
        doc,
        JSON.stringify({ resourceType: 'PlanDefinition', id: 'x' }),
        fake.panel,
        html => !html.includes('Not a supported FHIR resource')
      );
    } finally {
      fake.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

/*
 * questionnaireResponsePath(sourcePath, undefined, p) (no IG root: next to the source) expected behaviour per platform:
 *
 * | Input                                                  | p        | Expected                                                        |
 * | ------------------------------------------------------ | -------- | --------------------------------------------------------------- |
 * | /ig/input/resources/questionnaire/Questionnaire-Foo.json | posix    | /ig/input/resources/questionnaire/QuestionnaireResponse-Foo.json |
 * | /ig/plandefinition/PlanDefinition-Pre-Op.json          | posix    | /ig/plandefinition/QuestionnaireResponse-PlanDefinition-Pre-Op.json |
 * | /ig/q/my-questionnaire.json                            | posix    | /ig/q/QuestionnaireResponse-my-questionnaire.json               |
 * | /ig/q/questionnaire-foo.json (lowercase prefix)        | posix    | /ig/q/QuestionnaireResponse-foo.json                            |
 * | C:\ig\q\Questionnaire-Foo.json                         | win32    | C:\ig\q\QuestionnaireResponse-Foo.json                          |
 * | C:\ig\pd\PlanDefinition-X.json                         | win32    | C:\ig\pd\QuestionnaireResponse-PlanDefinition-X.json            |
 * | C:/ig/q/Questionnaire-Foo.json                         | win32    | C:\ig\q\QuestionnaireResponse-Foo.json (join normalizes slashes) |
 * | C:/ig/q/zz-no-prefix.json                              | win32    | C:\ig\q\QuestionnaireResponse-zz-no-prefix.json                 |
 */
suite('questionnaireResponsePath', () => {
  const posixCases: Array<[string, string]> = [
    [
      '/ig/input/resources/questionnaire/Questionnaire-Foo.json',
      '/ig/input/resources/questionnaire/QuestionnaireResponse-Foo.json',
    ],
    [
      '/ig/plandefinition/PlanDefinition-Pre-Op.json',
      '/ig/plandefinition/QuestionnaireResponse-PlanDefinition-Pre-Op.json',
    ],
    ['/ig/q/my-questionnaire.json', '/ig/q/QuestionnaireResponse-my-questionnaire.json'],
    ['/ig/q/questionnaire-foo.json', '/ig/q/QuestionnaireResponse-foo.json'],
  ];

  const win32Cases: Array<[string, string]> = [
    ['C:\\ig\\q\\Questionnaire-Foo.json', 'C:\\ig\\q\\QuestionnaireResponse-Foo.json'],
    [
      'C:\\ig\\pd\\PlanDefinition-X.json',
      'C:\\ig\\pd\\QuestionnaireResponse-PlanDefinition-X.json',
    ],
    ['C:/ig/q/Questionnaire-Foo.json', 'C:\\ig\\q\\QuestionnaireResponse-Foo.json'],
    ['C:/ig/q/zz-no-prefix.json', 'C:\\ig\\q\\QuestionnaireResponse-zz-no-prefix.json'],
  ];

  posixCases.forEach(([input, expected]) => {
    test(`posix: ${input} -> ${expected}`, () => {
      expect(questionnaireResponsePath(input, undefined, path.posix)).to.equal(expected);
    });
  });

  win32Cases.forEach(([input, expected]) => {
    test(`win32: ${input} -> ${expected}`, () => {
      expect(questionnaireResponsePath(input, undefined, path.win32)).to.equal(expected);
    });
  });

  // With an IG root, responses go to <igRoot>/input/tests/questionnaire-responses/ on every platform.
  const igRootCases: Array<[string, string, path.PlatformPath, string]> = [
    [
      '/ig/input/resources/questionnaire/Questionnaire-Foo.json',
      '/ig',
      path.posix,
      '/ig/input/tests/questionnaire-responses/QuestionnaireResponse-Foo.json',
    ],
    [
      'C:\\ig\\input\\resources\\plandefinition\\PlanDefinition-X.json',
      'C:\\ig',
      path.win32,
      'C:\\ig\\input\\tests\\questionnaire-responses\\QuestionnaireResponse-PlanDefinition-X.json',
    ],
    [
      'C:/ig/input/resources/questionnaire/Questionnaire-Foo.json',
      'C:/ig',
      path.win32,
      'C:\\ig\\input\\tests\\questionnaire-responses\\QuestionnaireResponse-Foo.json',
    ],
  ];

  igRootCases.forEach(([input, igRoot, p, expected]) => {
    test(`with IG root ${igRoot}: ${input} -> ${expected}`, () => {
      expect(questionnaireResponsePath(input, igRoot, p)).to.equal(expected);
    });
  });

  test('output never equals the input for any case', () => {
    [
      ...posixCases.map(([i]) => [i, path.posix] as const),
      ...win32Cases.map(([i]) => [i, path.win32] as const),
    ].forEach(([input, p]) => {
      expect(questionnaireResponsePath(input, undefined, p).toLowerCase()).to.not.equal(input.toLowerCase());
    });
  });
});

// Regression: the provider must be registered during activation, not just exported.
// Opening through the real `vscode.openWith` fails if `registerFhirResourceEditor(context)`
// is missing from extension.ts (unit tests that construct the provider directly can't catch that).
suite('FhirResourceEditor registration', () => {
  test('opens a PlanDefinition via vscode.openWith with the custom editor', async function () {
    this.timeout(20000);
    const ext = vscode.extensions.getExtension('cqframework.cql');
    if (!ext?.isActive) {
      await ext?.activate();
    }
    // __dirname is dist/__test__/suite/views; fixtures are read from the source tree.
    const fixture = vscode.Uri.file(
      path.join(__dirname, '../../../../src/shared/planEditor/__fixtures__/heart-transplant.json'),
    );
    await vscode.commands.executeCommand('vscode.openWith', fixture, 'cql.fhirResource.editor');
    try {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      expect(input).to.be.instanceOf(vscode.TabInputCustom);
      expect((input as vscode.TabInputCustom).viewType).to.equal('cql.fhirResource.editor');
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    }
  });
});

suite('FhirResourceEditorProvider.saveQuestionnaireResponse', () => {
  let tmpDir: string;
  let infoStub: sinon.SinonStub;
  let errorStub: sinon.SinonStub;
  let warningStub: sinon.SinonStub;

  function makeProvider() {
    const ext = vscode.extensions.getExtension('cqframework.cql')!;
    const context = { extensionUri: ext.extensionUri, workspaceState: new FakeMemento() } as unknown as vscode.ExtensionContext;
    return new FhirResourceEditorProvider(context);
  }

  setup(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-save-'));
    // Resolve to undefined = the user dismissed the notification without choosing an action.
    infoStub = sinon.stub(vscode.window, 'showInformationMessage').resolves(undefined);
    errorStub = sinon.stub(vscode.window, 'showErrorMessage').resolves(undefined);
    warningStub = sinon.stub(vscode.window, 'showWarningMessage').resolves(undefined);
  });

  teardown(() => {
    sinon.restore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('writes the response next to the source and confirms with Saved', async () => {
    const source = vscode.Uri.file(path.join(tmpDir, 'Questionnaire-Intake.json'));
    const response = { resourceType: 'QuestionnaireResponse', status: 'in-progress' };

    await makeProvider().saveQuestionnaireResponse(fakeDocument(source, '{}'), response);

    const written = path.join(tmpDir, 'QuestionnaireResponse-Intake.json');
    expect(JSON.parse(fs.readFileSync(written, 'utf-8'))).to.deep.equal(response);
    expect(infoStub.calledOnce).to.equal(true);
    expect(infoStub.firstCall.args[0]).to.match(/^Saved QuestionnaireResponse: .*QuestionnaireResponse-Intake\.json$/);
    expect(infoStub.firstCall.args.slice(1)).to.deep.equal(['Open', 'Reveal in Explorer']);
    expect(errorStub.called).to.equal(false);
  });

  test('writes to input/tests/questionnaire-responses/ when the file is in an IG', async () => {
    const source = vscode.Uri.file(path.join(tmpDir, 'input', 'resources', 'questionnaire', 'Questionnaire-Intake.json'));
    const provider = makeProvider();
    sinon.stub(provider, 'resolveIgRoot').returns(tmpDir);

    await provider.saveQuestionnaireResponse(fakeDocument(source, '{}'), { resourceType: 'QuestionnaireResponse' });

    // The folder didn't exist beforehand, so this also checks that it gets created.
    const written = path.join(tmpDir, 'input', 'tests', 'questionnaire-responses', 'QuestionnaireResponse-Intake.json');
    expect(fs.existsSync(written)).to.equal(true);
    expect(infoStub.firstCall.args[0]).to.match(/^Saved QuestionnaireResponse: /);
  });

  test('says Updated when a previous response is overwritten', async () => {
    const source = vscode.Uri.file(path.join(tmpDir, 'PlanDefinition-Pre-Op.json'));
    fs.writeFileSync(path.join(tmpDir, 'QuestionnaireResponse-PlanDefinition-Pre-Op.json'), '{}');
    warningStub.resolves('Overwrite');

    await makeProvider().saveQuestionnaireResponse(fakeDocument(source, '{}'), { resourceType: 'QuestionnaireResponse' });

    expect(infoStub.firstCall.args[0]).to.match(/^Updated QuestionnaireResponse: /);
  });

  test('prompts before overwriting and writes when Overwrite is chosen', async () => {
    const source = vscode.Uri.file(path.join(tmpDir, 'PlanDefinition-Confirm.json'));
    const target = path.join(tmpDir, 'QuestionnaireResponse-PlanDefinition-Confirm.json');
    fs.writeFileSync(target, '{}');
    warningStub.resolves('Overwrite');
    const response = { resourceType: 'QuestionnaireResponse', status: 'completed' };

    await makeProvider().saveQuestionnaireResponse(fakeDocument(source, '{}'), response);

    expect(warningStub.calledOnce).to.equal(true);
    expect(warningStub.firstCall.args[0]).to.match(/QuestionnaireResponse-PlanDefinition-Confirm\.json already exists\. Overwrite it\?$/);
    expect(warningStub.firstCall.args[1]).to.deep.equal({ modal: true });
    expect(warningStub.firstCall.args[2]).to.equal('Overwrite');
    expect(JSON.parse(fs.readFileSync(target, 'utf-8'))).to.deep.equal(response);
  });

  test('does not write when the overwrite prompt is dismissed', async () => {
    const source = vscode.Uri.file(path.join(tmpDir, 'PlanDefinition-Dismissed.json'));
    const target = path.join(tmpDir, 'QuestionnaireResponse-PlanDefinition-Dismissed.json');
    fs.writeFileSync(target, '{"keep":true}');
    // Stub already resolves undefined: the user dismissed the modal.

    await makeProvider().saveQuestionnaireResponse(fakeDocument(source, '{}'), { resourceType: 'QuestionnaireResponse' });

    expect(warningStub.calledOnce).to.equal(true);
    expect(fs.readFileSync(target, 'utf-8')).to.equal('{"keep":true}');
    expect(infoStub.called).to.equal(false);
  });

  test('does not prompt when saving a new response', async () => {
    const source = vscode.Uri.file(path.join(tmpDir, 'Questionnaire-New.json'));

    await makeProvider().saveQuestionnaireResponse(fakeDocument(source, '{}'), { resourceType: 'QuestionnaireResponse' });

    expect(warningStub.called).to.equal(false);
    expect(fs.existsSync(path.join(tmpDir, 'QuestionnaireResponse-New.json'))).to.equal(true);
    expect(infoStub.firstCall.args[0]).to.match(/^Saved QuestionnaireResponse: /);
  });

  test('shows an error and no confirmation when the write fails', async () => {
    const source = vscode.Uri.file(path.join(tmpDir, 'Questionnaire-Blocked.json'));
    // A directory at the target path makes the file write fail (and counts as "existing", so confirm first).
    fs.mkdirSync(path.join(tmpDir, 'QuestionnaireResponse-Blocked.json'));
    warningStub.resolves('Overwrite');

    await makeProvider().saveQuestionnaireResponse(fakeDocument(source, '{}'), { resourceType: 'QuestionnaireResponse' });

    expect(errorStub.calledOnce).to.equal(true);
    expect(errorStub.firstCall.args[0]).to.match(/^Failed to save QuestionnaireResponse to /);
    expect(infoStub.called).to.equal(false);
  });
});

suite('planDefinitionUpdateMessage', () => {
  const GENERATE = 'http://hl7.org/fhir/uv/cpg/StructureDefinition/cpg-questionnaire-generate';

  test('a plain PlanDefinition gets graph data and no questionnaire (no toggle)', () => {
    const planDef = { resourceType: 'PlanDefinition', id: 'plain', action: [{ id: 'a1', title: 'Do it' }] };
    const msg = planDefinitionUpdateMessage(planDef);
    expect(msg.resourceType).to.equal('PlanDefinition');
    expect(msg.planDef).to.equal(planDef);
    expect(msg.cqlIndex).to.be.an('object');
    expect(msg.questionnaire).to.equal(undefined);
  });

  test('a questionnaire-style PlanDefinition still gets graph data, plus the converted questionnaire', () => {
    const planDef = {
      resourceType: 'PlanDefinition',
      id: 'PlanDefinition-Screen',
      extension: [{ url: GENERATE, valueBoolean: true }],
      action: [{ id: 'screen', title: 'Screening', input: [{ type: 'Observation' }] }],
    };
    const msg = planDefinitionUpdateMessage(planDef);
    // Graph data is always present, so the webview can default to the graph.
    expect(msg.resourceType).to.equal('PlanDefinition');
    expect(msg.planDef).to.equal(planDef);
    expect(msg.questionnaire).to.include({ resourceType: 'Questionnaire' });
  });

  test('the generate flag with nested actions falls back to graph only', () => {
    const planDef = {
      resourceType: 'PlanDefinition',
      extension: [{ url: GENERATE, valueBoolean: true }],
      action: [{ id: 'outer', action: [{ id: 'inner' }] }],
    };
    expect(planDefinitionUpdateMessage(planDef).questionnaire).to.equal(undefined);
  });

  test('passes the saved layout through', () => {
    const layout = { positions: { a1: { x: 1, y: 2 } } } as any;
    const msg = planDefinitionUpdateMessage({ resourceType: 'PlanDefinition', action: [] }, layout);
    expect(msg.savedLayout).to.equal(layout);
  });
});

suite('classifyDocument', () => {
  test('classifies each kind', () => {
    expect(classifyDocument('{').kind).to.equal('invalid');
    expect(classifyDocument(JSON.stringify({ resourceType: 'PlanDefinition' })).kind).to.equal('planDef');
    expect(classifyDocument(JSON.stringify({ resourceType: 'Questionnaire', item: [] })).kind).to.equal('questionnaire');
    expect(classifyDocument(JSON.stringify({ resourceType: 'Patient' })).kind).to.equal('unsupported');
    expect(classifyDocument('null').kind).to.equal('unsupported');
  });

  test('QuestionnaireResponse is unsupported with a pointer to the Questionnaire', () => {
    const c = classifyDocument(JSON.stringify({ resourceType: 'QuestionnaireResponse' }));
    expect(c.kind).to.equal('unsupported');
    expect((c as { message: string }).message).to.contain('Open the Questionnaire');
  });
});

suite('safePlanDefinitionUpdateMessage', () => {
  test('returns ok for a valid PlanDefinition', () => {
    expect(safePlanDefinitionUpdateMessage({ resourceType: 'PlanDefinition' }).ok).to.equal(true);
  });

  test('reports an error instead of throwing when building fails', () => {
    const bad = { resourceType: 'PlanDefinition', get library(): never { throw new Error('boom'); } };
    const res = safePlanDefinitionUpdateMessage(bad);
    expect(res.ok).to.equal(false);
    expect((res as { error: string }).error).to.contain('boom');
  });
});

suite('isValidMessage', () => {
  test('rejects non-objects and missing type', () => {
    expect(isValidMessage(null)).to.equal(false);
    expect(isValidMessage('ready')).to.equal(false);
    expect(isValidMessage({ type: 1 })).to.equal(false);
  });

  test('checks payloads of HIGHLIGHT_LINE, SAVE_RESPONSE and SAVE_LAYOUT', () => {
    expect(isValidMessage({ type: 'ready' })).to.equal(true);
    expect(isValidMessage({ type: 'HIGHLIGHT_LINE', path: 'id' })).to.equal(true);
    expect(isValidMessage({ type: 'HIGHLIGHT_LINE', path: 5 })).to.equal(false);
    expect(isValidMessage({ type: 'SAVE_RESPONSE' })).to.equal(false);
    expect(isValidMessage({ type: 'SAVE_RESPONSE', questionnaireResponse: {} })).to.equal(true);
    expect(isValidMessage({ type: 'SAVE_LAYOUT', positions: {}, viewport: { x: 0 } })).to.equal(true);
    expect(isValidMessage({ type: 'SAVE_LAYOUT', positions: 'x' })).to.equal(false);
  });

  test('checks the canonical of OPEN_DEFINITION', () => {
    expect(isValidMessage({ type: 'OPEN_DEFINITION', canonical: 'http://x/PlanDefinition/A' })).to.equal(true);
    expect(isValidMessage({ type: 'OPEN_DEFINITION' })).to.equal(false);
    expect(isValidMessage({ type: 'OPEN_DEFINITION', canonical: '' })).to.equal(false);
    expect(isValidMessage({ type: 'OPEN_DEFINITION', canonical: 3 })).to.equal(false);
  });
});

suite('FhirResourceEditorProvider.openDefinition', () => {
  let root: string;
  let docPath: string;
  let execStub: sinon.SinonStub;
  let warningStub: sinon.SinonStub;

  function makeProvider() {
    const ext = vscode.extensions.getExtension('cqframework.cql')!;
    const context = { extensionUri: ext.extensionUri, workspaceState: new FakeMemento() } as unknown as vscode.ExtensionContext;
    return new FhirResourceEditorProvider(context);
  }

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'open-def-'));
    fs.writeFileSync(path.join(root, 'ig.ini'), '[IG]\n');
    const pdDir = path.join(root, 'input', 'resources', 'plandefinition');
    fs.mkdirSync(pdDir, { recursive: true });
    docPath = path.join(pdDir, 'PlanDefinition-Main.json');
    fs.writeFileSync(docPath, JSON.stringify({ resourceType: 'PlanDefinition', url: 'http://x/PlanDefinition/Main' }));
    fs.writeFileSync(
      path.join(pdDir, 'PlanDefinition-Sub.json'),
      JSON.stringify({ resourceType: 'PlanDefinition', url: 'http://x/PlanDefinition/Sub', version: '1.0.0' }),
    );
    execStub = sinon.stub(vscode.commands, 'executeCommand').resolves(undefined);
    warningStub = sinon.stub(vscode.window, 'showWarningMessage').resolves(undefined);
  });

  teardown(() => {
    sinon.restore();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('opens the sub-plan in the FHIR resource editor beside the current one', async () => {
    const doc = fakeDocument(vscode.Uri.file(docPath), '{}');
    await makeProvider().openDefinition(doc, 'http://x/PlanDefinition/Sub|1.0.0');

    expect(execStub.calledOnce).to.equal(true);
    const [command, uri, viewType, column] = execStub.firstCall.args;
    expect(command).to.equal('vscode.openWith');
    expect((uri as vscode.Uri).fsPath).to.equal(
      vscode.Uri.file(path.join(root, 'input', 'resources', 'plandefinition', 'PlanDefinition-Sub.json')).fsPath,
    );
    expect(viewType).to.equal('cql.fhirResource.editor');
    expect(column).to.equal(vscode.ViewColumn.Beside);
    expect(warningStub.called).to.equal(false);
  });

  test('warns instead of opening when the canonical is unresolved', async () => {
    const doc = fakeDocument(vscode.Uri.file(docPath), '{}');
    await makeProvider().openDefinition(doc, 'http://x/PlanDefinition/Missing');

    expect(execStub.called).to.equal(false);
    expect(warningStub.calledOnce).to.equal(true);
    expect(warningStub.firstCall.args[0]).to.contain('http://x/PlanDefinition/Missing');
  });

  test('the webview OPEN_DEFINITION message reaches openDefinition', async () => {
    const provider = makeProvider();
    const openStub = sinon.stub(provider, 'openDefinition').resolves();
    let handler: ((m: unknown) => void) | undefined;
    const fake = createFakePanel();
    (fake.panel.webview as any).onDidReceiveMessage = (cb: (m: unknown) => void) => {
      handler = cb;
      return { dispose: () => undefined };
    };
    const doc = fakeDocument(vscode.Uri.file(docPath), JSON.stringify({ resourceType: 'PlanDefinition' }));
    await provider.resolveCustomTextEditor(doc, fake.panel, {} as vscode.CancellationToken);
    try {
      handler!({ type: 'OPEN_DEFINITION', canonical: 'http://x/PlanDefinition/Sub' });
      handler!({ type: 'OPEN_DEFINITION' }); // malformed: ignored
      expect(openStub.calledOnce).to.equal(true);
      expect(openStub.firstCall.args[1]).to.equal('http://x/PlanDefinition/Sub');
    } finally {
      fake.dispose();
    }
  });

  test('UPDATE_DATA carries the definition resolutions', () => {
    const planDef = {
      resourceType: 'PlanDefinition',
      action: [
        { definitionCanonical: 'http://x/PlanDefinition/Sub' },
        { definitionCanonical: 'http://x/ActivityDefinition/Gone' },
      ],
    };
    const built = safePlanDefinitionUpdateMessage(planDef, undefined, docPath);
    expect(built.ok).to.equal(true);
    const msg = (built as { message: ReturnType<typeof planDefinitionUpdateMessage> }).message;
    expect(msg.definitions).to.deep.equal({
      'http://x/PlanDefinition/Sub': { kind: 'subplan', unresolved: false, title: undefined },
      'http://x/ActivityDefinition/Gone': { kind: 'activity', unresolved: true },
    });
    // Without a document path nothing is looked up.
    expect(planDefinitionUpdateMessage(planDef).definitions).to.equal(undefined);
  });
});
