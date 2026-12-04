import { useEffect, useState } from 'react'
import { highlighterPromise } from '../cqlGrammar'
import type { CqlRef } from '@shared/graphTransform'

export interface CqlIndexMap {
  [canonicalUrl: string]: {
    [definitionName: string]: {
      libraryName: string
      name: string
      statement: string
      displaySequence: number
    }
  }
}

interface Props {
  cqlRefs: CqlRef[]
  cqlIndex: CqlIndexMap
  isOpen: boolean
  onToggle: () => void
}

export default function CqlDrawer({ cqlRefs, cqlIndex, isOpen, onToggle }: Props) {
  if (cqlRefs.length === 0) return null

  // Group by library display name
  const groups = new Map<string, Array<{ ref: CqlRef; statement?: string }>>()

  for (const ref of cqlRefs) {
    let statement: string | undefined

    // Look up the full statement from the CQL index
    const libIndex = ref.library ? cqlIndex[ref.library] : undefined
    if (libIndex) {
      const def = libIndex[ref.expression]
      if (def) {
        statement = def.statement
      }
    }

    const libKey = ref.library?.split('/').pop() || 'unknown'
    if (!groups.has(libKey)) groups.set(libKey, [])
    groups.get(libKey)!.push({ ref, statement })
  }

  return (
    <div className="cql-drawer">
      <button className="cql-drawer-toggle" onClick={(e) => { e.stopPropagation(); onToggle() }}>
        {isOpen ? '▾' : '▸'} {cqlRefs.length} CQL expression{ cqlRefs.length !== 1 ? 's' : '' }
      </button>

      {isOpen && (
        <div className="cql-drawer-content">
          {Array.from(groups.entries()).map(([libName, entries]) => (
            <div key={libName} className="cql-lib-group">
              <div className="cql-lib-name">{libName}</div>
              {entries.map(({ ref, statement }, i) => (
                <div key={i}>
                  {statement ? (
                    <CqlBlock statement={statement} />
                  ) : (
                    <div className="cql-statement">
                      <span style={{ color: '#0000ff' }}>define</span> &ldquo;{ref.expression}&rdquo;
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function CqlBlock({ statement }: { statement: string }) {
  const [html, setHtml] = useState<string | null>(null)

  useEffect(() => {
    highlighterPromise.then((hl) => {
      setHtml(hl.codeToHtml(statement, { lang: 'cql', theme: 'github-light' }))
    })
  }, [statement])

  if (html === null) {
    return <div className="cql-statement">{statement}</div>
  }
  return (
    <div
      className="cql-statement shiki-wrap"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
