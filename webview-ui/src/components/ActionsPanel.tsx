import { useEffect, useRef, type RefObject } from 'react'
import ActionCell from './ActionCell'
import type { GraphNode, GraphEdge } from '@shared/graphTransform'
import type { CqlIndexMap } from './CqlDrawer'

interface Props {
  nodes: GraphNode[]
  edges: GraphEdge[]
  cqlIndex: CqlIndexMap
  activeActionId: string | null
  onCellClick: (nodeId: string) => void
  onActionClick: (nodeId: string) => void
  programmaticScroll: RefObject<boolean>
}

export default function ActionsPanel({ nodes, edges, cqlIndex, activeActionId, onCellClick, onActionClick, programmaticScroll }: Props) {
  const panelRef = useRef<HTMLDivElement>(null)

  const sortedNodes = [...nodes].sort((a, b) => {
    if (a.type === 'decision' && b.type !== 'decision') return -1
    if (a.type !== 'decision' && b.type === 'decision') return 1
    return a.data.depth - b.data.depth
  })

  const childOutcomes = new Map<string, GraphNode[]>()
  for (const edge of edges) {
    const target = nodes.find((n) => n.id === edge.target)
    if (target && (target.type === 'terminal' || target.type === 'definition')) {
      const existing = childOutcomes.get(edge.source) || []
      existing.push(target)
      childOutcomes.set(edge.source, existing)
    }
  }

  useEffect(() => {
    const panel = panelRef.current
    if (!panel) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (programmaticScroll.current) return
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const id = entry.target.getAttribute('data-node-id')
            if (id) onCellClick(id)
            break
          }
        }
      },
      {
        root: panel,
        rootMargin: '-40% 0px -40% 0px',
        threshold: 0,
      },
    )

    const cells = panel.querySelectorAll('[data-node-id]')
    cells.forEach((cell) => observer.observe(cell))

    return () => observer.disconnect()
  }, [nodes, onCellClick, programmaticScroll])

  return (
    <div className="actions-panel" ref={panelRef}>
      {sortedNodes.map((node) => (
        <ActionCell
          key={node.id}
          node={node}
          cqlIndex={cqlIndex}
          outcomes={childOutcomes.get(node.id)}
          isActive={node.id === activeActionId}
          onClick={() => onActionClick(node.id)}
        />
      ))}
      {sortedNodes.length === 0 && (
        <div style={{ padding: '1em', color: '#888' }}>
          No actions in this PlanDefinition.
        </div>
      )}
    </div>
  )
}
