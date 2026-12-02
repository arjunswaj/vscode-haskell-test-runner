import * as O from 'fp-ts/Option';
import type {
  CommandSpec,
  DiscoveredTest,
  HaskellPackage,
  ProcessResult,
  RunRequestSpec,
  SourceLocation,
  TestCaseResult,
  TestFramework,
  TestStatus,
  TestSuiteInfo,
} from './types.js';

export const makeSourceLocation = (file: string, line: number, column: number): SourceLocation =>
  ({ file, line, column });

export const makeSuite = (fields: {
  name: string;
  packageName: string;
  packageDir: string;
  cabalFile: string;
  sourceDirs: readonly string[];
  mainIs: string;
  otherModules?: readonly string[];
  framework: TestFramework;
}): TestSuiteInfo => ({ ...fields, otherModules: fields.otherModules ?? [] });

export const makePackage = (
  name: string,
  rootDir: string,
  cabalFile: string,
  testSuites: readonly TestSuiteInfo[],
): HaskellPackage => ({ name, rootDir, cabalFile, testSuites });

export const makeDiscoveredTest = (
  id: string,
  label: string,
  fullName: string,
  filePath: string,
  line: number,
  children: readonly DiscoveredTest[] = [],
  isPrefix = false,
): DiscoveredTest => ({ id, label, fullName, filePath, line, children, isPrefix });

export const makeCommandSpec = (
  command: string,
  args: readonly string[],
  cwd: string,
): CommandSpec => ({ command, args, cwd });

export const makeTestResult = (
  name: string,
  status: TestStatus,
  message: O.Option<string> = O.none,
  expected: O.Option<string> = O.none,
  actual: O.Option<string> = O.none,
  durationMs: O.Option<number> = O.none,
  location: O.Option<SourceLocation> = O.none,
): TestCaseResult => ({ name, status, message, expected, actual, durationMs, location });

export const makeProcessResult = (
  exitCode: number,
  stdout: string,
  stderr: string,
): ProcessResult => ({ exitCode, stdout, stderr });

export const makeRunRequest = (fields: {
  workspaceRoot: string;
  suite: TestSuiteInfo;
  testFilter?: O.Option<string>;
  commandPrefix?: O.Option<string>;
  executablePath?: O.Option<string>;
  extraArgs?: readonly string[];
}): RunRequestSpec => ({
  workspaceRoot: fields.workspaceRoot,
  suite: fields.suite,
  testFilter: fields.testFilter ?? O.none,
  commandPrefix: fields.commandPrefix ?? O.none,
  executablePath: fields.executablePath ?? O.none,
  extraArgs: fields.extraArgs ?? [],
});
