import * as O from 'fp-ts/Option';
import { pipe } from 'fp-ts/function';
import { makeCommandSpec } from '../domain/factories.js';
import type { CommandSpec, FrameworkSettings, RunRequestSpec, RunnerYamlConfig, TestFramework } from '../domain/types.js';
import { interpolate, nonEmpty, splitShellArgs } from './fp.js';

interface ToolProfile {
  readonly executable: string;
  readonly defaultTestArgs: readonly string[];
  readonly filterKey: 'filterArgs' | 'stackFilterArgs';
  readonly listKey: 'listArgs' | 'stackListArgs';
  readonly escapeFilter: (s: string) => string;
}

const cabalProfile = (cfg: RunnerYamlConfig): ToolProfile => ({
  executable: cfg.cabal.executable,
  defaultTestArgs: cfg.cabal.defaultTestArgs,
  filterKey: 'filterArgs',
  listKey: 'listArgs',
  escapeFilter: (s) => s,
});

const stackProfile = (cfg: RunnerYamlConfig): ToolProfile => ({
  executable: cfg.stack.executable,
  defaultTestArgs: cfg.stack.defaultTestArgs,
  filterKey: 'stackFilterArgs',
  listKey: 'stackListArgs',
  escapeFilter: (s) => s.replaceAll('"', '\\"'),
});

const settingsFor = (cfg: RunnerYamlConfig, fw: TestFramework): FrameworkSettings =>
  cfg.frameworks[fw];

const baseArgsFor = (profile: ToolProfile, req: RunRequestSpec): readonly string[] =>
  profile.defaultTestArgs.map(interpolate({ package: req.suite.packageName, suite: req.suite.name }));

const filterArgsFor = (cfg: RunnerYamlConfig, profile: ToolProfile, req: RunRequestSpec): readonly string[] =>
  pipe(
    req.testFilter,
    O.map((raw) => (settingsFor(cfg, req.suite.framework)[profile.filterKey] ?? []).map(interpolate({ filter: profile.escapeFilter(raw) }))),
    O.getOrElse((): readonly string[] => []),
  );

const resolveExe = (defaultExe: string, req: RunRequestSpec): string =>
  pipe(req.executablePath, O.flatMap(nonEmpty), O.getOrElse(() => defaultExe));

const prefixTokens = (req: RunRequestSpec): readonly string[] =>
  pipe(req.commandPrefix, O.map(splitShellArgs), O.getOrElse((): readonly string[] => []));

const wrapWithPrefix = (cwd: string, exe: string, args: readonly string[]) => (tokens: readonly string[]): CommandSpec =>
  tokens.length === 0 ? makeCommandSpec(exe, args, cwd) : makeCommandSpec(tokens[0]!, [...tokens.slice(1), exe, ...args], cwd);

const buildWithProfile =
  (profile: ToolProfile, cfg: RunnerYamlConfig) =>
  (req: RunRequestSpec): CommandSpec => {
    const args = [...baseArgsFor(profile, req), ...filterArgsFor(cfg, profile, req), ...req.extraArgs];
    return wrapWithPrefix(req.workspaceRoot, resolveExe(profile.executable, req), args)(prefixTokens(req));
  };

const buildListWithProfile =
  (profile: ToolProfile, cfg: RunnerYamlConfig) =>
  (req: RunRequestSpec): O.Option<CommandSpec> =>
    pipe(
      settingsFor(cfg, req.suite.framework)[profile.listKey] ?? [],
      O.fromPredicate((listArgs) => listArgs.length > 0),
      O.map((listArgs) => [...baseArgsFor(profile, req), ...listArgs]),
      O.map((args) => wrapWithPrefix(req.workspaceRoot, resolveExe(profile.executable, req), args)(prefixTokens(req))),
    );

export const buildCabalCommand = (cfg: RunnerYamlConfig) => (req: RunRequestSpec): CommandSpec =>
  buildWithProfile(cabalProfile(cfg), cfg)(req);

export const buildCabalListCommand = (cfg: RunnerYamlConfig) => (req: RunRequestSpec): O.Option<CommandSpec> =>
  buildListWithProfile(cabalProfile(cfg), cfg)(req);

export const buildStackCommand = (cfg: RunnerYamlConfig) => (req: RunRequestSpec): CommandSpec =>
  buildWithProfile(stackProfile(cfg), cfg)(req);

export const buildStackListCommand = (cfg: RunnerYamlConfig) => (req: RunRequestSpec): O.Option<CommandSpec> =>
  buildListWithProfile(stackProfile(cfg), cfg)(req);
