import { expect } from 'chai';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { isQuestionnairePlanDef, planDefToQuestionnaire } from '../../../../shared/planEditor/planDefToQuestionnaire';

// __dirname is the compiled dist/__test__/suite/shared/planEditor location; fixtures are plain
// JSON (never compiled by tsc), so they're read straight from the source tree.
function loadFixture(name: string): any {
  const p = join(__dirname, '../../../../../src/shared/planEditor/__fixtures__', name);
  if (!existsSync(p)) throw new Error(`Fixture not found: ${p}`);
  return JSON.parse(readFileSync(p, 'utf-8'));
}

const CPG_GENERATE = 'http://hl7.org/fhir/uv/cpg/StructureDefinition/cpg-questionnaire-generate';
const CPG_INPUT_TEXT = 'http://hl7.org/fhir/uv/cpg/StructureDefinition/cpg-input-text';
const CPG_INPUT_DESCRIPTION = 'http://hl7.org/fhir/uv/cpg/StructureDefinition/cpg-input-description';
const CPG_FEATURE_EXPRESSION = 'http://hl7.org/fhir/uv/cpg/StructureDefinition/cpg-featureExpression';
const ITEM_CONTROL = 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl';

const workflowPlanDef = loadFixture('heart-transplant.json');
const qPlanDef = loadFixture('heart-transplant-questionnaire.json');

function generatePlanDef(overrides: any = {}): any {
  return {
    resourceType: 'PlanDefinition',
    extension: [{ url: CPG_GENERATE, valueBoolean: true }],
    action: [{ title: 'A', input: [] }],
    ...overrides,
  };
}

suite('isQuestionnairePlanDef()', () => {
  test('true for the questionnaire fixture', () => {
    expect(isQuestionnairePlanDef(qPlanDef)).to.be.true;
  });

  test('false for the workflow fixture', () => {
    expect(isQuestionnairePlanDef(workflowPlanDef)).to.be.false;
  });

  test('false for null/undefined and non-PlanDefinition resources', () => {
    expect(isQuestionnairePlanDef(undefined)).to.be.false;
    expect(isQuestionnairePlanDef(null)).to.be.false;
    expect(isQuestionnairePlanDef({ resourceType: 'Questionnaire' })).to.be.false;
  });

  test('false without the cpg-questionnaire-generate extension', () => {
    expect(isQuestionnairePlanDef(generatePlanDef({ extension: [] }))).to.be.false;
    expect(isQuestionnairePlanDef(generatePlanDef({ extension: undefined }))).to.be.false;
  });

  test('false when the extension is not valueBoolean=true', () => {
    expect(isQuestionnairePlanDef(generatePlanDef({ extension: [{ url: CPG_GENERATE, valueBoolean: false }] }))).to.be
      .false;
  });

  test('false when there are no actions', () => {
    expect(isQuestionnairePlanDef(generatePlanDef({ action: [] }))).to.be.false;
    expect(isQuestionnairePlanDef(generatePlanDef({ action: undefined }))).to.be.false;
  });

  test('false when any action has nested actions', () => {
    expect(isQuestionnairePlanDef(generatePlanDef({ action: [{ action: [{ title: 'child' }] }] }))).to.be.false;
  });

  test('true for a minimal generate PlanDefinition', () => {
    expect(isQuestionnairePlanDef(generatePlanDef())).to.be.true;
  });
});

suite('planDefToQuestionnaire()', () => {
  const converted = planDefToQuestionnaire(qPlanDef);

  test('produces a Questionnaire with copied metadata', () => {
    expect(converted.resourceType).to.equal('Questionnaire');
    expect(converted.status).to.equal(qPlanDef.status);
    expect(converted.date).to.equal(qPlanDef.date);
    expect(converted.publisher).to.equal(qPlanDef.publisher);
  });

  test('title comes from the first action, falling back to the PlanDefinition title', () => {
    expect(converted.title).to.equal(qPlanDef.action[0].title || qPlanDef.title);
  });

  test('produces one boolean, required item per action input with sequential linkIds', () => {
    const inputs = qPlanDef.action[0].input;
    expect(converted.item).to.have.length(inputs.length);
    converted.item.forEach((item: any, i: number) => {
      expect(item.linkId).to.equal(`input-${i + 1}`);
      expect(item.type).to.equal('boolean');
      expect(item.required).to.be.true;
    });
  });

  test('item text comes from the cpg-input-text extension', () => {
    const inputs = qPlanDef.action[0].input;
    converted.item.forEach((item: any, i: number) => {
      const textExt = (inputs[i].extension || []).find((e: any) => e.url === CPG_INPUT_TEXT);
      expect(item.text).to.equal(textExt?.valueString || `Question ${i + 1}`);
    });
  });

  test('maps description to a help itemControl and carries featureExpression', () => {
    const inputs = qPlanDef.action[0].input;
    converted.item.forEach((item: any, i: number) => {
      const exts = inputs[i].extension || [];
      const desc = exts.find((e: any) => e.url === CPG_INPUT_DESCRIPTION);
      const feature = exts.find((e: any) => e.url === CPG_FEATURE_EXPRESSION);
      const control = (item.extension || []).find((e: any) => e.url === ITEM_CONTROL);
      const carried = (item.extension || []).find((e: any) => e.url === CPG_FEATURE_EXPRESSION);
      if (desc?.valueMarkdown || desc?.valueString) {
        expect(control.valueCodeableConcept.coding[0].code).to.equal('help');
        expect(control.valueCodeableConcept.text).to.equal(desc.valueMarkdown || desc.valueString);
      } else {
        expect(control).to.be.undefined;
      }
      if (feature?.valueExpression) {
        expect(carried.valueExpression).to.deep.equal(feature.valueExpression);
      } else {
        expect(carried).to.be.undefined;
      }
    });
  });

  test('rewrites a PlanDefinition- id prefix to Questionnaire-', () => {
    const q = planDefToQuestionnaire(generatePlanDef({ id: 'PlanDefinition-abc' }));
    expect(q.id).to.equal('Questionnaire-abc');
  });

  test('omits id when the PlanDefinition has none; falls back to default title and Question N text', () => {
    const q = planDefToQuestionnaire(generatePlanDef({ action: [{ input: [{}] }] }));
    expect(q).to.not.have.property('id');
    expect(q.title).to.equal('Generated Questionnaire');
    expect(q.item[0].text).to.equal('Question 1');
  });

  test('throws when the PlanDefinition has no actions', () => {
    expect(() => planDefToQuestionnaire({ resourceType: 'PlanDefinition', action: [] })).to.throw(
      'PlanDefinition has no actions',
    );
  });
});
