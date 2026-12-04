import type { CSSProperties } from 'react'
import type { Outcome, CqlRef } from '@shared/graphTransform'

export interface NodeData {
  title: string
  description: string
  outcome?: Outcome
  cqlRefs: CqlRef[]
  inputQuestions?: string[]
  definitionCanonical?: string
  depth: number
  conditionExpression?: string
  isActive?: boolean
  onClick?: () => void
}

export const ACTIVE_HALO_STYLE: CSSProperties = {
  border: '2px solid #d4a017',
  boxShadow: [
    '0 0 0 3px rgba(212, 160, 23, 0.15)',
    '0 0 12px 2px rgba(212, 160, 23, 0.35)',
    '0 0 4px rgba(212, 160, 23, 0.55)',
  ].join(', '),
}
