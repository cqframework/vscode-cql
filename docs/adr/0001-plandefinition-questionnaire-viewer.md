---
title: "ADR-0001: PlanDefinition and Questionnaire viewer"
status: "Accepted"
date: "2026-12-03"
tags: ["viewer", "custom-editor", "webview", "plandefinition", "questionnaire", "fhir"]
issues: ["#205"]
---

## 1. Context

This ADR was written after the feature was built. It records the choices made while porting and
testing the viewer for issue #205, so the reasons aren't lost.

Authors need to see what a FHIR PlanDefinition does and what a Questionnaire asks, without reading
the raw JSON. A throwaway prototype extension, `fhir-plan-editor`, already drew a PlanDefinition as
a graph and a Questionnaire as a form. Its UI was copied into vscode-cql on the local branch
`feature/fhir-operation-support` (commit `463b70f`), together with a `PlanDefinition/$apply`
feature that needs new language server (LS) commands.

We were asked to make the viewer work now. The FHIR operations are not needed yet. That branch is
based on extension 0.9.9, while current work is on `task/prerelease-v1.1.0`.

## 2. Decision

### 2.1 Scope: the viewer only, with no FHIR operations

Port only the viewer from `463b70f` onto a new branch, `feature/questionnaire-viewer`, off
`task/prerelease-v1.1.0`. Copy files rather than merging the old branch. Leave out `src/fhir-ops/`,
the `cql.editor.apply-plan-definition` command, and the code that drew `$apply` results on the
graph. `$apply` gets its own issue, and the old branch stays as its reference.

The viewer runs entirely in the extension host and the webview. It doesn't call the LS, so it works
with any LS version.

### 2.2 A custom editor, offered but not the default

The viewer is a `CustomTextEditorProvider` with view type `cql.fhirResource.editor` and
`priority: "option"`. Users choose it with **Open With…**. Its selector matches only:

- file names containing `PlanDefinition` or `Questionnaire` (either capitalisation of each word)
- files in a `plandefinition/` or `questionnaire/` folder. The patterns are `**/plandefinition/*.json`
  and `**/questionnaire/*.json` (with the case variants), so they match direct children of such a
  folder at any depth.

`registerFhirResourceEditor(context)` is called in `activate()`. A test opens a file through
`vscode.openWith` to prove the editor is registered, not just exported.

### 2.3 Webview built with React and Vite, host stays on `tsc`

- `webview-ui/` is a separate React 19 + Vite project. It builds into `dist/webview/`.
  `npm run compile` runs `typecheck:webview`, then `compile:webview`, then `tsc`.
- The extension host keeps building with plain `tsc`. Adding esbuild for the host would add risk
  without fixing anything.
- `.vscodeignore` keeps the `webview-ui/` source out of the package and includes `dist/webview/`.
- Libraries:
  - React Flow (`@xyflow/react`) draws the graph, laid out with dagre.
  - `@aehrc/smart-forms-renderer` draws the Questionnaire form.

### 2.4 Conversion and lookups happen in the extension host

- The pure TypeScript in `src/shared/planEditor/` turns a PlanDefinition into graph data, a CQL
  index and, where it applies, a Questionnaire. The extension sends the result to the webview.
- A PlanDefinition is *questionnaire-style* when it has `cpg-questionnaire-generate = true` and
  only top-level actions (`isQuestionnairePlanDef`).
- `answerValueSet` references are resolved from local files only. The lookup walks up from the
  open file to the nearest `ig.ini`, then reads
  `input/vocabulary/valueset/valueset-<last URL segment>.json`. No terminology server is used.

### 2.5 PlanDefinitions always open as a graph

`planDefinitionUpdateMessage()` always sends the graph data, and adds the converted Questionnaire for
questionnaire-style PlanDefinitions. The webview then shows a **Graph / Questionnaire** toggle that
starts on the graph. The prototype showed only the form for those files, which hid the
PlanDefinition itself.

### 2.6 Where Save Response writes

The form's **Save Response** writes a QuestionnaireResponse file.

- **Folder:**
  - Inside a CQL project, it writes to `<IG root>/input/tests/questionnaire-responses/`. A folder
    counts as a project if `CqlSolution` places the file in it and the folder has `ig.ini` or
    `input/cql`.
  - Outside a project, it writes next to the source file.
  - The folder is created on the first save.
- **Name:** a leading `Questionnaire-` (any case) becomes `QuestionnaireResponse-`. Any other name
  gets `QuestionnaireResponse-` added in front. `questionnaireResponsePath()` builds the path, and
  the save refuses to write if that path is the source file.
- **CQL Explorer:** `questionnaire-responses` is in `RESERVED_TEST_SUBDIRS`, so test-case discovery
  never treats it as a resource-type folder.
- **Feedback:** if the response file already exists, a modal asks for confirmation before it is
  overwritten, and cancelling writes nothing. Each save then shows a notification ("Saved" or
  "Updated") with **Open** and **Reveal in Explorer** buttons. A failed write shows an error.
- **Other resources:** opening a QuestionnaireResponse file in the viewer shows a "cannot be viewed"
  message that points to the Questionnaire.

