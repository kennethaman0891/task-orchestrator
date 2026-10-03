import type { ICLIAdapter, CLIAdapterResult, SessionContext } from '../types';
import { CodexAdapter } from './CodexAdapter';
import { ClaudeCodeAdapter } from './ClaudeCodeAdapter';
import { GeminiAdapter } from './GeminiAdapter';
import { OpenCodeAdapter } from './OpenCodeAdapter';
import { QwenAdapter } from './QwenAdapter';
import { GenericShellAdapter } from './GenericShellAdapter';

export const ADAPTERS: ICLIAdapter[] = [
  new CodexAdapter(),
  new ClaudeCodeAdapter(),
  new GeminiAdapter(),
  new OpenCodeAdapter(),
  new QwenAdapter(),
  new GenericShellAdapter(), // Fallback last
];

export function detectCLI(
  bufferLines: string[],
  processCli?: string,
  ttyAgent?: string,
  currentContext?: Partial<SessionContext>,
): CLIAdapterResult {
  for (const adapter of ADAPTERS) {
    if (adapter.detect(bufferLines, processCli, ttyAgent)) {
      return adapter.parse(bufferLines, currentContext);
    }
  }
  return {
    detected: false,
    cli: 'unknown',
    cliName: 'Unknown Process',
    state: 'idle',
  };
}
