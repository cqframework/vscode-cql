import path from 'node:path';
import * as vscode from 'vscode';
import { logger } from '../extensionLogger';
import {
  CqlLibrary,
  CqlLibraryEvents,
  CqlProject,
  CqlProjectEvents,
  CqlTestCase,
  CqlTestCaseResource,
} from '../model/cqlProject';
import { DeviationKind } from '../model/igLayoutDetector';
import {
  normalizeTestCaseKey,
  testCaseValidationStore,
  fileIconKind,
} from './testCaseValidationStore';

interface CmsNameParts {
  isCms: boolean;
  measureNumber: number;
  suffix: string;
}

function parseCmsName(name: string): CmsNameParts {
  const cmsMatch = name.match(/^CMS(?:FHIR)?(\d+)(.*)$/);
  if (cmsMatch) {
    return {
      isCms: true,
      measureNumber: parseInt(cmsMatch[1], 10),
      suffix: cmsMatch[2],
    };
  }
  return { isCms: false, measureNumber: 0, suffix: name };
}

function compareCmsNames(a: string, b: string, descending: boolean): number {
  const pa = parseCmsName(a);
  const pb = parseCmsName(b);

  function group(p: CmsNameParts, name: string): number {
    if (p.isCms) return 1;
    return name.localeCompare('CMS') < 0 ? 0 : 2;
  }

  const ga = group(pa, a);
  const gb = group(pb, b);

  if (ga !== gb) {
    // Ascending groups: 0 (< CMS), 1 (CMS), 2 (> CMS)
    // Descending groups: 2, 1, 0
    return descending ? gb - ga : ga - gb;
  }

  if (ga === 1) {
    // Both CMS: sort by measure number numerically
    const numDiff = descending
      ? pb.measureNumber - pa.measureNumber
      : pa.measureNumber - pb.measureNumber;
    if (numDiff !== 0) return numDiff;
    // Tie: sort alphabetically by suffix
    return descending ? pb.suffix.localeCompare(pa.suffix) : pa.suffix.localeCompare(pb.suffix);
  }

  // Both non-CMS (group 0 or 2): standard localeCompare
  return descending ? b.localeCompare(a) : a.localeCompare(b);
}

export class CqlTestCaseResourceTreeItem extends vscode.TreeItem {
  constructor(public readonly resource: CqlTestCaseResource) {
    super(resource.name, vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'cql-testcase-resource';
    this.resourceUri = resource.uri;
    this.iconPath = vscode.ThemeIcon.File;
    this.command = {
      title: 'Open',
      command: 'vscode.open',
      tooltip: 'open cql library file',
      arguments: [resource.uri],
    };
    this.applyValidation();
  }

  /** Shows error/warning icon and a findings tooltip from the latest validation, if any. */
  public applyValidation(): void {
    const findings = testCaseValidationStore.getFileFindings(this.resource.uri);
    switch (fileIconKind(findings)) {
      case 'error':
        this.iconPath = new vscode.ThemeIcon(
          'error',
          new vscode.ThemeColor('list.errorForeground'),
        );
        break;
      case 'warning':
        this.iconPath = new vscode.ThemeIcon(
          'warning',
          new vscode.ThemeColor('list.warningForeground'),
        );
        break;
      default:
        this.iconPath = vscode.ThemeIcon.File;
    }
    if (findings && (findings.errorCount > 0 || findings.warningCount > 0)) {
      const shown = findings.messages.slice(0, 10);
      const more = findings.messages.length - shown.length;
      this.tooltip = [
        `${findings.errorCount} error(s), ${findings.warningCount} warning(s)`,
        ...shown,
        ...(more > 0 ? [`...and ${more} more`] : []),
      ].join('\n');
    } else {
      this.tooltip = undefined;
    }
  }
}

/** Individual TestCaseResult-{name}.json shown inside its test case (also listed under Results). */
export class CqlTestCaseResultTreeItem extends vscode.TreeItem {
  constructor(public readonly uri: vscode.Uri) {
    super(path.basename(uri.fsPath), vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'cql-testcase-result';
    this.iconPath = new vscode.ThemeIcon('output');
    this.command = { command: 'vscode.open', title: 'Open', arguments: [uri] };
  }
}

export class CqlTestCaseTreeItem extends vscode.TreeItem {
  private readonly _children: vscode.TreeItem[] = [];
  private _resultUri: vscode.Uri | undefined;

