import * as assert from 'node:assert/strict';
import * as E from 'fp-ts/Either';
import * as O from 'fp-ts/Option';
import { pipe } from 'fp-ts/function';
import { describe, it } from 'node:test';
import { makeSourceLocation, makeTestResult } from '../src/domain/factories.js';
import type { RunnerYamlConfig, SourceLocation, TestFramework } from '../src/domain/types.js';
import { YamlConfigLoader } from '../src/impure/yamlConfigLoader.js';
import { FrameworkRegistry } from '../src/pure/frameworkAdapters.js';
import { findMatchingResult, groupResultsByPrefix, isAlreadyDiscovered, summarizeSuiteOutcome, toPrefixChildSpecs } from '../src/pure/resultMatcher.js';

const config: RunnerYamlConfig = pipe(new YamlConfigLoader().load(), E.getOrElse((e): RunnerYamlConfig => { throw e; }));
const registry = new FrameworkRegistry(config);

describe('FrameworkRegistry & adapters', () => {
  const discoveryCases: readonly {
    readonly framework: TestFramework;
    readonly source: string;
    readonly expectedFullName: string;
    readonly expectedLine: number;
  }[] = [
    {
      framework: 'hspec',
      source: 'spec = describe "Day01" $ do\n  context "part1" $ do\n    it "matches" $ pure ()\n',
      expectedFullName: 'Day01/part1/matches',
      expectedLine: 2,
    },
    {
      framework: 'tasty',
      source: 'tests = testGroup "Day01"\n  [ testCase "matches" $ pure ()\n  ]\n',
      expectedFullName: 'Day01.matches',
      expectedLine: 1,
    },
    {
      framework: 'custom',
      source: 'tests = [\n  assertEqual "Day 01: part1" 186276 0\n  ]\n',
      expectedFullName: 'Day 01: part1',
      expectedLine: 1,
    },
    {
      framework: 'tasty',
      source: 'spec =\n  testGroup\n    "AppError"\n    [ testCase "renders error" $ pure ()\n    ]\n',
      expectedFullName: 'AppError.renders error',
      expectedLine: 3,
    },
    {
      framework: 'tasty',
      source: 'spec = testGroup "Golden"\n  [ goldenVsString "midi" "golden.mid" act\n  ]\n',
      expectedFullName: 'Golden.midi',
      expectedLine: 1,
    },
    {
      framework: 'hspec',
      source: 'spec =\n  describe\n    "Day01" $ do\n      it "matches" $ pure ()\n',
      expectedFullName: 'Day01/matches',
      expectedLine: 3,
    },
  ];

  for (const tc of discoveryCases) {
    it(`discovers tests for ${tc.framework}`, () => {
      // Arrange
      const adapter = registry.get(tc.framework);

      // Act
      const tree = adapter.discoverInFile('/repo/test/Spec.hs', tc.source);
      const leaf = tree[0]?.children[0]?.children[0] ?? tree[0]?.children[0] ?? tree[0];

      // Assert
      assert.equal(leaf?.fullName, tc.expectedFullName);
      assert.equal(leaf?.line, tc.expectedLine);
    });
  }

  const outputCases: readonly {
    readonly framework: TestFramework;
    readonly output: string;
    readonly expectedPassName: string;
    readonly expectedPassDurationMs: O.Option<number>;
    readonly expectedFailName: string;
    readonly expectedLocation: O.Option<SourceLocation>;
  }[] = [
    {
      framework: 'hspec',
      output: 'Day01\n  parses [✔] (12ms)\n  matches [✘]\nFailures:\n\n  test/Day01Spec.hs:6:5:\n  1) Day01.matches\n       expected: 186276\n        but got: 0\n',
      expectedPassName: 'Day01/parses',
      expectedPassDurationMs: O.some(12),
      expectedFailName: 'Day01/matches',
      expectedLocation: O.some(makeSourceLocation('test/Day01Spec.hs', 5, 4)),
    },
    {
      framework: 'tasty',
      output: 'Day01\n  parses: OK (0.01s)\n  matches: FAIL\n    test/Day01Spec.hs:14:9:\n    expected: 186276\n     but got: 0\n',
      expectedPassName: 'Day01.parses',
      expectedPassDurationMs: O.some(10),
      expectedFailName: 'Day01.matches',
      expectedLocation: O.some(makeSourceLocation('test/Day01Spec.hs', 13, 8)),
    },
    {
      framework: 'custom',
      output: '[PASS] parses (5ms)\n[FAIL] matches: expected 186276, got 0\n',
      expectedPassName: 'parses',
      expectedPassDurationMs: O.some(5),
      expectedFailName: 'matches',
      expectedLocation: O.none,
    },
    {
      framework: 'hspec',
      output: 'demo> test (suite: demo-test)\nDay01\n  parses [✔] (4ms)\n  matches [✘]\nFailures:\n\n  test/Day01Spec.hs:6:5:\n  1) Day01.matches\n       expected: 186276\n        but got: 0\n\ndemo> Test suite demo-test failed\nCompleted 2 action(s).\n',
      expectedPassName: 'Day01/parses',
      expectedPassDurationMs: O.some(4),
      expectedFailName: 'Day01/matches',
      expectedLocation: O.some(makeSourceLocation('test/Day01Spec.hs', 5, 4)),
    },
    {
      framework: 'tasty',
      output: 'demo> test (suite: demo-test)\nDay01\n  parses: OK (0.02s)\n  matches: FAIL\n    test/Day01Spec.hs:14:9:\n    expected: 186276\n     but got: 0\n\ndemo> Test suite demo-test failed\nCompleted 2 action(s).\n',
      expectedPassName: 'Day01.parses',
      expectedPassDurationMs: O.some(20),
      expectedFailName: 'Day01.matches',
      expectedLocation: O.some(makeSourceLocation('test/Day01Spec.hs', 13, 8)),
    },
  ];

  for (const tc of outputCases) {
    it(`parses duration, diff, and failure location for ${tc.framework}`, () => {
      // Arrange
      const adapter = registry.get(tc.framework);

      // Act
      const results = adapter.parseOutput(tc.output);

      // Assert
      assert.equal(results[0]?.name, tc.expectedPassName);
      assert.equal(results[0]?.status, 'passed');
      assert.deepEqual(results[0]?.durationMs, tc.expectedPassDurationMs);
      assert.equal(results[1]?.name, tc.expectedFailName);
      assert.equal(results[1]?.status, 'failed');
      assert.deepEqual(results[1]?.expected, O.some('186276'));
      assert.deepEqual(results[1]?.actual, O.some('0'));
      assert.deepEqual(results[1]?.location, tc.expectedLocation);
    });
  }

  const runtimeListCases: readonly {
    readonly framework: TestFramework;
    readonly output: string;
    readonly expectedLeafFullName: string;
  }[] = [
    {
      framework: 'hspec',
      output: 'Test suite spec: RUNNING...\nDay01\n  parametrized\n    case 42 [✔]\n\nFinished in 0.0001 seconds\n',
      expectedLeafFullName: 'Day01/parametrized/case 42',
    },
    {
      framework: 'tasty',
      output: 'Test suite spec: RUNNING...\nDay01.parametrized.case 42\n',
      expectedLeafFullName: 'Day01.parametrized.case 42',
    },
    {
      framework: 'hspec',
      output: 'demo> test (suite: demo-test)\n\nDay01\n  parametrized\n    case 42 [✔]\n\nFinished in 0.0001 seconds\ndemo> Test suite demo-test passed\nCompleted 2 action(s).\n',
      expectedLeafFullName: 'Day01/parametrized/case 42',
    },
    {
      framework: 'tasty',
      output: 'demo> test (suite: demo-test)\nDay01.parametrized.case 42\ndemo> Test suite demo-test passed\nCompleted 2 action(s).\n',
      expectedLeafFullName: 'Day01.parametrized.case 42',
    },
  ];

  for (const tc of runtimeListCases) {
    it(`parses runtime parametrized test list for ${tc.framework}`, () => {
      // Arrange
      const adapter = registry.get(tc.framework);

      // Act
      const tree = adapter.parseListOutput('/repo/pkg.cabal', tc.output);
      const leaf = tree[0]?.children[0]?.children[0];

      // Assert
      assert.equal(leaf?.fullName, tc.expectedLeafFullName);
    });
  }

  const stackPrefixedCases: readonly { readonly framework: TestFramework; readonly output: string; readonly expectedName: string }[] = [
    {
      framework: 'tasty',
      output: 'music-composer> test (suite: unit)\nmusic-composer> unit\nmusic-composer>   AppError\nmusic-composer>     renders: OK (0.01s)\nmusic-composer> Test suite unit passed\n',
      expectedName: 'unit.AppError.renders',
    },
    {
      framework: 'hspec',
      output: 'demo> test (suite: spec)\ndemo> Day01\ndemo>   parses [✔] (2ms)\ndemo> Test suite spec passed\n',
      expectedName: 'Day01/parses',
    },
    {
      framework: 'custom',
      output: 'demo> test (suite: custom-test)\ndemo> [PASS] parses (5ms)\ndemo> Test suite custom-test passed\n',
      expectedName: 'parses',
    },
  ];

  for (const tc of stackPrefixedCases) {
    it(`strips Stack package prefix in ${tc.framework} output`, () => {
      // Arrange
      const adapter = registry.get(tc.framework);

      // Act
      const results = adapter.parseOutput(tc.output);

      // Assert
      assert.equal(results.length, 1);
      assert.equal(results[0]?.name, tc.expectedName);
      assert.equal(results[0]?.status, 'passed');
    });
  }

  const matcherCases: readonly {
    readonly name: string;
    readonly sep: string;
    readonly parsedName: string;
    readonly fullName: string;
    readonly label: string;
    readonly shouldMatch: boolean;
  }[] = [
    { name: 'exact match', sep: '.', parsedName: 'AppError.renders', fullName: 'AppError.renders', label: 'renders', shouldMatch: true },
    { name: 'top-level Tasty group suffix match', sep: '.', parsedName: 'unit.AppError.renders', fullName: 'AppError.renders', label: 'renders', shouldMatch: true },
    { name: 'label suffix fallback match', sep: '.', parsedName: 'unit.Extra.renders', fullName: 'renders', label: 'renders', shouldMatch: true },
    { name: 'Hspec slash suffix match', sep: '/', parsedName: 'Spec/Day01/parses', fullName: 'Day01/parses', label: 'parses', shouldMatch: true },
    { name: 'non-matching name returns none', sep: '.', parsedName: 'unit.AppError.other', fullName: 'AppError.renders', label: 'renders', shouldMatch: false },
  ];

  for (const tc of matcherCases) {
    it(`findMatchingResult handles ${tc.name}`, () => {
      // Arrange
      const results = [makeTestResult(tc.parsedName, 'passed')];

      // Act
      const matched = findMatchingResult(tc.sep, results)(tc.fullName, tc.label);

      // Assert
      assert.equal(O.isSome(matched), tc.shouldMatch);
    });
  }

  const dedupCases: readonly { readonly candidate: string; readonly expected: boolean }[] = [
    { candidate: 'AppError.renders', expected: true },
    { candidate: 'unit.AppError.renders', expected: true },
    { candidate: 'unit.Other.unseen', expected: false },
  ];

  for (const tc of dedupCases) {
    it(`isAlreadyDiscovered classifies ${tc.candidate}`, () => {
      // Arrange
      const existing = new Set(['AppError.renders']);

      // Act
      const seen = isAlreadyDiscovered('.', existing)(tc.candidate);

      // Assert
      assert.equal(seen, tc.expected);
    });
  }

  const dynamicCustomCases: readonly { readonly name: string; readonly source: string; readonly expectedLabel: string; readonly expectedFullName: string }[] = [
    {
      name: '++ concatenated prefix',
      source: 'verify = [\n  assertEqual ("Lean inputPath day=" ++ show d) exp act\n  ]\n',
      expectedLabel: 'Lean inputPath day=*',
      expectedFullName: 'Lean inputPath day=',
    },
    {
      name: '<> concatenated prefix',
      source: 'verify = [\n  assertEqual ("Lean parseInts #" <> show idx) exp act\n  ]\n',
      expectedLabel: 'Lean parseInts #*',
      expectedFullName: 'Lean parseInts #',
    },
  ];

  for (const tc of dynamicCustomCases) {
    it(`CustomTestAdapter discovers dynamic test with ${tc.name}`, () => {
      // Arrange
      const adapter = registry.get('custom');

      // Act
      const nodes = adapter.discoverInFile('/repo/test/InputLeanSpec.hs', tc.source);

      // Assert
      assert.equal(nodes.length, 1);
      assert.equal(nodes[0]?.label, tc.expectedLabel);
      assert.equal(nodes[0]?.fullName, tc.expectedFullName);
      assert.equal(nodes[0]?.isPrefix, true);
    });
  }

  const prefixMatchCases: readonly {
    readonly name: string;
    readonly results: readonly ReturnType<typeof makeTestResult>[];
    readonly expectedStatus: O.Option<'passed' | 'failed'>;
    readonly expectedMessageSubstr?: string;
  }[] = [
    {
      name: 'all matching dynamic cases pass',
      results: [makeTestResult('Lean inputPath day=-5', 'passed'), makeTestResult('Lean inputPath day=1', 'passed')],
      expectedStatus: O.some('passed'),
    },
    {
      name: 'partial failure reports failure count and first diff',
      results: [
        makeTestResult('Lean inputPath day=-5', 'passed'),
        makeTestResult('Lean inputPath day=1', 'failed', O.some('expected "a", got "b"'), O.some('"a"'), O.some('"b"')),
      ],
      expectedStatus: O.some('failed'),
      expectedMessageSubstr: '1/2 failed (Lean inputPath day=1)',
    },
    {
      name: 'zero matching prefix results returns none',
      results: [makeTestResult('Other test', 'passed')],
      expectedStatus: O.none,
    },
  ];

  for (const tc of prefixMatchCases) {
    it(`findMatchingResult with isPrefix=true handles ${tc.name}`, () => {
      // Arrange
      const matcher = findMatchingResult('/', tc.results);

      // Act
      const matched = matcher('Lean inputPath day=', 'Lean inputPath day=*', true);

      // Assert
      assert.deepEqual(pipe(matched, O.map((r) => r.status)), tc.expectedStatus);
      if (tc.expectedMessageSubstr && O.isSome(matched)) {
        assert.ok(O.isSome(matched.value.message) && matched.value.message.value.includes(tc.expectedMessageSubstr));
      }
    });
  }

  const suiteSummaryCases: readonly {
    readonly name: string;
    readonly results: readonly ReturnType<typeof makeTestResult>[];
    readonly exitCode: number;
    readonly expectedStatus: 'passed' | 'failed' | 'errored';
  }[] = [
    { name: 'all passed and exit 0', results: [makeTestResult('Lean 1', 'passed'), makeTestResult('Lean 2', 'passed')], exitCode: 0, expectedStatus: 'passed' },
    { name: 'failure in results', results: [makeTestResult('Lean 1', 'passed'), makeTestResult('Lean 2', 'failed', O.some('bad'))], exitCode: 1, expectedStatus: 'failed' },
    { name: 'empty results and exit 0', results: [], exitCode: 0, expectedStatus: 'passed' },
    { name: 'all passed results but non-zero exit code', results: [makeTestResult('Lean 1', 'passed')], exitCode: 2, expectedStatus: 'errored' },
  ];

  for (const tc of suiteSummaryCases) {
    it(`summarizeSuiteOutcome handles ${tc.name}`, () => {
      // Arrange & Act
      const summary = summarizeSuiteOutcome('aoc2026-lean-test (custom)', tc.results, tc.exitCode);

      // Assert
      assert.equal(summary.status, tc.expectedStatus);
    });
  }

  const groupPrefixCases: readonly {
    readonly name: string;
    readonly prefixes: readonly string[];
    readonly resultNames: readonly string[];
    readonly expectedBuckets: Readonly<Record<string, readonly string[]>>;
  }[] = [
    {
      name: 'partitions multi-generator Lean results in runtime order',
      prefixes: ['Lean day01_part1 #', 'Lean day01_part2 #', 'Lean inputPath day=', 'Lean unused #'],
      resultNames: ['Lean day01_part1 #0', 'Lean day01_part1 #1', 'Lean day01_part2 #0', 'Lean inputPath day=-5'],
      expectedBuckets: {
        'Lean day01_part1 #': ['Lean day01_part1 #0', 'Lean day01_part1 #1'],
        'Lean day01_part2 #': ['Lean day01_part2 #0'],
        'Lean inputPath day=': ['Lean inputPath day=-5'],
        'Lean unused #': [],
      },
    },
    {
      name: 'prefers longest matching prefix over shorter shared prefix',
      prefixes: ['Lean ', 'Lean day01_part1 #'],
      resultNames: ['Lean day01_part1 #0', 'Lean other'],
      expectedBuckets: {
        'Lean day01_part1 #': ['Lean day01_part1 #0'],
        'Lean ': ['Lean other'],
      },
    },
  ];

  for (const tc of groupPrefixCases) {
    it(`groupResultsByPrefix ${tc.name}`, () => {
      // Arrange
      const results = tc.resultNames.map((n) => makeTestResult(n, 'passed'));

      // Act
      const grouped = groupResultsByPrefix(tc.prefixes, results);

      // Assert
      for (const [prefix, expected] of Object.entries(tc.expectedBuckets)) {
        assert.deepEqual(grouped.get(prefix)?.map((r) => r.name), expected);
      }
    });
  }

  it('toPrefixChildSpecs preserves duplicate runtime names with unique IDs and own results', () => {
    // Arrange
    const results = [
      makeTestResult('Lean inputPath day=10', 'passed'),
      makeTestResult('Lean inputPath day=10', 'failed', O.some('mismatch')),
    ];

    // Act
    const specs = toPrefixChildSpecs('prefix:inputPath', results);

    // Assert
    assert.equal(specs.length, 2);
    assert.notEqual(specs[0]?.id, specs[1]?.id);
    assert.deepEqual(specs.map((s) => s.sortText), ['000000', '000001']);
    assert.equal(specs[0]?.result.status, 'passed');
    assert.equal(specs[1]?.result.status, 'failed');
  });

  it('expands full 728-case AoC Lean suite including duplicates across 5 generators', () => {
    // Arrange
    const counts: readonly [string, number][] = [
      ['Lean day01_part1 #', 105],
      ['Lean day01_part2 #', 105],
      ['Lean inputPath day=', 107],
      ['Lean nonEmptyLines #', 206],
      ['Lean parseInts #', 205],
    ];
    const results = counts.flatMap(([p, n]) => Array.from({ length: n }, (_, i) => makeTestResult(`${p}${p.endsWith('=') ? i % 90 : i}`, 'passed')));

    // Act
    const grouped = groupResultsByPrefix(counts.map(([p]) => p), results);
    const expanded = counts.flatMap(([p]) => toPrefixChildSpecs(`node:${p}`, grouped.get(p) ?? []));

    // Assert
    assert.equal(expanded.length, 728);
    assert.equal(new Set(expanded.map((s) => s.id)).size, 728);
  });
});
