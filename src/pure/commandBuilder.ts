import * as O from 'fp-ts/Option';
import { pipe } from 'fp-ts/function';
import { makeCommandSpec } from '../domain/factories.js';
import type { CommandSpec, FrameworkSettings, RunRequestSpec, RunnerYamlConfig, TestFramework } from '../domain/types.js';
import { interpolate, splitShellArgs } from './fp.js';

const settingsFor = (cfg: RunnerYamlConfig, fw: TestFramework): FrameworkSettings =>
  cfg.frameworks[fw];

const filterArgsFor = (cfg: RunnerYamlConfig) => (req: RunRequestSpec): readonly string[] =>
  pipe(
    req.testFilter,
    O.map((filter) => (settingsFor(cfg, req.suite.framework).filterArgs ?? []).map(interpolate({ filter }))),
    O.getOrElse((): readonly string[] => []),
  );

const cabalArgsFor = (cfg: RunnerYamlConfig) => (req: RunRequestSpec): readonly string[] => [
  ...cfg.cabal.defaultTestArgs.map(interpolate({ suite: req.suite.name })),
  ...filterArgsFor(cfg)(req),
  ...req.extraArgs,
];

const resolveExe = (cfg: RunnerYamlConfig) => (req: RunRequestSpec): string =>
  pipe(
    req.executablePath,
    O.filter((s) => s.trim().length > 0),
    O.getOrElse(() => cfg.cabal.executable),
  );

const wrapWithPrefix = (cwd: string, exe: string, args: readonly string[]) => (tokens: readonly string[]): CommandSpec =>
  tokens.length === 0
    ? makeCommandSpec(exe, args, cwd)
    : makeCommandSpec(tokens[0]!, [...tokens.slice(1), exe, ...args], cwd);

export const buildCabalCommand =
  (cfg: RunnerYamlConfig) =>
  (req: RunRequestSpec): CommandSpec =>
    pipe(
      req.commandPrefix,
      O.map(splitShellArgs),
      O.getOrElse((): readonly string[] => []),
      wrapWithPrefix(req.workspaceRoot, resolveExe(cfg)(req), cabalArgsFor(cfg)(req)),
    );

export const buildCabalListCommand =
  (cfg: RunnerYamlConfig) =>
  (req: RunRequestSpec): O.Option<CommandSpec> =>
    pipe(
      settingsFor(cfg, req.suite.framework).listArgs ?? [],
      O.fromPredicate((listArgs) => listArgs.length > 0),
      O.map((listArgs) => [...cfg.cabal.defaultTestArgs.map(interpolate({ suite: req.suite.name })), ...listArgs]),
      O.map((args) => pipe(req.commandPrefix, O.map(splitShellArgs), O.getOrElse((): readonly string[] => []), wrapWithPrefix(req.workspaceRoot, resolveExe(cfg)(req), args))),
    );
