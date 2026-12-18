import type { CSSProperties } from 'react'
import type { NodeData } from './nodeTypes'

interface Props {
  data: Pick<NodeData, 'definitionTitle' | 'definitionCanonical' | 'onOpenDefinition'>
  /** Merged over the default style, e.g. to sit inline in a badge row. */
  style?: CSSProperties
}

/**
 * The **Open** button on a node that routes to a sub-plan (ADR-0002 §2.3). Shared by
 * DefinitionNode and DecisionNode. A real <button>, so it is keyboard-focusable and activates on
 * Enter/Space, and it uses the theme's button styling (`mode-btn`) rather than the node's colors.
 */
export default function OpenDefinitionButton({ data, style }: Props) {
  return (
    <button
      className="mode-btn nodrag"
      style={{ marginTop: 4, fontSize: 11, ...style }}
      title={`Open ${data.definitionTitle ?? data.definitionCanonical} beside this view`}
      onClick={(e) => {
        // Don't select the node, highlight its JSON or open the CQL drawer (ADR-0002 §2.3).
        e.stopPropagation()
        data.onOpenDefinition?.()
      }}
    >
      Open
    </button>
  )
}
