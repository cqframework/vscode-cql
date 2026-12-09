import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { NodeData } from './nodeTypes'
import {
  ACTIVE_HALO_STYLE,
  DEFINITION_BADGES,
  DEFINITION_BADGE_STYLE,
  UNRESOLVED_MARKER_STYLE,
  UNRESOLVED_TOOLTIP,
} from './nodeTypes'

type Props = NodeProps & { data: NodeData }

function DecisionNode({ data }: Props) {
  const activeStyle = data.isActive ? ACTIVE_HALO_STYLE : {}

  return (
    <div
      className="react-flow__node-decision"
      style={{
        position: 'relative',
        background: '#b1e2f2',
        color: '#000',
        border: '2px solid #7ba5b8',
        borderRadius: '8px',
        minWidth: 220,
        maxWidth: 300,
        padding: '8px 12px',
        fontSize: 12,
        fontWeight: 600,
        textAlign: 'center',
        cursor: 'pointer',
        ...activeStyle,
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
        </div>
      )}
      <Handle type="target" position={Position.Top} style={{ background: '#555' }} />
      <Handle type="source" position={Position.Bottom} style={{ background: '#555' }} />
    </div>
  )
}

export default memo(DecisionNode)
