import { useMemo, useState, useEffect, useCallback, useRef } from 'react'
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  useReactFlow,
  useViewport,
  applyNodeChanges,
  applyEdgeChanges,
  type Node,
  type Edge,
  type NodeTypes,
  type NodeChange,
  type EdgeChange,
  MarkerType,
  type Viewport,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { layoutGraph, type LayoutDirection } from '../hooks/useDagreLayout'
import DecisionNode from './DecisionNode'
import TerminalNode from './TerminalNode'
import InputNode from './InputNode'
import DefinitionNode from './DefinitionNode'
import Legend from './Legend'
import { canOpenDefinition, type GraphNode, type GraphEdge, type NodePositionMap } from '@shared/graphTransform'

const nodeTypes: NodeTypes = {
  decision: DecisionNode,
  terminal: TerminalNode,
  input: InputNode,
  definition: DefinitionNode,
}

interface Props {
  nodes: GraphNode[]
  edges: GraphEdge[]
  activeActionId: string | null
  viewMode: LayoutDirection
  graphFocusVersion: number
  onNodeClick: (nodeId: string) => void
  savedPositions?: NodePositionMap
  savedViewport?: Viewport
  onPositionsChange?: (positions: NodePositionMap) => void
  onViewportChange?: (viewport: Viewport) => void
  /** Show the minimap in the corner of the canvas. Defaults to true. */
  showMiniMap?: boolean
  /** Called by a sub-plan node's Open button with its definitionCanonical. */
  onOpenDefinition?: (canonical: string) => void
  /** Show the legend overlay (bottom-left). Defaults to false. */
  showLegend?: boolean
  onCloseLegend?: () => void
}

function FitViewEffect({ version, nodeId, skipInitialFit, savedViewport }: {
  version: number
  nodeId: string | null
  skipInitialFit: boolean
  savedViewport?: Viewport
}) {
  const { fitView, setViewport } = useReactFlow()
  const hasInitialFit = useRef(false)
  const hasRestoredViewport = useRef(false)

  useEffect(() => {
    if (savedViewport && !hasRestoredViewport.current) {
      setViewport(savedViewport)
      hasRestoredViewport.current = true
      return
    }
    if (skipInitialFit && !hasInitialFit.current) {
      hasInitialFit.current = true
      return
    }
    if (!hasInitialFit.current) {
      fitView({ padding: 0.2, duration: 0 })
      hasInitialFit.current = true
    } else if (nodeId) {
      fitView({ nodes: [{ id: nodeId }], duration: 200, maxZoom: 1 })
    }
  }, [version, nodeId, fitView, skipInitialFit, savedViewport, setViewport])

  return null
}

function ZoomIndicator() {
  const { zoom } = useViewport()

  return (
    <div className="zoom-indicator">
      {Math.round(zoom * 100)}%
    </div>
  )
}

export default function FlowCanvas({
  nodes,
  edges,
  activeActionId,
  viewMode,
  graphFocusVersion,
  onNodeClick,
  savedPositions,
  savedViewport,
  onPositionsChange,
  onViewportChange,
  showMiniMap = true,
  onOpenDefinition,
  showLegend = false,
  onCloseLegend,
}: Props) {
  const userPositionsRef = useRef<NodePositionMap>({})
  const onPositionsChangeRef = useRef(onPositionsChange)
  const onViewportChangeRef = useRef(onViewportChange)
  onPositionsChangeRef.current = onPositionsChange
  onViewportChangeRef.current = onViewportChange

  const laidOut = useMemo(
    () => layoutGraph(nodes, edges, viewMode),
    [nodes, edges, viewMode],
  )

  const reactFlowNodes: Node[] = useMemo(
    () =>
      laidOut.nodes.map((n) => {
        const userPos = userPositionsRef.current[n.id]
        const savedPos = savedPositions?.[n.id]
        return {
          id: n.id,
          type: n.type,
          position: userPos || savedPos || n.position || { x: 0, y: 0 },
          data: {
            ...n.data,
            isActive: n.id === activeActionId,
            onClick: () => onNodeClick(n.id),
            onOpenDefinition:
              canOpenDefinition(n.data) && onOpenDefinition
                ? () => onOpenDefinition(n.data.definitionCanonical!)
                : undefined,
          },
          draggable: true,
        }
      }),
    [laidOut.nodes, activeActionId, onNodeClick, savedPositions, onOpenDefinition],
  )

  const reactFlowEdges: Edge[] = useMemo(
    () =>
      laidOut.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.label || undefined,
        animated: true,
        style: { stroke: '#888', strokeWidth: 1.5 },
        markerEnd: { type: MarkerType.ArrowClosed, color: '#888' },
        labelStyle: { fontSize: 11, fontWeight: 600, fill: '#555' },
        labelBgStyle: { fill: 'var(--vscode-editor-background, #fff)', fillOpacity: 0.8 },
        labelBgPadding: [6, 3],
        labelBgBorderRadius: 3,
      })),
    [laidOut.edges],
  )

  const [flowNodes, setFlowNodes] = useState(reactFlowNodes)
  const [flowEdges, setFlowEdges] = useState(reactFlowEdges)

  useEffect(() => {
    setFlowNodes(reactFlowNodes)
  }, [reactFlowNodes])

  useEffect(() => {
    setFlowEdges(reactFlowEdges)
  }, [reactFlowEdges])

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => setFlowNodes(nds => applyNodeChanges(changes, nds)),
    [],
  )

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => setFlowEdges(eds => applyEdgeChanges(changes, eds)),
    [],
  )

  const onNodeDragStop = useCallback((_event: any, node: Node) => {
    const pos = { x: node.position.x, y: node.position.y }
    userPositionsRef.current = { ...userPositionsRef.current, [node.id]: pos }
    onPositionsChangeRef.current?.(userPositionsRef.current)
  }, [])

  const onMoveEnd = useCallback((_event: any, viewport: Viewport) => {
    onViewportChangeRef.current?.(viewport)
  }, [])

  return (
    <div className="flow-canvas">
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={onNodeDragStop}
        onMoveEnd={onMoveEnd}
        nodeTypes={nodeTypes}
        minZoom={0.2}
        maxZoom={3}
        proOptions={{ hideAttribution: true }}
      >
        <FitViewEffect version={graphFocusVersion} nodeId={activeActionId} skipInitialFit={!!savedViewport} savedViewport={savedViewport} />
        <ZoomIndicator />
        <Background gap={20} />
        <Controls />
        {showLegend && <Legend onClose={() => onCloseLegend?.()} />}
        {showMiniMap && (
        <MiniMap
          nodeStrokeColor="#888"
          nodeColor={(node) => {
            const n = laidOut.nodes.find((x) => x.id === node.id)
            if (!n) return '#ccc'
            if (n.type === 'terminal') {
              if (n.data.outcome === 'approved') return '#1a734e'
              if (n.data.outcome === 'denied') return '#78264f'
              if (n.data.outcome === 'pending') return '#f7ae6a'
            }
            if (n.type === 'input') return '#ed8eda'
            if (n.type === 'definition') return '#c8c8c8'
            return '#b1e2f2' // decision
          }}
        />
        )}
      </ReactFlow>
    </div>
  )
}