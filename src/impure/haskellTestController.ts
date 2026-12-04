import * as E from 'fp-ts/Either';
import * as O from 'fp-ts/Option';
import * as T from 'fp-ts/Task';
import * as TE from 'fp-ts/TaskEither';
import { pipe } from 'fp-ts/function';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { makeRunRequest } from '../domain/factories.js';
import type { CommandSpec, DiscoveredTest, HaskellPackage, ProcessResult, RunnerYamlConfig, SourceLocation, TestCaseResult, TestSuiteInfo } from '../domain/types.js';
import { NullBuildTool, type IBuildTool } from '../ports/buildTool.js';
import type { IProcessRunner } from '../ports/processRunner.js';
import { filterSuiteFiles } from '../pure/cabalParser.js';
import type { FrameworkRegistry } from '../pure/frameworkAdapters.js';
import { findMatchingResult, groupResultsByPrefix, isAlreadyDiscovered, summarizeSuiteOutcome, toPrefixChildSpecs, type PrefixChildSpec } from '../pure/resultMatcher.js';
import { listFilesByExt, readUtf8 } from './fsReader.js';

interface TestNodeMeta {
  readonly kind: 'package' | 'suite' | 'file' | 'group' | 'case';
  readonly workspaceRoot: string;
  readonly buildTool: IBuildTool;
  readonly suite: O.Option<TestSuiteInfo>;
  readonly fullName: O.Option<string>;
  readonly isPrefix?: boolean;
}
interface SuiteRunGroup {
  readonly workspaceRoot: string;
  readonly buildTool: IBuildTool;
  readonly suite: TestSuiteInfo;
  readonly items: readonly vscode.TestItem[];
  readonly filter: O.Option<string>;
}
interface vsSettings {
  readonly buildTool: string;
  readonly commandPrefix: O.Option<string>;
  readonly cabalPath: O.Option<string>;
  readonly stackPath: O.Option<string>;
  readonly extraArgs: readonly string[];
  readonly runtimeDiscovery: boolean;
}

const optString = (s: string): O.Option<string> => (s.trim().length > 0 ? O.some(s.trim()) : O.none);

const readSettings = (cfg: RunnerYamlConfig): vsSettings => {
  const vs = vscode.workspace.getConfiguration(cfg.controller.id);
  return { buildTool: vs.get<string>('buildTool', 'auto'), commandPrefix: optString(vs.get<string>('commandPrefix', '')), cabalPath: optString(vs.get<string>('cabalPath', cfg.cabal.executable)), stackPath: optString(vs.get<string>('stackPath', cfg.stack.executable)), extraArgs: vs.get<string[]>('extraTestArgs', []), runtimeDiscovery: vs.get<boolean>('runtimeDiscovery', true) };
};

const executablePathFor = (tool: IBuildTool, settings: vsSettings): O.Option<string> =>
  tool.kind === 'stack' ? settings.stackPath : settings.cabalPath;

const childrenArray = (item: vscode.TestItem): readonly vscode.TestItem[] => {
  const out: vscode.TestItem[] = [];
  item.children.forEach((c) => out.push(c));
  return out;
};

const collectLeaves = (item: vscode.TestItem): readonly vscode.TestItem[] =>
  item.children.size === 0 ? [item] : childrenArray(item).flatMap(collectLeaves);

const toVsLocation = (suiteDir: string, loc: SourceLocation): vscode.Location =>
  new vscode.Location(vscode.Uri.file(path.resolve(suiteDir, loc.file)), new vscode.Range(loc.line, loc.column, loc.line, loc.column));

const fallbackVsLocation = (leaf: vscode.TestItem): O.Option<vscode.Location> =>
  pipe(O.Do, O.apS('uri', O.fromNullable(leaf.uri)), O.apS('range', O.fromNullable(leaf.range)), O.map(({ uri, range }) => new vscode.Location(uri, range)));

