// status.ts — Derive terminal task status from multiple signals.
// Ported from src-legacy/components/WorkspaceControlPanel.tsx

import type { UnifiedTerminal } from '@/types';
import { TerminalManager } from '@/terminal/TerminalManager';

export type TermStatus = 'empty' | 'closed' | 'running' | 'stopped' | 'over' | 'asking';

/** Minimal UnifiedTerminal for entries not yet in the map (all optional fields
 *  defaulted) — avoids repeating giant literal objects at call sites. */
export function minTerminal(tty: string): UnifiedTerminal {
  return {
    tty,
    agent: '', cli: '', cwd: '', is_live: false,
    tokens: { tokens_input: 0, tokens_output: 0, cost: 0, model: '' },
    session_name: tty, window_name: '', pane_title: tty,
    session_context: '', session_summary: '',
    pending_cli: false, live_output: '', suggested_task: '',
    current_task: null, next_task: null, queue: [], history: [],
    session_id: tty,
  };
}

/**
 * Derive the RIGHT-SIDE status for a terminal by asking the CLI what it is
 * ACTUALLY doing — not by guessing from shell activity.
 *
 * Decision order (from src-legacy WorkspaceControlPanel.tsx:40-145):
 *  1. No tty / no entry → empty
 *  2. closed (isClosed) or entry.cli === 'closed' → closed
 *  3. entry.offline → closed
 *  4. current_task done/completed/success → over
 *  5. App-tracked task in flight → running/asking
 *  6. opencode_status === 'working' → running/asking
 *  7. opencode_status === 'waiting' → asking (question) / stopped
 *  8. Claude: recent output → running; quiet+asking → asking; else stopped
 *  9. opencode_running rear guard → stopped
 * 10. Renderer/TUI rear guard → recentOutput ? running : stopped
 */
export function deriveTaskStatus(
  tty: string | null,
  entry: UnifiedTerminal | undefined,
  closed: boolean,
): TermStatus {
  if (!tty) return 'empty';
  if (closed) return 'closed';
  if (!entry) return 'stopped';

  const st = (entry.current_task?.status ?? '').toLowerCase();
  const paused = false; // placeholder — would need TerminalManager.isPaused for full signal
  const claude = (entry.cli || '').toLowerCase().includes('claude');
  // Sidecar's opencode status — typed loosely since it varies by signal source
  const ocState: string = (entry as any)?.opencode_status?.state ?? 'off';
  const ocQuestion: boolean = Boolean((entry as any)?.opencode_status?.last_text?.toString().trim().endsWith('?'));

  const tui = TerminalManager.isTui(tty);
  const lastOut = TerminalManager.outputAt(tty);
  const hasRenderer = lastOut !== 0;
  const now = Date.now();
  // Output flowing within 6s = actively working
  const recentOutput = hasRenderer && now - lastOut < 6000;
  // Quiet gap 1-300s after output = CLI paused to ask/await input.
  // Lowered start from 2s→1s so ASKING appears sooner; extended end from 60s→300s.
  const quietWindow = hasRenderer && now - lastOut > 1000 && now - lastOut < 300000;
  // Question-shaped content on screen (permission/confirm prompts).
  // Check last 50 lines so prompts that scrolled up are still caught.
  const recentLines = hasRenderer ? TerminalManager.lastLines(tty, 50).join(' ') : '';
  const bufferAsks =
    /[?]\s*$/.test(recentLines) ||
    /\b(allow|access|permission|permit|proceed|continue|confirm|yes\/no|reject|deny|approve|authori[sz]e)\b/i.test(recentLines);
  const taskInFlight = st.length > 0;
  // Quiet full-screen TUI + active context + visible question = asking
  const askedQuietly = tui && quietWindow && bufferAsks && taskInFlight;
  // Broader: CLI paused with a question visible — covers non-TUI prompts too
  const pausedAsking = quietWindow && bufferAsks && (taskInFlight || ocState === 'working' || ocState === 'waiting' || claude);

  // Task reached terminal state
  if (['done', 'completed', 'success', 'succeeded', 'finished'].includes(st)) {
    return 'over';
  }
  if (['cancelled', 'canceled', 'blocked', 'failed', 'error', 'stopped'].includes(st) || paused) {
    return 'stopped';
  }

  // App-tracked task in flight
  if (taskInFlight) {
    return askedQuietly || pausedAsking || ocQuestion ? 'asking' : 'running';
  }

  // No app task. opencode signals
  if (ocState === 'working') {
    return askedQuietly || pausedAsking ? 'asking' : 'running';
  }
  if (ocState === 'waiting') {
    if (ocQuestion || pausedAsking || bufferAsks) return 'asking';
    return 'stopped';
  }

  // Claude Code
  if (claude) {
    if (recentOutput) return 'running';
    if (askedQuietly || pausedAsking || bufferAsks) return 'asking';
    return 'stopped';
  }

  // opencode running but session reports off
  if (entry.opencode_running) return 'stopped';

  // Renderer + TUI rear guard
  if (recentOutput) return 'running';
  if (tui) return now - lastOut > 60000 ? 'stopped' : 'running';
  // Non-TUI with question in buffer still counts as asking even after quiet window
  if (bufferAsks && hasRenderer) return 'asking';

  return 'stopped';
}

/** Short label + color for a derived status. */
export function statusLabel(s: TermStatus): { text: string; color: string } {
  switch (s) {
    case 'running':  return { text: 'RUNNING', color: '#22c55e' };
    case 'asking':   return { text: 'ASKING',  color: '#a855f7' };
    case 'stopped':  return { text: 'STOPPED', color: '#ef4444' };
    case 'over':     return { text: 'OVER',    color: '#3b82f6' };
    case 'closed':   return { text: 'EXITED',  color: '#ef4444' };
    default:         return { text: 'EMPTY',   color: '#374151' };
  }
}
