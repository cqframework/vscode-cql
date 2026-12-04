export type Outcome = 'approved' | 'denied' | 'pending'

export interface CqlRef {
  library: string
  expression: string
}

export interface GraphNode {
  id: string
  type: 'decision' | 'terminal' | 'input'
  position?: { x: number; y: number }
  width?: number
  height?: number
  data: {
    title: string
    description: string
    outcome?: Outcome
    cqlRefs: CqlRef[]
    inputQuestions?: string[]
    definitionCanonical?: string
    depth: number
    conditionExpression?: string
    collapsed?: boolean
  }
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  label: 'Has' | 'No' | 'Unknown' | ''
}

export type NodePositionMap = Record<string, { x: number; y: number }>

export type ViewportData = {
  x: number
  y: number
  zoom: number
}

export interface SavedLayout {
  positions: NodePositionMap
  viewport?: ViewportData
}

export interface PlanGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
}

export interface LabelWarning {
  nodeId: string
  expression: string
  message: string
}

interface PlanAction {
  id?: string
  title?: string
  description?: string
  input?: Array<{
    extension?: Array<{
      url?: string
      valueString?: string
      valueExpression?: {
        language: string
        expression: string
        reference?: string
      }
    }>
    type?: string
    profile?: string[]
  }>
  condition?: Array<{
    kind: string
    expression?: {
      language?: string
      expression?: string
      reference?: string
    }
  }>
  definitionCanonical?: string
  action?: PlanAction[]
}

function stripVersion(canonical: string): string {
  return canonical.split('|')[0]
}

export function resolveOutcome(definitionCanonical: string): Outcome | undefined {
  const base = stripVersion(definitionCanonical)
  if (/PAA-Approved$/.test(base)) return 'approved'
  if (/PAA-Denied$/.test(base)) return 'denied'
  if (/PAA-Pending$/.test(base)) return 'pending'
  return undefined
}

export function isTerminal(action: PlanAction): boolean {
  const canonical = (action.definitionCanonical || '').split('|')[0]
  const isPaaMatch = /PAA-(Approved|Denied|Pending)$/.test(canonical)
  return isPaaMatch && !action.action?.length
}

export function resolveEdgeLabel(action: PlanAction): 'Has' | 'No' | 'Unknown' | '' {
  const expr = action.condition?.[0]?.expression?.expression || ''
  if (/^Has\s/.test(expr)) return 'Has'
  if (/^No\s/.test(expr)) return 'No'
  if (/\bUnknown\b/.test(expr)) return 'Unknown'
  return ''
}

export function validateLabels(graph: PlanGraph, cqlExpressions: Set<string>): LabelWarning[] {
  const warnings: LabelWarning[] = []
  for (const node of graph.nodes) {
    if (node.data.conditionExpression && !cqlExpressions.has(node.data.conditionExpression)) {
      warnings.push({
        nodeId: node.id,
        expression: node.data.conditionExpression,
        message: `Condition expression "${node.data.conditionExpression}" not found in CQL index`,
      })
    }
  }
  return warnings
}

const CHAR_W_12 = 6.0
const CHAR_W_11 = 5.5
const LINE_H_12 = 15.6
const LINE_H_11 = 14.3
const LINE_H_10 = 13

export function estimateNodeDimensions(
  type: GraphNode['type'],
  title: string,
  inputQuestions?: string[],
): { width: number; height: number } {
  const titleLen = title.length

  switch (type) {
    case 'decision': {
      const width = Math.min(Math.max(titleLen * CHAR_W_12 + 24, 220), 300)
      const charsPerLine = (width - 24) / CHAR_W_12
      const lines = Math.max(1, Math.ceil(titleLen / charsPerLine))
      const height = 16 + lines * LINE_H_12
      return { width: Math.round(width), height: Math.round(height) }
    }
    case 'terminal': {
      const width = Math.min(Math.max(titleLen * CHAR_W_12 + 32, 180), 280)
      const charsPerLine = (width - 32) / CHAR_W_12
      const lines = Math.max(1, Math.ceil(titleLen / charsPerLine))
      const height = 31 + lines * LINE_H_12
      return { width: Math.round(width), height: Math.round(height) }
    }
    case 'input': {
      const width = Math.min(Math.max(Math.max(titleLen * CHAR_W_11, (inputQuestions?.length || 0) > 0 ? 200 : 180), 180), 260)
      const charsPerLine = (width - 20) / CHAR_W_11
      const lines = Math.max(1, Math.ceil(titleLen / charsPerLine))
      const qHeight = (inputQuestions?.length || 0) * LINE_H_10
      const height = 12 + lines * LINE_H_11 + 2 + qHeight
      return { width: Math.round(width), height: Math.round(height) }
    }
  }
}

