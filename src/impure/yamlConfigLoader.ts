import * as E from 'fp-ts/Either';
import * as O from 'fp-ts/Option';
import { pipe } from 'fp-ts/function';
import * as yaml from 'js-yaml';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { RunnerYamlConfig } from '../domain/types.js';
import type { IConfigLoader } from '../ports/configLoader.js';

const CANDIDATE_PATHS = [
  path.resolve(__dirname, '..', 'config', 'runner.yaml'),
  path.resolve(__dirname, '..', '..', '..', 'config', 'runner.yaml'),
];

const resolveDefaultPath = (): string =>
  pipe(O.fromNullable(CANDIDATE_PATHS.find((p) => fs.existsSync(p))), O.getOrElse(() => CANDIDATE_PATHS[0]!));

const readSync = (filePath: string): E.Either<Error, string> =>
  E.tryCatch(() => fs.readFileSync(filePath, 'utf8'), E.toError);

const parseYaml = (raw: string): E.Either<Error, RunnerYamlConfig> =>
  E.tryCatch(() => yaml.load(raw) as RunnerYamlConfig, E.toError);

export class YamlConfigLoader implements IConfigLoader {
  constructor(private readonly configPath: string = resolveDefaultPath()) {}

  load = (): E.Either<Error, RunnerYamlConfig> =>
    pipe(
      E.Do,
      E.bind('raw', () => readSync(this.configPath)),
      E.bind('config', ({ raw }) => parseYaml(raw)),
      E.map(({ config }) => config),
    );
}
