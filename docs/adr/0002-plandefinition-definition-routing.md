---
title: "ADR-0002: Show PlanDefinition action routing in the viewer"
status: "Accepted"
date: "2026-12-09"
tags: ["viewer", "webview", "plandefinition", "activitydefinition", "fhir"]
issues: ["#210"]
---

## 1. Context

ADR-0001 added a PlanDefinition graph viewer (#205). An author using it asked to see, at a glance,
where each action routes: to another PlanDefinition, or to an ActivityDefinition.

An action routes through `action.definitionCanonical`, a canonical URL. The URL can point to an
ActivityDefinition, which is a template for one request. It can also point to another
PlanDefinition, a sub-plan whose actions run in its place, or to a Questionnaire. Before this
change, the viewer handled these cases (`src/shared/planEditor/graphTransform.ts`):

- **Outcome ActivityDefinitions:** a leaf whose canonical ends in `PAA-Approved`, `PAA-Denied` or
  `PAA-Pending` becomes a colored terminal pill.
- **Any other target** becomes a grey "UNKNOWN" terminal, and its canonical is dropped.
- **Decision nodes:** a node with child actions also drops its own `definitionCanonical`.

So the graph can't tell an author that a branch hands off to a sub-plan or creates a different
request. The outcome pills are ActivityDefinitions too, so the viewer needs to separate three
things: outcome ActivityDefinitions, other ActivityDefinitions, and sub-PlanDefinitions.

## 2. Decision

### 2.1 Classify each action's target in the extension host

- The extension builds an index of local FHIR resources, keyed by `url`, that holds
  `resourceType`, `title` (or `name`) and the file path.
  - **Where it looks:** inside an IG (the nearest `ig.ini`), it scans `<IG root>/input/resources/**`.
    Outside an IG, it scans the open file's folder.
  - **Matching:** canonicals match with the version stripped. If `url|version` matches exactly,
    that match wins.
- The target kind is computed in the extension host and sent with `UPDATE_DATA`, following
  ADR-0001 §2.4:
  - `outcome`: an ActivityDefinition that matches the existing `PAA-*` rule
  - `activity`: any other ActivityDefinition
  - `outcome-plan`: a PlanDefinition that only states an outcome (see below)
  - `subplan`: any other PlanDefinition
  - `questionnaire`: a Questionnaire
  - `unresolved`: not found in the index
- **Unresolved canonicals:** the kind is guessed from the URL path (`/PlanDefinition/`,
  `/ActivityDefinition/`, `/Questionnaire/`), and the node is flagged as unresolved. The kind is
  `unresolved` only when the path gives no hint.
- **The `PAA-*` rule beats the URL path** for unresolved canonicals. Some content puts its outcomes
  at `/PlanDefinition/PAA-*` URLs (the heart-transplant fixture does this). A path guess would turn
  those outcome pills into sub-plans. A canonical that resolves to a real PlanDefinition is still a
  sub-plan, whatever its name, unless it meets the outcome-plan rule.
- **Outcome PlanDefinitions.** Real content routes leaves to PlanDefinitions that act as outcomes
  (for example `.../PlanDefinition/Medically-Necessary`): one action with a title and a
  `dynamicValue`, and nothing else. A resolved PlanDefinition is an `outcome-plan` when it has at
  least one action and every top-level action has no `condition`, no child `action` and no
  `definitionCanonical`. The index computes this once per file (`isOutcomePlan`), so it is cached
  with the entry, along with the pill label: the PlanDefinition's `title`, else the title of its
  single top-level action (only when it has exactly one, with a non-empty title), else its `name`,
  else its `id`. Outcome nodes are terminal, like `PAA-*` pills, and have no **Open** button. The
  check is structural, not name-based. Unresolved PlanDefinition canonicals stay
  guessed sub-plans, because there is no resource to inspect.
- **The IG root** is the nearest ancestor folder with `ig.ini`, the same walk the ValueSet lookup
  uses (`findIgRoot`). A project with `input/cql` but no `ig.ini` gets the non-IG behaviour.
- Every node keeps its `definitionCanonical`, including decision nodes and leaves that aren't
  outcomes.

### 2.2 Tell the kinds apart by shape and label, not color alone

| Kind | Look |
| --- | --- |
| Outcome | Unchanged: filled pill, green, red or amber |
| Outcome PlanDefinition | Filled pill with a dashed border and an **OUTCOME** badge, labelled as described above, with no **Open** button (terminal, like `PAA-*` pills). Colored like the `PAA-*` rule if the canonical matches it, else a neutral theme color (`--vscode-badge-*`). A decision node routing to one shows an **OUTCOME** badge and the label in its badge row, without **Open** |
| Activity | Rectangle with a dashed border, an **ACTIVITY** badge and the target's title |
| Sub-plan | "Stacked card" double border, a **SUB-PLAN** badge, the target's title and an **Open** button (a decision node that routes to a sub-plan has it too, in its badge row) |
| Questionnaire | Rectangle with a **QUESTIONNAIRE** badge and the target's title |
| Unresolved | The guessed kind's style, plus a warning marker and the tooltip "not found in IG" |

The badges and borders use VS Code theme variables, as ADR-0001 §2.7 requires for webview chrome.
The outcome colors stay hard-coded because they carry meaning.
A decision node that routes to a sub-plan also gets the stacked-card edge, and a **Legend** toggle in
the graph toolbar opens an overlay (collapsed by default, state kept in webview state) that explains
every kind, built from the same style constants as the nodes.

An unresolved canonical whose URL path says `/PlanDefinition/` is guessed as a sub-plan and keeps its
**Open** button. Clicking it shows a warning that the target was not found. Outcome PlanDefinitions
and `PAA-*` pills have no **Open** button.

### 2.3 Sub-plans open in their own viewer, beside the current one

The **Open** button posts `OPEN_DEFINITION { canonical }`. The extension finds the file in the
index and calls `vscode.openWith(uri, 'cql.fhirResource.editor', ViewColumn.Beside)`. Opening a
sub-plan that is already open just focuses its editor.

This uses a button rather than the node click, because clicking a node already selects it,
highlights its JSON line and opens the CQL drawer.

### 2.4 Activity details card

Selecting a node that routes to a resolved ActivityDefinition (`definitionKind` `activity`: leaf
ACTIVITY nodes, and decision nodes with an ACTIVITY badge) shows an **Activity** card in that
action's cell in the side panel: title and canonical, `kind`, intent and priority, `code` and
`productCodeableConcept` codings (`display (system|code)`), a truncated description, the
`dynamicValue` entries (`path ← expression`, the fields CQL fills in) and `library`.

The data is computed at index time, like `isOutcomePlan`: `buildDefinitionIndex` stores a small,
capped `activitySummary` (`summarizeActivityDefinition`, `shared/planEditor/activitySummary.ts`) on
each ActivityDefinition entry. It travels through `classifyDefinition` and `DefinitionResolutions`
to `definitionActivity` on the node data, so the webview never reads files and
`DefinitionIndexCache` is unchanged. Unresolved targets and `PAA-*` outcomes get no card.

## 3. Alternatives Considered

- **Draw sub-plans inline in the parent graph.** Rejected for now. It needs cycle detection, makes
  large graphs larger, and the author asked for a separate view.
- **Open sub-plans in a new VS Code window** (`workbench.action.moveEditorToNewWindow`). Rejected.
  It is clunkier than a side-by-side editor and takes focus away from the parent. It can be added
  later as a setting.
- **Make the node click open the sub-plan.** Rejected, because it would conflict with selection and
  the CQL drawer (§2.3).
- **Distinguish kinds by color alone.** Rejected. It fails in high-contrast themes and for
  color-blind users.
- **Classify only from the canonical's URL path.** Rejected as the only method. FHIR doesn't require
  canonicals to contain the resource type, and the path gives no title. It stays as the fallback.
- **Resolve canonicals through the LS or FHIR packages.** Rejected. ADR-0001 says the viewer
  doesn't call the LS. Package resolution can be a later decision.

## 4. Consequences

- Authors can see which branches create requests and which hand off to sub-plans, and can move
  through a plan hierarchy one level at a time.
- The canonical-dropping bug in `graphTransform.ts` is fixed.
- The resource index is cached per search root (`DefinitionIndexCache`). It is refreshed by workspace
  file events (create or delete of any path, so folder moves and deletes count, and change of
  `.json` files) and whenever a viewer is opened. Changes the file watcher can't see, such as files
  outside the workspace, appear after reopening the viewer.
- Targets that live only in FHIR packages (dependencies) show as unresolved.
- ActivityDefinition and Questionnaire nodes aren't clickable targets yet.
- Decision nodes that route to a sub-plan have the **Open** button too (one predicate, `canOpenDefinition`, decides for every node type). It is false for outcome PlanDefinitions, which are terminal like `PAA-*` pills.
- The outcome-PlanDefinition rule is a structural heuristic. A PlanDefinition that is intentionally a one-action stub, but not an outcome, would be drawn as an outcome pill, with no **Open** button. The neutral color is deliberate: words such as "Not" in a title are not reliable enough to infer approved or denied, so only the `PAA-*` canonical rule picks those colors. Name-based detection was rejected because outcome names are content-specific.

## 5. Agent Directives

- MUST keep `definitionCanonical` on every graph node that has one.
- MUST resolve canonicals in the extension host, with the version stripped, and MUST NOT call the LS
  to do it.
- MUST NOT infer an outcome PlanDefinition, or its color, from its name or title; use the structural rule and the `PAA-*` canonical rule.
- MUST NOT tell node kinds apart by color alone. Each kind needs a badge or border style.
- MUST open sub-plans with `vscode.openWith(..., 'cql.fhirResource.editor', ViewColumn.Beside)`.
- MUST NOT change what a node click does to open a sub-plan.
- MUST cover the resource index's path handling with tests for macOS/Linux, Windows backslash and
  Windows forward-slash paths.
