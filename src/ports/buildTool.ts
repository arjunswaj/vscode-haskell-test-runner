import * as O from 'fp-ts/Option';
import * as TE from 'fp-ts/TaskEither';
import { makeCommandSpec } from '../domain/factories.js';
import type { BuildToolKind, CommandSpec, HaskellPackage, RunRequestSpec } from '../domain/types.js';

export interface IBuildTool {
  readonly kind: BuildToolKind;
  detect(workspaceRoot: string): TE.TaskEither<Error, boolean>;
  discoverPackages(workspaceRoot: string): TE.TaskEither<Error, readonly HaskellPackage[]>;
  buildTestCommand(req: RunRequestSpec): CommandSpec;
  buildListCommand(req: RunRequestSpec): O.Option<CommandSpec>;
}

export class NullBuildTool implements IBuildTool {
  readonly kind = 'cabal' as const;
  detect = (): TE.TaskEither<Error, boolean> => TE.right(false);
  discoverPackages = (): TE.TaskEither<Error, readonly HaskellPackage[]> => TE.right([]);
  buildTestCommand = (req: RunRequestSpec): CommandSpec => makeCommandSpec('', [], req.workspaceRoot);
  buildListCommand = (): O.Option<CommandSpec> => O.none;
}
