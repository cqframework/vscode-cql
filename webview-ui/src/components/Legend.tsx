import type { CSSProperties, ReactNode } from 'react'
import { Panel } from '@xyflow/react'
import {
  DECISION_LEGEND,
  DEFINITION_KIND_LEGEND,
  EDGE_LABEL_LEGEND,
  INPUT_LEGEND,
  LEGEND_BOX_KINDS,
  OUTCOME_LEGEND,
  SELECTED_LEGEND,
  UNRESOLVED_LEGEND,
  type LegendEntry,
} from '@shared/graphLegend'
import type { Outcome } from '@shared/graphTransform'
import {
  ACTIVE_HALO_STYLE,
  DECISION_BOX_STYLE,
  DEFINITION_BADGES,
  DEFINITION_BOX_STYLE,
  DEFINITION_KIND_STYLES,
  INPUT_BOX_STYLE,
  OUTCOME_STYLES,
  UNRESOLVED_MARKER_STYLE,
  UNRESOLVED_TOOLTIP,
} from './nodeTypes'

export const LEGEND_PANEL_ID = 'graph-legend'

const OUTCOME_ORDER: Outcome[] = ['approved', 'denied', 'pending', 'neutral']

// Swatches reuse the real nodes' style constants; only the size is legend-specific.
const SWATCH_SIZE: CSSProperties = { width: 108, height: 22, boxSizing: 'border-box' }
const SWATCH_TEXT: CSSProperties = { fontSize: 9, fontWeight: 700, letterSpacing: 0.4, textAlign: 'center', lineHeight: '14px', whiteSpace: 'nowrap' }

function Row({ entry, swatch }: { entry: LegendEntry; swatch: ReactNode }) {
  return (
    <li className="legend-row">
      <span className="legend-swatch" aria-hidden="true">{swatch}</span>
      <span className="legend-text">
        <strong>{entry.label}</strong> <span className="legend-desc">{entry.description}</span>
      </span>
    </li>
  )
}

function Box({ style, children }: { style: CSSProperties; children?: ReactNode }) {
  return <div style={{ ...SWATCH_SIZE, ...style }}>{children}</div>
}

/** Collapsible-by-the-parent overlay explaining the node types; rendered inside <ReactFlow>. */
export default function Legend({ onClose }: { onClose: () => void }) {
  return (
    <Panel position="bottom-left" className="legend-panel">
      <div id={LEGEND_PANEL_ID} role="region" aria-label="Graph legend">
        <div className="legend-header">
          <span className="legend-title">Legend</span>
          <button className="legend-close" onClick={onClose} aria-label="Close legend" title="Close legend">
            ×
          </button>
        </div>
        <ul className="legend-list">
          <Row entry={DECISION_LEGEND} swatch={<Box style={{ ...DECISION_BOX_STYLE, borderRadius: 4 }} />} />
          <Row entry={INPUT_LEGEND} swatch={<Box style={{ ...INPUT_BOX_STYLE, borderRadius: 4 }} />} />
          {OUTCOME_ORDER.map((o) => {
            const s = OUTCOME_STYLES[o]
            return (
              <Row
                key={o}
                entry={OUTCOME_LEGEND[o]}
                swatch={
                  <Box style={{ background: s.bg, color: s.color, border: s.border ?? '2px solid transparent', borderRadius: 10 }}>
                    <div style={SWATCH_TEXT}>{s.label}</div>
                  </Box>
                }
              />
            )
          })}
          {LEGEND_BOX_KINDS.map((kind) => (
            <Row
              key={kind}
              entry={DEFINITION_KIND_LEGEND[kind]}
              swatch={
                <Box style={{ ...DEFINITION_BOX_STYLE, ...DEFINITION_KIND_STYLES[kind] }}>
                  <div style={SWATCH_TEXT}>{DEFINITION_BADGES[kind]}</div>
                </Box>
              }
            />
          ))}
          <Row
            entry={UNRESOLVED_LEGEND}
            swatch={<span style={{ ...UNRESOLVED_MARKER_STYLE, marginLeft: 0 }} title={UNRESOLVED_TOOLTIP}>!</span>}
          />
          <Row entry={EDGE_LABEL_LEGEND} swatch={<span style={{ fontSize: 10, fontWeight: 600 }}>Has</span>} />
          <Row
            entry={SELECTED_LEGEND}
            swatch={<Box style={{ ...DECISION_BOX_STYLE, borderRadius: 4, ...ACTIVE_HALO_STYLE }} />}
          />
        </ul>
      </div>
    </Panel>
  )
}