  constructor(
    public readonly cqlTestCase: CqlTestCase,
    resultUri?: vscode.Uri,
  ) {
    super(cqlTestCase.name, vscode.TreeItemCollapsibleState.Collapsed);
    this.contextValue = 'cql-testcase';
    this.iconPath = new vscode.ThemeIcon('person');

    if (cqlTestCase.description) {
      this.description = cqlTestCase.description;
      this.tooltip = cqlTestCase.description;
    }

    this._resultUri = resultUri;
    this.setResources(cqlTestCase.resources);
    this.applyValidation();
  }

  public applyValidation(): void {
    for (const child of this._children) {
      if (child instanceof CqlTestCaseResourceTreeItem) child.applyValidation();
    }
    const state = testCaseValidationStore.get(this.cqlTestCase.uri);
    if (!state) {
      this.iconPath = new vscode.ThemeIcon('person');
      this.tooltip = this.cqlTestCase.description;
      return;
    }

    const timeStr = state.validatedAt.toLocaleTimeString();
    let validationText: string;

    if (state.errorCount > 0) {
      this.iconPath = new vscode.ThemeIcon('error', new vscode.ThemeColor('list.errorForeground'));
      validationText = `Validation: ${state.errorCount} error(s), ${state.warningCount} warning(s) (${timeStr})`;
    } else if (state.warningCount > 0) {
      this.iconPath = new vscode.ThemeIcon(
        'warning',
        new vscode.ThemeColor('list.warningForeground'),
      );
      validationText = `Validation: 0 errors, ${state.warningCount} warning(s) (${timeStr})`;
    } else {
      this.iconPath = new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed'));
      validationText = `Validation: 0 errors, 0 warnings (${timeStr})`;
    }

    if (this.cqlTestCase.description) {
      this.tooltip = `${this.cqlTestCase.description}\n\n${validationText}`;
    } else {
      this.tooltip = validationText;
    }
  }

  public get resultUri(): vscode.Uri | undefined {
    return this._resultUri;
  }

  /** Replace the resource children, keeping the result leaf (if any) pinned first. */
  public setResources(resources: CqlTestCaseResource[]): void {
    this._children.length = 0;
    if (this._resultUri) {
      this._children.push(new CqlTestCaseResultTreeItem(this._resultUri));
    }
    [...resources]
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach(r => this.addTestCaseResource(r));
  }

  public setResult(resultUri: vscode.Uri | undefined): void {
    this._resultUri = resultUri;
    this.setResources(this.cqlTestCase.resources);
  }

  public addTestCaseResource(cqlTestCaseResource: CqlTestCaseResource) {
    this._children.push(new CqlTestCaseResourceTreeItem(cqlTestCaseResource));
  }

  public clearChildren(): void {
    this._children.length = 0;
  }

  public get children(): vscode.TreeItem[] {
    return [...this._children];
  }
}

export class CqlTestCaseRootTreeItem extends vscode.TreeItem {
  private readonly _children: vscode.TreeItem[] = [];

  constructor(
    public readonly collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly cqlLibrary: CqlLibrary,
    public readonly activeFilter: string = '',
  ) {
    super('Test Cases', collapsibleState);
    const baseContext = activeFilter ? 'cql-testcase-root-filtered' : 'cql-testcase-root';
    this.contextValue = baseContext;
    this.iconPath = new vscode.ThemeIcon('beaker');
    if (activeFilter) {
      this.description = activeFilter;
    }
  }

  public addTestCase(cqlTestCase: CqlTestCase) {
    const filter = this.activeFilter.toLowerCase();
    if (filter) {
      const matchesName = cqlTestCase.name.toLowerCase().includes(filter);
      const matchesDescription = cqlTestCase.description?.toLowerCase().includes(filter) ?? false;
      if (!matchesName && !matchesDescription) {
        return;
      }
    }
    this._children.push(
      new CqlTestCaseTreeItem(cqlTestCase, this.cqlLibrary.getTestCaseResultUri(cqlTestCase.name)),
    );
  }

  public resetChildren(): void {
    this._children.length = 0;
    const testCases = this.cqlLibrary.TestCases.sort((a, b) =>
      compareCmsNames(a.name, b.name, false),
    );
    testCases.forEach(tc => this.addTestCase(tc));
  }

