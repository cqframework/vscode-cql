import type { ActivitySummary } from './activitySummary'

/** `neutral` is an outcome with no approved/denied meaning we can infer (an outcome PlanDefinition, ADR-0002 §2.1). */
export type Outcome = 'approved' | 'denied' | 'pending' | 'neutral'

/**
 * What an action's `definitionCanonical` points at (ADR-0002 §2.1).
 * - `outcome`: an ActivityDefinition matching the PAA-Approved/Denied/Pending rule (drawn as an outcome pill)
 * - `activity`: any other ActivityDefinition
 * - `subplan`: a PlanDefinition
 * - `outcome-plan`: a PlanDefinition that only states an outcome (every action is terminal-looking)
 * - `questionnaire`: a Questionnaire
 * - `unresolved`: not found, and the URL path gives no hint of the resource type
 */
export type DefinitionKind = 'outcome' | 'outcome-plan' | 'activity' | 'subplan' | 'questionnaire' | 'unresolved'

export interface DefinitionResolution {
  /** For unresolved canonicals this is the kind guessed from the URL path, or `unresolved` if there's no hint. */
  kind: DefinitionKind
  /** True when the canonical wasn't found among the local resources. */
  unresolved: boolean
  /** The target's `title` (or `name`), when it was found. */
  title?: string
  /** Set for resolved `activity` targets only: what the Activity details card shows (ADR-0002 §2.4). */
  activity?: ActivitySummary
}

/** Resolutions keyed by the canonical exactly as written in the PlanDefinition (version included). */
export type DefinitionResolutions = Record<string, DefinitionResolution>

export type DefinitionLookup = (canonical: string) => DefinitionResolution | undefined

export interface CqlRef {
  library: string
  expression: string
}

