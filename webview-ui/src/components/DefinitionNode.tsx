import { memo, type CSSProperties } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { NodeData } from './nodeTypes'
import OpenDefinitionButton from './OpenDefinitionButton'
import {
  ACTIVE_HALO_STYLE,
  DEFINITION_BOX_STYLE,
  DEFINITION_KIND_STYLES,
  DEFINITION_BADGES,
  DEFINITION_BADGE_STYLE,
  UNRESOLVED_MARKER_STYLE,
  UNRESOLVED_TOOLTIP,
} from './nodeTypes'

type Props = NodeProps & { data: NodeData }

function DefinitionNode({ data }: Props) {
  const kind = data.definitionKind ?? 'unresolved'
  const kindStyle = DEFINITION_KIND_STYLES[kind]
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
        ...DEFINITION_BOX_STYLE,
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
      {data.onOpenDefinition && <OpenDefinitionButton data={data} />}
      <Handle type="target" position={Position.Top} style={{ background: '#555' }} />
    </div>
  )
}

export default memo(DefinitionNode)
