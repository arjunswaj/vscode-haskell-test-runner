import type * as E from 'fp-ts/Either';
import type { RunnerYamlConfig } from '../domain/types.js';

export interface IConfigLoader {
  load(): E.Either<Error, RunnerYamlConfig>;
}
