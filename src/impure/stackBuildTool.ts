import * as O from 'fp-ts/Option';
import * as TE from 'fp-ts/TaskEither';
import { pipe } from 'fp-ts/function';
import * as path from 'node:path';
import type { CommandSpec, HaskellPackage, RunRequestSpec, RunnerYamlConfig } from '../domain/types.js';
import type { IBuildTool } from '../ports/buildTool.js';
import { parseCabalFile } from '../pure/cabalParser.js';
import { buildStackCommand, buildStackListCommand } from '../pure/commandBuilder.js';
import { parsePackageYaml, parseStackYamlPackages } from '../pure/stackParser.js';
import { listDirectFilesByExt, pathExists, readUtf8 } from './fsReader.js';

const loadPackageYaml = (cfg: RunnerYamlConfig, pkgYaml: string): TE.TaskEither<Error, readonly HaskellPackage[]> =>
  pipe(readUtf8(pkgYaml), TE.map((content) => [parsePackageYaml(cfg)(pkgYaml, content)]));

const loadCabalPackages = (cfg: RunnerYamlConfig, dir: string): TE.TaskEither<Error, readonly HaskellPackage[]> =>
  pipe(
    listDirectFilesByExt([cfg.cabal.cabalExtension])(dir),
    TE.flatMap((files) => TE.sequenceArray(files.map((f) => pipe(readUtf8(f), TE.map((c) => parseCabalFile(cfg)(f, c)))))),
  );

const loadStackPkgDir = (cfg: RunnerYamlConfig, root: string) => (entry: string): TE.TaskEither<Error, readonly HaskellPackage[]> => {
  const pkgDir = path.resolve(root, entry);
  const pkgYaml = path.join(pkgDir, cfg.stack.packageFile);
  return pipe(
    pathExists(pkgYaml),
    TE.flatMap((hasHpack) => (hasHpack ? loadPackageYaml(cfg, pkgYaml) : loadCabalPackages(cfg, pkgDir))),
  );
};

export class StackBuildTool implements IBuildTool {
  readonly kind = 'stack' as const;
  constructor(private readonly config: RunnerYamlConfig) {}

  detect = (workspaceRoot: string): TE.TaskEither<Error, boolean> =>
    pathExists(path.join(workspaceRoot, this.config.stack.projectFile));

  discoverPackages = (workspaceRoot: string): TE.TaskEither<Error, readonly HaskellPackage[]> =>
    pipe(
      TE.Do,
      TE.bind('raw', () => readUtf8(path.join(workspaceRoot, this.config.stack.projectFile))),
      TE.let('dirs', ({ raw }) => parseStackYamlPackages(this.config)(raw)),
      TE.bind('groups', ({ dirs }) => TE.sequenceArray(dirs.map(loadStackPkgDir(this.config, workspaceRoot)))),
      TE.map(({ groups }) => groups.flat()),
    );

  buildTestCommand = (req: RunRequestSpec): CommandSpec =>
    buildStackCommand(this.config)(req);

  buildListCommand = (req: RunRequestSpec): O.Option<CommandSpec> =>
    buildStackListCommand(this.config)(req);
}