  public get children(): vscode.TreeItem[] {
    return [...this._children];
  }
}

export class CqlLibraryTreeItem extends vscode.TreeItem {
  constructor(public readonly cqlLibrary: CqlLibrary) {
    super(cqlLibrary.fileName, vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'cql-library';
    this.iconPath = new vscode.ThemeIcon('file-code');
    this.command = {
      title: 'Open',
      command: 'vscode.open',
      tooltip: 'open cql library file',
      arguments: [cqlLibrary.uri],
    };
  }
}

export class CqlTestCasesLoadingTreeItem extends vscode.TreeItem {
  constructor() {
    super('Loading test cases\u2026', vscode.TreeItemCollapsibleState.None);
    this.iconPath = new vscode.ThemeIcon('loading~spin');
    this.contextValue = 'cql-testcases-loading';
  }
}

export class CqlResultsRootTreeItem extends vscode.TreeItem {
  private readonly _children: vscode.TreeItem[] = [];

  constructor(resultUris: vscode.Uri[]) {
    super('Results', vscode.TreeItemCollapsibleState.Collapsed);
    this.contextValue = 'cql-results-root';
    this.iconPath = new vscode.ThemeIcon('output');

    for (const uri of resultUris) {
      const leaf = new vscode.TreeItem(
        path.basename(uri.fsPath),
        vscode.TreeItemCollapsibleState.None,
      );
      leaf.iconPath = new vscode.ThemeIcon('file-text');
      leaf.contextValue = 'cql-result';
      leaf.command = { command: 'vscode.open', title: 'Open', arguments: [uri] };
      this._children.push(leaf);
    }
  }

  public get children(): vscode.TreeItem[] {
    return [...this._children];
  }
}

export class CqlLibraryRootTreeItem extends vscode.TreeItem {
  private readonly _children: vscode.TreeItem[] = [];
  private _cqlTestCaseRootTreeItem: CqlTestCaseRootTreeItem | undefined;
  public readonly cqlLibraryTreeItem: CqlLibraryTreeItem;
  public readonly cqlLibrary: CqlLibrary;

  constructor(
    cqlLibrary: CqlLibrary,
    public readonly collapsibleState: vscode.TreeItemCollapsibleState,
    private testCaseFilter: string = '',
    showDeviationWarnings: boolean = false,
  ) {
    super(cqlLibrary.name, collapsibleState);
    this.cqlLibrary = cqlLibrary;
    this.contextValue = 'cql-library-root';

    // Use warning icon if layout deviations were detected and warnings are enabled
    if (showDeviationWarnings && cqlLibrary.deviations.size > 0) {
      this.iconPath = new vscode.ThemeIcon(
        'warning',
        new vscode.ThemeColor('list.warningForeground'),
      );
      this.tooltip = buildLibraryDeviationTooltip(cqlLibrary);
    } else {
      this.iconPath = new vscode.ThemeIcon('symbol-file');
    }

    this.cqlLibraryTreeItem = new CqlLibraryTreeItem(cqlLibrary);
    this._children.push(this.cqlLibraryTreeItem);

    const testCases = cqlLibrary.TestCases.sort((a, b) => compareCmsNames(a.name, b.name, false));
    testCases.forEach(tc => this.addTestCase(tc));

    if (cqlLibrary.resultUris.length > 0) {
      this._children.push(new CqlResultsRootTreeItem(cqlLibrary.resultUris));
    }
  }

  public addTestCase(cqlTestCase: CqlTestCase) {
    if (this._cqlTestCaseRootTreeItem === undefined) {
      this._cqlTestCaseRootTreeItem = new CqlTestCaseRootTreeItem(
        vscode.TreeItemCollapsibleState.Collapsed,
        this.cqlLibrary,
        this.testCaseFilter,
      );
      this._children.push(this._cqlTestCaseRootTreeItem);
    }
    this._cqlTestCaseRootTreeItem.addTestCase(cqlTestCase);
  }

  public updateDeviationIcon(showDeviationWarnings: boolean): void {
    if (showDeviationWarnings && this.cqlLibrary.deviations.size > 0) {
      this.iconPath = new vscode.ThemeIcon(
        'warning',
        new vscode.ThemeColor('list.warningForeground'),
      );
      this.tooltip = buildLibraryDeviationTooltip(this.cqlLibrary);
    } else {
      this.iconPath = new vscode.ThemeIcon('symbol-file');
      this.tooltip = undefined;
    }
  }

