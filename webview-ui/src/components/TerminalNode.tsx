import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { NodeData } from './nodeTypes'
import { ACTIVE_HALO_STYLE } from './nodeTypes'

type Props = NodeProps & { data: NodeData }

const OUTCOME_STYLES: Record<string, { bg: string; color: string; label: string }> = {
  approved: { bg: '#1a734e', color: '#fff', label: 'APPROVED' },
  denied: { bg: '#78264f', color: '#fff', label: 'DENIED' },
  pending: { bg: '#f7ae6a', color: '#000', label: 'PENDING' },
}

function TerminalNode({ data }: Props) {
  const style = OUTCOME_STYLES[data.outcome || ''] || { bg: '#888', color: '#fff', label: 'UNKNOWN' }
  const activeStyle = data.isActive ? ACTIVE_HALO_STYLE : {}

  return (
    <div
      style={{
        position: 'relative',
        background: style.bg,
        color: style.color,
        border: '2px solid transparent',
        borderRadius: '20px',
        minWidth: 180,
        padding: '8px 16px',
        fontSize: 12,
        textAlign: 'center',
        cursor: 'pointer',
        ...activeStyle,
      }}
      title={data.title}
      onClick={() => data.onClick?.()}
    >
      <div style={{ fontWeight: 700, fontSize: 10, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 2 }}>
        {style.label}
      </div>
      <div style={{ lineHeight: 1.3, maxWidth: '45ch', overflowWrap: 'break-word' }}>
        {data.title}
      </div>
      <Handle type="target" position={Position.Top} style={{ background: '#fff' }} />
    </div>
  )
}

export default memo(TerminalNode)
