import * as fs from 'fs'
import * as path from 'path'

export interface ValueSetResolutionResult {
  questionnaire: any
  warnings: string[]
}

/**
 * The IG root that owns `startPath`: the nearest ancestor folder of `startPath` that holds an
 * `ig.ini`, or null when there is none. `p` and `exists` are injectable so the walk can be tested
 * with Windows and POSIX paths on any platform.
 */
export function findIgRoot(
  startPath: string,
  p: path.PlatformPath = path,
  exists: (f: string) => boolean = fs.existsSync,
): string | null {
  let dir = p.dirname(startPath)
  while (true) {
    if (exists(p.join(dir, 'ig.ini'))) return dir
    const parent = p.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

function findVocabularyDir(startPath: string): string | null {
  const igRoot = findIgRoot(startPath)
  return igRoot ? path.join(igRoot, 'input', 'vocabulary', 'valueset') : null
}

function collectValueSetUrls(q: any): string[] {
  const urls = new Set<string>()
  function walk(items: any[]) {
    for (const item of items || []) {
      if (item.answerValueSet && !item.answerValueSet.startsWith('#')) {
        urls.add(item.answerValueSet)
      }
      if (item.item) walk(item.item)
    }
  }
  walk(q.item)
  return Array.from(urls)
}

export function stripVersion(canonical: string): string {
  return canonical.split('|')[0]
}

export function extractIdFromUrl(rawUrl: string): string {
  const url = stripVersion(rawUrl)
  if (url.startsWith('urn:oid:')) {
    return url.slice(8)
  }
  try {
    const parsed = new URL(url)
    const segments = parsed.pathname.split('/').filter(Boolean)
    if (segments.length > 0) return segments[segments.length - 1]
  } catch {
    // not a valid URL, fall through
  }
  return url.replace(/[^a-zA-Z0-9\-\.]/g, '-').replace(/^-+|-+$/g, '') || 'unknown'
}

function buildUrlIndex(vocabularyDir: string): Map<string, any> {
  const index = new Map<string, any>()
  let files: string[] = []
  try {
    files = fs.readdirSync(vocabularyDir).filter((f) => f.endsWith('.json'))
  } catch {
    return index
  }
  for (const f of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(vocabularyDir, f), 'utf-8'))
      if (parsed?.resourceType === 'ValueSet' && typeof parsed.url === 'string') {
        const key = stripVersion(parsed.url)
        if (!index.has(key)) index.set(key, parsed)
      }
    } catch {
      // unparseable file — skip
    }
  }
  return index
}

function buildExpansion(valueSet: any): any {
  const contains: any[] = []
  for (const include of valueSet.compose?.include || []) {
    if (include.concept) {
      for (const concept of include.concept) {
        contains.push({
          system: include.system,
          code: concept.code,
          display: concept.display || concept.code,
        })
      }
    }
  }
  return {
    timestamp: new Date().toISOString(),
    contains,
  }
}

function createDummyValueSet(id: string, url: string): any {
  return {
    resourceType: 'ValueSet',
    id,
    url,
    status: 'draft',
    expansion: {
      timestamp: new Date().toISOString(),
      contains: [
        {
          code: 'unavailable',
          display: `[Terminology not loaded] ${url}`,
          system: 'http://example.org/placeholder-system',
        },
      ],
    },
  }
}

function rewriteAnswerValueSets(q: any, knownIds: Map<string, string>): any {
  const clone = JSON.parse(JSON.stringify(q))
  function walk(items: any[]) {
    for (const item of items || []) {
      if (item.answerValueSet && !item.answerValueSet.startsWith('#')) {
        const id = extractIdFromUrl(item.answerValueSet)
        if (knownIds.has(id)) {
          item.answerValueSet = `#${id}`
        }
      }
      if (item.item) walk(item.item)
    }
  }
  walk(clone.item)
  return clone
}

export function resolveQuestionnaireValueSets(
  questionnaire: any,
  documentFsPath: string
): ValueSetResolutionResult {
  const warnings: string[] = []
  const allRefs = collectValueSetUrls(questionnaire)

  if (allRefs.length === 0) {
    return { questionnaire, warnings }
  }

  const vocabularyDir = findVocabularyDir(documentFsPath)

  if (!vocabularyDir) {
    for (const url of allRefs) {
      warnings.push(`No IG project found — cannot resolve terminology locally: ${url}`)
    }
  }

  const contained: any[] = []
  const idToUrl = new Map<string, string>()
  let urlIndex: Map<string, any> | undefined

  for (const url of allRefs) {
    const id = extractIdFromUrl(url)
    idToUrl.set(id, url)

    let valueSet: any | null = null

    if (vocabularyDir) {
      const filePath = path.join(vocabularyDir, `valueset-${id}.json`)
      try {
        if (fs.existsSync(filePath)) {
          const content = fs.readFileSync(filePath, 'utf-8')
          valueSet = JSON.parse(content)
        }
      } catch {
        // corrupt file — fall through to dummy
      }
      if (!valueSet) {
        urlIndex ??= buildUrlIndex(vocabularyDir)
        const hit = urlIndex.get(stripVersion(url))
        if (hit) valueSet = JSON.parse(JSON.stringify(hit))
      }
    }

    if (valueSet) {
      if (!valueSet.expansion) {
        const expansion = buildExpansion(valueSet)
        if (expansion.contains.length > 0) {
          valueSet.expansion = expansion
        } else {
          warnings.push(
            `ValueSet has no inline concepts or expansion — cannot resolve locally: ${url}` +
            `\n  File: input/vocabulary/valueset/valueset-${id}.json`
          )
          valueSet = null
        }
      }
    }

    if (!valueSet) {
      if (vocabularyDir) {
        warnings.push(
          `ValueSet not found locally: ${url}` +
          `\n  Add: input/vocabulary/valueset/valueset-${id}.json`
        )
      }
      valueSet = createDummyValueSet(id, url)
    }

    valueSet.id = id
    contained.push(valueSet)
  }

  const rewritten = rewriteAnswerValueSets(questionnaire, idToUrl)

  const existingContained = rewritten.contained || []
  const existingIds = new Set(existingContained.map((r: any) => r.id))
  const newContained = contained.filter((r) => !existingIds.has(r.id))

  return {
    questionnaire: {
      ...rewritten,
      contained: [...existingContained, ...newContained],
    },
    warnings,
  }
}