  public rebuildTestCases(testCaseFilter: string): void {
    this.testCaseFilter = testCaseFilter;
    for (let i = this._children.length - 1; i >= 0; i--) {
      if (
        this._children[i] instanceof CqlTestCaseRootTreeItem ||
        this._children[i] instanceof CqlResultsRootTreeItem
      ) {
        this._children.splice(i, 1);
      }
    }
    this._cqlTestCaseRootTreeItem = undefined;

    const testCases = this.cqlLibrary.TestCases.sort((a, b) =>
      compareCmsNames(a.name, b.name, false),
    );
    testCases.forEach(tc => this.addTestCase(tc));

    if (this.cqlLibrary.resultUris.length > 0) {
      this._children.push(new CqlResultsRootTreeItem(this.cqlLibrary.resultUris));
    }
  }

  public get children(): vscode.TreeItem[] {
    return [...this._children];
  }
}

/** Project root node shown only in multi-project workspaces. */
export class CqlProjectRootTreeItem extends vscode.TreeItem {
  private readonly _children: vscode.TreeItem[] = [];

  constructor(
    public readonly cqlProject: CqlProject,
    showDeviationWarnings: boolean = false,
  ) {
    super(cqlProject.name, vscode.TreeItemCollapsibleState.Expanded);
    this.contextValue = 'cql-project-root';
    const hasDeviations =
      cqlProject.projectDeviations.size > 0 ||
      cqlProject.Libraries.some(l => l.deviations.size > 0);
    if (showDeviationWarnings && hasDeviations) {
      this.iconPath = new vscode.ThemeIcon(
        'warning',
        new vscode.ThemeColor('list.warningForeground'),
      );
      this.tooltip = buildProjectDeviationTooltip(cqlProject);
    } else {
      this.iconPath = new vscode.ThemeIcon('symbol-package');
    }
  }

  public addLibraryItem(item: CqlLibraryRootTreeItem): void {
    this._children.push(item);
  }

  public removeLibraryItem(item: CqlLibraryRootTreeItem): void {
    const index = this._children.indexOf(item);
    if (index !== -1) this._children.splice(index, 1);
  }

  public get children(): vscode.TreeItem[] {
    return [...this._children];
  }
}

function buildLibraryDeviationTooltip(cqlLibrary: CqlLibrary): string {
  const lines: string[] = [];
  for (const kind of cqlLibrary.deviations) {
    switch (kind) {
      case DeviationKind.MISSING_RESOURCE_TYPE:
        lines.push(
          `Test cases are in input/tests/${cqlLibrary.name}/ — ` +
            `standard convention uses input/tests/{ResourceType}/${cqlLibrary.name}/`,
        );
        break;
      case DeviationKind.UNKNOWN_RESOURCE_TYPE:
        lines.push(
          `Test cases are under input/tests/${cqlLibrary.resourceTypeDir}/ — ` +
            `'${cqlLibrary.resourceTypeDir}' is not a recognized FHIR resource type name`,
        );
        break;
      default:
        break;
    }
  }
  return lines.join('\n');
}

function buildProjectDeviationTooltip(cqlProject: CqlProject): string {
  const lines: string[] = [];
  if (cqlProject.projectDeviations.has(DeviationKind.MULTI_PROJECT_WORKSPACE)) {
    lines.push(
      `Sub-project inside a multi-project workspace — standard convention uses one IG project per workspace root`,
    );
  }
  return lines.join('\n');
}

export class CqlProjectTreeDataProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private rootItems: vscode.TreeItem[] = [];
  private hideEmpty: boolean = false;
  private nameFilter: string = '';
  private sortDescending: boolean = false;
  private showDeviationWarnings: boolean = false;
  private testCaseFilters: Map<string, string> = new Map();
  private expandedIds: Set<string> = new Set();

  /**
   * Returns a stable string ID for expandable tree items, used to preserve
   * expand state across full tree rebuilds.  Returns undefined for leaf nodes.
   */
  public static nodeId(item: vscode.TreeItem): string | undefined {
    if (item instanceof CqlProjectRootTreeItem) {
      return item.cqlProject.igRoot;
    }
    if (item instanceof CqlLibraryRootTreeItem) {
      return item.cqlLibraryTreeItem.cqlLibrary.uri.fsPath;
    }
    if (item instanceof CqlTestCaseRootTreeItem) {
      return path.join(item.cqlLibrary.uri.fsPath, 'testcases');
    }
    if (item instanceof CqlTestCaseTreeItem) {
      return item.cqlTestCase.uri.fsPath;
    }
    return undefined;
  }

