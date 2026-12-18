# Change Log



## v1.1.0 (prerelease)

Date: 2026-12-18

* bump version to 1.1.0 (pre-release)
* upgrade to CQL Language Server 5.2.0 (CQL 5.9.0 and clinical-reasoning 4.18.0); the language server pin moves from 5.0.0 to 5.2.0
* read the test case description from `cqm-testCaseDescription` (Quality Measure IG, written by MADiE) as well as `cqfm-testCaseDescription`, preferring CQM (#201)
* config.jsonc schema: parameter values are CQL literals; String values must be single-quoted, e.g. `'HMO'` (#198)
* exclude compiled unit tests (`dist/__test__`) from the VSIX (#197)
* add `docs/adr/` with ADR conventions and cross-repo links (#199)
* add test case validation (#202), requires CQL Language Server 5.1.0 or newer:
  * new `CQL: Validate Test Case Resources` command (Command Palette and VS Code Explorer context menu on `input/tests`) that reports findings in the Problems panel at the offending file and line
  * CQL Explorer integration: **Validate Test Case Resources** and **Validate All Test Cases** actions, with test case icons (error, warning, pass) and tooltips showing the counts
  * error and warning icons on each resource file under a test case in the CQL Explorer, with a tooltip listing its findings; errors take precedence over warnings
  * validation warnings appear as warnings (not errors) in the Problems panel
  * validate on save via `validation.onSave`
  * check test cases before Execute CQL / Debug via `validation.beforeExecute` (`off`, `warn`, `block`)
  * optional FHIR profile validation with the HL7 FHIR Validator (`validation.profile`: `quick` or `full`, plus `packages`, `suppress`, `downgrade`), with background prewarm of the validator and a WARMING notice while it builds
  * Validation section in the config editor
  * suite folders are expanded to their individual case folders before validation, so suite-level JSON (e.g. `Group-*.json`) is not treated as a test case
  * `validation` block added to the `config.json(c)` JSON schema, which now also applies to `config.json`
* add a PlanDefinition and Questionnaire viewer (#205), opened with **Open With… > CQL FHIR Resource Editor** on files with `PlanDefinition` or `Questionnaire` in the name, or files in a `plandefinition/` or `questionnaire/` folder:
  * PlanDefinition graph: actions drawn as decision, outcome and input nodes with their condition expressions (React Flow), flagging conditions whose CQL expression isn't defined in the library
  * questionnaire-style PlanDefinitions (`cpg-questionnaire-generate`) get a **Graph / Questionnaire** toggle that shows the generated Questionnaire
  * Questionnaire form preview, with `answerValueSet` value sets resolved from local `input/vocabulary/valueset/` files (no terminology server)
  * **Save Response** writes a QuestionnaireResponse to `input/tests/questionnaire-responses/` in a CQL project, so responses aren't published by the IG Publisher
  * collapsible **Legend** in the graph toolbar explaining the node types, edge labels and markers
  * the CQL drawer and the Questionnaire preview follow dark and high-contrast themes
  * **Save Response** asks before overwriting an existing response
  * runs entirely in the extension and needs no language server changes; see `docs/adr/0001-plandefinition-questionnaire-viewer.md`
* show where PlanDefinition actions route in the viewer (#210): each `definitionCanonical` is looked up in the IG's `input/resources/` (or the open file's folder outside an IG) and drawn as an outcome, **ACTIVITY**, **SUB-PLAN** or **QUESTIONNAIRE** node (PlanDefinitions that only state an outcome are drawn as neutral **OUTCOME** pills), with a warning marker when it isn't found (the index is cached and refreshed when IG files change). Sub-plan nodes, and decision nodes that route to a sub-plan, have an **Open** button that opens the PlanDefinition beside the current view, and shows a warning if the sub-plan isn't found; selecting an **ACTIVITY** node shows the ActivityDefinition's kind, intent and priority, codes and products, description, dynamic values and libraries in the side panel; see `docs/adr/0002-plandefinition-definition-routing.md`


## v1.0.0

Date: 2026-11-07

* bump version to 1.0.0
* upgrade to CQL Language Server 5.0.0
* improve CQL Language Server download notification: accurate progress (MB and %), download logging, and recovery from interrupted downloads (#195)
* add `npm run package` script for building the VSIX without the CQL Language Server JAR
* require VS Code 1.90 or newer; remove preview flag
* exclude stale build output and local config from the VSIX
* fix README Java requirement (Java 17 or newer)
* fix deleted test results update issue
* add JSON test result to test case folder in CQL Explorer
* fix notification pop-ups when executing CQL batch
* fixes issue with embedded libraries and code navigation
* AST view for library frames without a workspace file


## v0.9.8 (prerelease)

Date: 2026-07-02

* update cql right-click context menu layout
* bump version to 0.9.8, update cql-ls to v4.10.0


## v0.9.7 (prerelease)

Date: 2026-06-25

* fix issue with library name resolution
* update test config file
* add extension version details to test case results and status bar hover tool-tip
* bump version to 0.9.7


## v0.9.6 (prerelease)

Date: 2026-06-13

* add cql deugging support
* debug hover enhancements
* add webview config editor
* fix CQL Explorer library sorting
* fix issue with execute filtered libraries with no test cases
* add version info to test case result output
* add timestamp to server logs
* fix issue with initial debug test case quickpick race condition
* catch and surface DAP session startup errors to the user
* fix issue with cql-ls jar getting deleted when running vscode-cql unit tests
* remove old execute cql (dead-code)
* add convert CQL to ELM as an AST
* bump version to 0.9.6


## v0.9.5 (prerelease)

Date: 2026-05-28

* adds check for no test cases
* enhances CQL Explorer multiple-projects support
* adds CqlSolution
* fixes issue with default test config settings
* bump version to 0.9.5


## v0.9.4 (prerelease)

Date: 2026-05-14

* fixes issue with missing "testCasesToExclude" option in config.json file
* fix logging issues, most logs were defaulting to info level and not honoring actual defined level
* bumps CQL LS to v4.6.0
* bumps version to 0.9.4


## v0.9.3 (prerelease)

Date: 2026-04-21

* fixes issue with result format
* upgrades lodash to 4.18
* adds execute cql optimization: RPC execution, structured results, CQL explorer support, user parameters (v0.9.3)

### Execute CQL — RPC refactor

Rewrites Execute CQL to use the language server's JSON-RPC command instead of the
previous CLI argument array approach.

* Sends a structured `ExecuteCqlRequest` (library name, model URI, context, parameters)
* Receives structured `ExecuteCqlResponse` with typed expression results and server logs
* Removes CLI argument construction (`CliCommand`, picocli dependency)

### Execute CQL — optimization and result formats

* **Individual result files** (default) — writes
  `input/tests/results/{LibraryName}/TestCaseResult-{patientId}.json` per test case; opens the
  file automatically when a single test case is selected
* **Flat format** — set `"resultFormat": "flat"` in `config.json` to write a single
  `input/tests/results/{LibraryName}.txt` per library (previous behavior)
* **User-defined parameters** — add a `"parameters"` block to `config.json` to pass typed
  parameter overrides to the CQL engine; per-test-case overrides supported via `testCases` map
* **Select test cases** — new command `cql.editor.execute.select-test-cases` opens a quick-pick
  to run a subset of test cases for a library
* **Select libraries** — `cql.execute.select-libraries` runs multiple libraries in sequence with
  a progress notification showing per-library timing
* **CQL Explorer result nodes** — result files appear as child nodes under each test case in the
  CQL Explorer tree; a dual watcher monitors both the test directory and results directory
* `config.json` schema registered — enables IntelliSense for `resultFormat`, `parameters`,
  and `testCasesToExclude` in VS Code

### Bug fixes

* Fixed "file is newer" conflict when executing CQL in flat format with the output file
  already open in VS Code — the output file is no longer truncated on disk before opening;
  stale in-memory content is cleared via an in-memory edit instead

## v0.9.2 (prerelease)

Date: 2026-03-31

### CQL Explorer

Adds a new **CQL Explorer** tree view for managing CQL libraries and MADIE test cases.

* **Library tree** — browse all CQL libraries in the workspace alongside their FHIR test case directories
* **Expand / collapse all** — expand or collapse the entire tree with a single toolbar button
* **Execute all test cases** — run all test cases for a library or for the entire workspace from the toolbar or context menu
* **Test case cloning** — clone an existing test case with fresh patient and resource UUIDs auto-generated
* **Resource operations** — copy, cut, paste, rename, and delete individual FHIR resources within a test case; paste rewrites all patient ID references to match the target test case
* **Fix references** — auto-correct patient UUID mismatches across resources in a test case
* **Filtering** — filter libraries by name (hide empty libraries, show only matching names) and filter test cases within a library by name or description; active filters are shown in the tree view description
* **Sorting** — sort libraries ascending or descending by name
* **Layout warnings** — detects non-standard test case directory structures and reports them in the Problems panel
* **Expansion state persistence** — remembers which libraries and test cases are expanded across tree rebuilds

## v0.9.1 (prerelease)

Date: 2026-03-30

* bump to v0.9.1
* Upgrade to CQL-LS v4.4.1

## v0.9.0 (prerelease)

Date: 2025-03-27

This is the pre-release version of v0.10

## v0.8.0

Date: 2025-03-27

* Added more unit tests, and UI tests

## 0.7.12 Release

* Fixed Windows path issues with model library paths, test case paths, and select libraries paths affecting CQL execution

## 0.7.11 Release

* Added support for viewing ELM as JSON
* Added support for selective CQL execution from the context menu
* Added quick-pick test case selector with saved selections across sessions
* CQL commands are now only available once the language server is ready

## 0.7.10 Release

* Update to CQL Language Server 4.1.2
* Added support for excluding individual test cases from execution
* Updated README with setup instructions for asdf and other shell version managers

## 0.7.9 Release

* Update to CQL Language Server 4.0.0

## 0.7.5 Release

* Update to CQL Language Server 3.4.0

## 0.7.4 Release

* Update to CQL Language Server 3.3.1
  * This requires Java 17
* Update to check for Java 17 pre-requisites
* Various bug fixes for CQL evaluation

## 0.7.3 Release

* Update to CQL Language Server 3.2.1
  * Fixes for external IGs

## 0.7.1 Release

* Update to CQL Language Server 3.1.0
  * Fixes for paths on Windows

## 0.7.0 Release

* Update to CQL Language Server 3.0.0
  * Includes new CQL language features such as aggregate clauses and new compiler warning messages
* Preview Snippets functionality for common CQL patterns

## 0.6.0 Release

* Update to CQL Language Server 2.0.0
  * Support for loading CQL libraries via NPM
  * Various bug fixes for CQL Translator, Engine, and Evaluator

## 0.2.0 Release

* Fixed library resolution in multi-root CQL projects (known issue: all CQL projects included in a multi-root project must use the same version of FHIRHelpers. Multiple versions of FHIRHelpers in a multi-root CQL project will result in errors and is not currently supported)
* Fixed URI handling issues on Windows
  * These changes fixed numerous bugs on Windows, such as the return type hover, the error highlighting, the execute ELM functionality

## 0.1.7 * Prerelease

* Size reductions in plugin

## 0.1.6 * Prerelease

* Update to cql-language server 1.5.8
  * Multi-root workspace support
  * Performance enhancements

## 0.1.5

* Update to cql-language server 1.5.7

## 0.1.4

* Update to cql-language server 1.5.6

## 0.1.3

* Update to cql-language server 1.5.4
  * fixes for CQL 1.5
  * fixes for duplicate problems
  * fixes for no error highlighting on certain CQL files
  * fixes for null pointer exceptions in output

## 0.1.2

* Add support for cql-options.json file in the cql directory
* Updated dependencies
  * cql-translator 1.5.6
  * cql-evaluator 1.4.1

## 0.1.1

* Fixes for test discovery found in review

## 0.1.0

* Initial preview release
* Supports syntax highlighting, error highlighting, viewing ELM, and local execution
* Feature parity with [Atom CQL plugin](https://github.com/cqframework/atom_cql_support)
