import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { createTheme, StyledEngineProvider, ThemeProvider } from '@mui/material/styles'
import ScopedCssBaseline from '@mui/material/ScopedCssBaseline'
import { colorModeForBodyClasses, muiSurfaceColors, type ColorMode } from '@shared/colorMode'
import {
  BaseRenderer,
  rendererThemeComponentOverrides,
  rendererThemeOptions,
  useBuildForm,
  useRendererQueryClient,
  useQuestionnaireResponseStore,
} from '@aehrc/smart-forms-renderer'

function currentColorMode(): ColorMode {
  return colorModeForBodyClasses(document.body.className)
}

function readVsCodeVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name)
}

/**
 * The renderer's own RendererThemeProvider is hard-wired to a light palette, so build the
 * same theme here with palette.mode and surface/text colors resolved from the VS Code theme.
 * MUI does color math on palette values at render time and throws on var(...), so the CSS
 * variables are resolved to concrete colors (with safe fallbacks) rather than passed through.
 */
function VsCodeRendererTheme({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState(currentColorMode)
  // Bumped on every body class change so the colors are re-read after VS Code swaps themes.
  const [themeVersion, setThemeVersion] = useState(0)

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setMode(currentColorMode())
      setThemeVersion((v) => v + 1)
    })
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  const theme = useMemo(() => {
    const colors = muiSurfaceColors(readVsCodeVar, mode)
    const created = createTheme({
      ...rendererThemeOptions,
      palette: {
        ...rendererThemeOptions.palette,
        mode,
        text: {
          primary: colors.textPrimary,
          secondary: colors.textSecondary,
          disabled: colors.textDisabled,
        },
        background: { paper: colors.background, default: colors.background },
        divider: colors.divider,
      },
    })
    created.components = rendererThemeComponentOverrides(created)
    return created
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, themeVersion])

  return (
    <StyledEngineProvider injectFirst>
      <ThemeProvider theme={theme}>
        <ScopedCssBaseline enableColorScheme>{children}</ScopedCssBaseline>
      </ThemeProvider>
    </StyledEngineProvider>
  )
}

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
        <VsCodeRendererTheme>
          <BaseRenderer />
        </VsCodeRendererTheme>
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