  public setExpanded(id: string, expanded: boolean): void {
    if (expanded) {
      this.expandedIds.add(id);
    } else {
      this.expandedIds.delete(id);
    }
  }

  /** Walk rebuilt tree items and restore Expanded state before firing. */
  private restoreExpandState(items: vscode.TreeItem[]): void {
    for (const item of items) {
      const id = CqlProjectTreeDataProvider.nodeId(item);
      if (id && this.expandedIds.has(id)) {
        item.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
      }
      if (
        item instanceof CqlProjectRootTreeItem ||
        item instanceof CqlLibraryRootTreeItem ||
        item instanceof CqlTestCaseRootTreeItem ||
        item instanceof CqlTestCaseTreeItem
      ) {
        this.restoreExpandState(item.children);
      }
    }
  }

  private readonly _onDidChangeTreeData: vscode.EventEmitter<
    vscode.TreeItem | undefined | null | void
  > = new vscode.EventEmitter<vscode.TreeItem | undefined | null | void>();
  readonly onDidChangeTreeData: vscode.Event<vscode.TreeItem | undefined | null | void> =
    this._onDidChangeTreeData.event;

  private readonly cqlProjects: CqlProject[];

  constructor(cqlProjects: CqlProject | CqlProject[]) {
    this.cqlProjects = Array.isArray(cqlProjects) ? cqlProjects : [cqlProjects];
    this.setupEventHandlers();
    this.rebuild();
  }

  private rebuild(): void {
    this.rootItems = buildTree(
      this.cqlProjects,
      this.hideEmpty,
      this.nameFilter,
      this.sortDescending,
      this.testCaseFilters,
      this.showDeviationWarnings,
    );
    this.restoreExpandState(this.rootItems);
    this.refresh();
  }

  public setHideEmpty(value: boolean): void {
    this.hideEmpty = value;
    this.rebuild();
  }

  public setNameFilter(value: string): void {
    this.nameFilter = value;
    this.rebuild();
  }

  public setSortDescending(value: boolean): void {
    this.sortDescending = value;
    this.rebuild();
  }

  public setShowDeviationWarnings(value: boolean): void {
    this.showDeviationWarnings = value;
    this.rebuild();
  }

  public setTestCaseFilter(libraryFsPath: string, filter: string): void {
    if (filter === '') {
      this.testCaseFilters.delete(libraryFsPath);
    } else {
      this.testCaseFilters.set(libraryFsPath, filter);
    }
    this.rebuild();
  }

  private findCqlTestCaseTreeItem(testCaseFsPath: string): CqlTestCaseTreeItem | undefined {
    for (const root of this.rootItems) {
      const libRoots =
        root instanceof CqlProjectRootTreeItem
          ? root.children.filter(c => c instanceof CqlLibraryRootTreeItem)
          : [root];
      for (const libRoot of libRoots) {
        for (const child of (libRoot as CqlLibraryRootTreeItem).children) {
          if (child instanceof CqlTestCaseRootTreeItem) {
            for (const tcItem of child.children) {
              if (
                tcItem instanceof CqlTestCaseTreeItem &&
                tcItem.cqlTestCase.uri.fsPath === testCaseFsPath
              ) {
                return tcItem;
              }
            }
          }
        }
      }
    }
    return undefined;
  }

  private subscribeLibraryEvents(lib: CqlLibrary) {
    lib.on(CqlLibraryEvents.RESULT_CHANGED, () => {
      const item = this.findLibraryRootItem(lib);
      if (item) {
        item.rebuildTestCases(this.testCaseFilters.get(lib.uri.fsPath) ?? '');
        this._onDidChangeTreeData.fire(item);
      } else {
        this._onDidChangeTreeData.fire();
      }
    });
    lib.on(CqlLibraryEvents.TESTCASE_RESOURCES_CHANGED, (testCase: CqlTestCase) => {
      const tcItem = this.findCqlTestCaseTreeItem(testCase.uri.fsPath);
      if (tcItem) {
        tcItem.setResources(testCase.resources);
        this._onDidChangeTreeData.fire(tcItem);
      } else {
        this._onDidChangeTreeData.fire();
      }
    });
    lib.on(CqlLibraryEvents.TESTCASE_DESCRIPTION_CHANGED, (testCase: CqlTestCase) => {
      const tcItem = this.findCqlTestCaseTreeItem(testCase.uri.fsPath);
      if (tcItem) {
        tcItem.description = testCase.description;
        tcItem.tooltip = testCase.description;
        this._onDidChangeTreeData.fire(tcItem);
      }
    });
  }

