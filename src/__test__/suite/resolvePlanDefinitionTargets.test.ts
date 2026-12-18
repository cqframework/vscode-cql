import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { wireDefinitionCacheInvalidation } from '../../views/fhirResourceEditor';
import { findIgRoot } from '../../resolveQuestionnaireValueSets';
import {
  buildDefinitionIndex,
  DefinitionIndex,
  DefinitionIndexCache,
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

  test('stores an activity summary for ActivityDefinitions and not for PlanDefinitions', () => {
    write('activitydefinition/AD-Echo.json', {
      resourceType: 'ActivityDefinition',
      url: 'http://x/ActivityDefinition/Echo',
      title: 'Echo',
      kind: 'ServiceRequest',
      code: { coding: [{ system: 'http://snomed.info/sct', code: '1', display: 'Echo' }] },
    });
    const idx = buildDefinitionIndex(resources, true);
    const ad = idx.byUrl.get('http://x/ActivityDefinition/Echo');
    expect(ad?.activitySummary?.kind).to.equal('ServiceRequest');
    expect(ad?.activitySummary?.codes).to.deep.equal(['Echo (SNOMED|1)']);
    expect(idx.byUrl.get('http://x/PlanDefinition/Main')).to.not.have.property('activitySummary');
    const res = resolvePlanDefinitionTargets(
      { resourceType: 'PlanDefinition', action: [{ definitionCanonical: 'http://x/ActivityDefinition/Echo' }] },
      docPath,
      idx,
    );
    expect(res['http://x/ActivityDefinition/Echo'].activity?.title).to.equal('Echo');
  });

  test('marks outcome-shaped PlanDefinitions as outcome plans, and only those', () => {
    const pd = (name: string, action?: any[], extra: any = {}) =>
      write(`plandefinition/PlanDefinition-${name}.json`, {
        resourceType: 'PlanDefinition',
        id: name,
        url: `http://x/PlanDefinition/${name}`,
        ...extra,
        ...(action ? { action } : {}),
      });
    const dynamic = [{ path: 'description', expression: { language: 'text/cql', expression: 'Msg' } }];
    pd('Medically-Necessary', [{ title: 'Medically Necessary', dynamicValue: dynamic }], { title: 'Medically Necessary' });
    pd('Untitled-Outcome', [{ title: 'Whatever' }]);
    pd('Has-Condition', [{ title: 'T', condition: [{ kind: 'applicability', expression: { expression: 'X' } }] }]);
    pd('Has-Children', [{ title: 'T', action: [{ title: 'child' }] }]);
    pd('Has-Canonical', [{ title: 'T', definitionCanonical: 'http://x/ActivityDefinition/A' }]);
    pd('No-Actions', []);
    pd('Missing-Actions');
    write('activitydefinition/ActivityDefinition-Plain.json', {
      resourceType: 'ActivityDefinition',
      url: 'http://x/ActivityDefinition/Plain',
    });

    const index = buildDefinitionIndex(resources, true);
    const isOutcome = (n: string) => lookupDefinition(index, `http://x/PlanDefinition/${n}`)?.isOutcomePlan === true;
    expect(isOutcome('Medically-Necessary')).to.equal(true);
    expect(isOutcome('Untitled-Outcome')).to.equal(true);
    for (const n of ['Has-Condition', 'Has-Children', 'Has-Canonical', 'No-Actions', 'Missing-Actions', 'Main']) {
      expect(isOutcome(n), n).to.equal(false);
    }
    expect(lookupDefinition(index, 'http://x/ActivityDefinition/Plain')?.isOutcomePlan).to.equal(undefined);

    const res = resolvePlanDefinitionTargets(
      {
        resourceType: 'PlanDefinition',
        action: [
          { definitionCanonical: 'http://x/PlanDefinition/Medically-Necessary' },
          { definitionCanonical: 'http://x/PlanDefinition/Untitled-Outcome' },
          { definitionCanonical: 'http://x/PlanDefinition/Has-Condition' },
        ],
      },
      docPath,
      index,
    );
    expect(res['http://x/PlanDefinition/Medically-Necessary']).to.deep.equal({
      kind: 'outcome-plan',
      unresolved: false,
      title: 'Medically Necessary',
    });
    // No title: the single action's title is used.
    expect(res['http://x/PlanDefinition/Untitled-Outcome'].title).to.equal('Whatever');
    expect(res['http://x/PlanDefinition/Has-Condition'].kind).to.equal('subplan');
  });

  test('outcome PlanDefinition label: title, single action title, name, id', () => {
    const pd = (id: string, body: any) =>
      write(`plandefinition/PlanDefinition-${id}.json`, {
        resourceType: 'PlanDefinition',
        id,
        url: `http://x/PlanDefinition/${id}`,
        ...body,
      });
    pd('Has-Title', { title: 'The Title', name: 'TheName', action: [{ title: 'Action Title' }] });
    pd('Medically-Necessary', { action: [{ title: 'Medically Necessary' }] });
    pd('Two-Actions', { name: 'TwoName', action: [{ title: 'A' }, { title: 'B' }] });
    pd('Empty-Action-Title', { name: 'EmptyName', action: [{ title: '  ' }] });
    pd('No-Name', { action: [{ description: 'x' }, { description: 'y' }] });

    const index = buildDefinitionIndex(resources, true);
    const label = (id: string) => lookupDefinition(index, `http://x/PlanDefinition/${id}`)?.outcomeLabel;
    expect(label('Has-Title')).to.equal('The Title');
    expect(label('Medically-Necessary')).to.equal('Medically Necessary');
    expect(label('Two-Actions')).to.equal('TwoName');
    expect(label('Empty-Action-Title')).to.equal('EmptyName');
    expect(label('No-Name')).to.equal('No-Name');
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
      'http://x/ActivityDefinition/Echo': {
        kind: 'activity',
        unresolved: false,
        title: 'Order Echo',
        activity: { title: 'Order Echo', codes: [], products: [], dynamicValues: [], libraries: [] },
      },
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

/*
 * DefinitionIndexCache invalidation, per platform. `exists` reports ig.ini at the IG root only.
 * R = <ig>/input/resources (recursive root).
 *
 * | Changed path                     | Expected                                  |
 * | -------------------------------- | ----------------------------------------- |
 * | R/plandefinition/New.json        | invalidates (under recursive root)        |
 * | R                                | invalidates (the root itself)             |
 * | <ig>/input                       | invalidates (ancestor: folder delete)     |
 * | <ig>/input/resources2/x.json     | does not (sibling sharing a name prefix)  |
 * | <ig>/input/cql/x.cql             | does not (unrelated)                      |
 * | win32: case differs              | invalidates (case-insensitive)            |
 *
 * Non-recursive root (no ig.ini): direct child invalidates, grandchild does not.
 */
suite('DefinitionIndexCache', () => {
  const platforms: { name: string; p: path.PlatformPath; ig: string; loose: string; sep: string }[] = [
    { name: 'posix', p: path.posix, ig: '/ig', loose: '/loose', sep: '/' },
    { name: 'win32 backslash', p: path.win32, ig: 'C:\\ig', loose: 'C:\\loose', sep: '\\' },
    { name: 'win32 forward slash', p: path.win32, ig: 'C:/ig', loose: 'C:/loose', sep: '/' },
  ];
  const emptyIndex = (): DefinitionIndex => ({ byVersionedUrl: new Map(), byUrl: new Map() });

  for (const { name, p, ig, loose, sep } of platforms) {
    suite(name, () => {
      const j = (base: string, ...parts: string[]) => [base, ...parts].join(sep);
      const exists = (f: string) => p.normalize(f) === p.normalize(p.join(ig, 'ig.ini'));
      let builds: string[];
      const make = () =>
        new DefinitionIndexCache(p, exists, (dir, recursive) => {
          builds.push(`${dir}|${recursive}`);
          return emptyIndex();
        });
      const doc = j(ig, 'input', 'resources', 'plandefinition', 'PlanDefinition-A.json');
      const looseDoc = j(loose, 'PlanDefinition-A.json');
      setup(() => {
        builds = [];
      });

      test('a cache hit does not rebuild', () => {
        const cache = make();
        const first = cache.get(doc);
        expect(cache.get(doc)).to.equal(first);
        expect(builds).to.have.length(1);
      });

      test('invalidating under or at a recursive root rebuilds', () => {
        for (const changed of [
          j(ig, 'input', 'resources', 'plandefinition', 'New.json'),
          j(ig, 'input', 'resources', 'a', 'b', 'c.json'),
          j(ig, 'input', 'resources'),
        ]) {
          builds = [];
          const cache = make();
          cache.get(doc);
          cache.invalidate(changed);
          cache.get(doc);
          expect(builds, changed).to.have.length(2);
        }
      });

      test('unrelated and sibling-prefix paths do not invalidate', () => {
        const cache = make();
        cache.get(doc);
        cache.invalidate(j(ig, 'input', 'resources2', 'x.json'));
        cache.invalidate(j(ig, 'input', 'cql', 'x.cql'));
        cache.invalidate(j(ig, 'input', 'res'));
        cache.get(doc);
        expect(builds).to.have.length(1);
      });

      test('a folder delete (ancestor of the root) invalidates', () => {
        for (const changed of [j(ig, 'input'), ig]) {
          builds = [];
          const cache = make();
          cache.get(doc);
          cache.invalidate(changed);
          cache.get(doc);
          expect(builds, changed).to.have.length(2);
        }
      });

      test('non-recursive root: direct child invalidates, grandchild does not', () => {
        const cache = make();
        cache.get(looseDoc);
        cache.invalidate(j(loose, 'nested', 'Deep.json'));
        cache.get(looseDoc);
        expect(builds).to.have.length(1);
        cache.invalidate(j(loose, 'Sibling.json'));
        cache.get(looseDoc);
        expect(builds).to.have.length(2);
      });

      test('invalidateRootFor drops the root so the next get rebuilds', () => {
        const cache = make();
        cache.get(doc);
        cache.invalidateRootFor(doc);
        cache.get(doc);
        expect(builds).to.have.length(2);
        cache.get(looseDoc);
        cache.invalidateRootFor(doc);
        cache.get(looseDoc);
        expect(builds).to.have.length(3);
      });

      test('clear() empties the cache', () => {
        const cache = make();
        cache.get(doc);
        cache.clear();
        cache.get(doc);
        expect(builds).to.have.length(2);
      });
    });
  }

  test('win32 comparison is case-insensitive, posix is not', () => {
    const exists = (f: string) => path.win32.normalize(f) === 'C:\\ig\\ig.ini';
    let builds = 0;
    const win = new DefinitionIndexCache(path.win32, exists, () => (builds++, emptyIndex()));
    win.get('C:\\ig\\input\\resources\\a.json');
    win.invalidate('c:\\IG\\INPUT\\Resources\\x.json');
    win.get('C:\\ig\\input\\resources\\a.json');
    expect(builds).to.equal(2);

    let pbuilds = 0;
    const posix = new DefinitionIndexCache(path.posix, (f) => f === '/ig/ig.ini', () => (pbuilds++, emptyIndex()));
    posix.get('/ig/input/resources/a.json');
    posix.invalidate('/IG/input/resources/x.json');
    posix.get('/ig/input/resources/a.json');
    expect(pbuilds).to.equal(1);
  });

  test('with a real IG, a new definition resolves only after invalidate', () => {
    const igDir = fs.mkdtempSync(path.join(os.tmpdir(), 'def-cache-'));
    try {
      const resources = path.join(igDir, 'input', 'resources');
      fs.mkdirSync(path.join(resources, 'plandefinition'), { recursive: true });
      fs.writeFileSync(path.join(igDir, 'ig.ini'), '[IG]\n');
      const docPath = path.join(resources, 'plandefinition', 'PlanDefinition-A.json');
      fs.writeFileSync(docPath, JSON.stringify({ resourceType: 'PlanDefinition', url: 'http://x/PlanDefinition/A' }));
      const planDef = {
        resourceType: 'PlanDefinition',
        action: [{ definitionCanonical: 'http://x/ActivityDefinition/New' }],
      };
      const cache = new DefinitionIndexCache();
      const key = 'http://x/ActivityDefinition/New';
      expect(resolvePlanDefinitionTargets(planDef, docPath, cache)[key].unresolved).to.equal(true);

      const newFile = path.join(resources, 'ActivityDefinition-New.json');
      fs.writeFileSync(newFile, JSON.stringify({ resourceType: 'ActivityDefinition', url: key }));
      expect(resolvePlanDefinitionTargets(planDef, docPath, cache)[key].unresolved).to.equal(true);

      cache.invalidate(newFile);
      expect(resolvePlanDefinitionTargets(planDef, docPath, cache)[key].unresolved).to.equal(false);
    } finally {
      fs.rmSync(igDir, { recursive: true, force: true });
    }
  });
});

suite('wireDefinitionCacheInvalidation', () => {
  const setup = () => {
    const handlers: Record<string, (uri: { fsPath: string }) => void> = {};
    const watcher = {
      onDidCreate: (l: any) => (handlers.create = l),
      onDidChange: (l: any) => (handlers.change = l),
      onDidDelete: (l: any) => (handlers.delete = l),
    };
    let builds = 0;
    const cache = new DefinitionIndexCache(
      path.posix,
      (f) => f === '/ig/ig.ini',
      () => (builds++, { byVersionedUrl: new Map(), byUrl: new Map() }),
    );
    wireDefinitionCacheInvalidation(watcher, cache);
    const doc = '/ig/input/resources/plandefinition/A.json';
    cache.get(doc);
    return { handlers, cache, doc, builds: () => builds };
  };

  test('creating a folder under the root invalidates', () => {
    const t = setup();
    t.handlers.create({ fsPath: '/ig/input/resources/moved-folder' });
    t.cache.get(t.doc);
    expect(t.builds()).to.equal(2);
  });

  test('changing a non-.json file does not invalidate', () => {
    const t = setup();
    t.handlers.change({ fsPath: '/ig/input/resources/notes.txt' });
    t.cache.get(t.doc);
    expect(t.builds()).to.equal(1);
  });

  test('changing a .JSON file invalidates', () => {
    const t = setup();
    t.handlers.change({ fsPath: '/ig/input/resources/X.JSON' });
    t.cache.get(t.doc);
    expect(t.builds()).to.equal(2);
  });

  test('deleting a folder that contains the root invalidates', () => {
    const t = setup();
    t.handlers.delete({ fsPath: '/ig/input' });
    t.cache.get(t.doc);
    expect(t.builds()).to.equal(2);
  });
});
