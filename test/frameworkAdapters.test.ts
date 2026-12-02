import * as assert from 'node:assert/strict';
import * as E from 'fp-ts/Either';
import * as O from 'fp-ts/Option';
import { pipe } from 'fp-ts/function';
import { describe, it } from 'node:test';
import { makeSourceLocation, makeTestResult } from '../src/domain/factories.js';
import type { RunnerYamlConfig, SourceLocation, TestFramework } from '../src/domain/types.js';
import { YamlConfigLoader } from '../src/impure/yamlConfigLoader.js';
import { FrameworkRegistry } from '../src/pure/frameworkAdapters.js';
import { findMatchingResult, isAlreadyDiscovered } from '../src/pure/resultMatcher.js';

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
});