  private setupEventHandlers() {
    testCaseValidationStore.onDidChange(affectedKeys => {
      if (affectedKeys.length > 20) {
        this.refresh();
      } else {
        for (const key of affectedKeys) {
          const item = this.findTestCaseTreeItemByKey(key);
          if (item) {
            item.applyValidation();
            this.refreshItem(item);
          }
        }
      }
    });

    for (const project of this.cqlProjects) {
      this.setupProjectEventHandlers(project);
    }
  }

  private setupProjectEventHandlers(project: CqlProject) {
    // Subscribe to events for all already-loaded libraries
    project.Libraries.forEach(lib => this.subscribeLibraryEvents(lib));

    // Add Library Event
    project.on(CqlProject.Events.LIBRARY_ADDED, (cqlLibrary: CqlLibrary) => {
      logger.debug('cql library add event triggered');
      const nameMatch =
        this.nameFilter === '' ||
        cqlLibrary.name.toLowerCase().includes(this.nameFilter.toLowerCase());
      if (
        (!this.hideEmpty ||
          cqlLibrary.testCaseLoadState !== 'loaded' ||
          cqlLibrary.TestCases.length > 0) &&
        nameMatch
      ) {
        if (this.cqlProjects.length === 1) {
          // Single-project: add library root item directly
          this.rootItems.push(
            new CqlLibraryRootTreeItem(
              cqlLibrary,
              vscode.TreeItemCollapsibleState.Collapsed,
              this.testCaseFilters.get(cqlLibrary.uri.fsPath) ?? '',
              this.showDeviationWarnings,
            ),
          );
        } else {
          // Multi-project: find or create project root item, add library under it
          let projRoot = this.rootItems.find(
            r => r instanceof CqlProjectRootTreeItem && r.cqlProject === project,
          ) as CqlProjectRootTreeItem | undefined;
          if (!projRoot) {
            projRoot = new CqlProjectRootTreeItem(project, this.showDeviationWarnings);
            this.rootItems.push(projRoot);
          }
          projRoot.addLibraryItem(
            new CqlLibraryRootTreeItem(
              cqlLibrary,
              vscode.TreeItemCollapsibleState.Collapsed,
              this.testCaseFilters.get(cqlLibrary.uri.fsPath) ?? '',
              this.showDeviationWarnings,
            ),
          );
        }
      }
      this.subscribeLibraryEvents(cqlLibrary);
      this.refresh();
    });

    // Remove Library Event
    project.on(CqlProject.Events.LIBRARY_REMOVED, (cqlLibrary: CqlLibrary) => {
      logger.debug(`cql library removed event triggered on ${cqlLibrary.name}`);
      if (this.cqlProjects.length === 1) {
        const index = this.rootItems.findIndex(
          item =>
            item instanceof CqlLibraryRootTreeItem &&
            item.cqlLibraryTreeItem.cqlLibrary === cqlLibrary,
        );
        if (index === -1) {
          logger.warn(`unable to find cql library ${cqlLibrary.name}`);
        } else {
          this.rootItems.splice(index, 1);
        }
      } else {
        const projRoot = this.rootItems.find(
          r => r instanceof CqlProjectRootTreeItem && r.cqlProject === project,
        ) as CqlProjectRootTreeItem | undefined;
        if (projRoot) {
          const libItem = projRoot.children.find(
            item =>
              item instanceof CqlLibraryRootTreeItem &&
              item.cqlLibraryTreeItem.cqlLibrary === cqlLibrary,
          ) as CqlLibraryRootTreeItem | undefined;
          if (libItem) {
            projRoot.removeLibraryItem(libItem);
          }
        }
      }
      cqlLibrary.removeAllListeners();
      logger.info(`cql library ${cqlLibrary.name} removed`);
      this.refresh();
    });

    // Project Refresh Event — full rebuild with sort/filter
    project.on(CqlProject.Events.REFRESH, () => {
      this.rebuild();
      logger.info('tree refreshed');
    });

    // Loaded Event — sort in-place (avoids discarding existing items and the async re-render gap)
    project.on(CqlProjectEvents.LOADED, () => {
      this.sortRootItemsInPlace();
      this.refresh();
    });

    // Library test cases loaded — update only the affected library node
    project.on(CqlProject.Events.LIBRARY_TESTCASES_LOADED, (cqlLibrary: CqlLibrary) => {
      const item = this.findLibraryRootItem(cqlLibrary);
      if (item) {
        item.rebuildTestCases(this.testCaseFilters.get(cqlLibrary.uri.fsPath) ?? '');
        this._onDidChangeTreeData.fire(item);
      } else {
        this._onDidChangeTreeData.fire();
      }
    });

    // Scan complete — targeted update (hideEmpty filter + deviation icons); avoids full rebuild
    project.on(CqlProject.Events.SCAN_COMPLETE, () => {
      this.applyPostScanUpdates();
    });
  }

