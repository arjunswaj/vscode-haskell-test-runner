import * as O from 'fp-ts/Option';
import * as RA from 'fp-ts/ReadonlyArray';
import { pipe } from 'fp-ts/function';
import { makeDiscoveredTest, makeSourceLocation, makeTestResult } from '../domain/factories.js';
import type { DiscoveredTest, FrameworkSettings, RunnerYamlConfig, SourceLocation, TestCaseResult, TestFramework } from '../domain/types.js';
import { NullFrameworkAdapter, type ITestFrameworkAdapter } from '../ports/testParser.js';
import { execRegex, indentOf, popWhileIndent, splitLines, stripAnsi } from './fp.js';
import { buildPathTree, buildTestTree, type DiscoveredMatch } from './treeBuilder.js';

interface GroupFrame {
  readonly indent: number;
  readonly label: string;
}
interface FailureDetail {
  readonly msgs: readonly string[];
  readonly expected: O.Option<string>;
  readonly actual: O.Option<string>;
  readonly location: O.Option<SourceLocation>;
}
interface HspecState {
  readonly stack: readonly GroupFrame[];
  readonly results: readonly TestCaseResult[];
  readonly failures: Readonly<Record<string, FailureDetail>>;
  readonly inFailures: boolean;
  readonly activeFailure: O.Option<string>;
  readonly pendingLocation: O.Option<SourceLocation>;
}
interface TastyState {
  readonly stack: readonly GroupFrame[];
  readonly results: readonly TestCaseResult[];
  readonly pendingFail: O.Option<{ readonly index: number; readonly indent: number }>;
}

const HSPEC_NODE_RE = /(?:^|[\s=[,(])(describe|context|it|prop)\s+"([^"]+)"/;
const HSPEC_KW_RE = /(?:^|[\s=[,(])(describe|context|it|prop)\s*$/;
const HSPEC_PASS_RE = /^(\s*)(.+?)\s+\[(?:✔|✓|\+)\](?:\s+\((\d+(?:\.\d+)?)(ms|s)\))?\s*$/;
const HSPEC_FAIL_RE = /^(\s*)(.+?)\s+\[(?:✘|×|x|X|-)\](?:\[\d+\])?(?:\s+\((\d+(?:\.\d+)?)(ms|s)\))?\s*$/;
const HSPEC_HDR_RE = /^\s*\d+\)\s+(.+)$/;
const TASTY_NODE_RE = /(?:^|[\s=[,(])(testGroup|testCase|testProperty|goldenVsString|goldenVsStringDiff)\s+"([^"]+)"/;
const TASTY_KW_RE = /(?:^|[\s=[,(])(testGroup|testCase|testProperty|goldenVsString|goldenVsStringDiff)\s*$/;
const QUOTED_LINE_RE = /^\s*"([^"]+)"/;
const TASTY_OK_RE = /^(\s*)(.+?):\s+OK(?:\s+\((\d+(?:\.\d+)?)(ms|s)\))?\s*$/;
const TASTY_FAIL_RE = /^(\s*)(.+?):\s+FAIL(?:\s+\((\d+(?:\.\d+)?)(ms|s)\))?\s*$/;
const CUSTOM_NODE_RE = /\b(?:assertEqual|testCase|TestCase)\s+"([^"]+)"/;
const CUSTOM_DYNAMIC_RE = /\b(?:assertEqual|testCase|TestCase)\s+\(\s*"([^"]+)"\s*(?:\+\+|<>)/;
const CUSTOM_PASS_RE = /^\[PASS\]\s+(.+?)(?:\s+\((\d+(?:\.\d+)?)(ms|s)\))?\s*$/;
const CUSTOM_DIFF_RE = /^\[FAIL\]\s+(.+?):\s+expected\s+(.+?),\s+got\s+(.+)$/;
const CUSTOM_FAIL_RE = /^\[FAIL\]\s+(.+?):\s+(.+)$/;
const EXPECTED_RE = /^\s*expected:\s*(.+)$/;
const GOT_RE = /^\s*but got:\s*(.+)$/;
const LOCATION_RE = /^\s*([^\s:]+\.l?hs):(\d+):(\d+):?\s*$/;
const RUNNING_RE = /^(?:Test suite .*: RUNNING\.\.\.|[^\s>]+>\s+test\s+\(suite:.*\))$/;
const STACK_SUITE_RE = /^([^\s>]+>\s)test\s+\(suite:.*\)$/;
const STACK_LOG_RE = /^[^\s>]+>\s/;
const HSPEC_COUNT_RE = /^\d+ examples?, \d+ failures?$/;

