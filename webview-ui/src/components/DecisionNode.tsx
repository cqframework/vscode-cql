import { memo, type CSSProperties } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { NodeData } from './nodeTypes'
import OpenDefinitionButton from './OpenDefinitionButton'
import {
  ACTIVE_HALO_STYLE,
  DECISION_BOX_STYLE,
  SUBPLAN_STACK_SHADOW,
  DEFINITION_BADGES,
  DEFINITION_BADGE_STYLE,
  UNRESOLVED_MARKER_STYLE,
  UNRESOLVED_TOOLTIP,
} from './nodeTypes'

type Props = NodeProps & { data: NodeData }

function DecisionNode({ data }: Props) {
  // A decision that routes to a sub-plan gets the same stacked-card edge as a SUB-PLAN node.
  const stacked = data.definitionKind === 'subplan'
  const activeStyle: CSSProperties = data.isActive ? ACTIVE_HALO_STYLE : {}
  const boxShadow = [stacked ? SUBPLAN_STACK_SHADOW : undefined, activeStyle.boxShadow]
    .filter(Boolean)
    .join(', ')

  return (
    <div
      className="react-flow__node-decision"
      style={{
        position: 'relative',
        ...DECISION_BOX_STYLE,
        minWidth: 220,
        maxWidth: 300,
        padding: '8px 12px',
        fontSize: 12,
        fontWeight: 600,
        textAlign: 'center',
        cursor: 'pointer',
        ...activeStyle,
        ...(boxShadow ? { boxShadow } : {}),
      }}
      title={data.description}
      onClick={() => data.onClick?.()}
    >
      <div style={{ lineHeight: 1.3, maxWidth: '45ch', overflowWrap: 'break-word' }}>
        {data.title}
      </div>
      {data.definitionKind && (
        // A decision can also carry a definitionCanonical (ADR-0002 §2.1); show where it routes.
        <div
          style={{ marginTop: 4, fontSize: 10, fontWeight: 400 }}
          title={[data.definitionCanonical, data.definitionUnresolved ? UNRESOLVED_TOOLTIP : undefined].filter(Boolean).join('\n')}
        >
          <span style={DEFINITION_BADGE_STYLE}>{DEFINITION_BADGES[data.definitionKind]}</span>
          {data.definitionTitle && <span style={{ marginLeft: 4 }}>{data.definitionTitle}</span>}
          {data.definitionUnresolved && (
            <span style={UNRESOLVED_MARKER_STYLE} aria-label={UNRESOLVED_TOOLTIP}>!</span>
          )}
          {data.onOpenDefinition && (
            <OpenDefinitionButton data={data} style={{ marginTop: 0, marginLeft: 6 }} />
          )}
        </div>
      )}
      <Handle type="target" position={Position.Top} style={{ background: '#555' }} />
      <Handle type="source" position={Position.Bottom} style={{ background: '#555' }} />
    </div>
  )
}

export default memo(DecisionNode)
