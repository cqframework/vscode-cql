import type { CSSProperties } from 'react'
import type { Outcome, CqlRef, DefinitionKind } from '@shared/graphTransform'

export interface NodeData {
  title: string
  description: string
  outcome?: Outcome
  cqlRefs: CqlRef[]
  inputQuestions?: string[]
  definitionCanonical?: string
  definitionKind?: DefinitionKind
  definitionUnresolved?: boolean
  definitionTitle?: string
  depth: number
  conditionExpression?: string
  isActive?: boolean
  onClick?: () => void
  /** Set for sub-plan nodes: opens the target PlanDefinition beside this viewer. */
  onOpenDefinition?: () => void
}

/** Badge text per definition kind (ADR-0002 §2.2). Outcome pills don't use it. */
export const DEFINITION_BADGES: Record<DefinitionKind, string> = {
  outcome: 'OUTCOME',
  activity: 'ACTIVITY',
  subplan: 'SUB-PLAN',
  questionnaire: 'QUESTIONNAIRE',
  unresolved: 'DEFINITION',
}

export const UNRESOLVED_TOOLTIP = 'not found in IG'

/** Theme-aware badge used on definition and decision nodes. */
export const DEFINITION_BADGE_STYLE: CSSProperties = {
  display: 'inline-block',
  background: 'var(--vscode-badge-background, #616161)',
  color: 'var(--vscode-badge-foreground, #fff)',
  borderRadius: 3,
  padding: '1px 6px',
  fontSize: 9,
  fontWeight: 700,
  letterSpacing: 1,
}

export const UNRESOLVED_MARKER_STYLE: CSSProperties = {
  display: 'inline-block',
  marginLeft: 6,
  width: 14,
  height: 14,
  lineHeight: '12px',
  borderRadius: '50%',
  border: '1px solid var(--vscode-editorWarning-foreground, #bf8803)',
  color: 'var(--vscode-editorWarning-foreground, #bf8803)',
  fontSize: 10,
  fontWeight: 700,
  textAlign: 'center',
  verticalAlign: 'middle',
}

export const ACTIVE_HALO_STYLE: CSSProperties = {
  border: '2px solid #d4a017',
  boxShadow: [
    '0 0 0 3px rgba(212, 160, 23, 0.15)',
    '0 0 12px 2px rgba(212, 160, 23, 0.35)',
    '0 0 4px rgba(212, 160, 23, 0.55)',
  ].join(', '),
}