  private sortRootItemsInPlace(): void {
    if (this.cqlProjects.length === 1) {
      (this.rootItems as CqlLibraryRootTreeItem[]).sort((a, b) =>
        compareCmsNames(a.cqlLibrary.name, b.cqlLibrary.name, this.sortDescending),
      );
    } else {
      // Multi-project: full rebuild is acceptable (rare case)
      this.rootItems = buildTree(
        this.cqlProjects,
        this.hideEmpty,
        this.nameFilter,
        this.sortDescending,
        this.testCaseFilters,
        this.showDeviationWarnings,
      );
      this.restoreExpandState(this.rootItems);
    }
  }

  private applyPostScanUpdates(): void {
    let changed = false;

    if (this.hideEmpty) {
      const before = this.rootItems.length;
      this.rootItems = this.rootItems.filter(item => {
        if (item instanceof CqlLibraryRootTreeItem) {
          return (
            item.cqlLibrary.testCaseLoadState !== 'loaded' || item.cqlLibrary.TestCases.length > 0
          );
        }
        if (item instanceof CqlProjectRootTreeItem) {
          for (const child of [...item.children]) {
            if (
              child instanceof CqlLibraryRootTreeItem &&
              child.cqlLibrary.testCaseLoadState === 'loaded' &&
              child.cqlLibrary.TestCases.length === 0
            ) {
              item.removeLibraryItem(child);
            }
          }
          return item.children.length > 0;
        }
        return true;
      });
      if (this.rootItems.length !== before) changed = true;
    }

    if (this.showDeviationWarnings) {
      for (const item of this.rootItems) {
        if (item instanceof CqlLibraryRootTreeItem) {
          item.updateDeviationIcon(true);
          changed = true;
        }
      }
    }

    if (changed) {
      this.refresh();
    }
  }

  private findLibraryRootItem(library: CqlLibrary): CqlLibraryRootTreeItem | undefined {
    for (const root of this.rootItems) {
      if (
        root instanceof CqlLibraryRootTreeItem &&
        root.cqlLibraryTreeItem.cqlLibrary === library
      ) {
        return root;
      }
      if (root instanceof CqlProjectRootTreeItem) {
        for (const child of root.children) {
          if (
            child instanceof CqlLibraryRootTreeItem &&
            child.cqlLibraryTreeItem.cqlLibrary === library
          ) {
            return child;
          }
        }
      }
    }
    return undefined;
  }

  private triggerTestCaseLoad(library: CqlLibrary): void {
    const project = this.cqlProjects.find(p => p.Libraries.includes(library));
    if (project) {
      logger.info(`[perf] ${library.name}: on-demand load triggered`);
      project
        .loadTestCasesForLibrary(library)
        .catch(e => logger.error('Failed to load test cases on demand', e));
    }
  }

  /**
   * Returns the children for the given element or roots if no element is passed.
   */
  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  getParent(element: vscode.TreeItem): vscode.ProviderResult<vscode.TreeItem> {
    if (element instanceof CqlProjectRootTreeItem) {
      return undefined;
    }
    if (element instanceof CqlLibraryRootTreeItem) {
      // In multi-project mode, parent is CqlProjectRootTreeItem
      for (const root of this.rootItems) {
        if (root instanceof CqlProjectRootTreeItem) {
          if (root.children.includes(element)) {
            return root;
          }
        }
      }
      return undefined;
    }
    for (const root of this.rootItems) {
      const libRoots =
        root instanceof CqlProjectRootTreeItem
          ? root.children.filter(c => c instanceof CqlLibraryRootTreeItem)
          : root instanceof CqlLibraryRootTreeItem
            ? [root]
            : [];
      for (const libRootItem of libRoots) {
        const libRoot = libRootItem as CqlLibraryRootTreeItem;
        for (const child of libRoot.children) {
          if (child === element) {
            return libRoot;
          }
          if (child instanceof CqlTestCaseRootTreeItem) {
            for (const tcItem of child.children) {
              if (tcItem === element) {
                return child;
              }
              if (tcItem instanceof CqlTestCaseTreeItem) {
                for (const resource of tcItem.children) {
                  if (resource === element) {
                    return tcItem;
                  }
                }
              }
            }
          }
        }
      }
    }
    return undefined;
  }

