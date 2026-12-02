import * as O from 'fp-ts/Option';
import { pipe } from 'fp-ts/function';
import type { TestCaseResult } from '../domain/types.js';

const findFirst =
  (results: readonly TestCaseResult[]) =>
  (pred: (r: TestCaseResult) => boolean): O.Option<TestCaseResult> =>
    O.fromNullable(results.find(pred));

export const findMatchingResult =
  (sep: string, results: readonly TestCaseResult[]) =>
  (fullName: string, label: string): O.Option<TestCaseResult> => {
    const by = findFirst(results);
    return pipe(
      by((r) => r.name === fullName),
      O.alt(() => by((r) => r.name.endsWith(`${sep}${fullName}`))),
      O.alt(() => by((r) => r.name === label)),
      O.alt(() => by((r) => r.name.endsWith(`${sep}${label}`))),
    );
  };

export const isAlreadyDiscovered =
  (sep: string, existing: ReadonlySet<string>) =>
  (candidate: string): boolean =>
    existing.has(candidate) || [...existing].some((e) => candidate.endsWith(`${sep}${e}`));