const parseDurationMs = (cfg: RunnerYamlConfig, val?: string, unit?: string): O.Option<number> =>
  pipe(
    O.fromNullable(val),
    O.map((v) => (unit === 'ms' ? Math.round(Number(v)) : Math.round(Number(v) * cfg.parsing.msPerSecond))),
  );

const parseLocation = (cfg: RunnerYamlConfig, line: string): O.Option<SourceLocation> =>
  pipe(
    execRegex(LOCATION_RE)(line),
    O.map((m) => makeSourceLocation(m[1]!, Math.max(0, Number(m[2]!) - cfg.parsing.oneBasedOffset), Math.max(0, Number(m[3]!) - cfg.parsing.oneBasedOffset))),
  );

const stripStackPrefixAfter = (lines: readonly string[], idx: number, prefix: string): readonly string[] =>
  lines.map((l, i) => (i > idx && l.startsWith(prefix) ? l.slice(prefix.length) : l));

const normalizeStackLines = (output: string): readonly string[] => {
  const lines = splitLines(stripAnsi(output));
  const idx = lines.findIndex((l) => STACK_SUITE_RE.test(l.trimStart()));
  return idx === -1 ? lines : stripStackPrefixAfter(lines, idx, STACK_SUITE_RE.exec(lines[idx]!.trimStart())![1]!);
};

const linesAfterRunning = (output: string): readonly string[] => {
  const lines = normalizeStackLines(output);
  const idx = lines.findIndex((l) => RUNNING_RE.test(l.trim()));
  return idx === -1 ? lines : lines.slice(idx + 1);
};

const matchNextLineNode = (kwRe: RegExp, groups: readonly string[], line: string, nextLine: string | undefined, i: number): O.Option<DiscoveredMatch> =>
  pipe(
    O.Do,
    O.bind('kw', () => execRegex(kwRe)(line)),
    O.bind('next', () => O.fromNullable(nextLine)),
    O.bind('q', ({ next }) => execRegex(QUOTED_LINE_RE)(next)),
    O.map(({ kw, q }) => ({ label: q[1]!, line: i, indent: indentOf(line), isGroup: groups.includes(kw[1]!) })),
  );

const matchNodeAt = (re: RegExp, kwRe: RegExp, groups: readonly string[], lines: readonly string[]) => (line: string, i: number): O.Option<DiscoveredMatch> =>
  line.trimStart().startsWith('--')
    ? O.none
    : pipe(
        execRegex(re)(line),
        O.map((m): DiscoveredMatch => ({ label: m[2]!, line: i, indent: indentOf(line), isGroup: groups.includes(m[1]!) })),
        O.alt(() => matchNextLineNode(kwRe, groups, line, lines[i + 1], i)),
      );

const discoverNodes =
  (re: RegExp, kwRe: RegExp, groups: readonly string[], sep: string) =>
  (filePath: string, content: string): readonly DiscoveredTest[] =>
    pipe(splitLines(content), (lines) => pipe(lines.map(matchNodeAt(re, kwRe, groups, lines)), RA.compact, buildTestTree(sep)(filePath)));

const pushGroup = (stack: readonly GroupFrame[], indent: number, label: string): readonly GroupFrame[] =>
  [...popWhileIndent(stack, indent), { indent, label }];

const joinFrame = (stack: readonly GroupFrame[], sep: string, label: string): string =>
  [...stack.map((f) => f.label), label].join(sep);

const isGroupHeader = (settings: FrameworkSettings, line: string): boolean => {
  const t = line.trim();
  const prefixes = settings.nonGroupPrefixes ?? [];
  return t.length > 0 && !STACK_LOG_RE.test(t) && !prefixes.some((p) => t.startsWith(p)) && !HSPEC_COUNT_RE.test(t) && !t.includes('out of');
};

const emptyDetail = (location: O.Option<SourceLocation> = O.none): FailureDetail => ({ msgs: [], expected: O.none, actual: O.none, location });

