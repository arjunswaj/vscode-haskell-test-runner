import * as assert from 'node:assert/strict';
import * as E from 'fp-ts/Either';
import { pipe } from 'fp-ts/function';
import { describe, it } from 'node:test';
import { makeSuite } from '../src/domain/factories.js';
import type { RunnerYamlConfig, TestFramework } from '../src/domain/types.js';
import { YamlConfigLoader } from '../src/impure/yamlConfigLoader.js';
import { filterSuiteFiles, parseCabalFile, parseCabalProjectPackages } from '../src/pure/cabalParser.js';

const config: RunnerYamlConfig = pipe(new YamlConfigLoader().load(), E.getOrElse((e): RunnerYamlConfig => { throw e; }));

describe('cabalParser', () => {
  const frameworkCases: readonly { readonly name: string; readonly cabal: string; readonly expectedFramework: TestFramework; readonly expectedDirs: readonly string[] }[] = [
    {
      name: 'custom suite inheriting common stanza',
      cabal: 'name: aoc2026\ncommon shared\n  build-depends: base >=4.20\ntest-suite aoc2026-test\n  import: shared\n  hs-source-dirs: test\n  main-is: Spec.hs\n  build-depends: aoc2026\n',
      expectedFramework: 'custom',
      expectedDirs: ['test'],
    },
    {
      name: 'hspec suite from multi-line common deps',
      cabal: 'name: app\ncommon deps\n  build-depends:\n    base,\n    hspec ^>=2.11\ntest-suite spec\n  import: deps\n  hs-source-dirs: test unit\n  main-is: Driver.hs\n',
      expectedFramework: 'hspec',
      expectedDirs: ['test', 'unit'],
    },
    {
      name: 'tasty suite from direct deps',
      cabal: 'name: app\ntest-suite tasty-tests\n  hs-source-dirs: tasty-test\n  main-is: Main.hs\n  build-depends: base, tasty, tasty-hunit\n',
      expectedFramework: 'tasty',
      expectedDirs: ['tasty-test'],
    },
  ];

  for (const tc of frameworkCases) {
    it(`parses ${tc.name}`, () => {
      // Arrange
      const parse = parseCabalFile(config);

      // Act
      const pkg = parse('/repo/pkg.cabal', tc.cabal);

      // Assert
      assert.equal(pkg.testSuites[0]?.framework, tc.expectedFramework);
      assert.deepEqual(pkg.testSuites[0]?.sourceDirs, tc.expectedDirs);
    });
  }

  it('parses cabal.project packages list', () => {
    // Arrange
    const projectText = 'packages:\n  .\n  ./sub-pkg\n  libs/*.cabal -- comment\n';

    // Act
    const entries = parseCabalProjectPackages(config)(projectText);

    // Assert
    assert.deepEqual(entries, ['.', './sub-pkg', 'libs/*.cabal']);
  });

  const filterCases: readonly {
    readonly name: string;
    readonly cabal: string;
    readonly suiteIndex: number;
    readonly allFiles: readonly string[];
    readonly expectedFiles: readonly string[];
  }[] = [
    {
      name: 'scopes suite to its main-is and other-modules when shared source dir exists',
      cabal:
        'name: aoc2026\ntest-suite aoc2026-test\n  hs-source-dirs: test\n  main-is: Spec.hs\n  other-modules: Day01Spec\ntest-suite aoc2026-lean-test\n  hs-source-dirs: test\n  main-is: LeanSpec.hs\n  other-modules:\n    InputLeanSpec\n    Day01.LeanSpec\n',
      suiteIndex: 1,
      allFiles: ['/repo/test/Day01Spec.hs', '/repo/test/InputLeanSpec.hs', '/repo/test/LeanSpec.hs', '/repo/test/Spec.hs', '/repo/test/Day01/LeanSpec.hs'],
      expectedFiles: ['/repo/test/InputLeanSpec.hs', '/repo/test/LeanSpec.hs', '/repo/test/Day01/LeanSpec.hs'],
    },
    {
      name: 'keeps all files when other-modules is empty',
      cabal: 'name: app\ntest-suite spec\n  hs-source-dirs: test\n  main-is: Spec.hs\n',
      suiteIndex: 0,
      allFiles: ['/repo/test/A.hs', '/repo/test/Spec.hs'],
      expectedFiles: ['/repo/test/A.hs', '/repo/test/Spec.hs'],
    },
  ];

  for (const tc of filterCases) {
    it(`filterSuiteFiles ${tc.name}`, () => {
      // Arrange
      const pkg = parseCabalFile(config)('/repo/app.cabal', tc.cabal);
      const suite = pkg.testSuites[tc.suiteIndex] ?? makeSuite({ name: 'fallback', packageName: 'app', packageDir: '/repo', cabalFile: '/repo/app.cabal', sourceDirs: ['test'], mainIs: 'Spec.hs', framework: 'custom' });

      // Act
      const filtered = filterSuiteFiles(suite)(tc.allFiles);

      // Assert
      assert.deepEqual(filtered, tc.expectedFiles);
    });
  }
});
