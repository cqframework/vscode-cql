import type { DefinitionKind, Outcome } from './graphTransform'

/** Badge text per definition kind (ADR-0002 §2.2). Outcome pills don't use it. */
export const DEFINITION_BADGES: Record<DefinitionKind, string> = {
  outcome: 'OUTCOME',
  'outcome-plan': 'OUTCOME',
  activity: 'ACTIVITY',
  subplan: 'SUB-PLAN',
  questionnaire: 'QUESTIONNAIRE',
  unresolved: 'DEFINITION',
}

/** 'definition' chips use the graph's definition badge style; the rest are outcome pills. */
export type ChipStyleKey = Outcome | 'definition' | 'unknown'

export interface RoutingChip {
  label: string
  styleKey: ChipStyleKey
}

/**
 * The chip a decision's cell shows for one child: the outcome pill when the child has an outcome,
 * else the definition badge for the kind it routes to.
 */
export function routingChip(child: {
  type?: string
  data: { outcome?: Outcome; definitionKind?: DefinitionKind }
}): RoutingChip {
  const { outcome, definitionKind } = child.data
  if (outcome) {
    return { label: outcome === 'neutral' ? 'outcome' : outcome, styleKey: outcome }
  }
  if (child.type === 'definition' && definitionKind) {
    return { label: DEFINITION_BADGES[definitionKind].toLowerCase(), styleKey: 'definition' }
  }
  return { label: 'unknown', styleKey: 'unknown' }
}
