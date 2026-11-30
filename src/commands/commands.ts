/**
 * These are constants for the commands used by or implemented by this extension
 * Commands that are defined by the vscode api are named accordingly,
 * Commands implemented  defined by this extension are prefixed "cql"
 */
export namespace Commands {
  /**
   * Open Browser
   */
  export const OPEN_BROWSER = 'vscode.open';

  /**
   * Open CQL Language Server Log file
   */
  export const OPEN_SERVER_LOG = 'cql.open.server-log';

  /**
   * Open CQL client Log file
   */
  export const OPEN_CLIENT_LOG = 'cql.open.client-log';

  /**
   * Open CQL log files side by side
   */
  export const OPEN_LOGS = 'cql.open.logs';

  /*
   * Show Output
   */
  export const OPEN_OUTPUT = 'cql.open.output';

  /*
   * View ELM for CQL
   */
  export const VIEW_ELM_COMMAND_XML = 'cql.editor.view-elm.xml';
  export const VIEW_ELM_COMMAND_JSON = 'cql.editor.view-elm.json';
  export const VIEW_ELM_COMMAND_AST = 'cql.editor.view-elm.ast';
  export const VIEW_ELM_COMMAND_AST_SPLIT = 'cql.editor.view-elm.ast.split';
  export const VIEW_ELM = 'org.opencds.cqf.cql.ls.viewElm';

  /*
   * Fetch CQL source text for a `cql-virtual:` URI (a library with no workspace file, e.g.
   * FHIRHelpers or an npm-installed library) — served to VS Code's TextDocumentContentProvider
   * for go-to-definition into such libraries.
   */
  export const VIRTUAL_SOURCE = 'org.opencds.cqf.cql.ls.virtualSource';

  /*
   * Get Version Info
   */
  export const GET_VERSION_INFO = 'org.opencds.cqf.cql.ls.getVersionInfo';

  /*
   * Execute CQL
   */
  export const EXECUTE_CQL_COMMAND = 'cql.editor.execute';
  export const EXECUTE_CQL = 'org.opencds.cqf.cql.ls.executeCql';

  export const EXECUTE_CQL_COMMAND_SELECT_LIBRARIES = 'cql.execute.select-libraries';
  export const EXECUTE_CQL_COMMAND_SELECT_TEST_CASES = 'cql.editor.execute.select-test-cases';

  export const DEBUG_TEST_CASE_COMMAND = 'cql.editor.debug-test-case';

  /*
   * Validate Test Case Resources
   */
  export const VALIDATE_TEST_CASE_COMMAND = 'cql.test-case.validate';
  export const VALIDATE_TEST_CASE = 'org.opencds.cqf.cql.ls.validateTestCase';
  export const PREWARM_PROFILE_VALIDATION = 'org.opencds.cqf.cql.ls.prewarmProfileValidation';
  export const EXPLORER_VALIDATE_TEST_CASE = 'cql.explorer.test-case.validate';
  export const EXPLORER_VALIDATE_ALL_TEST_CASES = 'cql.explorer.test-cases.validate-all';

  /*
   * Open settings.json
   */
  export const OPEN_JSON_SETTINGS = 'workbench.action.openSettingsJson';
}
