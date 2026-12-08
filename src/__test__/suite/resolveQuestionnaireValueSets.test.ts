import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  extractIdFromUrl,
  resolveQuestionnaireValueSets,
} from '../../resolveQuestionnaireValueSets';

const vs = (url: string, code = 'c1') => ({
  resourceType: 'ValueSet',
  url,
  status: 'active',
  compose: { include: [{ system: 'http://s', concept: [{ code }] }] },
});

const questionnaire = (url: string) => ({
  resourceType: 'Questionnaire',
  item: [{ linkId: '1', type: 'choice', answerValueSet: url }],
});

suite('resolveQuestionnaireValueSets', () => {
  let root: string;
  let vocab: string;
  let docPath: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'qvs-'));
    fs.writeFileSync(path.join(root, 'ig.ini'), '[IG]\n');
    vocab = path.join(root, 'input', 'vocabulary', 'valueset');
    fs.mkdirSync(vocab, { recursive: true });
    docPath = path.join(root, 'input', 'questionnaire.json');
  });

  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('extractIdFromUrl strips |version (http and urn:oid)', () => {
    expect(extractIdFromUrl('http://x/ValueSet/foo|1.0')).to.equal('foo');
    expect(extractIdFromUrl('urn:oid:1.2.3|2')).to.equal('1.2.3');
  });

  test('resolves a versioned canonical from valueset-<id>.json', () => {
    fs.writeFileSync(path.join(vocab, 'valueset-foo.json'), JSON.stringify(vs('http://x/ValueSet/foo')));
    const r = resolveQuestionnaireValueSets(questionnaire('http://x/ValueSet/foo|1.0'), docPath);
    expect(r.warnings).to.have.length(0);
    expect(r.questionnaire.item[0].answerValueSet).to.equal('#foo');
    expect(r.questionnaire.contained[0].expansion.contains[0].code).to.equal('c1');
  });

  test('falls back to matching ValueSet.url when the filename differs', () => {
    fs.writeFileSync(path.join(vocab, 'broken.json'), '{not json');
    fs.writeFileSync(path.join(vocab, 'other-name.json'), JSON.stringify(vs('http://x/ValueSet/foo|3', 'zz')));
    const r = resolveQuestionnaireValueSets(questionnaire('http://x/ValueSet/foo|1.0'), docPath);
    expect(r.warnings).to.have.length(0);
    expect(r.questionnaire.contained[0].id).to.equal('foo');
    expect(r.questionnaire.contained[0].expansion.contains[0].code).to.equal('zz');
  });

  test('still warns and uses a placeholder when nothing matches', () => {
    fs.writeFileSync(path.join(vocab, 'other.json'), JSON.stringify(vs('http://x/ValueSet/else')));
    const r = resolveQuestionnaireValueSets(questionnaire('http://x/ValueSet/foo'), docPath);
    expect(r.warnings.some(w => w.includes('not found locally'))).to.equal(true);
    expect(r.questionnaire.contained[0].expansion.contains[0].code).to.equal('unavailable');
  });
});
