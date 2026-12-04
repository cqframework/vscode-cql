import { useCallback } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  BaseRenderer,
  RendererThemeProvider,
  useBuildForm,
  useRendererQueryClient,
  useQuestionnaireResponseStore,
} from '@aehrc/smart-forms-renderer'

function QuestionnaireForm({
  questionnaire,
  onSaveResponse,
  onShowGraph,
}: {
  questionnaire: any
  onSaveResponse: (response: any) => void
  onShowGraph?: () => void
}) {
  const isReady = useBuildForm({ questionnaire })
  const updatableResponse = useQuestionnaireResponseStore.use.updatableResponse()

  const handleSave = useCallback(() => {
    if (updatableResponse) {
      onSaveResponse(updatableResponse)
    }
  }, [updatableResponse, onSaveResponse])

  if (isReady) {
    return (
      <div className="app-loading">
        <p>Loading Questionnaire...</p>
      </div>
    )
  }

  return (
    <div className="questionnaire-view">
      <div className="app-toolbar questionnaire-toolbar">
        <span className="app-title">Questionnaire Preview</span>
        {onShowGraph && (
          <div className="app-controls">
            <button className="mode-btn" onClick={onShowGraph} title="Show the PlanDefinition as a graph">
              Graph
            </button>
            <button className="mode-btn active" title="Showing the Questionnaire generated from this PlanDefinition">
              Questionnaire
            </button>
            <span className="toolbar-separator" />
          </div>
        )}
        <button className="mode-btn" onClick={handleSave}>
          Save Response
        </button>
      </div>
      <div className="questionnaire-body">
        <RendererThemeProvider>
          <BaseRenderer />
        </RendererThemeProvider>
      </div>
    </div>
  )
}

export function QuestionnaireView({
  questionnaire,
  onSaveResponse,
  onShowGraph,
}: {
  questionnaire: any
  onSaveResponse: (response: any) => void
  /** Set for questionnaire-style PlanDefinitions: shows a Graph / Questionnaire toggle. */
  onShowGraph?: () => void
}) {
  const queryClient = useRendererQueryClient()
  return (
    <QueryClientProvider client={queryClient}>
      <QuestionnaireForm questionnaire={questionnaire} onSaveResponse={onSaveResponse} onShowGraph={onShowGraph} />
    </QueryClientProvider>
  )
}