const updateDetail = (cfg: RunnerYamlConfig) => (detail: FailureDetail, line: string): FailureDetail =>
  pipe(
    parseLocation(cfg, line),
    O.map((loc): FailureDetail => ({ ...detail, location: O.some(loc) })),
    O.alt(() => pipe(execRegex(EXPECTED_RE)(line), O.map((m): FailureDetail => ({ ...detail, expected: O.some(m[1]!.trim()) })))),
    O.alt(() => pipe(execRegex(GOT_RE)(line), O.map((m): FailureDetail => ({ ...detail, actual: O.some(m[1]!.trim()) })))),
    O.getOrElse(() => ({ ...detail, msgs: line.trim().length > 0 && !/To rerun|Randomized/.test(line) ? [...detail.msgs, line.trim()] : detail.msgs })),
  );

const stepHspecFailure = (cfg: RunnerYamlConfig) => (state: HspecState, line: string): HspecState =>
  pipe(
    parseLocation(cfg, line),
    O.filter(() => O.isNone(state.activeFailure)),
    O.map((loc): HspecState => ({ ...state, pendingLocation: O.some(loc) })),
    O.alt(() => pipe(execRegex(HSPEC_HDR_RE)(line), O.map((m): HspecState => ({ ...state, activeFailure: O.some(m[1]!.trim()), pendingLocation: O.none, failures: { ...state.failures, [m[1]!.trim()]: emptyDetail(state.pendingLocation) } })))),
    O.alt(() => pipe(state.activeFailure, O.map((k): HspecState => ({ ...state, failures: { ...state.failures, [k]: updateDetail(cfg)(state.failures[k] ?? emptyDetail(), line) } })))),
    O.getOrElse(() => state),
  );

const recordHspecSpec = (cfg: RunnerYamlConfig, state: HspecState, m: RegExpExecArray, status: 'passed' | 'failed'): HspecState => {
  const stack = popWhileIndent(state.stack, indentOf(m[1] ?? ''));
  return { ...state, stack, results: [...state.results, makeTestResult(joinFrame(stack, '/', m[2]!.trim()), status, O.none, O.none, O.none, parseDurationMs(cfg, m[3], m[4]))] };
};

const stepHspecTree = (cfg: RunnerYamlConfig) => (state: HspecState, line: string): HspecState =>
  pipe(
    execRegex(HSPEC_PASS_RE)(line),
    O.map((m) => recordHspecSpec(cfg, state, m, 'passed')),
    O.alt(() => pipe(execRegex(HSPEC_FAIL_RE)(line), O.map((m) => recordHspecSpec(cfg, state, m, 'failed')))),
    O.getOrElse(() => (isGroupHeader(cfg.frameworks.hspec, line) ? { ...state, stack: pushGroup(state.stack, indentOf(line), line.trim()) } : state)),
  );

const stepHspecLine = (cfg: RunnerYamlConfig) => (state: HspecState, line: string): HspecState =>
  RUNNING_RE.test(line.trim())
    ? { ...state, stack: [] }
    : /^\s*Failures:\s*$/.test(line)
      ? { ...state, inFailures: true, activeFailure: O.none, pendingLocation: O.none }
      : state.inFailures
        ? stepHspecFailure(cfg)(state, line)
        : stepHspecTree(cfg)(state, line);

const lookupHspecFailure = (failures: Readonly<Record<string, FailureDetail>>, name: string): O.Option<FailureDetail> =>
  pipe(
    O.fromNullable(failures[name] ?? failures[name.replaceAll('/', '.')] ?? failures[name.replaceAll('/', ' ')]),
    O.alt(() => O.fromNullable(Object.entries(failures).find(([k]) => k.endsWith(name.split('/').pop() ?? ''))?.[1])),
  );

const attachHspecFailure = (failures: Readonly<Record<string, FailureDetail>>) => (res: TestCaseResult): TestCaseResult =>
  res.status !== 'failed'
    ? res
    : pipe(
        lookupHspecFailure(failures, res.name),
        O.bindTo('d'),
        O.let('msg', ({ d }) => (d.msgs.length > 0 ? O.some(d.msgs.join('\n')) : O.none)),
        O.map(({ d, msg }) => makeTestResult(res.name, 'failed', msg, d.expected, d.actual, res.durationMs, d.location)),
        O.getOrElse(() => res),
      );

const toDryRunMatch = (lines: readonly string[]) => (line: string, i: number): O.Option<DiscoveredMatch> => {
  const passMatch = execRegex(HSPEC_PASS_RE)(line);
  const label = pipe(passMatch, O.map((m) => m[2]!.trim()), O.getOrElse(() => line.trim()));
  const indent = indentOf(line);
  const nextIndent = pipe(O.fromNullable(lines[i + 1]), O.map(indentOf), O.getOrElse(() => 0));
  return O.some({ label, line: 0, indent, isGroup: O.isNone(passMatch) && nextIndent > indent });
};

