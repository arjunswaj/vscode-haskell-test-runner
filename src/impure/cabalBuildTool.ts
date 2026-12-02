import * as O from 'fp-ts/Option';
import * as TE from 'fp-ts/TaskEither';
import { pipe } from 'fp-ts/function';
import * as path from 'node:path';
import type { CommandSpec, HaskellPackage, RunRequestSpec, RunnerYamlConfig } from '../domain/types.js';
import type { IBuildTool } from '../ports/buildTool.js';
import { parseCabalFile, parseCabalProjectPackages } from '../pure/cabalParser.js';
import { buildCabalCommand, buildCabalListCommand } from '../pure/commandBuilder.js';
import { listFilesByExt, pathExists, readUtf8 } from './fsReader.js';

const resolveProjectEntry = (cfg: RunnerYamlConfig, root: string) => (entry: string): TE.TaskEither<Error, readonly string[]> => {
  const cleaned = entry.replace(/\/\*\.cabal$/, '').replace(/\/$/, '') || '.';
  const target = path.resolve(root, cleaned);
  return target.endsWith(cfg.cabal.cabalExtension)
    ? pipe(pathExists(target), TE.map((ok) => (ok ? [target] : [])))
    : listFilesByExt([cfg.cabal.cabalExtension])(target);
};

const readCabalFromProject = (cfg: RunnerYamlConfig, root: string): TE.TaskEither<Error, readonly string[]> =>
  pipe(
    TE.Do,
    TE.bind('raw', () => readUtf8(path.join(root, cfg.cabal.projectFile))),
    TE.let('entries', ({ raw }) => parseCabalProjectPackages(cfg)(raw)),
    TE.bind('groups', ({ entries }) => TE.sequenceArray(entries.map(resolveProjectEntry(cfg, root)))),
    TE.map(({ groups }) => [...new Set(groups.flat())].sort()),
  );

const findCabalFiles = (cfg: RunnerYamlConfig, root: string): TE.TaskEither<Error, readonly string[]> =>
  pipe(
    pathExists(path.join(root, cfg.cabal.projectFile)),
    TE.flatMap((hasProj) => (hasProj ? readCabalFromProject(cfg, root) : listFilesByExt([cfg.cabal.cabalExtension])(root))),
    TE.flatMap((files) => (files.length > 0 ? TE.right(files) : listFilesByExt([cfg.cabal.cabalExtension])(root))),
  );

const loadPackage = (cfg: RunnerYamlConfig) => (cabalFile: string): TE.TaskEither<Error, HaskellPackage> =>
  pipe(
    readUtf8(cabalFile),
    TE.bindTo('content'),
    TE.map(({ content }) => parseCabalFile(cfg)(cabalFile, content)),
  );

export class CabalBuildTool implements IBuildTool {
  readonly kind = 'cabal' as const;
  constructor(private readonly config: RunnerYamlConfig) {}

  detect = (workspaceRoot: string): TE.TaskEither<Error, boolean> =>
    pipe(
      pathExists(path.join(workspaceRoot, this.config.cabal.projectFile)),
      TE.flatMap((ok) => (ok ? TE.right(true) : pipe(listFilesByExt([this.config.cabal.cabalExtension])(workspaceRoot), TE.map((fs) => fs.length > 0)))),
    );

  discoverPackages = (workspaceRoot: string): TE.TaskEither<Error, readonly HaskellPackage[]> =>
    pipe(
      TE.Do,
      TE.bind('files', () => findCabalFiles(this.config, workspaceRoot)),
      TE.bind('packages', ({ files }) => TE.sequenceArray(files.map(loadPackage(this.config)))),
      TE.map(({ packages }) => packages),
    );

  buildTestCommand = (req: RunRequestSpec): CommandSpec =>
    buildCabalCommand(this.config)(req);

  buildListCommand = (req: RunRequestSpec): O.Option<CommandSpec> =>
    buildCabalListCommand(this.config)(req);
}
