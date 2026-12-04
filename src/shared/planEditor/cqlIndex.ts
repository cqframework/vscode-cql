export interface CqlDefinition {
  libraryName: string
  name: string
  statement: string
  displaySequence: number
}

export interface CqlIndex {
  [canonicalUrl: string]: {
    [definitionName: string]: CqlDefinition
  }
}

interface CqfLogicExtension {
  url: string
  extension: Array<{
    url: string
    valueString?: string
    valueInteger?: number
  }>
}

function extractCqfLogicDefinitions(planDef: any): CqlDefinition[] {
  const definitions: CqlDefinition[] = []

  const extensions: CqfLogicExtension[] = planDef?.extension || []

  for (const ext of extensions) {
    if (ext.url !== 'http://hl7.org/fhir/StructureDefinition/cqf-logicDefinition') continue
    if (!ext.extension) continue

    let libraryName = ''
    let name = ''
    let statement = ''
    let displaySequence = 0

    for (const sub of ext.extension) {
      if (sub.url === 'libraryName') libraryName = sub.valueString || ''
      if (sub.url === 'name') name = sub.valueString || ''
      if (sub.url === 'statement') statement = sub.valueString || ''
      if (sub.url === 'displaySequence') displaySequence = sub.valueInteger ?? 0
    }

    if (libraryName && name) {
      definitions.push({ libraryName, name, statement, displaySequence })
    }
  }

  return definitions
}

function buildCanonicalMap(planDef: any): Map<string, string> {
  const map = new Map<string, string>()

  // top-level library references
  const libraryUrls: string[] = planDef?.library || []

  // contained Library has relatedArtifact entries with library name mapping
  const contained = planDef?.contained || []
  for (const resource of contained) {
    if (resource.resourceType !== 'Library') continue
    const artifacts = resource.relatedArtifact || []
    for (const art of artifacts) {
      if (art.type === 'depends-on' && art.display?.startsWith('Library ')) {
        const libName = art.display.replace('Library ', '')
        if (art.resource) {
          map.set(libName, art.resource.split('|')[0])
        }
      }
    }
  }

  return map
}

export function buildCqlIndex(planDef: any): CqlIndex {
  const definitions = extractCqfLogicDefinitions(planDef)
  const canonicalMap = buildCanonicalMap(planDef)

  const index: CqlIndex = {}

  for (const def of definitions) {
    const canonical = canonicalMap.get(def.libraryName) || `https://example.org/Library/${def.libraryName}`

    if (!index[canonical]) {
      index[canonical] = {}
    }

    index[canonical][def.name] = def
  }

  return index
}
