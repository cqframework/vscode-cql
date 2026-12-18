import * as fs from 'fs'
import * as path from 'path'
import { findIgRoot, stripVersion } from './resolveQuestionnaireValueSets'
import {
  classifyDefinition,
  collectDefinitionCanonicals,
  isOutcomePlanDefinition,
  outcomePlanLabel,
  type DefinitionResolutions,
} from './shared/planEditor/graphTransform'
import { summarizeActivityDefinition, type ActivitySummary } from './shared/planEditor/activitySummary'

/**
 * Resolves PlanDefinition `action.definitionCanonical` targets against local FHIR resources
 * (ADR-0002 §2.1). Runs in the extension host only; the viewer never calls the language server.
 */

/** The resource types `action.definitionCanonical` may point at in FHIR R4. */
const DEFINITION_TYPES = new Set(['ActivityDefinition', 'PlanDefinition', 'Questionnaire'])

export interface DefinitionIndexEntry {
  resourceType: string
  url: string
  version?: string
  /** `title`, falling back to `name`. */
  title?: string
  /** The resource `id`, the last-resort label for an outcome PlanDefinition. */
  id?: string
  /** PlanDefinition only: true when it just states an outcome (see isOutcomePlanDefinition). Computed at index time. */
  isOutcomePlan?: boolean
  /** Outcome PlanDefinition only: the pill label (title, single action's title, name, id). Computed at index time. */
  outcomeLabel?: string
  /** ActivityDefinition only: the details-card summary (ADR-0002 §2.4). Computed at index time. */
  activitySummary?: ActivitySummary
  fsPath: string
}

export interface DefinitionIndex {
  /** Keyed by `url|version`, for resources that have a version. */
  byVersionedUrl: Map<string, DefinitionIndexEntry>
  /** Keyed by the bare `url`. The first file found (in sorted path order) wins. */
  byUrl: Map<string, DefinitionIndexEntry>
}

/**
 * The folder to scan for definitions, and whether to recurse into it.
 * - In an IG (an ancestor folder has `ig.ini`): `<igRoot>/input/resources`, recursively.
 * - Otherwise: the open file's own folder, not recursively.
 *
 * `p` and `exists` are injectable so this can be tested with Windows and POSIX paths on any platform.
 */
export function definitionSearchRoot(
  documentFsPath: string,
  p: path.PlatformPath = path,
  exists: (f: string) => boolean = fs.existsSync,
): { dir: string; recursive: boolean; igRoot?: string } {
  const igRoot = findIgRoot(documentFsPath, p, exists)
  if (igRoot) return { dir: p.join(igRoot, 'input', 'resources'), recursive: true, igRoot }
  return { dir: p.dirname(documentFsPath), recursive: false }
}

function listJsonFiles(dir: string, recursive: boolean): string[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const files: string[] = []
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (recursive) files.push(...listJsonFiles(full, recursive))
    } else if (e.isFile() && e.name.toLowerCase().endsWith('.json')) {
      files.push(full)
    }
  }
  return files
}

/** Indexes the ActivityDefinitions, PlanDefinitions and Questionnaires in `dir`. Unparsable files are skipped. */
export function buildDefinitionIndex(dir: string, recursive: boolean): DefinitionIndex {
  const index: DefinitionIndex = { byVersionedUrl: new Map(), byUrl: new Map() }
  for (const file of listJsonFiles(dir, recursive)) {
    let parsed: any
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))
    } catch {
      continue
    }
    if (!parsed || !DEFINITION_TYPES.has(parsed.resourceType) || typeof parsed.url !== 'string') continue
    const url = stripVersion(parsed.url)
    const version = typeof parsed.version === 'string' ? parsed.version : undefined
    const title =
      typeof parsed.title === 'string' ? parsed.title : typeof parsed.name === 'string' ? parsed.name : undefined
    const entry: DefinitionIndexEntry = { resourceType: parsed.resourceType, url, version, title, fsPath: file }
    if (typeof parsed.id === 'string') entry.id = parsed.id
    if (parsed.resourceType === 'PlanDefinition' && isOutcomePlanDefinition(parsed)) {
      entry.isOutcomePlan = true
      entry.outcomeLabel = outcomePlanLabel(parsed)
    }
    if (parsed.resourceType === 'ActivityDefinition') entry.activitySummary = summarizeActivityDefinition(parsed)
    if (!index.byUrl.has(url)) index.byUrl.set(url, entry)
    if (version && !index.byVersionedUrl.has(`${url}|${version}`)) index.byVersionedUrl.set(`${url}|${version}`, entry)
  }
  return index
}

