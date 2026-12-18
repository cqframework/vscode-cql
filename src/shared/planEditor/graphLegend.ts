import type { DefinitionKind, Outcome } from './graphTransform'

/** One legend row: short label plus a one-line explanation. */
export interface LegendEntry {
  label: string
  description: string
}

/**
 * Legend text for the PlanDefinition graph. Records are keyed by the union types, so adding a
 * DefinitionKind or Outcome without a row fails to compile (and the unit test).
 */
export const OUTCOME_LEGEND: Record<Outcome, LegendEntry> = {
  approved: { label: 'APPROVED', description: 'Outcome PAA-Approved.' },
  denied: { label: 'DENIED', description: 'Outcome PAA-Denied.' },
  pending: { label: 'PENDING', description: 'Outcome PAA-Pending.' },
  neutral: { label: 'OUTCOME', description: 'A PlanDefinition that only states an outcome.' },
}

export const DEFINITION_KIND_LEGEND: Record<DefinitionKind, LegendEntry> = {
  outcome: { label: 'Outcome', description: 'A PAA-* target; drawn as an outcome pill.' },
  'outcome-plan': { label: 'Outcome plan', description: 'Drawn as the neutral OUTCOME pill.' },
  activity: { label: 'ACTIVITY', description: 'Dashed box; routes to an ActivityDefinition. Select it to see what it orders.' },
  subplan: {
    label: 'SUB-PLAN',
    description: 'Stacked card; routes to another PlanDefinition. Open shows it beside this view. Decisions that route to one get the stacked edge too.',
  },
  questionnaire: { label: 'QUESTIONNAIRE', description: 'Solid box; routes to a Questionnaire.' },
  unresolved: { label: 'DEFINITION', description: 'Dotted box; the target type is unknown.' },
}

/** Kinds that get their own box row; outcome kinds are shown by the outcome pills instead. */
export const LEGEND_BOX_KINDS: readonly DefinitionKind[] = ['subplan', 'activity', 'questionnaire', 'unresolved']

export const DECISION_LEGEND: LegendEntry = {
  label: 'Decision',
  description: 'An action with child actions. A badge row shows where it routes, if anywhere.',
}

export const INPUT_LEGEND: LegendEntry = {
  label: 'Input',
  description: 'The questions or data an action asks for.',
}

export const UNRESOLVED_LEGEND: LegendEntry = {
  label: '!',
  description: 'Target not found in the IG. Open on a missing sub-plan shows a warning.',
}

export const EDGE_LABEL_LEGEND: LegendEntry = {
  label: 'Has / No / Unknown',
  description: 'Edge labels, from the condition expression name prefix (Has, No, or containing Unknown).',
}

export const SELECTED_LEGEND: LegendEntry = {
  label: 'Selected',
  description: 'Gold halo on the node selected here or in the actions list.',
}
