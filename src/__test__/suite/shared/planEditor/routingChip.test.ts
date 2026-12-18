import { expect } from 'chai';
import { DEFINITION_BADGES, routingChip } from '../../../../shared/planEditor/routingChip';
import type { DefinitionKind, Outcome } from '../../../../shared/planEditor/graphTransform';

suite('routingChip()', () => {
  test('outcome children get their outcome pill', () => {
    const cases: [Outcome, string][] = [
      ['approved', 'approved'],
      ['denied', 'denied'],
      ['pending', 'pending'],
      ['neutral', 'outcome'],
    ];
    for (const [outcome, label] of cases) {
      expect(routingChip({ type: 'terminal', data: { outcome } })).to.deep.equal({ label, styleKey: outcome });
    }
  });

  test('definition children get the definition style with their badge text', () => {
    const kinds: DefinitionKind[] = ['activity', 'subplan', 'questionnaire', 'unresolved'];
    for (const definitionKind of kinds) {
      expect(routingChip({ type: 'definition', data: { definitionKind } })).to.deep.equal({
        label: DEFINITION_BADGES[definitionKind].toLowerCase(),
        styleKey: 'definition',
      });
    }
  });

  test('outcome wins over definition kind; anything else is unknown', () => {
    expect(routingChip({ type: 'definition', data: { outcome: 'denied', definitionKind: 'outcome' } }).styleKey).to.equal('denied');
    expect(routingChip({ type: 'decision', data: {} })).to.deep.equal({ label: 'unknown', styleKey: 'unknown' });
  });
});
