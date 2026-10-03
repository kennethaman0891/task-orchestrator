import type { ICLIAdapter, CLIAdapterResult, SessionContext } from '../types';

export class ClaudeCodeAdapter implements ICLIAdapter {
  id = 'claude' as const;
  name = 'Claude Code';

  detect(bufferLines: string[], processCli?: string, ttyAgent?: string): boolean {
    const p = (processCli || '').toLowerCase();
    const a = (ttyAgent || '').toLowerCase();
    if (p.includes('claude') || a.includes('claude')) return true;

    const text = bufferLines.join('\n');
    return /claude\s+code|anthropics?\/claude|claude\s+v\d+/i.test(text);
  }

  parse(bufferLines: string[], _currentContext?: Partial<SessionContext>): CLIAdapterResult {
    const lastLine = bufferLines[bufferLines.length - 1] || '';
    const waitingForInput = /[❯>]\s*$/.test(lastLine) || /\?\s*\(Y\/n\)/i.test(lastLine);

    let taskTitle: string | undefined;
    let currentActivity: string | undefined;
    let recentAction: string | undefined;
    let error: string | undefined;

    for (let i = bufferLines.length - 1; i >= 0; i--) {
      const line = bufferLines[i].trim();
      if (!taskTitle && /^(objective|task|prompt):\s*(.+)/i.test(line)) {
        taskTitle = line;
      }
      if (!currentActivity && /(thinking\.\.\.|running tool|executing bash|editing file|reading file)/i.test(line)) {
        currentActivity = line;
      }
      if (!recentAction && /(✓|tool result|viewed file|updated|created file)/i.test(line)) {
        recentAction = line;
      }
      if (!error && /(error|failed|rejected|exit code [1-9])/i.test(line)) {
        error = line;
      }
    }

    return {
      detected: true,
      cli: 'claude',
      cliName: 'Claude Code',
      state: error ? 'error' : (waitingForInput ? 'waiting_for_input' : 'running'),
      taskTitle: taskTitle || 'Claude Code Session',
      currentActivity: currentActivity || (waitingForInput ? 'Waiting for prompt' : 'Active turn execution'),
      recentAction,
      error,
      waitingForInput,
    };
  }
}
