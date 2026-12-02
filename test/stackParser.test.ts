import * as assert from 'node:assert/strict';
import * as E from 'fp-ts/Either';
import { pipe } from 'fp-ts/function';
import { describe, it } from 'node:test';
import type { RunnerYamlConfig, TestFramework } from '../src/domain/types.js';
import { YamlConfigLoader } from '../src/impure/yamlConfigLoader.js';
import { parsePackageYaml, parseStackYamlPackages } from '../src/pure/stackParser.js';

const config: RunnerYamlConfig = pipe(new YamlConfigLoader().load(), E.getOrElse((e): RunnerYamlConfig => { throw e; }));

describe('stackParser', () => {
  const packageCases: readonly {
    readonly name: string;
    readonly filePath: string;
    readonly yaml: string;
    readonly expectedPkgName: string;
    readonly expectedFramework: TestFramework;
    readonly expectedDirs: readonly string[];
    readonly expectedMain: string;
  }[] = [
    {
      name: 'hspec suite inheriting top-level dependencies',
      filePath: '/repo/app/package.yaml',
      yaml: 'name: app\ndependencies:\n  - base >= 4.18\n  - hspec\ntests:\n  app-test:\n    main: Spec.hs\n    source-dirs: test\n',
      expectedPkgName: 'app',
      expectedFramework: 'hspec',
      expectedDirs: ['test'],
      expectedMain: 'Spec.hs',
    },
    {
      name: 'tasty suite with array source-dirs',
      filePath: '/repo/core/package.yaml',
      yaml: 'name: core\ntests:\n  tasty-suite:\n    main: Driver.hs\n    source-dirs:\n      - test\n      - unit\n    dependencies:\n      - tasty\n      - tasty-hunit\n',
      expectedPkgName: 'core',
      expectedFramework: 'tasty',
      expectedDirs: ['test', 'unit'],
      expectedMain: 'Driver.hs',
    },
    {
      name: 'custom suite with string source-dirs and fallback package/main',
      filePath: '/repo/custom-pkg/package.yaml',
      yaml: 'tests:\n  custom-test:\n    source-dirs: spec\n    dependencies: custom-pkg\n',
      expectedPkgName: 'custom-pkg',
      expectedFramework: 'custom',
      expectedDirs: ['spec'],
      expectedMain: 'Main.hs',
    },
  ];

  for (const tc of packageCases) {
    it(`parses ${tc.name}`, () => {
      // Arrange
      const parse = parsePackageYaml(config);

      // Act
      const pkg = parse(tc.filePath, tc.yaml);

      // Assert
      assert.equal(pkg.name, tc.expectedPkgName);
      assert.equal(pkg.testSuites[0]?.framework, tc.expectedFramework);
      assert.deepEqual(pkg.testSuites[0]?.sourceDirs, tc.expectedDirs);
      assert.equal(pkg.testSuites[0]?.mainIs, tc.expectedMain);
    });
  }

  const stackYamlCases: readonly { readonly name: string; readonly yaml: string; readonly expected: readonly string[] }[] = [
    {
      name: 'multi-package string list',
      yaml: 'resolver: lts-22.0\npackages:\n  - .\n  - ./sub-pkg\n',
      expected: ['.', './sub-pkg'],
    },
    {
      name: 'missing packages defaults to current directory',
      yaml: 'resolver: lts-22.0\n',
      expected: ['.'],
    },
    {
      name: 'object location entries keeping local and skipping remote URLs',
      yaml: 'packages:\n  - .\n  - location: ./local-lib\n  - location: https://example.com/pkg.tar.gz\n  - git: https://github.com/org/repo.git\n',
      expected: ['.', './local-lib'],
    },
  ];

  for (const tc of stackYamlCases) {
    it(`parses stack.yaml ${tc.name}`, () => {
      // Arrange
      const parse = parseStackYamlPackages(config);

      // Act
      const dirs = parse(tc.yaml);

      // Assert
      assert.deepEqual(dirs, tc.expected);
    });
  }
});
