import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as TE from 'fp-ts/TaskEither';
import { makeProcessResult } from '../domain/factories.js';
import type { CommandSpec, ProcessResult, RunnerYamlConfig } from '../domain/types.js';
import type { IProcessRunner, ProcessCallbacks } from '../ports/processRunner.js';

type SpawnedChild = ChildProcessWithoutNullStreams;

const bindAbort = (child: SpawnedChild, cfg: RunnerYamlConfig, signal?: AbortSignal): (() => void) => {
  const onAbort = (): void => {
    if (!child.killed) child.kill(cfg.process.cancelSignal);
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  return () => signal?.removeEventListener('abort', onAbort);
};

const collectProcess = (
  spec: CommandSpec,
  cb: ProcessCallbacks,
  cfg: RunnerYamlConfig,
  signal?: AbortSignal,
): Promise<ProcessResult> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return resolve(makeProcessResult(cfg.process.cancelledExitCode, '', 'Cancelled'));
    const child = spawn(spec.command, [...spec.args], { cwd: spec.cwd, shell: false });
    let [stdout, stderr] = ['', ''];
    const unbind = bindAbort(child, cfg, signal);
    child.stdout.on('data', (c: Buffer) => cb.onStdout((stdout += c.toString('utf8')) ? c.toString('utf8') : ''));
    child.stderr.on('data', (c: Buffer) => cb.onStderr((stderr += c.toString('utf8')) ? c.toString('utf8') : ''));
    child.on('error', (err) => { unbind(); reject(err); });
    child.on('close', (code) => { unbind(); resolve(makeProcessResult(code ?? cfg.process.defaultErrorExitCode, stdout, stderr)); });
  });

export class NodeProcessRunner implements IProcessRunner {
  constructor(private readonly config: RunnerYamlConfig) {}

  run = (spec: CommandSpec, callbacks: ProcessCallbacks, signal?: AbortSignal): TE.TaskEither<Error, ProcessResult> =>
    TE.tryCatch(() => collectProcess(spec, callbacks, this.config, signal), (e) => (e instanceof Error ? e : new Error(String(e))));
}