export interface GraphNode {
  id: string
  /**
   * `terminal` is an outcome pill (or the grey UNKNOWN pill for a leaf with no canonical);
   * `definition` is a leaf that routes to an ActivityDefinition, sub-PlanDefinition or Questionnaire.
   */
  type: 'decision' | 'terminal' | 'input' | 'definition'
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
    /** Set whenever `definitionCanonical` is set. */
    definitionKind?: DefinitionKind
    /** Set (true) only when the host looked the canonical up and didn't find it. */
    definitionUnresolved?: boolean
    definitionTitle?: string
    /** Set only for nodes that route to a resolved ActivityDefinition (definitionKind `activity`). */
    definitionActivity?: ActivitySummary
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

/** Guesses the target kind from the canonical's URL path, for canonicals that weren't found. */
export function guessDefinitionKind(canonical: string): Exclude<DefinitionKind, 'outcome'> {
  const base = stripVersion(canonical)
  if (/\/PlanDefinition\//.test(base)) return 'subplan'
  if (/\/ActivityDefinition\//.test(base)) return 'activity'
  if (/\/Questionnaire\//.test(base)) return 'questionnaire'
  return 'unresolved'
}

/**
 * Whether a node offers the **Open** button (ADR-0002 §2.3): it routes to a sub-plan and has a
 * canonical to open. Applies to definition leaves and decision nodes alike. Outcome PlanDefinitions
 * (`outcome-plan`) are terminal, like `PAA-*` pills, and have no Open button. An unresolved
 * canonical whose URL path says `/PlanDefinition/` is guessed as `subplan` and still qualifies;
 * the host then reports that it can't find the file.
 */
export function canOpenDefinition(data: Pick<GraphNode['data'], 'definitionKind' | 'definitionCanonical'>): boolean {
  return data.definitionKind === 'subplan' && !!data.definitionCanonical
}

/**
 * Classifies a canonical given the resource it resolved to (or undefined when it wasn't found).
 * The PAA-* name rule wins for unresolved canonicals, so outcome pills look the same whether or
 * not the outcome ActivityDefinitions are in the IG (some content, e.g. the heart-transplant
 * fixture, uses `/PlanDefinition/PAA-*` URLs for its outcomes).
 */
export function classifyDefinition(
  canonical: string,
  target:
    | {
        resourceType: string
        title?: string
        id?: string
        isOutcomePlan?: boolean
        outcomeLabel?: string
        activitySummary?: ActivitySummary
      }
    | undefined,
): DefinitionResolution {
  const isPaa = resolveOutcome(canonical) !== undefined
  if (!target) {
    return { kind: isPaa ? 'outcome' : guessDefinitionKind(canonical), unresolved: true }
  }
  const title = target.title
  switch (target.resourceType) {
    case 'ActivityDefinition':
      if (isPaa) return { kind: 'outcome', unresolved: false, title }
      return {
        kind: 'activity',
        unresolved: false,
        title,
        ...(target.activitySummary ? { activity: target.activitySummary } : {}),
      }
    case 'PlanDefinition':
      // A PlanDefinition that only states an outcome is drawn as an outcome pill (ADR-0002 §2.1).
      if (target.isOutcomePlan) return { kind: 'outcome-plan', unresolved: false, title: target.outcomeLabel ?? title ?? target.id }
      return { kind: 'subplan', unresolved: false, title }
    case 'Questionnaire':
      return { kind: 'questionnaire', unresolved: false, title }
    default:
      return { kind: guessDefinitionKind(canonical), unresolved: true }
  }
}

export function resolveOutcome(definitionCanonical: string): Outcome | undefined {
  const base = stripVersion(definitionCanonical)
  if (/PAA-Approved$/.test(base)) return 'approved'
  if (/PAA-Denied$/.test(base)) return 'denied'
  if (/PAA-Pending$/.test(base)) return 'pending'
  return undefined
}

/**
 * True when a PlanDefinition only states an outcome: it has at least one action, and no action
 * (at any depth) has a `condition`, child `action` or `definitionCanonical`. Structural on purpose;
 * it never looks at names or titles (ADR-0002 §2.1).
 */
export function isOutcomePlanDefinition(planDef: any): boolean {
  const actions = planDef?.action
  if (!Array.isArray(actions) || actions.length === 0) return false
  const terminalLooking = (a: any): boolean =>
    !!a &&
    !(Array.isArray(a.condition) && a.condition.length > 0) &&
    !(Array.isArray(a.action) && a.action.length > 0) &&
    !a.definitionCanonical
  return actions.every(terminalLooking)
}

/**
 * The label for an outcome PlanDefinition (ADR-0002 §2.1): its `title`, else the title of its single
 * top-level action (only when it has exactly one, with a non-empty title), else its `name`, else its `id`.
 */
export function outcomePlanLabel(planDef: any): string | undefined {
  const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
  if (nonEmpty(planDef?.title)) return planDef.title
  const actions = planDef?.action
  if (Array.isArray(actions) && actions.length === 1 && nonEmpty(actions[0]?.title)) return actions[0].title
  if (nonEmpty(planDef?.name)) return planDef.name
  return nonEmpty(planDef?.id) ? planDef.id : undefined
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
/** Extent of the stacked-card edge drawn behind sub-plan decision nodes (px, right and bottom). */
const STACK_EDGE = 5

export function estimateNodeDimensions(
  type: GraphNode['type'],
  title: string,
  inputQuestions?: string[],
  definition?: { kind?: DefinitionKind; title?: string },
): { width: number; height: number } {
  const titleLen = title.length

  switch (type) {
    case 'decision': {
      const width = Math.min(Math.max(titleLen * CHAR_W_12 + 24, 220), 300)
      const charsPerLine = (width - 24) / CHAR_W_12
      const lines = Math.max(1, Math.ceil(titleLen / charsPerLine))
      // A decision that also has a definitionCanonical shows one extra badge line; for a sub-plan
      // that line also holds the Open button, which is taller than the 10px text.
      const badge = definition?.kind ? (definition.kind === 'subplan' ? 24 : LINE_H_10 + 6) : 0
      // A sub-plan's stacked-card edge (box-shadow, drawn 5px outside the box) needs room too.
      const stack = definition?.kind === 'subplan' ? STACK_EDGE : 0
      const height = 16 + lines * LINE_H_12 + badge + stack
      return { width: Math.round(width + stack), height: Math.round(height) }
    }
    case 'definition': {
      const targetLen = definition?.title?.length ?? 0
      const width = Math.min(Math.max(Math.max(titleLen * CHAR_W_12, targetLen * CHAR_W_11) + 32, 200), 280)
      const lines = Math.max(1, Math.ceil(titleLen / ((width - 32) / CHAR_W_12)))
      const targetLines = targetLen > 0 ? Math.ceil(targetLen / ((width - 32) / CHAR_W_11)) : 0
      // padding + borders (20) + badge row (18) + title + target title + Open button row for sub-plans
      const button = definition?.kind === 'subplan' ? 26 : 0
      const height = 20 + 18 + lines * LINE_H_12 + targetLines * LINE_H_11 + button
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

function definitionData(
  canonical: string | undefined,
  lookup: DefinitionLookup | undefined,
): Pick<
  GraphNode['data'],
  'definitionCanonical' | 'definitionKind' | 'definitionUnresolved' | 'definitionTitle' | 'definitionActivity'
> {
  if (!canonical) return {}
  // Without a resolution (no index supplied), classify from the canonical alone, without flagging it unresolved.
  const res = lookup?.(canonical)
  const kind = res?.kind ?? classifyDefinition(canonical, undefined).kind
  return {
    definitionCanonical: canonical,
    definitionKind: kind,
    ...(res?.unresolved ? { definitionUnresolved: true } : {}),
    ...(res?.title ? { definitionTitle: res.title } : {}),
    ...(kind === 'activity' && res?.activity ? { definitionActivity: res.activity } : {}),
  }
}

function planActionsToGraph(
  actions: PlanAction[],
  ctx: IdContext,
  lookup: DefinitionLookup | undefined,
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
    const definition = definitionData(action.definitionCanonical, lookup)
    const hasChildren = !!action.action && action.action.length > 0

    let node: GraphNode

    const isOutcomePlan = definition.definitionKind === 'outcome-plan'
    if (!hasChildren && (definition.definitionKind === 'outcome' || isOutcomePlan)) {
      // An outcome PlanDefinition keeps the PAA-* color if its canonical matches, else a neutral style,
      // and is labelled with the target's title.
      const outcomeTitle = isOutcomePlan ? definition.definitionTitle || title : title
      node = {
        id,
        type: 'terminal',
        data: {
          title: outcomeTitle,
          description,
          outcome: resolveOutcome(action.definitionCanonical || '') ?? (isOutcomePlan ? 'neutral' : undefined),
          cqlRefs,
          inputQuestions: inputQuestions.length > 0 ? inputQuestions : undefined,
          ...definition,
          depth,
        },
      }
      const dims = estimateNodeDimensions(node.type, outcomeTitle, inputQuestions, {
        kind: definition.definitionKind,
      })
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
    } else if (hasChildren) {
      node = {
        id,
        type: 'decision',
        data: {
          title,
          description,
          cqlRefs,
          inputQuestions: inputQuestions.length > 0 ? inputQuestions : undefined,
          ...definition,
          depth,
          conditionExpression,
        },
      }
      const dims = estimateNodeDimensions(node.type, title, inputQuestions, {
        kind: definition.definitionKind,
        title: definition.definitionTitle,
      })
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

      const childGraph = planActionsToGraph(action.action!, ctx, lookup, id, depth + 1)
      nodes.push(...childGraph.nodes)
      edges.push(...childGraph.edges)
    } else if (definition.definitionCanonical) {
      // Leaf that routes to an ActivityDefinition, sub-PlanDefinition or Questionnaire (ADR-0002).
      node = {
        id,
        type: 'definition',
        data: {
          title,
          description,
          cqlRefs,
          inputQuestions: inputQuestions.length > 0 ? inputQuestions : undefined,
          ...definition,
          depth,
          conditionExpression,
        },
      }
      const dims = estimateNodeDimensions(node.type, title, inputQuestions, {
        kind: definition.definitionKind,
        title: definition.definitionTitle,
      })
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

/**
 * Converts a PlanDefinition to graph nodes and edges. Pure: target resolutions, computed in the
 * extension host (ADR-0002 §2.1), are passed in as a map keyed by canonical or as a lookup
 * function. Without them, canonicals are classified from the URL alone (PAA-* names are outcomes).
 */
export function planToGraph(
  planDef: any,
  definitions?: DefinitionResolutions | DefinitionLookup,
): PlanGraph {
  if (!planDef || planDef.resourceType !== 'PlanDefinition') {
    return { nodes: [], edges: [] }
  }

  const lookup: DefinitionLookup | undefined =
    typeof definitions === 'function'
      ? definitions
      : definitions
        ? (c) => (Object.prototype.hasOwnProperty.call(definitions, c) ? definitions[c] : undefined)
        : undefined

  const rootActions = planDef.action || []
  const reserved = new Set<string>()
  collectActionIds(rootActions, reserved)
  return planActionsToGraph(rootActions, { used: new Set(), reserved, counter: 0 }, lookup)
}

/** Every distinct `definitionCanonical` in the PlanDefinition's action tree, as written. */
export function collectDefinitionCanonicals(planDef: any): string[] {
  const out = new Set<string>()
  const walk = (actions: PlanAction[] | undefined) => {
    for (const a of actions || []) {
      if (typeof a.definitionCanonical === 'string' && a.definitionCanonical) out.add(a.definitionCanonical)
      walk(a.action)
    }
  }
  walk(planDef?.action)
  return [...out]
}
