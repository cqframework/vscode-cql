import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { minimatch } from 'minimatch';
import * as vscode from 'vscode';

/**
 * Evaluates package.json's `cql.fhirResource.editor` customEditors selector
 * with VS Code's filenamePattern semantics: a pattern containing '/' is matched
 * against the resource's full URI path, otherwise against the basename.
 * (`*` does not cross '/', so folder patterns need a leading `**` to match.)
 *
 * Expected behavior (URI path form, as VS Code evaluates it):
 *
 * | Platform / case                | Input path                                       | Match |
 * | ------------------------------ | ------------------------------------------------ | ----- |
 * | macOS/Linux                    | /Users/x/ig/input/resources/plandefinition/H.json | yes   |
 * | Windows backslash (C:\ ...)    | /c:/ig/input/resources/plandefinition/H.json      | yes   |
 * | Windows forward slash (C:/...) | /C:/ig/input/resources/plandefinition/H.json      | yes   |
 * | folder, capitalised            | .../resources/PlanDefinition/X.json               | yes   |
 * | questionnaire folder           | .../resources/questionnaire/Intake.json           | yes   |
 * | basename PlanDefinition        | /a/b/PlanDefinition-Foo.json                      | yes   |
 * | basename Questionnaire         | /a/b/Questionnaire-Bar.json                       | yes   |
 * | folder name only a prefix      | /a/plandefinitionX/y.json                         | no    |
 * | unrelated resource             | /a/b/Patient-1.json                               | no    |
 * | nested below the folder        | /a/plandefinition/sub/x.json                      | no (direct children only) |
 * | wrong extension                | /a/plandefinition/x.txt                           | no    |
 */

const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf8'));

const VIEW_TYPE = 'cql.fhirResource.editor';

function selectorPatterns(): string[] {
  const editor = pkg.contributes.customEditors.find((e: { viewType: string }) => e.viewType === VIEW_TYPE);
  return editor.selector.map((s: { filenamePattern: string }) => s.filenamePattern);
}

function matches(uriPath: string): boolean {
  return selectorPatterns().some((pattern) => {
    const target = pattern.includes('/') ? uriPath : uriPath.substring(uriPath.lastIndexOf('/') + 1);
    return minimatch(target, pattern);
  });
}

suite('fhirResourceEditor selector patterns', () => {
  test('folder patterns do not start with a single */', () => {
    const folderPatterns = selectorPatterns().filter((p) => p.includes('/'));
    expect(folderPatterns).to.not.be.empty;
    for (const p of folderPatterns) {
      expect(p, p).to.not.match(/^\*\//);
    }
  });

  test('matches a file in a plandefinition folder (macOS/Linux)', () => {
    const p = vscode.Uri.file('/Users/x/ig/input/resources/plandefinition/Heart-Transplant-Example.json').path;
    expect(matches(p)).to.equal(true);
  });

  test('matches a Windows backslash path (explicit URI path; Uri.file does not convert backslashes on POSIX hosts)', () => {
    // On Windows, Uri.file('C:\\ig\\...').path === '/c:/ig/...'.
    expect(matches('/c:/ig/input/resources/plandefinition/Heart-Transplant-Example.json')).to.equal(true);
  });

  test('matches a Windows forward-slash path', () => {
    expect(matches('/C:/ig/input/resources/plandefinition/Heart-Transplant-Example.json')).to.equal(true);
  });

  test('matches capitalised PlanDefinition folder and questionnaire folder', () => {
    expect(matches('/Users/x/ig/input/resources/PlanDefinition/X.json')).to.equal(true);
    expect(matches('/Users/x/ig/input/resources/questionnaire/Intake.json')).to.equal(true);
  });

  test('basename patterns still match', () => {
    expect(matches('/a/b/PlanDefinition-Foo.json')).to.equal(true);
    expect(matches('/a/b/Questionnaire-Bar.json')).to.equal(true);
  });

  test('does not match unrelated paths', () => {
    expect(matches('/a/plandefinitionX/y.json')).to.equal(false);
    expect(matches('/a/b/Patient-1.json')).to.equal(false);
    expect(matches('/a/plandefinition/x.txt')).to.equal(false);
  });

  test('matches direct children of the folder only', () => {
    expect(matches('/a/plandefinition/sub/x.json')).to.equal(false);
  });
});
