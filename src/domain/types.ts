import type * as O from 'fp-ts/Option';

export type BuildToolKind = 'cabal' | 'stack';
export type TestFramework = 'hspec' | 'tasty' | 'custom';
export type TestStatus = 'passed' | 'failed' | 'errored' | 'skipped';

export interface SourceLocation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

export interface TestSuiteInfo {
  readonly name: string;
  readonly packageName: string;
  readonly packageDir: string;
  readonly cabalFile: string;
  readonly sourceDirs: readonly string[];
  readonly mainIs: string;
  readonly otherModules: readonly string[];
  readonly framework: TestFramework;
}

export interface HaskellPackage {
  readonly name: string;
  readonly rootDir: string;
  readonly cabalFile: string;
  readonly testSuites: readonly TestSuiteInfo[];
}

export interface DiscoveredTest {
  readonly id: string;
  readonly label: string;
  readonly fullName: string;
  readonly filePath: string;
  readonly line: number;
  readonly children: readonly DiscoveredTest[];
  readonly isPrefix?: boolean;
}

export interface RunRequestSpec {
  readonly workspaceRoot: string;
  readonly suite: TestSuiteInfo;
  readonly testFilter: O.Option<string>;
  readonly commandPrefix: O.Option<string>;
  readonly executablePath: O.Option<string>;
  readonly extraArgs: readonly string[];
}

export interface CommandSpec {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

export interface TestCaseResult {
  readonly name: string;
  readonly status: TestStatus;
  readonly message: O.Option<string>;
  readonly expected: O.Option<string>;
  readonly actual: O.Option<string>;
  readonly durationMs: O.Option<number>;
  readonly location: O.Option<SourceLocation>;
}

export interface ProcessResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface FrameworkSettings {
  readonly packages?: readonly string[];
  readonly separator: string;
  readonly groupKeywords?: readonly string[];
  readonly filterArgs?: readonly string[];
  readonly stackFilterArgs?: readonly string[];
  readonly listArgs?: readonly string[];
  readonly stackListArgs?: readonly string[];
  readonly nonGroupPrefixes?: readonly string[];
}

export interface RunnerYamlConfig {
  readonly controller: {
    readonly id: string;
    readonly label: string;
    readonly outputChannel: string;
    readonly debounceMs: number;
    readonly watchDebounceMs: number;
    readonly watchers: { readonly cabal: string; readonly stack: string; readonly haskell: string };
    readonly outputLineEnding: string;
  };
  readonly parsing: {
    readonly msPerSecond: number;
    readonly oneBasedOffset: number;
  };
  readonly process: {
    readonly cancelSignal: NodeJS.Signals;
    readonly cancelledExitCode: number;
    readonly defaultErrorExitCode: number;
  };
  readonly cabal: {
    readonly executable: string;
    readonly projectFile: string;
    readonly cabalExtension: string;
    readonly haskellExtensions: readonly string[];
    readonly defaultSourceDirs: readonly string[];
    readonly defaultMainIs: string;
    readonly defaultTestArgs: readonly string[];
    readonly commentPrefix: string;
  };
  readonly stack: {
    readonly executable: string;
    readonly projectFile: string;
    readonly packageFile: string;
    readonly defaultPackages: readonly string[];
    readonly defaultTestArgs: readonly string[];
  };
  readonly frameworks: {
    readonly defaultFramework: TestFramework;
    readonly hspec: FrameworkSettings;
    readonly tasty: FrameworkSettings;
    readonly custom: FrameworkSettings & {
      readonly defaultFailMessage: string;
      readonly defaultErrorMessage: string;
      readonly defaultDiffMessage: string;
    };
  };
}
