import type { DiscoveredTest, TestCaseResult, TestFramework } from '../domain/types.js';

export interface ITestFrameworkAdapter {
  readonly framework: TestFramework;
  discoverInFile(filePath: string, content: string): readonly DiscoveredTest[];
  parseListOutput(suiteCabalFile: string, output: string): readonly DiscoveredTest[];
  parseOutput(output: string): readonly TestCaseResult[];
}

export class NullFrameworkAdapter implements ITestFrameworkAdapter {
  readonly framework = 'custom' as const;
  discoverInFile = (): readonly DiscoveredTest[] => [];
  parseListOutput = (): readonly DiscoveredTest[] => [];
  parseOutput = (): readonly TestCaseResult[] => [];
}