const formatDiffMessage = (cfg: RunnerYamlConfig, suiteDir: string, res: TestCaseResult, leaf: vscode.TestItem): vscode.TestMessage => {
  const msg = pipe(O.Do, O.apS('exp', res.expected), O.apS('act', res.actual), O.match(() => new vscode.TestMessage(pipe(res.message, O.getOrElse(() => cfg.frameworks.custom.defaultFailMessage))), ({ exp, act }) => vscode.TestMessage.diff(pipe(res.message, O.getOrElse(() => cfg.frameworks.custom.defaultDiffMessage)), exp, act)));
  pipe(res.location, O.map((loc) => toVsLocation(suiteDir, loc)), O.alt(() => fallbackVsLocation(leaf)), O.map((loc) => { msg.location = loc; }));
  return msg;
};

const toAbortSignal = (token: vscode.CancellationToken): { readonly signal: AbortSignal; readonly dispose: () => void } => {
  const ac = new AbortController();
  const sub = token.onCancellationRequested(() => ac.abort());
  return { signal: ac.signal, dispose: () => sub.dispose() };
};

const isWatchedDoc = (cfg: RunnerYamlConfig, doc: vscode.TextDocument): boolean =>
  [...cfg.cabal.haskellExtensions, cfg.cabal.cabalExtension, cfg.stack.projectFile, cfg.stack.packageFile].some((s) => doc.uri.fsPath.endsWith(s));

const filterMissingNodes = (sep: string, existing: ReadonlySet<string>) => (node: DiscoveredTest): O.Option<DiscoveredTest> => {
  if (node.children.length === 0) return isAlreadyDiscovered(sep, existing)(node.fullName) ? O.none : O.some(node);
  const children = node.children.map(filterMissingNodes(sep, existing)).filter(O.isSome).map((o) => o.value);
  return children.length > 0 ? O.some({ ...node, children }) : O.none;
};

export class HaskellTestController implements vscode.Disposable {
  private readonly controller: vscode.TestController;
  private readonly meta = new WeakMap<vscode.TestItem, TestNodeMeta>();
  private readonly disposables: vscode.Disposable[] = [];
  private timer: O.Option<ReturnType<typeof setTimeout>> = O.none;
  private refreshGen = 0;

  constructor(
    private readonly buildTools: readonly IBuildTool[],
    private readonly frameworks: FrameworkRegistry,
    private readonly processRunner: IProcessRunner,
    private readonly config: RunnerYamlConfig,
    private readonly output: vscode.OutputChannel,
  ) {
    this.controller = vscode.tests.createTestController(config.controller.id, config.controller.label);
    this.controller.refreshHandler = (token) => this.refreshAll(token);
    this.disposables.push(this.controller, this.controller.createRunProfile('Run', vscode.TestRunProfileKind.Run, (req, tok) => this.handleRun(req, tok), true, undefined, true));
    this.watchWorkspaceFiles();
  }

