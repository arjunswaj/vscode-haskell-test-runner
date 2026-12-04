import * as O from 'fp-ts/Option';
import { pipe } from 'fp-ts/function';
import { makeTestResult } from '../domain/factories.js';
import type { TestCaseResult } from '../domain/types.js';

const findFirst =
  (results: readonly TestCaseResult[]) =>
  (pred: (r: TestCaseResult) => boolean): O.Option<TestCaseResult> =>
    O.fromNullable(results.find(pred));

const sumDurations = (matched: readonly TestCaseResult[]): O.Option<number> => {
  const ds = matched.map((r) => r.durationMs).filter(O.isSome).map((d) => d.value);
  return ds.length > 0 ? O.some(ds.reduce((a, b) => a + b, 0)) : O.none;
};

const failureSummary = (name: string, total: number, fails: readonly TestCaseResult[], durationMs: O.Option<number>): TestCaseResult => {
  const f = fails[0]!;
  const detail = pipe(f.message, O.map((m) => `: ${m}`), O.getOrElse(() => ''));
  return makeTestResult(name, f.status, O.some(`${fails.length}/${total} failed (${f.name})${detail}`), f.expected, f.actual, durationMs, f.location);
};

export const aggregateResults = (name: string, matched: readonly TestCaseResult[]): O.Option<TestCaseResult> => {
  if (matched.length === 0) return O.none;
  const dur = sumDurations(matched);
  const fails = matched.filter((r) => r.status === 'failed' || r.status === 'errored');
  return O.some(fails.length > 0 ? failureSummary(name, matched.length, fails, dur) : makeTestResult(name, matched.every((r) => r.status === 'skipped') ? 'skipped' : 'passed', O.none, O.none, O.none, dur));
};

export const findMatchingResult =
  (sep: string, results: readonly TestCaseResult[]) =>
  (fullName: string, label: string, isPrefix = false): O.Option<TestCaseResult> => {
    if (isPrefix) return aggregateResults(fullName, results.filter((r) => r.name.startsWith(fullName)));
    const by = findFirst(results);
    return pipe(by((r) => r.name === fullName), O.alt(() => by((r) => r.name.endsWith(`${sep}${fullName}`))), O.alt(() => by((r) => r.name === label)), O.alt(() => by((r) => r.name.endsWith(`${sep}${label}`))));
  };

export const summarizeSuiteOutcome = (suiteName: string, results: readonly TestCaseResult[], exitCode: number): TestCaseResult => {
  const fallback = (): TestCaseResult => makeTestResult(suiteName, exitCode === 0 ? 'passed' : 'errored', exitCode === 0 ? O.none : O.some(`Exited with code ${exitCode}.`));
  return pipe(aggregateResults(suiteName, results), O.map((agg) => (agg.status === 'passed' && exitCode !== 0 ? fallback() : agg)), O.getOrElse(fallback));
};

export const isAlreadyDiscovered =
  (sep: string, existing: ReadonlySet<string>) =>
  (candidate: string): boolean =>
    existing.has(candidate) || [...existing].some((e) => candidate.endsWith(`${sep}${e}`));

const appendToBucket = (buckets: Map<string, TestCaseResult[]>, ordered: readonly string[], res: TestCaseResult): void => {
  pipe(O.fromNullable(ordered.find((p) => res.name.startsWith(p))), O.map((p) => buckets.get(p)?.push(res)));
};

export interface PrefixChildSpec {
  readonly id: string;
  readonly label: string;
  readonly sortText: string;
  readonly result: TestCaseResult;
}

export const toPrefixChildSpecs = (parentId: string, matched: readonly TestCaseResult[]): readonly PrefixChildSpec[] =>
  matched.map((result, idx) => ({
    id: `${parentId}::${idx}:${result.name}`,
    label: result.name,
    sortText: String(idx).padStart(6, '0'),
    result,
  }));

export const groupResultsByPrefix = (prefixes: readonly string[], results: readonly TestCaseResult[]): ReadonlyMap<string, readonly TestCaseResult[]> => {
  const ordered = [...new Set(prefixes)].sort((a, b) => b.length - a.length);
  const buckets = new Map<string, TestCaseResult[]>(ordered.map((p) => [p, []]));
  results.forEach((r) => appendToBucket(buckets, ordered, r));
  return buckets;
};
