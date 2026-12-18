import { useState } from 'react'
import type { ActivitySummary } from '@shared/activitySummary'

interface Props {
  summary: ActivitySummary
  canonical?: string
}

/**
 * Details of the ActivityDefinition a node routes to (ADR-0002 §2.4): what the step orders.
 * Collapsible with a real button, so it works from the keyboard. Only rows with values are shown.
 */
export default function ActivityCard({ summary, canonical }: Props) {
  const [open, setOpen] = useState(true)
  const intentPriority = [summary.intent, summary.priority].filter(Boolean).join(' / ')

  return (
    <div className="activity-card" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="activity-card-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? '▾' : '▸'} Activity
      </button>

      {open && (
        <div className="activity-card-body">
          {summary.title && <div className="activity-card-title">{summary.title}</div>}
          {canonical && <div className="activity-card-canonical">{canonical}</div>}

          {summary.kind && (
            <div className="activity-card-row">
              <span className="activity-card-label">Kind</span>
              <span>{summary.kind}</span>
            </div>
          )}
          {intentPriority && (
            <div className="activity-card-row">
              <span className="activity-card-label">Intent</span>
              <span>{intentPriority}</span>
            </div>
          )}
          {summary.codes.length > 0 && (
            <div className="activity-card-row">
              <span className="activity-card-label">Code</span>
              <span className="activity-card-list">
                {summary.codes.map((c, i) => (
                  <span key={i}>{c}</span>
                ))}
              </span>
            </div>
          )}
          {summary.products.length > 0 && (
            <div className="activity-card-row">
              <span className="activity-card-label">Product</span>
              <span className="activity-card-list">
                {summary.products.map((c, i) => (
                  <span key={i}>{c}</span>
                ))}
              </span>
            </div>
          )}
          {summary.description && (
            <div className="activity-card-desc" title={summary.descriptionFull}>
              {summary.description}
            </div>
          )}
          {summary.dynamicValues.length > 0 && (
            <div className="activity-card-section">
              <div className="activity-card-label">Filled in by CQL</div>
              {summary.dynamicValues.map((dv, i) => (
                <div key={i} className="activity-card-dv">
                  {dv.path} ← {dv.expression}
                  {dv.language ? ` (${dv.language})` : ''}
                </div>
              ))}
              {summary.dynamicValuesOmitted ? (
                <div className="activity-card-more">+{summary.dynamicValuesOmitted} more</div>
              ) : null}
            </div>
          )}
          {summary.libraries.length > 0 && (
            <div className="activity-card-section">
              <div className="activity-card-label">Library</div>
              {summary.libraries.map((l, i) => (
                <div key={i} className="activity-card-canonical">{l}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
