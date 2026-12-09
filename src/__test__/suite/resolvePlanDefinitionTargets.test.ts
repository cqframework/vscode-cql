import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { findIgRoot } from '../../resolveQuestionnaireValueSets';
import {
  buildDefinitionIndex,
  definitionSearchRoot,
  lookupDefinition,
  resolvePlanDefinitionTargets,
} from '../../resolvePlanDefinitionTargets';

/*
 * definitionSearchRoot(documentFsPath, p, exists) expected behaviour per platform.
 * `exists` reports ig.ini only at the IG root shown.
 *
 * | Document path                                          | p     | ig.ini at | Expected dir                    | recursive |
 * | ------------------------------------------------------ | ----- | --------- | ------------------------------- | --------- |
 * | /ig/input/resources/plandefinition/PlanDefinition-A.json | posix | /ig       | /ig/input/resources             | true      |
 * | /loose/PlanDefinition-A.json                           | posix | (none)    | /loose                          | false     |
 * | C:\ig\input\resources\plandefinition\PlanDefinition-A.json | win32 | C:\ig  | C:\ig\input\resources           | true      |
 * | C:\loose\PlanDefinition-A.json                         | win32 | (none)    | C:\loose                        | false     |
 * | C:/ig/input/resources/plandefinition/PlanDefinition-A.json | win32 | C:/ig  | C:\ig\input\resources (join normalizes) | true |
 * | C:/loose/PlanDefinition-A.json                         | win32 | (none)    | C:/loose (dirname keeps slashes) | false    |
 */
suite('definitionSearchRoot', () => {
  // `exists` that only knows about one ig.ini; compares with separators normalized so C:/ and C:\ match.
  const igIniAt = (p: path.PlatformPath, root: string | null) => (f: string) =>
    root !== null && p.normalize(f) === p.normalize(p.join(root, 'ig.ini'));

  const cases: Array<[string, path.PlatformPath, string | null, string, boolean]> = [
    ['/ig/input/resources/plandefinition/PlanDefinition-A.json', path.posix, '/ig', '/ig/input/resources', true],
    ['/loose/PlanDefinition-A.json', path.posix, null, '/loose', false],
    [
      'C:\\ig\\input\\resources\\plandefinition\\PlanDefinition-A.json',
      path.win32,
      'C:\\ig',
      'C:\\ig\\input\\resources',
      true,
    ],
    ['C:\\loose\\PlanDefinition-A.json', path.win32, null, 'C:\\loose', false],
    [
      'C:/ig/input/resources/plandefinition/PlanDefinition-A.json',
      path.win32,
      'C:/ig',
      'C:\\ig\\input\\resources',
      true,
    ],
    ['C:/loose/PlanDefinition-A.json', path.win32, null, 'C:/loose', false],
  ];

  cases.forEach(([doc, p, root, dir, recursive]) => {
    test(`${p === path.win32 ? 'win32' : 'posix'}: ${doc} -> ${dir}`, () => {
      const r = definitionSearchRoot(doc, p, igIniAt(p, root));
      expect(r.dir).to.equal(dir);
      expect(r.recursive).to.equal(recursive);
    });
  });

  test('findIgRoot stops at the filesystem root on every platform', () => {
    expect(findIgRoot('/a/b/c.json', path.posix, () => false)).to.equal(null);
    expect(findIgRoot('C:\\a\\b\\c.json', path.win32, () => false)).to.equal(null);
    expect(findIgRoot('C:/a/b/c.json', path.win32, () => false)).to.equal(null);
  });

  test('findIgRoot finds the nearest ig.ini', () => {
    expect(findIgRoot('/ig/sub/ig2/x/y.json', path.posix, f => f === '/ig/ig.ini' || f === '/ig/sub/ig2/ig.ini')).to.equal(
      '/ig/sub/ig2',
    );
  });
});

