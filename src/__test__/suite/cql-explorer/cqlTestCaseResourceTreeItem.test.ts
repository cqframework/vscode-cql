import { expect } from 'chai';
import { ThemeIcon, Uri, workspace } from 'vscode';
import { testCaseValidationStore } from '../../../cql-explorer/testCaseValidationStore';
import { CqlTestCaseResourceTreeItem } from '../../../cql-explorer/cqlProjectTreeDataProvider';

suite('CqlTestCaseResourceTreeItem', () => {
  teardown(() => testCaseValidationStore.clear());

  const wsRoot = () => workspace.workspaceFolders![0].uri;

  function makeItem(dir: string, fileName: string): CqlTestCaseResourceTreeItem {
    const uri = Uri.joinPath(wsRoot(), `input/tests/Measure/SimpleMeasure/${dir}/${fileName}`);
    return new CqlTestCaseResourceTreeItem({ name: fileName, uri });
  }

  test('contextValue is always cql-testcase-resource', () => {
    const matching = makeItem('1111', 'Encounter-03632d2d-cfe9-4ed8-85b0-a2fdb2575de0.json');
    expect(matching.contextValue).to.equal('cql-testcase-resource');

    // Previously flagged as mismatch — now same contextValue (check deferred)
    const mismatch = makeItem('1111', 'Encounter-mismatch.json');
    expect(mismatch.contextValue).to.equal('cql-testcase-resource');
  });

  test('tooltip is always undefined', () => {
    const item = makeItem('1111', 'Encounter-03632d2d-cfe9-4ed8-85b0-a2fdb2575de0.json');
    expect(item.tooltip).to.be.undefined;
  });

  test('resourceUri is set', () => {
    const item = makeItem('1111', 'Encounter-x.json');
    expect(item.resourceUri?.fsPath).to.equal(item.resource.uri.fsPath);
    expect(item.iconPath).to.equal(ThemeIcon.File);
  });

  function validate(item: CqlTestCaseResourceTreeItem, errors: number, warnings: number) {
    testCaseValidationStore.setMany([
      {
        uriOrPath: Uri.joinPath(item.resource.uri, '..'),
        errorCount: errors,
        warningCount: warnings,
        files: [
          {
            uriOrPath: item.resource.uri,
            errorCount: errors,
            warningCount: warnings,
            messages: ['Error: boom'],
          },
        ],
      },
    ]);
    item.applyValidation();
  }

  test('file with errors gets error icon and findings tooltip', () => {
    const item = makeItem('1111', 'Encounter-x.json');
    validate(item, 1, 2);
    expect((item.iconPath as ThemeIcon).id).to.equal('error');
    expect(item.tooltip).to.contain('1 error(s), 2 warning(s)');
    expect(item.tooltip).to.contain('Error: boom');
  });

  test('file with only warnings gets warning icon', () => {
    const item = makeItem('1111', 'Encounter-x.json');
    validate(item, 0, 1);
    expect((item.iconPath as ThemeIcon).id).to.equal('warning');
  });

  test('clean file reverts to file icon after validation is cleared', () => {
    const item = makeItem('1111', 'Encounter-x.json');
    validate(item, 1, 0);
    testCaseValidationStore.clear();
    item.applyValidation();
    expect(item.iconPath).to.equal(ThemeIcon.File);
    expect(item.tooltip).to.be.undefined;
  });
});
