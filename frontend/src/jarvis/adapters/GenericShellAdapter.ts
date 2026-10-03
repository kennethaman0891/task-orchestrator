import type { ICLIAdapter, CLIAdapterResult, SessionContext } from '../types';

export class GenericShellAdapter implements ICLIAdapter {
  id = 'shell' as const;
  name = 'Generic Shell';

  detect(_bufferLines: string[], _processCli?: string, _ttyAgent?: string): boolean {
    return true; // Fallback matches any terminal
  }

  parse(bufferLines: string[], _currentContext?: Partial<SessionContext>): CLIAdapterResult {
    const lastLine = bufferLines[bufferLines.length - 1] || '';
    const waitingForInput = /[$%#❯>]\s*$/.test(lastLine);

    let recentAction: string | undefined;
    let error: string | undefined;

    for (let i = bufferLines.length - 1; i >= 0; i--) {
      const line = bufferLines[i].trim();
      if (!error && /(error|failed|fatal|command not found|exit code [1-9])/i.test(line)) {
        error = line;
      }
      if (!recentAction && line.startsWith('$') || line.startsWith('%')) {
        recentAction = `Executed: ${line.substring(1).trim()}`;
      }
    }

    return {
      detected: true,
      cli: 'shell',
      cliName: 'Shell',
      state: error ? 'error' : (waitingForInput ? 'idle' : 'running'),
      taskTitle: 'Interactive Shell',
      currentActivity: waitingForInput ? 'Ready for command' : 'Running process',
      recentAction,
      error,
      waitingForInput,
    };
  }
}