  refreshAll = async (token?: vscode.CancellationToken): Promise<void> => {
    const gen = ++this.refreshGen;
    this.controller.items.replace([]);
    const settings = readSettings(this.config);
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (!token?.isCancellationRequested) await this.discoverFolder(folder.uri.fsPath, settings, gen)();
    }
  };

  dispose = (): void => {
    pipe(this.timer, O.map(clearTimeout));
    this.disposables.forEach((d) => d.dispose());
  };

  private watchWorkspaceFiles = (): void => {
    const watchers = [this.config.controller.watchers.cabal, this.config.controller.watchers.stack, this.config.controller.watchers.haskell].map((g) => vscode.workspace.createFileSystemWatcher(g));
    watchers.forEach((w) => this.disposables.push(w, w.onDidChange(this.scheduleRefresh), w.onDidCreate(this.scheduleRefresh), w.onDidDelete(this.scheduleRefresh)));
  };

  private scheduleRefresh = (): void => {
    pipe(this.timer, O.map(clearTimeout));
    this.timer = O.some(setTimeout(() => void this.refreshAll(), this.config.controller.debounceMs));
  };

  private selectBuildTool = async (root: string, pref: string): Promise<IBuildTool> => {
    const candidates = pref === 'auto' ? this.buildTools : this.buildTools.filter((t) => t.kind === pref);
    for (const tool of candidates) {
      if (E.getOrElse(() => false)(await tool.detect(root)())) return tool;
    }
    return new NullBuildTool();
  };

  private discoverFolder = (root: string, settings: vsSettings, gen: number): T.Task<void> =>
    pipe(
      T.Do,
      T.bind('tool', () => () => this.selectBuildTool(root, settings.buildTool)),
      T.tap(({ tool }) => T.fromIO(() => this.output.appendLine(tool instanceof NullBuildTool ? `No build tool detected in ${root}` : `Using ${tool.kind} in ${root}`))),
      T.flatMap(({ tool }) =>
        pipe(
          tool.discoverPackages(root),
          TE.matchE(
            (err) => T.fromIO(() => this.output.appendLine(`Discovery error (${root}): ${err.message}`)),
            (pkgs) => () => this.populatePackages(root, tool, pkgs, settings, gen),
          ),
        ),
      ),
    );

  private populatePackages = async (root: string, tool: IBuildTool, pkgs: readonly HaskellPackage[], settings: vsSettings, gen: number): Promise<void> => {
    for (const pkg of pkgs.filter((p) => p.testSuites.length > 0)) {
      this.output.appendLine(`Discovered ${pkg.name}: ${pkg.testSuites.length} suite(s)`);
      const pkgItem = this.controller.createTestItem(`pkg:${pkg.cabalFile}`, pkg.name, vscode.Uri.file(pkg.cabalFile));
      this.meta.set(pkgItem, { kind: 'package', workspaceRoot: root, buildTool: tool, suite: O.none, fullName: O.none });
      for (const suite of pkg.testSuites) {
        const suiteItem = await this.buildSuiteItem(root, tool, suite);
        pkgItem.children.add(suiteItem);
        if (settings.runtimeDiscovery) void this.mergeRuntimeNodes(root, tool, suite, settings, suiteItem, gen);
      }
      this.controller.items.add(pkgItem);
    }
  };

  private buildSuiteItem = async (root: string, tool: IBuildTool, suite: TestSuiteInfo): Promise<vscode.TestItem> => {
    const suiteItem = this.controller.createTestItem(`suite:${suite.cabalFile}:${suite.name}`, `${suite.name} (${suite.framework})`, vscode.Uri.file(suite.cabalFile));
    this.meta.set(suiteItem, { kind: 'suite', workspaceRoot: root, buildTool: tool, suite: O.some(suite), fullName: O.none });
    for (const filePath of await this.findSuiteFiles(suite)) pipe(await this.buildFileItem(root, tool, suite, filePath), O.map((item) => suiteItem.children.add(item)));
    return suiteItem;
  };

  private mergeRuntimeNodes = async (root: string, tool: IBuildTool, suite: TestSuiteInfo, settings: vsSettings, suiteItem: vscode.TestItem, gen: number): Promise<void> => {
    const cmdOpt = tool.buildListCommand(makeRunRequest({ workspaceRoot: root, suite, commandPrefix: settings.commandPrefix, executablePath: executablePathFor(tool, settings) }));
    if (O.isNone(cmdOpt)) return;
    this.output.appendLine(`Runtime discovery (${suite.name}): ${cmdOpt.value.command} ${cmdOpt.value.args.join(' ')}`);
    const res = await this.processRunner.run(cmdOpt.value, { onStdout: () => {}, onStderr: () => {} })();
    if (gen !== this.refreshGen) return;
    const existing = new Set(collectLeaves(suiteItem).map((l) => pipe(O.fromNullable(this.meta.get(l)), O.flatMap((m) => m.fullName), O.getOrElse(() => l.label))));
    const sep = this.config.frameworks[suite.framework].separator;
    pipe(res, E.filterOrElse((p) => p.exitCode === 0, (p) => new Error(`list exited ${p.exitCode}`)), E.match((err) => this.output.appendLine(`Runtime discovery skipped (${suite.name}): ${err.message}`), (p) => this.frameworks.get(suite.framework).parseListOutput(suite.cabalFile, `${p.stdout}\n${p.stderr}`).map(filterMissingNodes(sep, existing)).filter(O.isSome).map((o) => o.value).forEach((n) => suiteItem.children.add(this.toTestItem(n, root, tool, suite)))));
  };

  private findSuiteFiles = async (suite: TestSuiteInfo): Promise<readonly string[]> => {
    const lists = await Promise.all(suite.sourceDirs.map((d) => listFilesByExt(this.config.cabal.haskellExtensions)(path.resolve(suite.packageDir, d))()));
    return filterSuiteFiles(suite)([...new Set(lists.flatMap(E.getOrElse((): readonly string[] => [])))].sort());
  };

  private buildFileItem = async (root: string, tool: IBuildTool, suite: TestSuiteInfo, filePath: string): Promise<O.Option<vscode.TestItem>> => {
    const nodes = pipe(await readUtf8(filePath)(), E.map((c) => this.frameworks.get(suite.framework).discoverInFile(filePath, c)), E.getOrElse((): readonly DiscoveredTest[] => []));
    if (nodes.length === 0) return O.none;
    const item = this.controller.createTestItem(`file:${suite.name}:${filePath}`, path.relative(suite.packageDir, filePath), vscode.Uri.file(filePath));
    this.meta.set(item, { kind: 'file', workspaceRoot: root, buildTool: tool, suite: O.some(suite), fullName: O.none });
    nodes.forEach((n) => item.children.add(this.toTestItem(n, root, tool, suite)));
    return O.some(item);
  };

  private toTestItem = (node: DiscoveredTest, root: string, tool: IBuildTool, suite: TestSuiteInfo): vscode.TestItem => {
    const item = this.controller.createTestItem(node.id, node.label, vscode.Uri.file(node.filePath));
    item.range = new vscode.Range(node.line, 0, node.line, 0);
    this.meta.set(item, { kind: node.children.length > 0 || node.isPrefix ? 'group' : 'case', workspaceRoot: root, buildTool: tool, suite: O.some(suite), fullName: O.some(node.fullName), isPrefix: node.isPrefix });
    node.children.forEach((c) => item.children.add(this.toTestItem(c, root, tool, suite)));
    return item;
  };

  private handleRun = async (request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> => {
    await this.executeRequest(request, token);
    if (request.continuous) await this.watchContinuous(request, token);
  };

  private watchContinuous = (request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> =>
    new Promise((resolve) => {
      let watchTimer: O.Option<ReturnType<typeof setTimeout>> = O.none;
      const trigger = (doc: vscode.TextDocument): void => { if (isWatchedDoc(this.config, doc)) { pipe(watchTimer, O.map(clearTimeout)); watchTimer = O.some(setTimeout(() => void this.executeRequest(request, token), this.config.controller.watchDebounceMs)); } };
      const sub = vscode.workspace.onDidSaveTextDocument(trigger);
      token.onCancellationRequested(() => { pipe(watchTimer, O.map(clearTimeout)); sub.dispose(); resolve(); });
    });

  private executeRequest = async (request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> => {
    const run = this.controller.createTestRun(request);
    const settings = readSettings(this.config);
    for (const group of this.groupBySuite(this.collectTargets(request))) {
      if (!token.isCancellationRequested) await this.executeGroup(run, group, settings, token)();
    }
    run.end();
  };

  private collectTargets = (request: vscode.TestRunRequest): readonly vscode.TestItem[] => {
    const excluded = new Set(request.exclude ?? []);
    const roots = request.include && request.include.length > 0 ? request.include : this.rootItems();
    return roots.filter((item) => !excluded.has(item));
  };

  private rootItems = (): readonly vscode.TestItem[] => {
    const items: vscode.TestItem[] = [];
    this.controller.items.forEach((i) => items.push(i));
    return items;
  };

  private groupBySuite = (items: readonly vscode.TestItem[]): readonly SuiteRunGroup[] => {
    const expand = (item: vscode.TestItem): readonly vscode.TestItem[] => this.meta.get(item)?.kind === 'package' ? childrenArray(item).flatMap(expand) : [item];
    const grouped = new Map<string, { workspaceRoot: string; buildTool: IBuildTool; suite: TestSuiteInfo; items: vscode.TestItem[] }>();
    items.flatMap(expand).forEach((item) => this.insertIntoGroup(grouped, item));
    return [...grouped.values()].map((g) => ({ ...g, filter: this.resolveFilter(g.items) }));
  };

  private insertIntoGroup = (map: Map<string, { workspaceRoot: string; buildTool: IBuildTool; suite: TestSuiteInfo; items: vscode.TestItem[] }>, item: vscode.TestItem): void => {
    pipe(
      O.fromNullable(this.meta.get(item)),
      O.bindTo('m'),
      O.bind('suite', ({ m }) => m.suite),
      O.let('key', ({ suite }) => `${suite.cabalFile}::${suite.name}`),
      O.map(({ m, suite, key }) => {
        const existing = map.get(key) ?? { workspaceRoot: m.workspaceRoot, buildTool: m.buildTool, suite, items: [] };
        map.set(key, { ...existing, items: [...existing.items, item] });
      }),
    );
  };

  private resolveFilter = (items: readonly vscode.TestItem[]): O.Option<string> =>
    items.length !== 1 ? O.none : pipe(O.fromNullable(this.meta.get(items[0]!)), O.filter((m) => m.kind === 'case' || m.kind === 'group'), O.flatMap((m) => m.fullName));

  private executeGroup = (run: vscode.TestRun, group: SuiteRunGroup, settings: vsSettings, token: vscode.CancellationToken): T.Task<void> =>
    pipe(
      T.Do,
      T.let('leaves', () => group.items.flatMap(collectLeaves)),
      T.tap(({ leaves }) => T.fromIO(() => leaves.forEach((l) => run.started(l)))),
      T.let('cmd', () => group.buildTool.buildTestCommand(makeRunRequest({ workspaceRoot: group.workspaceRoot, suite: group.suite, testFilter: group.filter, commandPrefix: settings.commandPrefix, executablePath: executablePathFor(group.buildTool, settings), extraArgs: settings.extraArgs }))),
      T.bind('res', ({ cmd }) => () => this.runCommand(run, cmd, token)),
      T.map(({ leaves, res }) => this.reportOutcome(run, group.items, leaves, group.suite, res, token)),
    );

  private runCommand = async (run: vscode.TestRun, cmd: CommandSpec, token: vscode.CancellationToken): Promise<E.Either<Error, ProcessResult>> => {
    const { signal, dispose } = toAbortSignal(token);
    const emit = (s: string): void => run.appendOutput(s.replace(/\r?\n/g, this.config.controller.outputLineEnding));
    this.output.appendLine(`> (${cmd.cwd}) ${cmd.command} ${cmd.args.join(' ')}`);
    emit(`$ ${cmd.command} ${cmd.args.join(' ')}\n`);
    return this.processRunner.run(cmd, { onStdout: emit, onStderr: emit }, signal)().finally(dispose);
  };

  private reportOutcome = (run: vscode.TestRun, groupItems: readonly vscode.TestItem[], leaves: readonly vscode.TestItem[], suite: TestSuiteInfo, res: E.Either<Error, ProcessResult>, token: vscode.CancellationToken): void =>
    token.isCancellationRequested
      ? leaves.forEach((l) => run.skipped(l))
      : pipe(res, E.match((err) => leaves.forEach((l) => run.errored(l, new vscode.TestMessage(err.message))), (proc) => this.applyResults(run, groupItems, suite, leaves, this.frameworks.get(suite.framework).parseOutput(`${proc.stdout}\n${proc.stderr}`), proc.exitCode)));

  private collectPrefixGroups = (items: readonly vscode.TestItem[]): readonly vscode.TestItem[] =>
    items.flatMap((i) => (this.meta.get(i)?.isPrefix ? [i] : this.collectPrefixGroups(childrenArray(i))));

  private ensurePrefixChild = (parent: vscode.TestItem, meta: TestNodeMeta, spec: PrefixChildSpec): vscode.TestItem => {
    const child = parent.children.get(spec.id) ?? this.controller.createTestItem(spec.id, spec.label, parent.uri);
    child.range = parent.range;
    child.sortText = spec.sortText;
    this.meta.set(child, { kind: 'case', workspaceRoot: meta.workspaceRoot, buildTool: meta.buildTool, suite: meta.suite, fullName: O.some(spec.label) });
    return child;
  };

  private syncPrefixGroup = (parent: vscode.TestItem, matched: readonly TestCaseResult[]): readonly [vscode.TestItem, TestCaseResult][] => {
    const meta = this.meta.get(parent);
    if (!meta || matched.length === 0) return [];
    const pairs = toPrefixChildSpecs(parent.id, matched).map((s): [vscode.TestItem, TestCaseResult] => [this.ensurePrefixChild(parent, meta, s), s.result]);
    parent.children.replace(pairs.map(([c]) => c));
    return pairs;
  };

  private syncAllPrefixGroups = (items: readonly vscode.TestItem[], parsed: readonly TestCaseResult[]): ReadonlyMap<vscode.TestItem, TestCaseResult> => {
    const groups = this.collectPrefixGroups(items);
    const byPrefix = groupResultsByPrefix(groups.map((g) => pipe(O.fromNullable(this.meta.get(g)), O.flatMap((m) => m.fullName), O.getOrElse(() => g.label))), parsed);
    return new Map(groups.flatMap((g) => this.syncPrefixGroup(g, byPrefix.get(pipe(O.fromNullable(this.meta.get(g)), O.flatMap((m) => m.fullName), O.getOrElse(() => g.label))) ?? [])));
  };

  private applyResults = (run: vscode.TestRun, groupItems: readonly vscode.TestItem[], suite: TestSuiteInfo, initialLeaves: readonly vscode.TestItem[], parsed: readonly TestCaseResult[], exitCode: number): void => {
    this.output.appendLine(`Parsed ${parsed.length} result(s) for ${suite.name}`);
    const started = new Set(initialLeaves);
    const direct = this.syncAllPrefixGroups(groupItems, parsed);
    const match = findMatchingResult(this.config.frameworks[suite.framework].separator, parsed);
    groupItems.flatMap(collectLeaves).forEach((leaf) => {
      if (!started.has(leaf)) run.started(leaf);
      pipe(O.fromNullable(direct.get(leaf)), O.match(() => this.applyLeafResult(run, suite.packageDir, leaf, match, parsed, exitCode), (r) => this.recordMatched(run, suite.packageDir, leaf, r)));
    });
  };

  private applyLeafResult = (run: vscode.TestRun, suiteDir: string, leaf: vscode.TestItem, match: (full: string, label: string, isPrefix?: boolean) => O.Option<TestCaseResult>, parsed: readonly TestCaseResult[], exitCode: number): void => {
    const meta = this.meta.get(leaf);
    if (meta?.kind === 'suite') return this.recordMatched(run, suiteDir, leaf, summarizeSuiteOutcome(leaf.label, parsed, exitCode));
    const full = pipe(O.fromNullable(meta), O.flatMap((m) => m.fullName), O.getOrElse(() => leaf.label));
    pipe(
      match(full, leaf.label, meta?.isPrefix),
      O.match(() => (parsed.length === 0 ? (exitCode === 0 ? run.passed(leaf) : run.errored(leaf, new vscode.TestMessage(`Exited with code ${exitCode}.`))) : run.skipped(leaf)), (r) => this.recordMatched(run, suiteDir, leaf, r)),
    );
  };

  private recordMatched = (run: vscode.TestRun, suiteDir: string, leaf: vscode.TestItem, res: TestCaseResult): void => {
    const duration = O.toUndefined(res.durationMs);
    if (res.status === 'passed') return run.passed(leaf, duration);
    if (res.status === 'skipped') return run.skipped(leaf);
    if (res.status === 'failed') return run.failed(leaf, formatDiffMessage(this.config, suiteDir, res, leaf), duration);
    run.errored(leaf, new vscode.TestMessage(pipe(res.message, O.getOrElse(() => this.config.frameworks.custom.defaultErrorMessage))), duration);
  };
}
