import type { LayoutPreset } from './notchState';
import type { Pane } from '@/lib/workspace';
import type { TermStatus } from '@/lib/status';
import type { UnifiedTerminal } from '@/types';
import type { SessionContext } from '@/jarvis/types';

export type WorkbenchTier = 'ASKING' | 'ERROR' | 'RUNNING' | 'IDLE';

export const TIER_PRIORITY: Record<WorkbenchTier, number> = {
  ASKING: 0,
  ERROR: 1,
  RUNNING: 2,
  IDLE: 3,
};

export const PRESET_MAX_PANES: Record<LayoutPreset, number> = {
  '1up': 1,
  '2up': 2,
  '1plus2': 3,
  '2x2': 4,
};

export const PRESET_LABELS: Record<LayoutPreset, string> = {
  '1up': '1-Up Zen',
  '2up': '2-Up Diff',
  '1plus2': '1+2 Main & Stack',
  '2x2': '2×2 Quad',
};

export interface WorkbenchAgentItem {
  pane: Pane & { tty: string };
  slotIndex: number;
  entry?: UnifiedTerminal;
  status: TermStatus;
  tier: WorkbenchTier;
  cli: string;
  cliName: string;
  logoCli: string;
  displayName: string;
  model?: string;
  elapsedStr: string;
  lastTaskDurationStr?: string;
  tailLine: string;
  isBlocker: boolean;
  blockerReason?: string;
  cwd?: string;
}

export interface AgentTelemetry {
  runtime: string;
  workspaceBranch: string;
  elapsed: string;
  presetLabel: string;
}

const ERROR_TASK_STATUSES = new Set([
  'failed',
  'error',
  'blocked',
  'cancelled',
  'canceled',
]);

const COMPLETED_TASK_STATUSES = new Set([
  'done',
  'completed',
  'success',
  'succeeded',
  'finished',
]);

const DONE_TASK_STATUSES = new Set([
  ...COMPLETED_TASK_STATUSES,
  'idle',
  'waiting',
]);

const ACTIVE_WORK_RE =
  /(?:thought for\s+\d+|thinking\.\.\.|\*\s+(?:update|explore|read|edit|bash|write)\b|running tool\b|executing bash\b|generating\b|analyzing\b|searching\b|compiling\b|building\b|testing\b|fetching\b|downloading\b|installing\b|press esc to interrupt)/i;

function stripAnsiSimple(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, '');
}

function previewLinesFromEntry(entry?: UnifiedTerminal): string[] {
  if (!entry) return [];
  const raw = [entry.live_output || '', entry.opencode_status?.last_text || '']
    .filter(Boolean)
    .join('\n');
  if (!raw.trim()) return [];
  return raw
    .split('\n')
    .map((line) => stripAnsiSimple(line).trim())
    .filter(Boolean);
}

function isPreviewQuestion(lines: string[]): boolean {
  if (lines.length === 0) return false;
  const tail = lines.slice(-15);
  const tailText = tail.join('\n');
  const lastLine = tail[tail.length - 1] || '';

  if (/([>❯*]\s*)?\d+[.)]\s+.+\n.*([>❯*]\s*)?\d+[.)]\s+/i.test(tailText)) {
    return true;
  }
  if (
    /(?:\([yY]\/[nN]\)|\[[yY]\/[nN]\]|\[[yY]\s*\/\s*[nN]\]|\(yes\/no\))\s*$/i.test(lastLine) ||
    /(?:\([yY]\/[nN]\)|\[[yY]\/[nN]\]|\[[yY]\s*\/\s*[nN]\]|\(yes\/no\))\s*$/i.test(tailText)
  ) {
    return true;
  }
  if (
    /\b(?:allow tool execution|permission request|permission required|do you want to proceed|authorize tool|allow this action|allow bash command|do you want to continue|apply this change\?|requesting permission)\b/i.test(
      tailText,
    )
  ) {
    return true;
  }
  if (/\?\s*$/.test(lastLine) && !/shortcuts|hints|\? for|tips|help|keyboard/i.test(lastLine)) {
    return true;
  }
  return false;
}

