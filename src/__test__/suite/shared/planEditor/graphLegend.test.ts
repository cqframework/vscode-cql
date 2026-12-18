import { expect } from 'chai';
import {
  DEFINITION_KIND_LEGEND,
  LEGEND_BOX_KINDS,
  OUTCOME_LEGEND,
} from '../../../../shared/planEditor/graphLegend';
import type { DefinitionKind, Outcome } from '../../../../shared/planEditor/graphTransform';

// Exhaustive lists of the union members; the Record<> types in graphLegend.ts already fail to
// compile when a member is missing, and these tests keep the lists below honest too.
const ALL_KINDS: Record<DefinitionKind, true> = {
  outcome: true,
  'outcome-plan': true,
  activity: true,
  subplan: true,
  questionnaire: true,
  unresolved: true,
};
const ALL_OUTCOMES: Record<Outcome, true> = { approved: true, denied: true, pending: true, neutral: true };

suite('graphLegend', () => {
  test('every DefinitionKind has a legend entry with a label and description', () => {
    for (const kind of Object.keys(ALL_KINDS) as DefinitionKind[]) {
      const entry = DEFINITION_KIND_LEGEND[kind];
      expect(entry, kind).to.not.equal(undefined);
      expect(entry.label, kind).to.not.equal('');
      expect(entry.description, kind).to.not.equal('');
    }
  });

  test('every Outcome has a legend entry with a label and description', () => {
    for (const outcome of Object.keys(ALL_OUTCOMES) as Outcome[]) {
      const entry = OUTCOME_LEGEND[outcome];
      expect(entry, outcome).to.not.equal(undefined);
      expect(entry.label, outcome).to.not.equal('');
      expect(entry.description, outcome).to.not.equal('');
    }
  });

  test('box rows cover every kind drawn as a definition node', () => {
    // outcome and outcome-plan are drawn as outcome pills (TerminalNode), the rest as boxes.
    expect([...LEGEND_BOX_KINDS].sort()).to.deep.equal(['activity', 'questionnaire', 'subplan', 'unresolved']);
  });
});