export class HspecAdapter implements ITestFrameworkAdapter {
  readonly framework = 'hspec' as const;
  constructor(private readonly config: RunnerYamlConfig) {}

  discoverInFile = (filePath: string, content: string): readonly DiscoveredTest[] =>
    discoverNodes(HSPEC_NODE_RE, HSPEC_KW_RE, this.config.frameworks.hspec.groupKeywords ?? [], this.config.frameworks.hspec.separator)(filePath, content);

  parseListOutput = (suiteCabalFile: string, output: string): readonly DiscoveredTest[] => {
    const lines = linesAfterRunning(output).filter((l) => isGroupHeader(this.config.frameworks.hspec, l));
    return pipe(lines.map(toDryRunMatch(lines)), RA.compact, buildTestTree(this.config.frameworks.hspec.separator)(suiteCabalFile));
  };

  parseOutput = (output: string): readonly TestCaseResult[] => {
    const init: HspecState = { stack: [], results: [], failures: {}, inFailures: false, activeFailure: O.none, pendingLocation: O.none };
    const final = normalizeStackLines(output).reduce(stepHspecLine(this.config), init);
    return final.results.map(attachHspecFailure(final.failures));
  };
}

const patchTastyField = (cfg: RunnerYamlConfig, r: TestCaseResult, line: string): TestCaseResult =>
  pipe(
    parseLocation(cfg, line),
    O.map((loc) => makeTestResult(r.name, r.status, r.message, r.expected, r.actual, r.durationMs, O.some(loc))),
    O.alt(() => pipe(execRegex(EXPECTED_RE)(line), O.map((m) => makeTestResult(r.name, r.status, r.message, O.some(m[1]!.trim()), r.actual, r.durationMs, r.location)))),
    O.alt(() => pipe(execRegex(GOT_RE)(line), O.map((m) => makeTestResult(r.name, r.status, r.message, r.expected, O.some(m[1]!.trim()), r.durationMs, r.location)))),
    O.getOrElse(() => makeTestResult(r.name, r.status, O.some(pipe(r.message, O.map((m) => `${m}\n${line.trim()}`), O.getOrElse(() => line.trim()))), r.expected, r.actual, r.durationMs, r.location)),
  );

const patchResultAt = (cfg: RunnerYamlConfig, results: readonly TestCaseResult[], idx: number, line: string): readonly TestCaseResult[] =>
  results.map((r, i) => (i !== idx ? r : patchTastyField(cfg, r, line)));

const recordTastyNode = (cfg: RunnerYamlConfig, state: TastyState, m: RegExpExecArray, status: 'passed' | 'failed'): TastyState => {
  const indent = indentOf(m[1] ?? '');
  const stack = popWhileIndent(state.stack, indent);
  const results = [...state.results, makeTestResult(joinFrame(stack, '.', m[2]!.trim()), status, O.none, O.none, O.none, parseDurationMs(cfg, m[3], m[4]))];
  return { stack, results, pendingFail: status === 'failed' ? O.some({ index: results.length - 1, indent }) : O.none };
};

const stepTastyFailDetail = (cfg: RunnerYamlConfig, state: TastyState, line: string): TastyState =>
  pipe(
    state.pendingFail,
    O.filter((p) => line.trim().length > 0 && indentOf(line) > p.indent),
    O.map((p): TastyState => ({ ...state, results: patchResultAt(cfg, state.results, p.index, line) })),
    O.getOrElse((): TastyState =>
      isGroupHeader(cfg.frameworks.tasty, line) ? { ...state, pendingFail: O.none, stack: pushGroup(state.stack, indentOf(line), line.trim()) } : { ...state, pendingFail: O.none },
    ),
  );

const stepTastyLine = (cfg: RunnerYamlConfig) => (state: TastyState, line: string): TastyState =>
  RUNNING_RE.test(line.trim())
    ? { ...state, stack: [], pendingFail: O.none }
    : pipe(
        execRegex(TASTY_OK_RE)(line),
        O.map((m) => recordTastyNode(cfg, state, m, 'passed')),
        O.alt(() => pipe(execRegex(TASTY_FAIL_RE)(line), O.map((m) => recordTastyNode(cfg, state, m, 'failed')))),
        O.getOrElse(() => stepTastyFailDetail(cfg, state, line)),
      );