export function deriveWorkbenchTier(
  status: TermStatus,
  entry?: UnifiedTerminal,
  lines: string[] = [],
): WorkbenchTier {
  const ctStatus = (entry?.current_task?.status ?? '').toLowerCase().trim();
  const rustStatus = (entry?.rust_status ?? '').toLowerCase().trim();

  // Dead / errored processes and failed tasks always map to ERROR (when entry exists or task failed)
  if (rustStatus === 'exited' || rustStatus === 'killed') {
    return 'ERROR';
  }
  if (ERROR_TASK_STATUSES.has(ctStatus)) {
    return 'ERROR';
  }
  if ((status === 'closed' || status === 'stopped') && Boolean(entry)) {
    return 'ERROR';
  }

  // Transient !entry invariant: newly spawned panes awaiting sidecar/native entry never flash as ERROR
  if ((status === 'closed' || status === 'stopped') && !entry) {
    return 'IDLE';
  }

  if (status === 'asking') {
    return 'ASKING';
  }

  // Completed tasks / sessions must settle as IDLE before inspecting stale preview output
  if (status === 'over' || COMPLETED_TASK_STATUSES.has(ctStatus)) {
    return 'IDLE';
  }

  // Empty-buffer / preview fallback when xterm lines are unavailable
  if (lines.length === 0 && entry) {
    if (ctStatus === 'asking') {
      return 'ASKING';
    }
    const previewLines = previewLinesFromEntry(entry);
    if (isPreviewQuestion(previewLines)) {
      return 'ASKING';
    }
    if (entry.opencode_status?.state === 'working') {
      return 'RUNNING';
    }
    if (ctStatus.length > 0 && !DONE_TASK_STATUSES.has(ctStatus)) {
      return 'RUNNING';
    }
    if (previewLines.length > 0 && ACTIVE_WORK_RE.test(previewLines.slice(-15).join('\n'))) {
      return 'RUNNING';
    }
  }

  if (status === 'running') {
    return 'RUNNING';
  }

  return 'IDLE';
}

export function isBlockerTier(tier: WorkbenchTier): boolean {
  return tier === 'ASKING' || tier === 'ERROR';
}

export function sortWorkbenchAgents<T extends { tier: WorkbenchTier; slotIndex: number }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => {
    const tierDiff = TIER_PRIORITY[a.tier] - TIER_PRIORITY[b.tier];
    if (tierDiff !== 0) return tierDiff;
    return a.slotIndex - b.slotIndex;
  });
}

export function selectStageAgents<T extends { pane: Pane }>(
  ordered: readonly T[],
  focusedId: string | null | undefined,
  maxPanes: number,
  isZoomed: boolean,
): T[] {
  const filled = ordered.filter((item) => Boolean(item.pane.tty));
  if (filled.length === 0) return [];

  const focused = focusedId
    ? filled.find((item) => item.pane.id === focusedId || item.pane.tty === focusedId)
    : undefined;

  if (isZoomed) {
    return focused ? [focused] : [filled[0]];
  }

  const cap = Math.max(1, Math.min(4, Math.trunc(maxPanes) || 1));
  const initialSlice = filled.slice(0, cap);
  if (focused && !initialSlice.some((item) => item.pane.id === focused.pane.id)) {
    return [focused, ...filled.filter((item) => item.pane.id !== focused.pane.id)].slice(0, cap);
  }
  return initialSlice;
}

export function findNextBlocker<T extends { pane: Pane; tier: WorkbenchTier }>(
  ordered: readonly T[],
  currentFocusedId?: string | null,
): T | null {
  const blockers = ordered.filter((item) => isBlockerTier(item.tier));
  if (blockers.length === 0) return null;

  if (!currentFocusedId) return blockers[0];
  const currentIdx = blockers.findIndex(
    (item) => item.pane.id === currentFocusedId || item.pane.tty === currentFocusedId,
  );
  if (currentIdx === -1) return blockers[0];
  return blockers[(currentIdx + 1) % blockers.length];
}

export function extractTailLine(lines: string[], entry?: UnifiedTerminal): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const clean = stripAnsiSimple(lines[i] || '').trim();
    if (clean) return clean;
  }
  const preview = previewLinesFromEntry(entry);
  if (preview.length > 0) {
    return preview[preview.length - 1];
  }
  const summary = (entry?.session_summary || '').trim();
  if (summary) return summary;
  return '';
}

function pathBasename(path?: string): string {
  if (!path) return '';
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] || path;
}

export function extractTelemetry(opts: {
  cli?: string;
  cliName?: string;
  entry?: UnifiedTerminal;
  context?: SessionContext;
  elapsedStr?: string;
  lastTaskDurationStr?: string;
  layoutPreset: LayoutPreset;
}): AgentTelemetry {
  const runtime =
    opts.cliName ||
    opts.context?.cliName ||
    opts.entry?.cli ||
    opts.cli ||
    'Shell';

  const rawCwd = opts.context?.cwd || opts.entry?.cwd || '';
  const dirName = pathBasename(rawCwd);
  const winName = (opts.entry?.window_name || '').trim();
  const workspaceBranch =
    dirName && winName && winName !== dirName
      ? `${dirName} · ${winName}`
      : dirName || winName || '—';

  const elapsed = opts.elapsedStr || opts.lastTaskDurationStr || '—';

  return {
    runtime,
    workspaceBranch,
    elapsed,
    presetLabel: PRESET_LABELS[opts.layoutPreset] ?? PRESET_LABELS['1plus2'],
  };
}

export function presetMaxPanes(preset: LayoutPreset): number {
  return PRESET_MAX_PANES[preset] ?? 3;
}

export function presetLabel(preset: LayoutPreset): string {
  return PRESET_LABELS[preset] ?? PRESET_LABELS['1plus2'];
}
