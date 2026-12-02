import { asFunction, asValue, createContainer, InjectionMode, type AwilixContainer } from 'awilix';
import * as E from 'fp-ts/Either';
import { pipe } from 'fp-ts/function';
import type * as vscode from 'vscode';
import type { RunnerYamlConfig } from '../domain/types.js';
import type { IBuildTool } from '../ports/buildTool.js';
import type { IProcessRunner } from '../ports/processRunner.js';
import { FrameworkRegistry } from '../pure/frameworkAdapters.js';
import { CabalBuildTool } from './cabalBuildTool.js';
import { HaskellTestController } from './haskellTestController.js';
import { NodeProcessRunner } from './nodeProcessRunner.js';
import { StackBuildTool } from './stackBuildTool.js';
import { YamlConfigLoader } from './yamlConfigLoader.js';

export interface AppCradle {
  readonly output: vscode.OutputChannel;
  readonly config: RunnerYamlConfig;
  readonly buildTools: readonly IBuildTool[];
  readonly frameworks: FrameworkRegistry;
  readonly processRunner: IProcessRunner;
  readonly controller: HaskellTestController;
}

const loadConfigOrThrow = (): RunnerYamlConfig =>
  pipe(new YamlConfigLoader().load(), E.getOrElse((err): RunnerYamlConfig => { throw err; }));

export const createAppContainer = (output: vscode.OutputChannel): AwilixContainer<AppCradle> =>
  createContainer<AppCradle>({ injectionMode: InjectionMode.PROXY }).register({
    output: asValue(output),
    config: asFunction(loadConfigOrThrow).singleton(),
    buildTools: asFunction(({ config }: AppCradle) => [new StackBuildTool(config), new CabalBuildTool(config)]).singleton(),
    frameworks: asFunction(({ config }: AppCradle) => new FrameworkRegistry(config)).singleton(),
    processRunner: asFunction(({ config }: AppCradle) => new NodeProcessRunner(config)).singleton(),
    controller: asFunction(
      ({ buildTools, frameworks, processRunner, config, output: ch }: AppCradle) =>
        new HaskellTestController(buildTools, frameworks, processRunner, config, ch),
    ).singleton(),
  });
