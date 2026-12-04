import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { NodeData } from './nodeTypes'

type Props = NodeProps & { data: NodeData }

function InputNode({ data }: Props) {
  return (
    <div
      style={{
        background: '#ed8eda',
        color: '#000',
        border: '2px solid #c56bb3',
        borderRadius: '8px',
        minWidth: 180,
        maxWidth: 260,
        padding: '6px 10px',
        fontSize: 11,
        textAlign: 'center',
        cursor: 'default',
      }}
      title={data.description}
    >
      <div style={{ fontWeight: 600, marginBottom: 2 }}>{data.title}</div>
      {data.inputQuestions?.map((q, i) => (
        <div key={i} style={{ fontSize: 10, color: '#555', lineHeight: 1.3 }}>{q}</div>
      ))}
      <Handle type="target" position={Position.Top} style={{ background: '#555' }} />
    </div>
  )
}

export default memo(InputNode)
