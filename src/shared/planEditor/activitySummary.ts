/**
 * A small, JSON-safe summary of an ActivityDefinition for the viewer's "Activity" details card
 * (ADR-0002 §2.4). Computed once per file when the definition index is built, so the webview never
 * reads files and the index cache is unchanged.
 */

export interface ActivityDynamicValue {
  path: string
  expression: string
  /** Set only when the language is not text/cql-identifier or text/cql (e.g. text/fhirpath). */
  language?: string
}

export interface ActivitySummary {
  /** `title`, falling back to `name`, then `id`. */
  title?: string
  /** The ActivityDefinition's `kind`, e.g. ServiceRequest. */
  kind?: string
  intent?: string
  priority?: string
  /** `display (system-short|code)` per coding of `code`, then `code.text` when it adds something. */
  codes: string[]
  /** The same for `productCodeableConcept`. */
  products: string[]
  /** Description, truncated to DESCRIPTION_MAX characters plus an ellipsis. */
  description?: string
  /** The full description, only present when `description` was truncated. */
  descriptionFull?: string
  dynamicValues: ActivityDynamicValue[]
  /** How many dynamicValues were dropped by the cap, when any. */
  dynamicValuesOmitted?: number
  libraries: string[]
}

export const DESCRIPTION_MAX = 300
export const MAX_CODINGS = 10
export const MAX_DYNAMIC_VALUES = 20
export const MAX_LIBRARIES = 10

const SYSTEM_SHORT_NAMES: Record<string, string> = {
  'http://snomed.info/sct': 'SNOMED',
  'http://loinc.org': 'LOINC',
  'http://www.nlm.nih.gov/research/umls/rxnorm': 'RxNorm',
  'http://www.ama-assn.org/go/cpt': 'CPT',
}

const DEFAULT_EXPRESSION_LANGUAGES = new Set(['text/cql-identifier', 'text/cql'])

/** Shortens a code system URI: a well-known name, else the last path segment, else the input. */
export function shortenSystem(system: string): string {
  const known = SYSTEM_SHORT_NAMES[system]
  if (known) return known
  const segments = system.split(/[/:#]/).filter((s) => s !== '')
  return segments.length > 0 ? segments[segments.length - 1] : system
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v : undefined
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function formatCoding(coding: unknown): string | undefined {
  if (!isObject(coding)) return undefined
  const display = str(coding.display)
  const code = str(coding.code)
  const system = str(coding.system)
  const tail = [system ? shortenSystem(system) : undefined, code].filter((s) => s !== undefined).join('|')
  if (display) return tail ? `${display} (${tail})` : display
  return tail || undefined
}

/** Formats a CodeableConcept as one string per coding (capped), plus its text when it adds something. */
export function summarizeCodeableConcept(cc: unknown): string[] {
  if (!isObject(cc)) return []
  const codings = Array.isArray(cc.coding) ? cc.coding : []
  const out: string[] = []
  for (const c of codings) {
    const f = formatCoding(c)
    if (f) out.push(f)
    if (out.length >= MAX_CODINGS) break
  }
  const text = str(cc.text)
  if (text) {
    const displays = codings.map((c) => (isObject(c) ? c.display : undefined))
    if (!displays.includes(text) && out.length < MAX_CODINGS) out.push(text)
  }
  return out
}

/** Summarizes a parsed ActivityDefinition. Tolerates malformed input and never throws. */
export function summarizeActivityDefinition(ad: unknown): ActivitySummary {
  const summary: ActivitySummary = { codes: [], products: [], dynamicValues: [], libraries: [] }
  if (!isObject(ad)) return summary

  const title = str(ad.title) ?? str(ad.name) ?? str(ad.id)
  if (title) summary.title = title
  const kind = str(ad.kind)
  if (kind) summary.kind = kind
  const intent = str(ad.intent)
  if (intent) summary.intent = intent
  const priority = str(ad.priority)
  if (priority) summary.priority = priority

  summary.codes = summarizeCodeableConcept(ad.code)
  summary.products = summarizeCodeableConcept(ad.productCodeableConcept)

  const description = str(ad.description)
  if (description) {
    if (description.length > DESCRIPTION_MAX) {
      summary.description = description.slice(0, DESCRIPTION_MAX) + '…'
      summary.descriptionFull = description
    } else {
      summary.description = description
    }
  }

  if (Array.isArray(ad.dynamicValue)) {
    const all: ActivityDynamicValue[] = []
    for (const dv of ad.dynamicValue) {
      if (!isObject(dv) || !isObject(dv.expression)) continue
      const expression = str(dv.expression.expression)
      if (!expression) continue
      const entry: ActivityDynamicValue = { path: str(dv.path) ?? '(unknown path)', expression }
      const language = str(dv.expression.language)
      if (language && !DEFAULT_EXPRESSION_LANGUAGES.has(language)) entry.language = language
      all.push(entry)
    }
    summary.dynamicValues = all.slice(0, MAX_DYNAMIC_VALUES)
    if (all.length > MAX_DYNAMIC_VALUES) summary.dynamicValuesOmitted = all.length - MAX_DYNAMIC_VALUES
  }

  if (Array.isArray(ad.library)) {
    summary.libraries = ad.library.filter((l): l is string => str(l) !== undefined).slice(0, MAX_LIBRARIES)
  }

  return summary
}
