import { memo, type CSSProperties } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { DefinitionKind } from '@shared/graphTransform'
import type { NodeData } from './nodeTypes'
import {
  ACTIVE_HALO_STYLE,
  DEFINITION_BADGES,
  DEFINITION_BADGE_STYLE,
  UNRESOLVED_MARKER_STYLE,
  UNRESOLVED_TOOLTIP,
} from './nodeTypes'

type Props = NodeProps & { data: NodeData }

const BORDER_COLOR = 'var(--vscode-focusBorder, #007acc)'
const MUTED_BORDER = 'var(--vscode-panelBorder, #999)'

/**
 * A leaf whose definitionCanonical routes to an ActivityDefinition, sub-PlanDefinition or
 * Questionnaire (ADR-0002 §2.2). Each kind differs by badge and border style, not color alone:
 * activity = dashed, sub-plan = double border on a "stacked card", questionnaire = solid,
 * unknown target = dotted.
 */
const KIND_STYLES: Record<DefinitionKind, CSSProperties> = {
  outcome: { border: `2px solid ${BORDER_COLOR}` }, // not drawn here (outcomes are TerminalNodes), kept for completeness
  activity: { border: `2px dashed ${BORDER_COLOR}` },
  subplan: {
    border: `4px double ${BORDER_COLOR}`,
    // Second card peeking out behind the first.
    boxShadow: `4px 4px 0 -1px var(--vscode-editor-background, #fff), 4px 4px 0 1px ${MUTED_BORDER}`,
  },
  questionnaire: { border: `2px solid ${BORDER_COLOR}` },
  unresolved: { border: `2px dotted ${MUTED_BORDER}` },
}

function DefinitionNode({ data }: Props) {
  const kind = data.definitionKind ?? 'unresolved'
  const kindStyle = KIND_STYLES[kind]
  // Keep the kind's border style when active: only take the halo's color and glow.
  const activeStyle: CSSProperties = data.isActive
    ? {
        borderColor: '#d4a017',
        boxShadow: [kindStyle.boxShadow, ACTIVE_HALO_STYLE.boxShadow].filter(Boolean).join(', '),
      }
    : {}
  const tooltip = [data.definitionCanonical, data.definitionUnresolved ? UNRESOLVED_TOOLTIP : undefined]
    .filter(Boolean)
    .join('\n')

  return (
    <div
      style={{
        position: 'relative',
        background: 'var(--vscode-editor-background, #fff)',
        color: 'var(--vscode-editor-foreground, #333)',
        borderRadius: 4,
        minWidth: 200,
        maxWidth: 280,
        padding: '6px 12px',
        fontSize: 12,
        textAlign: 'center',
        cursor: 'pointer',
        ...kindStyle,
        ...activeStyle,
      }}
      title={tooltip}
      onClick={() => data.onClick?.()}
    >
      <div style={{ marginBottom: 3 }}>
        <span style={DEFINITION_BADGE_STYLE}>{DEFINITION_BADGES[kind]}</span>
        {data.definitionUnresolved && (
          <span style={UNRESOLVED_MARKER_STYLE} title={UNRESOLVED_TOOLTIP} aria-label={UNRESOLVED_TOOLTIP}>
            !
          </span>
        )}
      </div>
      <div style={{ lineHeight: 1.3, maxWidth: '45ch', overflowWrap: 'break-word' }}>{data.title}</div>
      {data.definitionTitle && (
        <div
          style={{
            fontSize: 11,
            lineHeight: 1.3,
            color: 'var(--vscode-descriptionForeground, #666)',
            overflowWrap: 'break-word',
          }}
        >
          {data.definitionTitle}
        </div>
      )}
      {kind === 'subplan' && data.onOpenDefinition && (
        <button
          className="mode-btn nodrag"
          style={{ marginTop: 4, fontSize: 11 }}
          title={`Open ${data.definitionTitle ?? data.definitionCanonical} beside this view`}
          onClick={(e) => {
            // Don't select the node, highlight its JSON or open the CQL drawer (ADR-0002 §2.3).
            e.stopPropagation()
            data.onOpenDefinition?.()
          }}
        >
          Open
        </button>
      )}
      <Handle type="target" position={Position.Top} style={{ background: '#555' }} />
    </div>
  )
}

export default memo(DefinitionNode)
