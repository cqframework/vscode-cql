import { expect } from 'chai';
import {
  DESCRIPTION_MAX,
  MAX_CODINGS,
  MAX_DYNAMIC_VALUES,
  MAX_LIBRARIES,
  shortenSystem,
  summarizeActivityDefinition,
} from '../../../../shared/planEditor/activitySummary';

suite('shortenSystem()', () => {
  const cases: Array<[string, string]> = [
    ['http://snomed.info/sct', 'SNOMED'],
    ['http://loinc.org', 'LOINC'],
    ['http://www.nlm.nih.gov/research/umls/rxnorm', 'RxNorm'],
    ['http://www.ama-assn.org/go/cpt', 'CPT'],
    ['http://terminology.hl7.org/CodeSystem/request-intent', 'request-intent'],
    ['urn:oid:2.16.840.1.113883', '2.16.840.1.113883'],
    ['plain', 'plain'],
  ];
  for (const [input, expected] of cases) {
    test(`${input} -> ${expected}`, () => {
      expect(shortenSystem(input)).to.equal(expected);
    });
  }
});

suite('summarizeActivityDefinition()', () => {
  test('full definition', () => {
    const s = summarizeActivityDefinition({
      resourceType: 'ActivityDefinition',
      id: 'echo',
      name: 'EchoName',
      title: 'Echo',
      kind: 'ServiceRequest',
      intent: 'order',
      priority: 'routine',
      code: {
        coding: [
          { system: 'http://snomed.info/sct', code: '40701008', display: 'Echocardiography' },
          { system: 'http://www.ama-assn.org/go/cpt', code: '93306' },
          { system: 'http://example.org/codes', code: 'X', display: 'Local' },
        ],
        text: 'Echo study',
      },
      productCodeableConcept: { coding: [{ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '1', display: 'Drug' }] },
      description: 'Short.',
      dynamicValue: [
        { path: 'occurrence', expression: { language: 'text/cql', expression: 'When' } },
        { path: 'code', expression: { language: 'text/cql-identifier', expression: 'Code' } },
        { path: 'note', expression: { language: 'text/fhirpath', expression: 'now()' } },
      ],
      library: ['http://x/Library/L1'],
    });
    expect(s.title).to.equal('Echo');
    expect(s.kind).to.equal('ServiceRequest');
    expect(s.intent).to.equal('order');
    expect(s.priority).to.equal('routine');
    expect(s.codes).to.deep.equal([
      'Echocardiography (SNOMED|40701008)',
      'CPT|93306',
      'Local (codes|X)',
      'Echo study',
    ]);
    expect(s.products).to.deep.equal(['Drug (RxNorm|1)']);
    expect(s.description).to.equal('Short.');
    expect(s.descriptionFull).to.equal(undefined);
    expect(s.dynamicValues).to.deep.equal([
      { path: 'occurrence', expression: 'When' },
      { path: 'code', expression: 'Code' },
      { path: 'note', expression: 'now()', language: 'text/fhirpath' },
    ]);
    expect(s.libraries).to.deep.equal(['http://x/Library/L1']);
    // JSON-safe
    expect(JSON.parse(JSON.stringify(s))).to.deep.equal(s);
  });

  test('code.text alone, and text equal to a display is not repeated', () => {
    expect(summarizeActivityDefinition({ code: { text: 'Just text' } }).codes).to.deep.equal(['Just text']);
    expect(
      summarizeActivityDefinition({ code: { coding: [{ code: '1', display: 'Same' }], text: 'Same' } }).codes,
    ).to.deep.equal(['Same (1)']);
  });

  test('minimal definition falls back to name then id for the title', () => {
    expect(summarizeActivityDefinition({ title: 'T', kind: 'Task' })).to.deep.equal({
      title: 'T',
      kind: 'Task',
      codes: [],
      products: [],
      dynamicValues: [],
      libraries: [],
    });
    expect(summarizeActivityDefinition({ name: 'N', id: 'i' }).title).to.equal('N');
    expect(summarizeActivityDefinition({ id: 'i' }).title).to.equal('i');
  });

  test('long descriptions are truncated with an ellipsis and keep the full text', () => {
    const long = 'a'.repeat(DESCRIPTION_MAX + 50);
    const s = summarizeActivityDefinition({ description: long });
    expect(s.description).to.equal('a'.repeat(DESCRIPTION_MAX) + '…');
    expect(s.descriptionFull).to.equal(long);
    const exact = summarizeActivityDefinition({ description: 'a'.repeat(DESCRIPTION_MAX) });
    expect(exact.descriptionFull).to.equal(undefined);
  });

  test('malformed fields do not throw', () => {
    const bad: unknown[] = [
      null,
      undefined,
      'text',
      [],
      { code: 'x', productCodeableConcept: 5, dynamicValue: 'x', library: 'x', kind: 3, description: {} },
      { code: { coding: 'x' } },
      { code: { coding: [null, 1, 'a', {}] } },
      { dynamicValue: [null, {}, { path: 'p' }, { path: 'p', expression: 'x' }, { path: 'p', expression: {} }] },
      { library: [1, null, ''] },
    ];
    for (const ad of bad) {
      const s = summarizeActivityDefinition(ad);
      expect(s.codes, JSON.stringify(ad)).to.be.an('array');
      expect(s.dynamicValues).to.deep.equal([]);
      expect(s.libraries).to.deep.equal([]);
    }
  });

  test('a dynamicValue without a path is kept with a placeholder, one without an expression is dropped', () => {
    const s = summarizeActivityDefinition({
      dynamicValue: [{ expression: { expression: 'E' } }, { path: 'p', expression: { language: 'text/cql' } }],
    });
    expect(s.dynamicValues).to.deep.equal([{ path: '(unknown path)', expression: 'E' }]);
  });

  test('lists are capped', () => {
    const s = summarizeActivityDefinition({
      code: { coding: Array.from({ length: 30 }, (_, i) => ({ code: String(i) })) },
      dynamicValue: Array.from({ length: 25 }, (_, i) => ({ path: `p${i}`, expression: { expression: `e${i}` } })),
      library: Array.from({ length: 15 }, (_, i) => `http://x/Library/${i}`),
    });
    expect(s.codes).to.have.length(MAX_CODINGS);
    expect(s.dynamicValues).to.have.length(MAX_DYNAMIC_VALUES);
    expect(s.dynamicValuesOmitted).to.equal(5);
    expect(s.libraries).to.have.length(MAX_LIBRARIES);
  });
});
