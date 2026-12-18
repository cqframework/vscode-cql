import type { CSSProperties } from 'react'
import type { Outcome, CqlRef, DefinitionKind } from '@shared/graphTransform'
import type { ActivitySummary } from '@shared/activitySummary'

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
  definitionActivity?: ActivitySummary
  depth: number
  conditionExpression?: string
  isActive?: boolean
  onClick?: () => void
  /** Set for sub-plan nodes (canOpenDefinition): opens the target PlanDefinition beside this viewer. */
  onOpenDefinition?: () => void
}

export { DEFINITION_BADGES } from '@shared/routingChip'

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

export const BORDER_COLOR = 'var(--vscode-focusBorder, #007acc)'
export const MUTED_BORDER = 'var(--vscode-panelBorder, #999)'

/**
 * Second card peeking out behind a sub-plan node. Shared by DefinitionNode and DecisionNode (a
 * decision that routes to a sub-plan) and by the legend, so they can't drift. The first layer is a
 * gap in the editor background, the second the card edge.
 */
export const SUBPLAN_STACK_SHADOW = `4px 4px 0 -1px var(--vscode-editor-background, #fff), 4px 4px 0 1px ${MUTED_BORDER}`

/**
 * Definition node style per kind (ADR-0002 §2.2). Each kind differs by border style, not color
 * alone: activity = dashed, sub-plan = double border on a "stacked card", questionnaire = solid,
 * unknown target = dotted.
 */
export const DEFINITION_KIND_STYLES: Record<DefinitionKind, CSSProperties> = {
  'outcome-plan': { border: `2px solid ${BORDER_COLOR}` }, // not drawn as definition nodes (TerminalNodes)
  outcome: { border: `2px solid ${BORDER_COLOR}` }, // not drawn as definition nodes, kept for completeness
  activity: { border: `2px dashed ${BORDER_COLOR}` },
  subplan: {
    border: `4px double ${BORDER_COLOR}`,
    boxShadow: SUBPLAN_STACK_SHADOW,
  },
  questionnaire: { border: `2px solid ${BORDER_COLOR}` },
  unresolved: { border: `2px dotted ${MUTED_BORDER}` },
}

/** Decision node box (fill, border, radius); layout props stay in DecisionNode. */
export const DECISION_BOX_STYLE: CSSProperties = {
  background: '#b1e2f2',
  color: '#000',
  border: '2px solid #7ba5b8',
  borderRadius: '8px',
}

/** Input (question) node box. */
export const INPUT_BOX_STYLE: CSSProperties = {
  background: '#ed8eda',
  color: '#000',
  border: '2px solid #c56bb3',
  borderRadius: '8px',
}

export const DEFINITION_BOX_STYLE: CSSProperties = {
  background: 'var(--vscode-editor-background, #fff)',
  color: 'var(--vscode-editor-foreground, #333)',
  borderRadius: 4,
}

/** Outcome pill style per outcome (TerminalNode and the legend). */
export const OUTCOME_STYLES: Record<string, { bg: string; color: string; label: string; border?: string }> = {
  // Neutral: theme colors, so it reads in light, dark and high-contrast; told apart by its OUTCOME
  // badge text and dashed border, not color alone.
  neutral: {
    bg: 'var(--vscode-badge-background, #616161)',
    color: 'var(--vscode-badge-foreground, #fff)',
    label: 'OUTCOME',
    border: '2px dashed var(--vscode-contrastBorder, var(--vscode-focusBorder, #007acc))',
  },
  approved: { bg: '#1a734e', color: '#fff', label: 'APPROVED' },
  denied: { bg: '#78264f', color: '#fff', label: 'DENIED' },
  pending: { bg: '#f7ae6a', color: '#000', label: 'PENDING' },
}
