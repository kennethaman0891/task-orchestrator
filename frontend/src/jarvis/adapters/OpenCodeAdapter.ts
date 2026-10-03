import type { ICLIAdapter, CLIAdapterResult, SessionContext } from '../types';

export class OpenCodeAdapter implements ICLIAdapter {
  id = 'opencode' as const;
  name = 'OpenCode';

  detect(bufferLines: string[], processCli?: string, ttyAgent?: string): boolean {
    const p = (processCli || '').toLowerCase();
    const a = (ttyAgent || '').toLowerCase();
    if (p.includes('opencode') || a.includes('opencode')) return true;

    const text = bufferLines.join('\n');
    return /opencode\s+v\d+|opencode-ai|opencode\s+cli/i.test(text);
  }

  parse(bufferLines: string[], currentContext?: Partial<SessionContext>): CLIAdapterResult {
    const lastLine = bufferLines[bufferLines.length - 1] || '';
    const waitingForInput = /[❯>]\s*$/.test(lastLine) || /waiting for input/i.test(lastLine);

    let taskTitle: string | undefined = currentContext?.currentTaskTitle;
    let currentActivity: string | undefined;
    let recentAction: string | undefined;
    let error: string | undefined;

    for (let i = bufferLines.length - 1; i >= 0; i--) {
      const line = bufferLines[i].trim();
      if (!taskTitle && /^(task|objective):\s*(.+)/i.test(line)) {
        taskTitle = line;
      }
      if (!currentActivity && /(thinking|editing|building|executing)/i.test(line)) {
        currentActivity = line;
      }
      if (!recentAction && /(✓|done|saved|applied diff)/i.test(line)) {
        recentAction = line;
      }
      if (!error && /(failed|error|exception)/i.test(line)) {
        error = line;
      }
    }

    return {
      detected: true,
      cli: 'opencode',
      cliName: 'OpenCode',
      state: error ? 'error' : (waitingForInput ? 'waiting_for_input' : 'running'),
      taskTitle: taskTitle || 'OpenCode Autonomous Session',
      currentActivity: currentActivity || (waitingForInput ? 'Idle at prompt' : 'Executing turn'),
      recentAction,
      error,
      waitingForInput,
    };
  }
}
