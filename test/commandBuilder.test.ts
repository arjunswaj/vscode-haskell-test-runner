import * as assert from 'node:assert/strict';
import * as E from 'fp-ts/Either';
import * as O from 'fp-ts/Option';
import { pipe } from 'fp-ts/function';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { makeRunRequest, makeSuite } from '../src/domain/factories.js';
import type { RunnerYamlConfig, TestFramework } from '../src/domain/types.js';
import { CabalBuildTool } from '../src/impure/cabalBuildTool.js';
import { StackBuildTool } from '../src/impure/stackBuildTool.js';
import { YamlConfigLoader } from '../src/impure/yamlConfigLoader.js';
import { buildCabalCommand, buildCabalListCommand, buildStackCommand, buildStackListCommand } from '../src/pure/commandBuilder.js';

const config: RunnerYamlConfig = pipe(new YamlConfigLoader().load(), E.getOrElse((e): RunnerYamlConfig => { throw e; }));

describe('commandBuilder & CabalBuildTool', () => {
  const commandCases: readonly {
    readonly name: string;
    readonly framework: TestFramework;
    readonly filter: O.Option<string>;
    readonly prefix: O.Option<string>;
    readonly exe: O.Option<string>;
    readonly extraArgs: readonly string[];
    readonly expectedCmd: string;
    readonly expectedArgs: readonly string[];
  }[] = [
    {
      name: 'hspec filter with devcontainer prefix',
      framework: 'hspec',
      filter: O.some('Day01/part1'),
      prefix: O.some('./exec.sh'),
      exe: O.none,
      extraArgs: ['--jobs=4'],
      expectedCmd: './exec.sh',
      expectedArgs: ['cabal', 'test', 'aoc-test', '--test-show-details=direct', '--test-option=--match', '--test-option=Day01/part1', '--jobs=4'],
    },
    {
      name: 'tasty filter with explicit cabal path',
      framework: 'tasty',
      filter: O.some('Day01.part1'),
      prefix: O.none,
      exe: O.some('/usr/local/bin/cabal'),
      extraArgs: [],
      expectedCmd: '/usr/local/bin/cabal',
      expectedArgs: ['test', 'aoc-test', '--test-show-details=direct', '--test-option=-p', '--test-option=Day01.part1'],
    },
    {
      name: 'custom framework without filter flag',
      framework: 'custom',
      filter: O.some('Day 01'),
      prefix: O.none,
      exe: O.none,
      extraArgs: [],
      expectedCmd: 'cabal',
      expectedArgs: ['test', 'aoc-test', '--test-show-details=direct'],
    },
  ];

  for (const tc of commandCases) {
    it(`builds command for ${tc.name}`, () => {
      // Arrange
      const suite = makeSuite({ name: 'aoc-test', packageName: 'aoc', packageDir: '/ws', cabalFile: '/ws/aoc.cabal', sourceDirs: ['test'], mainIs: 'Spec.hs', framework: tc.framework });
      const req = makeRunRequest({ workspaceRoot: '/ws', suite, testFilter: tc.filter, commandPrefix: tc.prefix, executablePath: tc.exe, extraArgs: tc.extraArgs });

      // Act
      const cmd = buildCabalCommand(config)(req);

      // Assert
      assert.equal(cmd.command, tc.expectedCmd);
      assert.deepEqual(cmd.args, tc.expectedArgs);
      assert.equal(cmd.cwd, '/ws');
    });
  }

  const listCases: readonly { readonly framework: TestFramework; readonly expectedArgs: O.Option<readonly string[]> }[] = [
    { framework: 'hspec', expectedArgs: O.some(['test', 'aoc-test', '--test-show-details=direct', '--test-option=--dry-run']) },
    { framework: 'tasty', expectedArgs: O.some(['test', 'aoc-test', '--test-show-details=direct', '--test-option=--list-tests']) },
    { framework: 'custom', expectedArgs: O.none },
  ];

  for (const tc of listCases) {
    it(`builds runtime list command for ${tc.framework}`, () => {
      // Arrange
      const suite = makeSuite({ name: 'aoc-test', packageName: 'aoc', packageDir: '/ws', cabalFile: '/ws/aoc.cabal', sourceDirs: ['test'], mainIs: 'Spec.hs', framework: tc.framework });
      const req = makeRunRequest({ workspaceRoot: '/ws', suite });

      // Act
      const cmd = buildCabalListCommand(config)(req);

      // Assert
      assert.deepEqual(pipe(cmd, O.map((c) => c.args)), tc.expectedArgs);
    });
  }

  it('detects and discovers packages from disk via TaskEither', async () => {
    // Arrange
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-fp-runner-'));
    await fs.writeFile(path.join(tmp, 'cabal.project'), 'packages: .\n', 'utf8');
    await fs.writeFile(path.join(tmp, 'demo.cabal'), 'name: demo\ntest-suite demo-test\n  hs-source-dirs: test\n  main-is: Spec.hs\n  build-depends: base, hspec\n', 'utf8');
    const tool = new CabalBuildTool(config);

    try {
      // Act
      const detected = await tool.detect(tmp)();
      const discovered = await tool.discoverPackages(tmp)();

      // Assert
      assert.deepEqual(detected, E.right(true));
      assert.equal(E.isRight(discovered) && discovered.right[0]?.testSuites[0]?.framework, 'hspec');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe('commandBuilder & StackBuildTool', () => {
  const stackCommandCases: readonly {
    readonly name: string;
    readonly framework: TestFramework;
    readonly filter: O.Option<string>;
    readonly prefix: O.Option<string>;
    readonly exe: O.Option<string>;
    readonly extraArgs: readonly string[];
    readonly expectedCmd: string;
    readonly expectedArgs: readonly string[];
  }[] = [
    {
      name: 'hspec filter with devcontainer prefix and quotes',
      framework: 'hspec',
      filter: O.some('Day01/"part1"'),
      prefix: O.some('./exec.sh'),
      exe: O.none,
      extraArgs: ['--fast'],
      expectedCmd: './exec.sh',
      expectedArgs: ['stack', 'test', 'aoc:test:aoc-test', '--test-arguments', '--match "Day01/\\"part1\\""', '--fast'],
    },
    {
      name: 'tasty filter with explicit stack path',
      framework: 'tasty',
      filter: O.some('Day01.part1'),
      prefix: O.none,
      exe: O.some('/usr/local/bin/stack'),
      extraArgs: [],
      expectedCmd: '/usr/local/bin/stack',
      expectedArgs: ['test', 'aoc:test:aoc-test', '--test-arguments', '-p "Day01.part1"'],
    },
    {
      name: 'custom framework without filter flag',
      framework: 'custom',
      filter: O.some('Day 01'),
      prefix: O.none,
      exe: O.none,
      extraArgs: [],
      expectedCmd: 'stack',
      expectedArgs: ['test', 'aoc:test:aoc-test'],
    },
  ];

  for (const tc of stackCommandCases) {
    it(`builds stack command for ${tc.name}`, () => {
      // Arrange
      const suite = makeSuite({ name: 'aoc-test', packageName: 'aoc', packageDir: '/ws', cabalFile: '/ws/package.yaml', sourceDirs: ['test'], mainIs: 'Spec.hs', framework: tc.framework });
      const req = makeRunRequest({ workspaceRoot: '/ws', suite, testFilter: tc.filter, commandPrefix: tc.prefix, executablePath: tc.exe, extraArgs: tc.extraArgs });

      // Act
      const cmd = buildStackCommand(config)(req);

      // Assert
      assert.equal(cmd.command, tc.expectedCmd);
      assert.deepEqual(cmd.args, tc.expectedArgs);
      assert.equal(cmd.cwd, '/ws');
    });
  }

  const stackListCases: readonly { readonly framework: TestFramework; readonly expectedArgs: O.Option<readonly string[]> }[] = [
    { framework: 'hspec', expectedArgs: O.some(['test', 'aoc:test:aoc-test', '--test-arguments', '--dry-run']) },
    { framework: 'tasty', expectedArgs: O.some(['test', 'aoc:test:aoc-test', '--test-arguments', '--list-tests']) },
    { framework: 'custom', expectedArgs: O.none },
  ];

  for (const tc of stackListCases) {
    it(`builds stack runtime list command for ${tc.framework}`, () => {
      // Arrange
      const suite = makeSuite({ name: 'aoc-test', packageName: 'aoc', packageDir: '/ws', cabalFile: '/ws/package.yaml', sourceDirs: ['test'], mainIs: 'Spec.hs', framework: tc.framework });
      const req = makeRunRequest({ workspaceRoot: '/ws', suite });

      // Act
      const cmd = buildStackListCommand(config)(req);

      // Assert
      assert.deepEqual(pipe(cmd, O.map((c) => c.args)), tc.expectedArgs);
    });
  }

  const stackDiskCases: readonly { readonly name: string; readonly fileName: string; readonly fileContent: string; readonly expectedFramework: TestFramework }[] = [
    {
      name: 'package.yaml (hpack)',
      fileName: 'package.yaml',
      fileContent: 'name: demo\ntests:\n  demo-test:\n    main: Spec.hs\n    source-dirs: test\n    dependencies: hspec\n',
      expectedFramework: 'hspec',
    },
    {
      name: 'cabal fallback without package.yaml',
      fileName: 'demo.cabal',
      fileContent: 'name: demo\ntest-suite demo-test\n  hs-source-dirs: test\n  main-is: Spec.hs\n  build-depends: base, tasty\n',
      expectedFramework: 'tasty',
    },
  ];

  for (const tc of stackDiskCases) {
    it(`detects and discovers stack package via ${tc.name}`, async () => {
      // Arrange
      const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-stack-runner-'));
      await fs.writeFile(path.join(tmp, 'stack.yaml'), 'resolver: lts-22.0\npackages:\n  - .\n', 'utf8');
      await fs.writeFile(path.join(tmp, tc.fileName), tc.fileContent, 'utf8');
      const tool = new StackBuildTool(config);

      try {
        // Act
        const detected = await tool.detect(tmp)();
        const discovered = await tool.discoverPackages(tmp)();

        // Assert
        assert.deepEqual(detected, E.right(true));
        assert.equal(E.isRight(discovered) && discovered.right[0]?.testSuites[0]?.framework, tc.expectedFramework);
      } finally {
        await fs.rm(tmp, { recursive: true, force: true });
      }
    });
  }
});
