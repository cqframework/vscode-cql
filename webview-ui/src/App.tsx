import { useState, useEffect, useCallback, useRef } from 'react'
import FlowCanvas from './components/FlowCanvas'
import ActionsPanel from './components/ActionsPanel'
import { LEGEND_PANEL_ID } from './components/Legend'
import { QuestionnaireView } from './components/QuestionnaireView'
import { planToGraph } from '@shared/graphTransform'
import type { PlanGraph, SavedLayout, NodePositionMap } from '@shared/graphTransform'
import type { CqlIndexMap } from './components/CqlDrawer'
import type { Viewport } from '@xyflow/react'
import { logInfo, logError } from './webviewLogger'
import { getVsCodeApi } from './vscodeApi'
import type { LayoutDirection } from './hooks/useDagreLayout'


type AppState =
  // `questionnaire` is set for questionnaire-style PlanDefinitions (cpg-questionnaire-generate); the
  // toolbar then offers a Graph / Questionnaire toggle.
  | { resourceType: 'PlanDefinition'; graph: PlanGraph; cqlIndex: CqlIndexMap; cqlExpressions: Set<string>; savedLayout?: SavedLayout; questionnaire?: any }
  | { resourceType: 'Questionnaire'; questionnaire: any }

function receiveMessage<T>(handler: (data: T) => void): () => void {
  const listener = (event: MessageEvent) => {
    handler(event.data)
  }
  window.addEventListener('message', listener)
  return () => window.removeEventListener('message', listener)
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [activeActionId, setActiveActionId] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<LayoutDirection>('TB')
  // For questionnaire-style PlanDefinitions: which view is shown. Always starts on the graph.
  const [display, setDisplay] = useState<'graph' | 'questionnaire'>('graph')
  // Minimap visibility, kept in the webview's own state so it survives the tab being hidden or reloaded.
  const [showMiniMap, setShowMiniMap] = useState<boolean>(
    () => (getVsCodeApi().getState() as { showMiniMap?: boolean } | undefined)?.showMiniMap ?? true,
  )
  const toggleMiniMap = useCallback(() => {
    setShowMiniMap(prev => {
      const next = !prev
      const api = getVsCodeApi()
      api.setState({ ...((api.getState() as object | undefined) ?? {}), showMiniMap: next })
      return next
    })
  }, [])
  // Legend overlay: collapsed by default; expanded state is kept in the webview state like the minimap.
  const [showLegend, setShowLegend] = useState<boolean>(
    () => (getVsCodeApi().getState() as { showLegend?: boolean } | undefined)?.showLegend ?? false,
  )
  const updateLegend = useCallback((next: boolean) => {
    setShowLegend(next)
    const api = getVsCodeApi()
    api.setState({ ...((api.getState() as object | undefined) ?? {}), showLegend: next })
  }, [])
  const legendButtonRef = useRef<HTMLButtonElement>(null)
  const closeLegend = useCallback(() => {
    updateLegend(false)
    legendButtonRef.current?.focus()
  }, [updateLegend])
  const [graphFocusVersion, setGraphFocusVersion] = useState(0)
  const isProgrammaticScroll = useRef(false)

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pendingSaveRef = useRef<{ positions?: NodePositionMap; viewport?: Viewport }>({})

  const scheduleSave = useCallback(() => {
    clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      const data = pendingSaveRef.current
      pendingSaveRef.current = {}
      if (data.positions || data.viewport) {
        getVsCodeApi().postMessage({
          type: 'SAVE_LAYOUT',
          positions: data.positions || {},
          viewport: data.viewport,
        })
      }
    }, 1000)
  }, [])

  const handlePositionsChange = useCallback((positions: NodePositionMap) => {
    pendingSaveRef.current.positions = positions
    scheduleSave()
  }, [scheduleSave])

  const handleViewportChange = useCallback((viewport: Viewport) => {
    pendingSaveRef.current.viewport = viewport
    scheduleSave()
  }, [scheduleSave])

  // Flush pending saves on close
  useEffect(() => {
    const flush = () => {
      clearTimeout(saveTimerRef.current)
      const data = pendingSaveRef.current
      if (data.positions || data.viewport) {
        getVsCodeApi().postMessage({
          type: 'SAVE_LAYOUT',
          positions: data.positions || {},
          viewport: data.viewport,
        })
      }
    }
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [])

  useEffect(() => {
    logInfo('Webview mounted, sending ready signal')

    // Signal to extension host that webview is mounted and listening
    getVsCodeApi().postMessage({ type: 'ready' })

    return receiveMessage<any>((data) => {
      if (data.type === 'UPDATE_DATA') {
        if (data.resourceType === 'Questionnaire') {
          logInfo('Received UPDATE_DATA for Questionnaire')
          setState({ resourceType: 'Questionnaire', questionnaire: data.questionnaire })
        } else {
          logInfo(`Received UPDATE_DATA (${data.planDef?.action?.length ?? 0} actions in PlanDefinition)`)
          const planDef = data.planDef
          const cqlIndex: CqlIndexMap = data.cqlIndex || {}
          // Target resolutions come from the extension host (ADR-0002 §2.1).
          const graph = planToGraph(planDef, data.definitions)

          logInfo(`Graph computed: ${graph.nodes.length} nodes, ${graph.edges.length} edges`)

          const exprs = new Set<string>()
          for (const lib of Object.values(cqlIndex)) {
            for (const name of Object.keys(lib)) {
              exprs.add(name)
            }
          }

          if (!data.questionnaire) setDisplay('graph')
          setState({ resourceType: 'PlanDefinition', graph, cqlIndex, cqlExpressions: exprs, savedLayout: data.savedLayout, questionnaire: data.questionnaire })
        }
      }
    })
  }, [])

  const handleCellClick = useCallback((nodeId: string) => {
    isProgrammaticScroll.current = true
    setActiveActionId(nodeId)
    setTimeout(() => {
      isProgrammaticScroll.current = false
    }, 300)
  }, [])

  const handleNodeClick = useCallback((nodeId: string) => {
    isProgrammaticScroll.current = true
    setActiveActionId(nodeId)
    document.getElementById(`cell-${nodeId}`)?.scrollIntoView({ behavior: 'smooth' })
    setTimeout(() => {
      isProgrammaticScroll.current = false
    }, 300)
  }, [])

  const handlePanelItemClick = useCallback((nodeId: string) => {
    setActiveActionId(nodeId)
    setGraphFocusVersion(v => v + 1)
  }, [])

  const handleOpenDefinition = useCallback((canonical: string) => {
    getVsCodeApi().postMessage({ type: 'OPEN_DEFINITION', canonical })
  }, [])

  const handleSaveResponse = useCallback((questionnaireResponse: any) => {
    getVsCodeApi().postMessage({
      type: 'SAVE_RESPONSE',
      questionnaireResponse,
    })
  }, [])

  if (!state) {
    return (
      <div className="app-loading">
        <p>Loading...</p>
      </div>
    )
  }

  if (state.resourceType === 'Questionnaire') {
    return <QuestionnaireView questionnaire={state.questionnaire} onSaveResponse={handleSaveResponse} />
  }

  if (state.questionnaire && display === 'questionnaire') {
    return (
      <QuestionnaireView
        questionnaire={state.questionnaire}
        onSaveResponse={handleSaveResponse}
        onShowGraph={() => setDisplay('graph')}
      />
    )
  }

  return (
    <div className="app">
      <div className="app-toolbar">
        <span className="app-title">PlanDefinition Graph</span>
        <span className="app-stats">
          {state.graph.nodes.length} nodes / {state.graph.edges.length} edges
        </span>
        <div className="app-controls">
          {state.questionnaire && (
            <>
              <button className="mode-btn active" title="Show the PlanDefinition as a graph">
                Graph
              </button>
              <button
                className="mode-btn"
                onClick={() => setDisplay('questionnaire')}
                title="Show the Questionnaire generated from this PlanDefinition"
              >
                Questionnaire
              </button>
              <span className="toolbar-separator" />
            </>
          )}
          <button
            className={`mode-btn${viewMode === 'TB' ? ' active' : ''}`}
            onClick={() => setViewMode('TB')}
            title="Top-to-bottom layout"
          >
            TB
          </button>
          <button
            className={`mode-btn${viewMode === 'LR' ? ' active' : ''}`}
            onClick={() => setViewMode('LR')}
            title="Left-to-right layout"
          >
            LR
          </button>
          <span className="toolbar-separator" />
          <button
            className={`mode-btn${showMiniMap ? ' active' : ''}`}
            onClick={toggleMiniMap}
            title={showMiniMap ? 'Hide the minimap' : 'Show the minimap'}
            aria-pressed={showMiniMap}
          >
            Minimap
          </button>
          <button
            ref={legendButtonRef}
            className={`mode-btn${showLegend ? ' active' : ''}`}
            onClick={() => updateLegend(!showLegend)}
            title={showLegend ? 'Hide the legend' : 'Show the legend'}
            aria-expanded={showLegend}
            aria-controls={LEGEND_PANEL_ID}
          >
            Legend
          </button>
        </div>
      </div>
      <div className="app-body">
        <ActionsPanel
          nodes={state.graph.nodes}
          edges={state.graph.edges}
          cqlIndex={state.cqlIndex}
          activeActionId={activeActionId}
          onCellClick={handleCellClick}
          onActionClick={handlePanelItemClick}
          programmaticScroll={isProgrammaticScroll}
        />
        <FlowCanvas
          nodes={state.graph.nodes}
          edges={state.graph.edges}
          activeActionId={activeActionId}
          viewMode={viewMode}
          graphFocusVersion={graphFocusVersion}
          onNodeClick={handleNodeClick}
          savedPositions={state.savedLayout?.positions}
          savedViewport={state.savedLayout?.viewport}
          onPositionsChange={handlePositionsChange}
          onViewportChange={handleViewportChange}
          showMiniMap={showMiniMap}
          onOpenDefinition={handleOpenDefinition}
          showLegend={showLegend}
          onCloseLegend={closeLegend}
        />
      </div>
    </div>
  )
}