/** Finds a canonical in the index: an exact `url|version` match wins, else the version-stripped url. */
export function lookupDefinition(index: DefinitionIndex, canonical: string): DefinitionIndexEntry | undefined {
  if (canonical.includes('|')) {
    const exact = index.byVersionedUrl.get(canonical)
    if (exact) return exact
  }
  return index.byUrl.get(stripVersion(canonical))
}

/** Builds the definition index for the resources around `documentFsPath` (see definitionSearchRoot). */
export function definitionIndexFor(documentFsPath: string): DefinitionIndex {
  const { dir, recursive } = definitionSearchRoot(documentFsPath)
  return buildDefinitionIndex(dir, recursive)
}

/**
 * Caches definition indexes per search root (ADR-0002). Callers invalidate it from file-system events
 * so edits to a PlanDefinition do not rescan the IG every time.
 *
 * Invalidation, for a changed path C and a cached root R (all compared after `p.resolve`, and
 * case-insensitively on win32), on a path-segment boundary:
 * - recursive R: dropped when C is R or anywhere under R;
 * - non-recursive R: dropped when C is a direct child of R;
 * - any R: dropped when R is C or lies under C (a folder delete emits one event for the folder).
 *
 * | Platform             | Root R                | C                           | Dropped?                     |
 * | -------------------- | --------------------- | --------------------------- | ---------------------------- |
 * | posix                | /ig/input/resources   | /ig/input/resources/a/b.json | yes (recursive)             |
 * | posix                | /ig/input/resources   | /ig/input/resources2/x.json  | no (not a segment boundary) |
 * | win32 backslash      | C:\ig\input\resources | C:\ig\input                 | yes (ancestor of R)         |
 * | win32 forward slash  | C:/ig/input/resources | c:/IG/input/resources/x.json | yes (case-insensitive)      |
 */
export class DefinitionIndexCache {
  private readonly entries = new Map<string, { key: string; recursive: boolean; index: DefinitionIndex }>()
  private readonly caseInsensitive: boolean

  constructor(
    private readonly p: path.PlatformPath = path,
    private readonly exists: (f: string) => boolean = fs.existsSync,
    private readonly builder: (dir: string, recursive: boolean) => DefinitionIndex = buildDefinitionIndex,
    private readonly onBuild: (dir: string, recursive: boolean) => void = () => {},
  ) {
    this.caseInsensitive = p.sep === '\\'
  }

  private norm(f: string): string {
    const r = this.p.resolve(f)
    return this.caseInsensitive ? r.toLowerCase() : r
  }

  private isUnder(child: string, parent: string): boolean {
    if (child === parent) return true
    const prefix = parent.endsWith(this.p.sep) ? parent : parent + this.p.sep
    return child.startsWith(prefix)
  }

  get(documentFsPath: string): DefinitionIndex {
    const { dir, recursive } = definitionSearchRoot(documentFsPath, this.p, this.exists)
    const key = this.norm(dir)
    const mapKey = `${recursive ? 'r' : 'n'}|${key}`
    const hit = this.entries.get(mapKey)
    if (hit) return hit.index
    this.onBuild(dir, recursive)
    const index = this.builder(dir, recursive)
    this.entries.set(mapKey, { key, recursive, index })
    return index
  }

  invalidate(changedFsPath: string): void {
    const changed = this.norm(changedFsPath)
    for (const [mapKey, e] of this.entries) {
      const inside = e.recursive
        ? this.isUnder(changed, e.key)
        : this.norm(this.p.dirname(changed)) === e.key
      if (inside || this.isUnder(e.key, changed)) this.entries.delete(mapKey)
    }
  }

  /** Drops the cached index for the search root of `documentFsPath`, so the next `get` rescans. */
  invalidateRootFor(documentFsPath: string): void {
    const { dir, recursive } = definitionSearchRoot(documentFsPath, this.p, this.exists)
    this.entries.delete(`${recursive ? 'r' : 'n'}|${this.norm(dir)}`)
  }

  clear(): void {
    this.entries.clear()
  }
}

/** Classifies every definitionCanonical in the PlanDefinition, keyed by the canonical as written. */
export function resolvePlanDefinitionTargets(
  planDef: any,
  documentFsPath: string,
  index?: DefinitionIndex | DefinitionIndexCache,
): DefinitionResolutions {
  const out: DefinitionResolutions = {}
  const canonicals = collectDefinitionCanonicals(planDef)
  if (canonicals.length === 0) return out
  const idx =
    index instanceof DefinitionIndexCache ? index.get(documentFsPath) : (index ?? definitionIndexFor(documentFsPath))
  for (const canonical of canonicals) {
    out[canonical] = classifyDefinition(canonical, lookupDefinition(idx, canonical))
  }
  return out
}