export class TastyAdapter implements ITestFrameworkAdapter {
  readonly framework = 'tasty' as const;
  constructor(private readonly config: RunnerYamlConfig) {}

  discoverInFile = (filePath: string, content: string): readonly DiscoveredTest[] =>
    discoverNodes(TASTY_NODE_RE, TASTY_KW_RE, this.config.frameworks.tasty.groupKeywords ?? [], this.config.frameworks.tasty.separator)(filePath, content);

  parseListOutput = (suiteCabalFile: string, output: string): readonly DiscoveredTest[] =>
    pipe(linesAfterRunning(output).filter((l) => isGroupHeader(this.config.frameworks.tasty, l)).map((l) => l.trim()), buildPathTree(this.config.frameworks.tasty.separator)(suiteCabalFile));

  parseOutput = (output: string): readonly TestCaseResult[] =>
    normalizeStackLines(output).reduce(stepTastyLine(this.config), { stack: [], results: [], pendingFail: O.none }).results;
}

const parseCustomPass = (cfg: RunnerYamlConfig) => (line: string): O.Option<TestCaseResult> =>
  pipe(execRegex(CUSTOM_PASS_RE)(line), O.map((m) => makeTestResult(m[1]!.trim(), 'passed', O.none, O.none, O.none, parseDurationMs(cfg, m[2], m[3]))));

const parseCustomDiff = (line: string): O.Option<TestCaseResult> =>
  pipe(execRegex(CUSTOM_DIFF_RE)(line), O.bindTo('m'), O.let('exp', ({ m }) => m[2]!.trim()), O.let('act', ({ m }) => m[3]!.trim()), O.map(({ m, exp, act }) => makeTestResult(m[1]!.trim(), 'failed', O.some(`expected ${exp}, got ${act}`), O.some(exp), O.some(act))));

const parseCustomFail = (line: string): O.Option<TestCaseResult> =>
  pipe(execRegex(CUSTOM_FAIL_RE)(line), O.map((m) => makeTestResult(m[1]!.trim(), 'failed', O.some((m[2] ?? '').trim()))));

const parseCustomLine = (cfg: RunnerYamlConfig) => (rawLine: string): O.Option<TestCaseResult> =>
  pipe(rawLine.trim(), (line) => pipe(parseCustomPass(cfg)(line), O.alt(() => parseCustomDiff(line)), O.alt(() => parseCustomFail(line))));

const matchCustomLine = (filePath: string) => (line: string, i: number): O.Option<DiscoveredTest> =>
  line.trimStart().startsWith('--')
    ? O.none
    : pipe(
        execRegex(CUSTOM_NODE_RE)(line),
        O.map((m) => makeDiscoveredTest(`${filePath}:${i}:${m[1]!}`, m[1]!, m[1]!, filePath, i)),
        O.alt(() => pipe(execRegex(CUSTOM_DYNAMIC_RE)(line), O.map((m) => makeDiscoveredTest(`${filePath}:${i}:${m[1]!}`, `${m[1]!}*`, m[1]!, filePath, i, [], true)))),
      );

export class CustomTestAdapter implements ITestFrameworkAdapter {
  readonly framework = 'custom' as const;
  constructor(private readonly config: RunnerYamlConfig) {}

  discoverInFile = (filePath: string, content: string): readonly DiscoveredTest[] =>
    pipe(splitLines(content).map(matchCustomLine(filePath)), RA.compact);

  parseListOutput = (): readonly DiscoveredTest[] => [];

  parseOutput = (output: string): readonly TestCaseResult[] =>
    pipe(normalizeStackLines(output).map(parseCustomLine(this.config)), RA.compact);
}

export class FrameworkRegistry {
  private readonly adapters: ReadonlyMap<TestFramework, ITestFrameworkAdapter>;
  private readonly fallback = new NullFrameworkAdapter();

  constructor(config: RunnerYamlConfig) {
    this.adapters = new Map<TestFramework, ITestFrameworkAdapter>([
      ['hspec', new HspecAdapter(config)],
      ['tasty', new TastyAdapter(config)],
      ['custom', new CustomTestAdapter(config)],
    ]);
  }

  get = (framework: TestFramework): ITestFrameworkAdapter =>
    pipe(O.fromNullable(this.adapters.get(framework)), O.getOrElse((): ITestFrameworkAdapter => this.fallback));
}