The IG Publisher loads `input/resources` and the other template resource folders as IG artifacts,
but `input/tests` is not a publisher folder (the `ig-publisher` skill, citing IG Publisher 3.0.4 and
fhir.base.template 1.0.0). It already holds test data, including the extension's
`input/tests/results/`. A QuestionnaireResponse is test data, not an authored artifact.

### 2.7 The webview follows the VS Code theme

- React Flow's CSS variables are mapped to VS Code theme colors for the canvas, controls, minimap,
  edges and edge labels. High-contrast themes add the contrast outline.
- The approved, denied and pending outcome colors, and the decision and input box colors, stay
  hard-coded, because they carry meaning. The neutral OUTCOME pill and the definition-node badges use
  theme variables.
- The CQL drawer picks a Shiki theme from the VS Code body class (light, `github-dark` or
  `github-dark-high-contrast`) and re-themes when the theme changes.
- The Questionnaire preview uses a MUI theme whose mode and surface colors are resolved from VS Code
  CSS variables, with fallbacks. They are resolved to concrete colors because MUI can't parse
  `var()`, and the renderer's own theme provider is hard-wired to light.
- The React Flow attribution badge is hidden (`proOptions.hideAttribution`). The extension is free
  and open source, and React Flow's MIT licence allows hiding it.

### 2.8 View state

- Moved node positions and the viewport are saved per file in `workspaceState`.
- Minimap visibility is kept in the webview's own state, so it applies per tab and survives the tab
  being hidden or reloaded. It defaults to shown.
- The graph **Legend** (a toolbar toggle that opens a bottom-left overlay, collapsed by default) keeps
  its state the same way. ADR-0002 §2.2 describes it.

## 3. Alternatives Considered

- **Merge or rebase `feature/fhir-operation-support`.** Rejected. It would bring in `$apply`, an
  unrelated change to the LS debug port, and an 0.9.9 base that conflicts with 1.1.0.
- **Ship the viewer and `$apply` together.** Rejected for now. `$apply` needs LS changes and a
  release, and nobody needs it yet.
- **The prototype's catch-all `*.json` selector.** Rejected. It offered the viewer on every JSON
  file. The first ported commit still had that pattern.
- **`priority: "default"`.** Rejected. FHIR JSON is edited as text far more often than it is viewed.
- **Bundle the host with esbuild.** Rejected. `tsc` already compiles the new files, and test
  discovery depends on the current `dist/` layout.
- **Do the conversion in the LS.** Rejected. It isn't needed and would tie the viewer to LS
  releases.
- **Save responses next to the source file.** This was the original behaviour, and rejected:
  - In an IG, responses land in folders the IG Publisher loads, so they would be published.
  - It had a bug that overwrote the source file when its name didn't start with `Questionnaire-`.
- **Save to `temp/` or `output/`.** Rejected. The IG Publisher rebuilds those folders on every run.
- **A Save As dialog on each save.** Rejected for now. It adds a step to every UAT pass. It could
  be added later as a second button.
- **Name the folder `input/tests/QuestionnaireResponse/`.** Rejected. Resource-type names under
  `input/tests/` are already read as test-case layouts.
- **Show only the form for questionnaire-style PlanDefinitions.** This was the prototype's
  behaviour, and rejected because it hides the PlanDefinition.
- **Keep the React Flow attribution badge.** Rejected (see §2.7).

## 4. Consequences

- The viewer works without LS changes, and `$apply` can be added later without reworking it.
- The webview bundle is about 3.2 MB, and Vite warns about the chunk size. Splitting it is a
  follow-up.
- The React components have no automated tests, but the pure logic they use lives in
  `src/shared/planEditor/` and is unit-tested, and `npm run compile` type-checks the webview first.
  The webview behaviour is checked by hand in UAT, using a set of sample PlanDefinitions and
  Questionnaires kept outside the repository.
- Known limits, carried over from the prototype:
  - Converting a PlanDefinition to a Questionnaire uses only `action[0]`, and makes every item a
    required boolean.
  - The graph ignores `selectionBehavior` and `relatedAction`.
  - Value-set warnings appear only in the log, and a corrupt ValueSet file is reported as "not
    found".
- A second Save Response for the same file asks for confirmation in a modal before it overwrites the
  earlier response. Cancelling writes nothing, and otherwise the notification says "Updated".
- Responses from files outside a CQL project still go next to the source.

## 5. Agent Directives

- MUST keep the custom editor at `priority: "option"`, and MUST NOT add a catch-all `*.json`
  selector.
- MUST register the editor in `activate()`, and MUST keep the `vscode.openWith` registration test.
- MUST NOT make the viewer call the LS without a new ADR. FHIR operations such as `$apply` are a
  separate decision.
- MUST NOT write viewer output under `input/resources` or any other folder the IG Publisher loads.
  QuestionnaireResponses go to `input/tests/questionnaire-responses/`.
- MUST keep `questionnaire-responses` in `RESERVED_TEST_SUBDIRS` while responses are saved there.
- MUST NOT let Save Response write to the source file's path.
- MUST open PlanDefinitions on the graph, and offer the Questionnaire as a toggle.
- MUST use VS Code theme variables for the webview's chrome (toolbars, controls, minimap, edges),
  not hard-coded colors.
- MUST cover every path change with tests for macOS/Linux, Windows backslash and Windows
  forward-slash paths (see `questionnaireResponsePath` tests).
