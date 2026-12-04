import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import githubLight from 'shiki/themes/github-light.mjs'
import cqlGrammarJson from './syntaxes/cql.tmLanguage.json'

// The bundled grammar has name "CQL" but Shiki's lookup is case-sensitive;
// normalise to lowercase so codeToHtml({ lang: 'cql' }) resolves correctly.
const cqlGrammar = { ...(cqlGrammarJson as object), name: 'cql' }

export const highlighterPromise = createHighlighterCore({
  themes: [githubLight],
  langs: [cqlGrammar as never],
  engine: createJavaScriptRegexEngine(),
})
