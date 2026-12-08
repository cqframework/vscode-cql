import dagre from 'dagre'
import type { GraphNode, GraphEdge } from '@shared/graphTransform'

const DEFAULT_NODE_WIDTH = 220
const DEFAULT_NODE_HEIGHT = 80

export type LayoutDirection = 'TB' | 'LR'

export function layoutGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  direction: LayoutDirection = 'TB',
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({
    rankdir: direction,
    ranksep: 80,
    nodesep: 40,
    marginx: 20,
    marginy: 20,
  })

  for (const node of nodes) {
    g.setNode(node.id, {
      width: node.width || DEFAULT_NODE_WIDTH,
      height: node.height || DEFAULT_NODE_HEIGHT,
    })
  }

  for (const edge of edges) {
    g.setEdge(edge.source, edge.target)
  }

  dagre.layout(g)

  return {
    nodes: nodes.map((node) => {
      const pos = g.node(node.id)
      const w = node.width || DEFAULT_NODE_WIDTH
      const h = node.height || DEFAULT_NODE_HEIGHT
      return {
        ...node,
        position: {
          x: pos.x - w / 2,
          y: pos.y - h / 2,
        },
      }
    }),
    edges,
  }
}