suite('resolvePlanDefinitionTargets (temp IG)', () => {
  let root: string;
  let resources: string;
  let docPath: string;

  const write = (rel: string, content: unknown) => {
    const file = path.join(resources, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
  };

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-targets-'));
    fs.writeFileSync(path.join(root, 'ig.ini'), '[IG]\n');
    resources = path.join(root, 'input', 'resources');
    docPath = write('plandefinition/PlanDefinition-Main.json', {
      resourceType: 'PlanDefinition',
      url: 'http://x/PlanDefinition/Main',
    });
  });

  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('indexes nested folders, uses title then name, and skips unparsable or irrelevant files', () => {
    write('activitydefinition/ActivityDefinition-Echo.json', {
      resourceType: 'ActivityDefinition',
      url: 'http://x/ActivityDefinition/Echo',
      title: 'Order Echo',
    });
    write('questionnaire/deep/Questionnaire-Intake.json', {
      resourceType: 'Questionnaire',
      url: 'http://x/Questionnaire/Intake',
      name: 'IntakeForm',
    });
    write('broken.json', '{ not json');
    write('library/Library-X.json', { resourceType: 'Library', url: 'http://x/Library/X' });
    write('notes.txt', 'ignored');

    const index = buildDefinitionIndex(resources, true);
    expect(lookupDefinition(index, 'http://x/ActivityDefinition/Echo')?.title).to.equal('Order Echo');
    expect(lookupDefinition(index, 'http://x/Questionnaire/Intake')?.title).to.equal('IntakeForm');
    expect(lookupDefinition(index, 'http://x/Library/X')).to.equal(undefined);
    expect(lookupDefinition(index, 'http://x/PlanDefinition/Main')?.fsPath).to.equal(docPath);
  });

  test('matches with the version stripped, preferring an exact url|version match', () => {
    const v1 = write('plandefinition/a-Sub-v1.json', {
      resourceType: 'PlanDefinition',
      url: 'http://x/PlanDefinition/Sub',
      version: '1.0.0',
      title: 'Sub v1',
    });
    const v2 = write('plandefinition/b-Sub-v2.json', {
      resourceType: 'PlanDefinition',
      url: 'http://x/PlanDefinition/Sub',
      version: '2.0.0',
      title: 'Sub v2',
    });
    const index = buildDefinitionIndex(resources, true);
    expect(lookupDefinition(index, 'http://x/PlanDefinition/Sub|2.0.0')?.fsPath).to.equal(v2);
    expect(lookupDefinition(index, 'http://x/PlanDefinition/Sub|1.0.0')?.fsPath).to.equal(v1);
    // Unknown version and no version both fall back to the stripped url (first file in path order).
    expect(lookupDefinition(index, 'http://x/PlanDefinition/Sub|9.9.9')?.fsPath).to.equal(v1);
    expect(lookupDefinition(index, 'http://x/PlanDefinition/Sub')?.fsPath).to.equal(v1);
  });

  test('classifies every canonical in the plan', () => {
    write('activitydefinition/PAA-Approved.json', {
      resourceType: 'ActivityDefinition',
      url: 'http://x/ActivityDefinition/PAA-Approved',
    });
    write('activitydefinition/Echo.json', {
      resourceType: 'ActivityDefinition',
      url: 'http://x/ActivityDefinition/Echo',
      title: 'Order Echo',
    });
    write('plandefinition/Sub.json', {
      resourceType: 'PlanDefinition',
      url: 'http://x/PlanDefinition/Sub',
      version: '1.0.0',
      title: 'Sub Flow',
    });
    write('questionnaire/Intake.json', { resourceType: 'Questionnaire', url: 'http://x/Questionnaire/Intake' });

    const planDef = {
      resourceType: 'PlanDefinition',
      action: [
        {
          definitionCanonical: 'http://x/PlanDefinition/Sub|1.0.0',
          action: [
            { definitionCanonical: 'http://x/ActivityDefinition/PAA-Approved' },
            { definitionCanonical: 'http://x/ActivityDefinition/Echo' },
          ],
        },
        { definitionCanonical: 'http://x/Questionnaire/Intake' },
        { definitionCanonical: 'http://x/PlanDefinition/Missing' },
        { definitionCanonical: 'urn:uuid:nowhere' },
      ],
    };

    expect(resolvePlanDefinitionTargets(planDef, docPath)).to.deep.equal({
      'http://x/PlanDefinition/Sub|1.0.0': { kind: 'subplan', unresolved: false, title: 'Sub Flow' },
      'http://x/ActivityDefinition/PAA-Approved': { kind: 'outcome', unresolved: false, title: undefined },
      'http://x/ActivityDefinition/Echo': { kind: 'activity', unresolved: false, title: 'Order Echo' },
      'http://x/Questionnaire/Intake': { kind: 'questionnaire', unresolved: false, title: undefined },
      'http://x/PlanDefinition/Missing': { kind: 'subplan', unresolved: true },
      'urn:uuid:nowhere': { kind: 'unresolved', unresolved: true },
    });
  });

  test('outside an IG, only the open file\'s folder is scanned', () => {
    const loose = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-loose-'));
    try {
      const doc = path.join(loose, 'PlanDefinition-Main.json');
      fs.writeFileSync(doc, '{}');
      fs.writeFileSync(
        path.join(loose, 'Sibling.json'),
        JSON.stringify({ resourceType: 'PlanDefinition', url: 'http://x/PlanDefinition/Sibling' }),
      );
      fs.mkdirSync(path.join(loose, 'nested'));
      fs.writeFileSync(
        path.join(loose, 'nested', 'Nested.json'),
        JSON.stringify({ resourceType: 'PlanDefinition', url: 'http://x/PlanDefinition/Nested' }),
      );
      const res = resolvePlanDefinitionTargets(
        {
          resourceType: 'PlanDefinition',
          action: [
            { definitionCanonical: 'http://x/PlanDefinition/Sibling' },
            { definitionCanonical: 'http://x/PlanDefinition/Nested' },
          ],
        },
        doc,
      );
      expect(res['http://x/PlanDefinition/Sibling'].unresolved).to.equal(false);
      expect(res['http://x/PlanDefinition/Nested'].unresolved).to.equal(true);
    } finally {
      fs.rmSync(loose, { recursive: true, force: true });
    }
  });

  test('returns an empty map when the plan has no canonicals, and survives a missing resources folder', () => {
    expect(resolvePlanDefinitionTargets({ resourceType: 'PlanDefinition', action: [{}] }, docPath)).to.deep.equal({});
    fs.rmSync(resources, { recursive: true, force: true });
    const res = resolvePlanDefinitionTargets(
      { resourceType: 'PlanDefinition', action: [{ definitionCanonical: 'http://x/ActivityDefinition/A' }] },
      docPath,
    );
    expect(res['http://x/ActivityDefinition/A']).to.deep.equal({ kind: 'activity', unresolved: true });
  });
});