function extractCqlRefs(action: PlanAction): CqlRef[] {
  const refs: CqlRef[] = []

  for (const input of action.input || []) {
    for (const ext of input.extension || []) {
      if (ext.url?.includes('cpg-featureExpression') && ext.valueExpression) {
        refs.push({
          library: ext.valueExpression.reference || '',
          expression: ext.valueExpression.expression,
        })
      }
    }
  }

  for (const cond of action.condition || []) {
    if (cond.kind === 'applicability' && cond.expression?.expression) {
      refs.push({
        library: cond.expression.reference || '',
        expression: cond.expression.expression,
      })
    }
  }

  return refs
}

function extractInputQuestions(action: PlanAction): string[] {
  const questions: string[] = []
  for (const input of action.input || []) {
    for (const ext of input.extension || []) {
      if (ext.url?.includes('cpg-input-text') && ext.valueString) {
        questions.push(ext.valueString)
      }
    }
  }
  return questions
}

interface IdContext {
  used: Set<string>
  reserved: Set<string>
  counter: number
}

function collectActionIds(actions: PlanAction[], into: Set<string>): void {
  for (const a of actions) {
    if (a.id) into.add(a.id)
    if (a.action) collectActionIds(a.action, into)
  }
}

function assignId(ctx: IdContext, userId?: string): string {
  let id: string
  if (userId) {
    id = userId
    for (let n = 2; ctx.used.has(id); n++) {
      id = `${userId}~${n}`
      while (ctx.reserved.has(id)) id = `${userId}~${++n}`
    }
  } else {
    do {
      id = `n-${ctx.counter++}`
    } while (ctx.used.has(id) || ctx.reserved.has(id))
  }
  ctx.used.add(id)
  return id
}

function planActionsToGraph(
  actions: PlanAction[],
  ctx: IdContext,
  parentId?: string,
  depth = 0,
): PlanGraph {
  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []

  for (let i = 0; i < actions.length; i++) {
    const action = actions[i]
    const id = assignId(ctx, action.id)
    const title = action.title || 'Untitled Action'
    const description = action.description || ''
    const cqlRefs = extractCqlRefs(action)
    const inputQuestions = extractInputQuestions(action)
    const conditionExpression = action.condition?.[0]?.expression?.expression

    let node: GraphNode

    if (isTerminal(action)) {
      node = {
        id,
        type: 'terminal',
        data: {
          title,
          description,
          outcome: resolveOutcome(action.definitionCanonical || ''),
          cqlRefs,
          inputQuestions: inputQuestions.length > 0 ? inputQuestions : undefined,
          definitionCanonical: action.definitionCanonical,
          depth,
        },
      }
      const dims = estimateNodeDimensions(node.type, title, inputQuestions)
      node.width = dims.width
      node.height = dims.height
      nodes.push(node)

      if (parentId) {
        edges.push({
          id: `e-${parentId}-${id}`,
          source: parentId,
          target: id,
          label: resolveEdgeLabel(action),
        })
      }
    } else if (action.action && action.action.length > 0) {
      node = {
        id,
        type: 'decision',
        data: {
          title,
          description,
          cqlRefs,
          inputQuestions: inputQuestions.length > 0 ? inputQuestions : undefined,
          depth,
          conditionExpression,
        },
      }
      const dims = estimateNodeDimensions(node.type, title, inputQuestions)
      node.width = dims.width
      node.height = dims.height
      nodes.push(node)

      if (parentId) {
        edges.push({
          id: `e-${parentId}-${id}`,
          source: parentId,
          target: id,
          label: resolveEdgeLabel(action),
        })
      }

      const childGraph = planActionsToGraph(action.action, ctx, id, depth + 1)
      nodes.push(...childGraph.nodes)
      edges.push(...childGraph.edges)
    } else {
      // Leaf action without canonical (should not occur in well-formed data)
      node = {
        id,
        type: 'terminal',
        data: {
          title,
          description,
          cqlRefs,
          inputQuestions: inputQuestions.length > 0 ? inputQuestions : undefined,
          depth,
          conditionExpression,
        },
      }
      const dims = estimateNodeDimensions(node.type, title, inputQuestions)
      node.width = dims.width
      node.height = dims.height
      nodes.push(node)

      if (parentId) {
        edges.push({
          id: `e-${parentId}-${id}`,
          source: parentId,
          target: id,
          label: resolveEdgeLabel(action),
        })
      }
    }
  }

  return { nodes, edges }
}

export function planToGraph(planDef: any): PlanGraph {
  if (!planDef || planDef.resourceType !== 'PlanDefinition') {
    return { nodes: [], edges: [] }
  }

  const rootActions = planDef.action || []
  const reserved = new Set<string>()
  collectActionIds(rootActions, reserved)
  return planActionsToGraph(rootActions, { used: new Set(), reserved, counter: 0 })
}
