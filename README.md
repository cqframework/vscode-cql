# Clinical Quality Language (CQL) for VSCode

[![UserGuide](https://img.shields.io/badge/CQL_Extension-User_Guide-olive.svg?style=flat)](https://github.com/cqframework/vscode-cql/wiki/User-Guide)
[![DeveloperGuide](https://img.shields.io/badge/CQL_Extension-Developer_Guide-blue.svg?style=flat)](https://github.com/cqframework/vscode-cql/wiki/Developer-Guide)
[![Zulip](https://img.shields.io/badge/Zulip-CQL_Chat-mediumpurple.svg?style=flat)](https://chat.fhir.org/#narrow/channel/179220-cq)

[The VS Code CQL extension](https://marketplace.visualstudio.com/items?itemName=cqframework.cql) provides syntax highlighting, semantic (error) highlighting, and local execution for [HL7 Clinical Quality Language (CQL)](http://cql.hl7.org).

## Requirements

* Visual Studio Code 1.90 or newer
* Java 17 or newer

## Quick Start

The [cqframework.cql](https://marketplace.visualstudio.com/items?itemName=cqframework.cql) extension has been published to the VS Code Marketplace, so the installation is simple. Just search for "Clinical Quality Language" in the marketplace and install the extension. It'll be activated once you open a .cql file.

This extension requires Java to be installed. It'll prompt you to install Java if required. For windows (or java errors) follow these [instructions](Windows_Install_Setup.md).

This project maintains a [User Guide](https://github.com/cqframework/vscode-cql/wiki/User-Guide) that provides detailed instructions on how to use the plugin to author and test CQL content.

## Test Case Validation

The extension can check the FHIR resources of your test cases (`input/tests/...`) for problems that would
otherwise only surface as confusing measure results: dangling references, duplicate ids, resources that point at the
wrong patient, missing required fields, and MADiE structure problems. Findings appear in the Problems panel, at the
file and line of the offending resource. This feature requires **cql-language-server 5.1.0 or newer**, which the
extension downloads for you (the extension currently bundles 5.2.0). Tracking issue: [#202](https://github.com/cqframework/vscode-cql/issues/202).

### Running validation

There are three ways to run it:

* **On demand.** Run `CQL: Validate Test Case Resources` from the Command Palette (or right-click a file or folder
  under `input/tests` in the VS Code Explorer). In the CQL Explorer, use **Validate Test Case Resources** on a test
  case, or **Validate All Test Cases** on a library's test case node. A test case's icon in the CQL Explorer changes to
  error, warning, or pass, and its tooltip shows the counts.
* **On save.** With `validation.onSave` set, saving a JSON file in a test case revalidates that test case's folder
  after a short delay. Edits under `results/` and `shared/` folders, and to `config.json(c)`, are ignored.
* **Before Execute CQL.** With `validation.beforeExecute` set, the test cases about to run are validated first.
  `warn` shows a prompt with the error count and lets you run anyway; `block` stops execution until the errors are
  fixed (in a batch run, the batch fails with an error). `off` skips the check.

### Configuration

Settings live in a `validation` block in `input/tests/config.jsonc` (or `config.json`). You can also edit them in the
**Validation** section of the config editor. Everything is optional, and the block is covered by the config JSON
schema, so VS Code offers completion and flags unknown keys.

```jsonc
{
  "validation": {
    "onSave": true,
    "beforeExecute": "warn",
    "options": {
      "checkMadieStructure": false,
      "sharedDirs": ["shared"]
    },
    "profile": "quick",
    "packages": ["hl7.fhir.us.qicore#6.0.0"],
    "suppress": ["us-core-17"],
    "downgrade": ["Validation_VAL_Profile_Minimum"]
  }
}
```

| Setting | Values (default first) | Meaning |
| --- | --- | --- |
| `onSave` | `false`, `true` | Validate a test case when one of its JSON files is saved. |
| `beforeExecute` | `"off"`, `"warn"`, `"block"` | Validate before Execute CQL / Debug; `warn` prompts, `block` stops execution on errors. |
| `options.checkReferences` | `true`, `false` | Report references that cannot be resolved in the test case or shared resources. |
| `options.checkDuplicateIds` | `true`, `false` | Report the same `Type/id` in more than one file of a test case. |
| `options.checkPatientLinkage` | `true`, `false` | Report resources that do not point at the test case's single Patient. |
| `options.checkRequiredFields` | `true`, `false` | Report missing mandatory fields on common resource types. |
| `options.checkMadieStructure` | `true`, `false` | Check the MeasureReport subject and that the `.madie` manifest lists the test case. |
| `options.sharedDirs` | `[]` | Extra shared-resource directories, relative to `input/tests`. A `shared/` folder next to a test case is always read. |
| `profile` | `"off"`, `"quick"`, `"full"` | FHIR profile validation with the HL7 FHIR Validator (see below). |
| `suppress` | `[]` | Validator message ids (or message text containing a space) to drop. |
| `downgrade` | `[]` | Validator message ids to report as warnings instead of errors. |
| `packages` | `[]` | Extra FHIR packages (`id#version`) loaded on top of the IG's `dependsOn`. |

### Profile validation

With `profile` set to `quick` or `full`, test case resources are also validated by the HL7 FHIR Validator, using the
packages in your IG's `dependsOn` plus any `packages` you list. `quick` checks that local references exist and have the
right target type; `full` also checks reference targets against the element's `targetProfile` and keeps informational
messages. Validate on save and before execute always use `quick`. Core validator results are shown with the source
`FHIR Validator`; the custom checks use a separate source.

Building the validator is slow the first time (roughly 30 seconds to 2 minutes), so the extension starts building it
in the background when the language server starts, when a project loads, and when `config.json(c)` changes. Until it
is ready, a validation run is in the **WARMING** state: it returns only the custom checks and tells you so. Run it
again after the validator has been built to get the full results. Profile validation needs an `ig.ini` at or above
`input/tests`; without one it reports that it could not run and returns only the custom checks. The first build also
needs network access to download the FHIR packages.

## More About the Clinical Quality Language

The Clinical Quality Language (CQL) is a domain specific language for expressing
electronic clinical quality measures (eCQM) and clinical decision support rules
(CDS) in an author-friendly computable format. Find out more about CQL:

* [CQL Specification](http://cql.hl7.org)
* [CQL Stream on FHIR Zulip Chat](https://chat.fhir.org/#narrow/stream/179220-cql)
* [clinical_quality_language on GitHub](https://github.com/cqframework/clinical_quality_language)
* [Clinical Quality Language at HL7](https://confluence.hl7.org/display/CDS/Clinical+Quality+Language)
* [Clinical Quality Framework (CQF)](https://confluence.hl7.org/display/CQIWC/Clinical+Quality+Framework)

## Getting Help

Bugs and feature requests can be filed with [Github Issues](https://github.com/cqframework/vscode-cql/issues).

The implementers are active on the official FHIR [Zulip chat for CQL](https://chat.fhir.org/#narrow/stream/179220-cql).

Inquires for commercial support can be directed to info at alphora.com

## Community

This project is being used by multiple groups as part of CQL-based artifact knowledge engineering pipelines. To support
development and maintenance of the VS Code plugin as part of those pipelines, several of these stakeholders meet regularly 
to manage issues, discuss features, and coordinate development. All the work performed by this group is managed on the 
[VSCode Plugin Project Board](https://github.com/orgs/cqframework/projects/6). Anyone with an interest in development and maintenance of the plugin is welcome to join these 
meetings. Email bryn at alphora.com to be added to the invite list.

## Related Projects

- [cql-language-server](https://github.com/cqframework/cql-language-server) - The Java and Language Server Protocol based server that powers this extension.
- [cql-translator](https://github.com/cqframework/clinical_quality_language/tree/master/Src/java/cql-to-elm) - The ELM generation component used in this project.
- [clinical-reasoning](https://github.com/cqframework/clinical-reasoning) - The Java CQL runtime environment used in the extension.
- [atom_cql_support](https://github.com/cqframework/atom_cql_support) - CQL Support for the Atom editor.

## Development

Development details can be found in the [Developer Guide](https://github.com/cqframework/vscode-cql/wiki/Developer-Guide).

## Acknowledgements

This plugin is a reimplementation of much of the functionality in the [atom_cql_support](https://github.com/cqframework/atom_cql_support) plugin for the Atom editor. Additionally, the Red Hat [vscode-java](https://github.com/redhat-developer/vscode-java) plugin was referenced extensively in developing this plugin.

## License

Copyright 2019+ Dynamic Content Group, LLC (dba Alphora)

Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with the License. You may obtain a copy of the License at

<http://www.apache.org/licenses/LICENSE-2.0>

Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language governing permissions and limitations under the License.
