import type * as TE from 'fp-ts/TaskEither';
import type { CommandSpec, ProcessResult } from '../domain/types.js';

export interface ProcessCallbacks {
  readonly onStdout: (chunk: string) => void;
  readonly onStderr: (chunk: string) => void;
}

export interface IProcessRunner {
  run(spec: CommandSpec, callbacks: ProcessCallbacks, signal?: AbortSignal): TE.TaskEither<Error, ProcessResult>;
}
