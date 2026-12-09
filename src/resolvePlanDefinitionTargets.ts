import * as fs from 'fs'
import * as path from 'path'
import { findIgRoot, stripVersion } from './resolveQuestionnaireValueSets'
import {
  classifyDefinition,
  collectDefinitionCanonicals,
  type DefinitionResolutions,
} from './shared/planEditor/graphTransform'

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

/** Classifies every definitionCanonical in the PlanDefinition, keyed by the canonical as written. */
export function resolvePlanDefinitionTargets(
  planDef: any,
  documentFsPath: string,
  index?: DefinitionIndex,
): DefinitionResolutions {
  const out: DefinitionResolutions = {}
  const canonicals = collectDefinitionCanonicals(planDef)
  if (canonicals.length === 0) return out
  const idx = index ?? definitionIndexFor(documentFsPath)
  for (const canonical of canonicals) {
    out[canonical] = classifyDefinition(canonical, lookupDefinition(idx, canonical))
  }
  return out
}