  getChildren(element?: vscode.TreeItem): vscode.TreeItem[] {
    // Scenario 1: Requesting Root Items
    if (!element) {
      return this.rootItems;
    }

    if (element instanceof CqlLibraryRootTreeItem) {
      const lib = element.cqlLibraryTreeItem.cqlLibrary;
      if (lib.testCaseLoadState === 'not-loaded') {
        this.triggerTestCaseLoad(lib);
        return [element.cqlLibraryTreeItem, new CqlTestCasesLoadingTreeItem()];
      }
      if (lib.testCaseLoadState === 'loading') {
        return [element.cqlLibraryTreeItem, new CqlTestCasesLoadingTreeItem()];
      }
      return element.children; // 'loaded'
    }

    if (
      element instanceof CqlProjectRootTreeItem ||
      element instanceof CqlTestCaseRootTreeItem ||
      element instanceof CqlTestCaseTreeItem ||
      element instanceof CqlResultsRootTreeItem
    ) {
      return element.children;
    }

    // Default
    return [];
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  public getRootItems(): vscode.TreeItem[] {
    return [...this.rootItems];
  }

  public refreshItem(item: vscode.TreeItem): void {
    this._onDidChangeTreeData.fire(item);
  }

  private findTestCaseTreeItemByKey(key: string): CqlTestCaseTreeItem | undefined {
    for (const root of this.rootItems) {
      const libRoots =
        root instanceof CqlProjectRootTreeItem
          ? root.children.filter(
              (c): c is CqlLibraryRootTreeItem => c instanceof CqlLibraryRootTreeItem,
            )
          : root instanceof CqlLibraryRootTreeItem
            ? [root]
            : [];
      for (const libRoot of libRoots) {
        for (const child of libRoot.children) {
          if (child instanceof CqlTestCaseRootTreeItem) {
            for (const tcItem of child.children) {
              if (
                tcItem instanceof CqlTestCaseTreeItem &&
                normalizeTestCaseKey(tcItem.cqlTestCase.uri) === key
              ) {
                return tcItem;
              }
            }
          }
        }
      }
    }
    return undefined;
  }
}

/**
 * Build the tree for a list of CQL projects.
 *
 * - Single project: returns flat list of CqlLibraryRootTreeItem[] (no project wrapper).
 * - Multiple projects: returns CqlProjectRootTreeItem[] each containing library items.
 */
export function buildTree(
  cqlProjects: CqlProject | CqlProject[],
  hideEmpty: boolean = false,
  nameFilter: string = '',
  sortDescending: boolean = false,
  testCaseFilters: Map<string, string> = new Map(),
  showDeviationWarnings: boolean = false,
): vscode.TreeItem[] {
  const projects = Array.isArray(cqlProjects) ? cqlProjects : [cqlProjects];
  const filter = nameFilter.toLowerCase();

  const buildLibraryItems = (project: CqlProject): CqlLibraryRootTreeItem[] =>
    project.Libraries.filter(
      lib => !hideEmpty || lib.testCaseLoadState !== 'loaded' || lib.TestCases.length > 0,
    )
      .filter(lib => filter === '' || lib.name.toLowerCase().includes(filter))
      .sort((a, b) => compareCmsNames(a.name, b.name, sortDescending))
      .map(
        lib =>
          new CqlLibraryRootTreeItem(
            lib,
            vscode.TreeItemCollapsibleState.Collapsed,
            testCaseFilters.get(lib.uri.fsPath) ?? '',
            showDeviationWarnings,
          ),
      );

  if (projects.length === 1) {
    return buildLibraryItems(projects[0]);
  }

  return projects
    .map(project => {
      const projRoot = new CqlProjectRootTreeItem(project, showDeviationWarnings);
      for (const libItem of buildLibraryItems(project)) {
        projRoot.addLibraryItem(libItem);
      }
      return projRoot;
    })
    .filter(projRoot => !hideEmpty || projRoot.children.length > 0);
}
