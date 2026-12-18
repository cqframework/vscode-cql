import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import githubLight from 'shiki/themes/github-light.mjs'
import githubDark from 'shiki/themes/github-dark.mjs'
import githubDarkHighContrast from 'shiki/themes/github-dark-high-contrast.mjs'
import cqlGrammarJson from './syntaxes/cql.tmLanguage.json'

// The bundled grammar has name "CQL" but Shiki's lookup is case-sensitive;
// normalise to lowercase so codeToHtml({ lang: 'cql' }) resolves correctly.
const cqlGrammar = { ...(cqlGrammarJson as object), name: 'cql' }

export const highlighterPromise = createHighlighterCore({
  themes: [githubLight, githubDark, githubDarkHighContrast],
  langs: [cqlGrammar as never],
  engine: createJavaScriptRegexEngine(),
})
