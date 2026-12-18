import { useState } from 'react'
import CqlDrawer from './CqlDrawer'
import type { GraphNode } from '@shared/graphTransform'
import { DEFINITION_BADGE_STYLE } from './nodeTypes'
import { routingChip } from '@shared/routingChip'
import type { CqlIndexMap } from './CqlDrawer'
import ActivityCard from './ActivityCard'

interface Props {
  node: GraphNode
  cqlIndex: CqlIndexMap
  outcomes?: GraphNode[]
  isActive: boolean
  onClick: () => void
}

export default function ActionCell({ node, cqlIndex, outcomes, isActive, onClick }: Props) {
  const [cqlOpen, setCqlOpen] = useState(false)

  return (
    <div
      id={`cell-${node.id}`}
      data-node-id={node.id}
      className={`action-cell${isActive ? ' active' : ''}`}
      onClick={onClick}
    >
      <div className="action-cell-title">{node.data.title}</div>
      {node.data.description && (
        <div className="action-cell-desc">{node.data.description}</div>
      )}
      <div className="action-cell-depth-indent">Depth {node.data.depth}</div>

      {node.data.inputQuestions && node.data.inputQuestions.length > 0 && (
        <div className="action-cell-inputs">
          {node.data.inputQuestions.map((q, i) => (
            <div key={i} className="action-cell-input">{q}</div>
          ))}
        </div>
      )}

      {node.data.conditionExpression && (
        <div className="action-cell-condition">
          Condition: {node.data.conditionExpression}
        </div>
      )}

      {outcomes && outcomes.length > 0 && (
        <div className="action-cell-outcomes">
          {outcomes.map((outcome) => {
            const chip = routingChip(outcome)
            return (
              <span
                key={outcome.id}
                className={`outcome-badge ${chip.styleKey}`}
                // Same style object as the graph's definition badges, so the two can't drift.
                style={chip.styleKey === 'definition' ? DEFINITION_BADGE_STYLE : undefined}
                title={outcome.data.definitionCanonical}
              >
                {chip.label}
              </span>
            )
          })}
        </div>
      )}

      {isActive && node.data.definitionKind === 'activity' && node.data.definitionActivity && (
        <ActivityCard summary={node.data.definitionActivity} canonical={node.data.definitionCanonical} />
      )}

      {node.data.cqlRefs.length > 0 && (
        <CqlDrawer
          cqlRefs={node.data.cqlRefs}
          cqlIndex={cqlIndex}
          isOpen={cqlOpen}
          onToggle={() => setCqlOpen(!cqlOpen)}
        />
      )}
    </div>
  )
}
