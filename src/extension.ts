import * as vscode from 'vscode';
import { createAppContainer } from './impure/container.js';

export const activate = async (context: vscode.ExtensionContext): Promise<void> => {
  const output = vscode.window.createOutputChannel('Haskell Test Runner');
  const container = createAppContainer(output);
  const controller = container.resolve('controller');
  const refresh = vscode.commands.registerCommand('haskellTestRunner.refreshTests', () => controller.refreshAll());
  context.subscriptions.push(output, controller, refresh);
  await controller.refreshAll();
};

export const deactivate = (): void => {};
