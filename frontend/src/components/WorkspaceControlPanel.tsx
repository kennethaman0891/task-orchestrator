import { useMemo, useState, useRef, useEffect } from 'react';
import type { Workspace } from '../workspace';
import type { UnifiedTerminal } from '../types';
import { isClosed, formatTokens, cleanModel, termName } from '../lib/format';
import { FolderIcon } from '../lib/treeIcons';
import { TerminalManager } from '../terminal/TerminalManager';

export type ViewMode = 'focus' | 'split' | 'grid';

/** Live task/lifecycle status of a terminal pane. */
export type TermStatus = 'empty' | 'closed' | 'running' | 'stopped' | 'over' | 'asking';

/**
 * Derive the RIGHT-SIDE status for a terminal by asking the CLI what it is
 * ACTUALLY doing — not by guessing from shell activity:
 *
 *  1. The sidecar reads opencode's own session DB every ~1s and reports
 *     `opencode_status`:
 *       - 'working'   → the agent's turn is in flight (parts still streaming)
 *                       ⇒ RUNNING (or ASKING when it has paused in its TUI on
 *                       a visible permission/confirm question)
 *       - 'waiting'   → turn finished, CLI sits at the prompt; if the last
 *                       assistant text ends in '?' (and is recent) it is
 *                       ASKING with that question, otherwise STOPPED
 *       - 'off'       → no live opencode session; fall back to other signals
 *  2. App-tracked tasks (current_task) take precedence for OVER/STOPPED, and
 *     keep showing RUNNING while in flight even if opencode sits momentarily
 *     quiet between output bursts.
 *  3. `claude_running` (Claude Code): same contract via TUI + quiet + a
 *     visible question in the buffer (Claude stores sessions in its own
 *     JSONL, so the opencode DB does not apply).
 *  4. Quiet-TUI question detection: when a CLI pauses inside its full-screen
 *     TUI (permission prompts like "Allow access…?", "Do you want to
 *     proceed?") it stops writing output but leaves the question ON SCREEN.
 *     quiet gap (3–20s) + active context (task in flight / agent mid-turn /
 *     Claude running) + a question-shaped buffer ⇒ ASKING.
 *  5. Rear-guard fallbacks: recent terminal output ⇒ RUNNING; a full-screen
 *     TUI at rest with no task ⇒ STOPPED; otherwise live shell ⇒ STOPPED.
 */
function deriveTaskStatus(
  tty: string | null,
  entry: UnifiedTerminal | undefined,
  closed: boolean,
): TermStatus {
  if (!tty) return 'empty';
  if (closed) return 'closed';
  if (!entry) return 'stopped';

  const st = (entry.current_task?.status ?? '').toLowerCase();
  const paused = !!(entry as any).paused;
  const claude = !!entry.claude_running;
  const oc = entry.opencode_status;
  const ocState = oc?.state ?? 'off';
  const ocText = (oc?.last_text ?? '').trim();
  const ocRecent =
    oc != null && oc.last_update_ms > 0 && Date.now() - oc.last_update_ms < 3 * 60_000;
  const ocQuestion = ocState === 'waiting' && ocRecent && /\?\s*$/.test(ocText);

  const tui = TerminalManager.isTui(tty);
  const lastOut = TerminalManager.outputAt(tty);
  const hasRenderer = lastOut !== 0;
  const now = Date.now();
  // Output flowing within 6s ⇒ actively working.
  const recentOutput = hasRenderer && now - lastOut < 6000;
  // A quiet gap 3–20s after output = the CLI paused to ask/await input.
  const quietShort = hasRenderer && now - lastOut > 3000 && now - lastOut < 20000;
  // Question-shaped content currently on screen (permission/confirm prompts).
  const recentLines = hasRenderer ? TerminalManager.lastLines(tty, 3).join(' ') : '';
  const bufferAsks =
    /[?]\s*$/.test(recentLines) ||
    /\b(allow|access|permission|permit|proceed|continue|confirm|yes\/no|reject|deny|approve|authori[sz]e)\b/i.test(recentLines);
  const taskInFlight = st.length > 0;
  // Quiet full-screen TUI + active context + visible question ⇒ asking.
  const askedQuietly =
    tui && quietShort && bufferAsks && (taskInFlight || ocState === 'working' || claude);
  // Broader: CLI is paused in ANY mode (TUI or regular) with a question
  // visible in the buffer — covers non-TUI permission prompts that
  // `askedQuietly` misses because it requires TUI mode.
  const pausedAsking =
    quietShort && bufferAsks && (taskInFlight || ocState === 'working' || ocState === 'waiting' || claude);

  // Task reached a terminal state → OVER / STOPPED (outranks everything: a
  // completed task may have just printed its final lines).
  if (
    st === 'done' ||
    st === 'completed' ||
    st === 'success' ||
    st === 'succeeded' ||
    st === 'finished'
  ) {
    return 'over';
  }
  if (
    st === 'cancelled' ||
    st === 'canceled' ||
    st === 'blocked' ||
    st === 'failed' ||
    st === 'error' ||
    st === 'stopped' ||
    paused
  ) {
    return 'stopped';
  }

  // App-tracked task in flight → RUNNING, or ASKING when the CLI paused on a
  // question. Never flickers to STOPPED between output bursts.
  if (taskInFlight) {
    return askedQuietly || pausedAsking || ocQuestion ? 'asking' : 'running';
  }

  // No app task. Ask opencode what it is doing right now.
  if (ocState === 'working') {
    return askedQuietly || pausedAsking ? 'asking' : 'running';
  }
  if (ocState === 'waiting') {
    // The DB says the turn FINISHED and the CLI is at its prompt.
    // That is ASKING when the buffer shows a question, or STOPPED
    // otherwise. Use ocQuestion (DB text ends in ?) OR
    // pausedAsking/bufferAsks (renderer shows a question in the buffer)
    // so non-TUI permission prompts are caught too.
    if (ocQuestion || pausedAsking || bufferAsks) return 'asking';
    return 'stopped';
  }

  // Claude Code (no opencode DB): working = output flowing; a quiet TUI with
  // a permission/question prompt on screen = asking.
  if (claude) {
    if (recentOutput) return 'running';
    if (askedQuietly || pausedAsking) return 'asking';
    return 'stopped';
  }

  // opencode IS running on this tty but its own session reports 'off'
  // (DB first-tick / re-scan latency). Never fall through to renderer
  // recency here: the opencode TUI redraws its screen periodically, which
  // would resurrect a FINISHED terminal back to RUNNING. For an agent CLI,
  // status comes ONLY from the per-tty signals above — else it is stopped.
  if (entry.opencode_running) return 'stopped';

  // No live CLI signal → renderer + TUI rear guard.
  if (recentOutput) return 'running';
  if (tui) return now - lastOut > 8000 ? 'stopped' : 'running';

  return 'stopped';
}

/** Short label + CSS class suffix for a derived status. */
export function statusLabel(s: TermStatus): { text: string; cls: string } {
  switch (s) {
    case 'running':
      return { text: 'RUNNING', cls: 'running' };
    case 'asking':
      return { text: 'ASKING', cls: 'asking' };
    case 'stopped':
      return { text: 'STOPPED', cls: 'stopped' };
    case 'over':
      return { text: 'OVER', cls: 'over' };
    case 'closed':
      return { text: 'EXITED', cls: 'closed' };
    default:
      return { text: 'EMPTY', cls: 'empty' };
  }
}

interface Props {
  workspaces: Workspace[];
  activeId: string;
  terminals: Record<string, UnifiedTerminal>;
  focusedTerminal: string | null;
  viewMode: ViewMode;
  onSelectTerminal: (sessionId: string) => void;
  onSetViewMode: (mode: ViewMode) => void;
  onNewTerminal: () => void;
  /** Chooser actions for "+ New Terminal": attach an existing session, or
   *  open a fresh one. When absent the button falls back to instant-open. */
  attachableSessions?: { id: string; label: string }[];
  onAttachTerminal?: (sessionId: string) => void;
  onRenameTerminal: (sessionId: string, name: string) => void;
  /** Switch the active workspace (wires up the workspace dropdown). */
  onSelectWorkspace?: (id: string) => void;
  /** Token usage summary from the sidecar. */
  tokenUsage?: { totals: { used: number; available: number; left: number } } | null;
  /** Quick-launch N terminals with a given command into a project path. */
  onQuickLaunch?: (path: string, cmd: string, count: number) => void;
  /** Default project path pre-filled in the quick-launch form. */
  defaultProjectPath?: string;
}

/**
 * Right-side workspace control panel (~35-40% width).
 *
 * Sections:
 *   1. Workspace selector dropdown
 *   2. View mode toggle (Focus / Split / Grid)
 *   3. Terminal list (compact rows, NOT cards)
 *   4. Selected terminal details
 *   5. Task summary
 *   6. Token usage summary
 */
export function WorkspaceControlPanel({
  workspaces,
  activeId,
  terminals,
  focusedTerminal,
  viewMode,
  onSelectTerminal,
  onSetViewMode,
  onNewTerminal,
  onRenameTerminal,
  attachableSessions,
  onAttachTerminal,
  onSelectWorkspace,
  tokenUsage,
  onQuickLaunch,
  defaultProjectPath,
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const editRef = useRef<HTMLInputElement>(null);
  // Guard to prevent onKeyDown Enter + onBlur from double-firing
  // onRenameTerminal (Enter closes the input → triggers onBlur).
  const submittedRef = useRef(false);

  // Poll the live renderer signals (TUI state, output activity) every 2s so the
  // terminal rows' Running/Asking/Stopped/Over badges stay current.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 500);
    return () => window.clearInterval(id);
  }, []);
  // Optimistic local renames — applied immediately, overridden when sidecar broadcasts
  const [renamedMap, setRenamedMap] = useState<Record<string, string>>({});

  useEffect(() => {
    if (editingId && editRef.current) editRef.current.focus();
  }, [editingId]);
  const activeWs = workspaces.find((w) => w.id === activeId) || workspaces[0];

  // `terminals` (unifiedTerminals) is keyed by OS tty, but a WorkspacePane's
  // `tty` field actually holds the Rust session id in Tauri. Index by session_id
  // so we can resolve a pane to its entry in native mode too — without this the
  // rows showed no name/agent/model and renames never appeared.
  const bySessionId = useMemo(() => {
    const m: Record<string, UnifiedTerminal> = {};
    for (const u of Object.values(terminals)) {
      if (u.session_id) m[u.session_id] = u;
    }
    return m;
  }, [terminals]);

  // Resolve terminals for the active workspace
  const resolvedTerminals = useMemo(() => {
    if (!activeWs) return [];
    return activeWs.panes.map((pane, i) => {
      const tty = pane.tty;
      const entry = tty ? terminals[tty] || bySessionId[tty] : undefined;
      const closed = entry ? isClosed(entry) : false;
      const hasTask =
        entry?.current_task &&
        !['done', 'cancelled', 'blocked'].includes(entry.current_task.status);
      const agent = entry?.agent || '';
      const model = entry?.model || '';
      const shortModel = model ? cleanModel(model) : '';
      // Live lifecycle + task state → the right-side status badge.
      const status = deriveTaskStatus(tty, entry, closed);

      return {
        num: i + 1,
        paneId: pane.id,
        sessionId: tty,
        label: renamedMap[tty || ''] || termName(entry) || tty || `Terminal ${i + 1}`,
        agent,
        model: shortModel,
        status,
        hasTask,
        entry,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWs, terminals, bySessionId, renamedMap, tick]);

  const selectedTerminal = focusedTerminal
    ? resolvedTerminals.find((t) => t.sessionId === focusedTerminal)
    : resolvedTerminals.find((t) => t.status === 'running') ||
      resolvedTerminals.find((t) => t.status === 'asking') ||
      resolvedTerminals[0];

  const liveCount = resolvedTerminals.filter(
    (t) => t.status !== 'empty' && t.status !== 'closed',
  ).length;

  // Task stats — counts in-flight and completed work the user can see in
  // this window. Two pools, no double counting:
  //   1. The active workspace's panes — each pane resolves to its unified
  //      terminal exactly like the dashboard rows do (pane.tty is the Rust
  //      session id; bySessionId maps it back to the tty-keyed entry).
  //      The old code compared pane ids against tty keys directly and
  //      ALWAYS matched nothing ⇒ the summary was permanently 0.
  //   2. Standalone live work: terminals actively running a task (task-center
  //      `current_task` OR an opencode TUI turn in flight) that are NOT bound
  //      to any workspace pane — e.g. the agent running in an open terminal
  //      tab. These are the sessions users are actually watching, and they
  //      belong to no pane list, so they must be counted separately.
  const taskStats = useMemo(() => {
    let completed = 0;
    let inProgress = 0;
    let failed = 0;
    const ws = workspaces.find((w) => w.id === activeId);
    const paneIds: string[] = (ws?.panes || [])
      .map((p) => p.tty)
      .filter((x): x is string => !!x);
    // Every pane-bound session id across ALL workspaces (used to detect
    // standalone terminals below — never count them twice).
    const allPaneIds = new Set<string>();
    for (const w of workspaces) {
      for (const p of w.panes || []) {
        if (p.tty) allPaneIds.add(p.tty);
      }
    }
    const isWorking = (t: UnifiedTerminal) => {
      const ct = t.current_task;
      if (ct && (ct.status === 'running' || ct.status === 'pending')) return true;
      // Session driven directly in the terminal (no task-center task): its
      // TUI turn is in flight ⇒ in-progress, same signal as the RUNNING badge.
      return t.opencode_status?.state === 'working';
    };
    for (const pid of paneIds) {
      const t = terminals[pid] || bySessionId[pid];
      if (!t) continue;
      if (t.history) {
        for (const h of t.history) {
          if (h.status === 'done') completed++;
          else if (h.status === 'blocked') failed++;
        }
      }
      if (isWorking(t)) inProgress++;
    }
    for (const t of Object.values(terminals)) {
      const paneId = t.session_id || '';
      if (paneId && allPaneIds.has(paneId)) continue; // pane-bound — counted above
      if (t.history) {
        for (const h of t.history) {
          if (h.status === 'done') completed++;
          else if (h.status === 'blocked') failed++;
        }
      }
      if (isWorking(t)) inProgress++;
    }
    return { completed, inProgress, failed };
  }, [terminals, activeId, workspaces, bySessionId]);

  return (
    <div className="wcp">
      {/* ── Workspace selector ── */}
      <div className="wcp-section">
        <div className="wcp-section-title">Workspace</div>
        <div className="wcp-ws-row">
          <select
            className="wcp-ws-select"
            value={activeId}
            onChange={(e) => onSelectWorkspace?.(e.target.value)}
            title="Active workspace"
          >
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <span className="wcp-ws-dot" style={{ background: activeWs?.color || '#666' }} />
        </div>
        {activeWs?.projectPath && (
          <div className="wcp-ws-path" title={activeWs.projectPath}>
            <FolderIcon open={false} />
            <span
              style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              {activeWs.projectPath}
            </span>
          </div>
        )}
      </div>

      {/* ── View mode toggle ── */}
      <div className="wcp-section">
        <div className="wcp-section-title">View Mode</div>
        <div className="wcp-viewmodes" role="radiogroup" aria-label="Terminal layout mode">
          {(['focus', 'split', 'grid'] as ViewMode[]).map((mode) => (
            <button
              key={mode}
              role="radio"
              aria-checked={viewMode === mode}
              className={`wcp-viewmode ${viewMode === mode ? 'active' : ''}`}
              onClick={() => onSetViewMode(mode)}
              title={`${
                mode === 'focus'
                  ? 'One terminal fills the left panel'
                  : mode === 'split'
                    ? '2-4 terminals in resizable panes'
                    : '5-16 terminals displayed compactly'
              }`}
            >
              {mode === 'focus' ? '⊞' : mode === 'split' ? '⊟' : '▦'}{' '}
              {mode.charAt(0).toUpperCase() + mode.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* ── Terminal list ── */}
      <div className="wcp-section wcp-terminals-section">
        <div className="wcp-section-title">
          <span>Terminals</span>
          <span className="wcp-section-count">
            {liveCount} / {resolvedTerminals.length}
          </span>
        </div>
        <div className="wcp-terminal-list">
          {resolvedTerminals.map((t) => {
            const isFocused = t.sessionId === focusedTerminal;
            const isEditing = editingId === t.sessionId;
            return (
              <div
                key={t.paneId}
                className={`wcp-terminal-row ${isFocused ? 'focused' : ''} ${t.status}`}
              >
                <span className="wcp-terminal-num">{String(t.num).padStart(2, '0')}</span>
                <span className={`wcp-terminal-dot ${t.status}`} />
                {isEditing ? (
                  <input
                    ref={editRef}
                    className="wcp-terminal-rename-input"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && editName.trim() && t.sessionId) {
                        // Guard: set submittedRef so onBlur skips the duplicate call
                        // (Enter closes the input → fires onBlur).
                        submittedRef.current = true;
                        onRenameTerminal(t.sessionId, editName.trim());
                        setRenamedMap((prev) => ({ ...prev, [t.sessionId!]: editName.trim() }));
                        setEditingId(null);
                      }
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                    onBlur={() => {
                      // Skip if Enter already handled the rename (Enter → close
                      // input → onBlur fires immediately after).
                      if (submittedRef.current) {
                        submittedRef.current = false;
                        setEditingId(null);
                        return;
                      }
                      if (editName.trim() && t.sessionId) {
                        onRenameTerminal(t.sessionId, editName.trim());
                        setRenamedMap((prev) => ({ ...prev, [t.sessionId!]: editName.trim() }));
                      }
                      setEditingId(null);
                    }}
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <span
                    className="wcp-terminal-info"
                    onClick={() => t.sessionId && onSelectTerminal(t.sessionId)}
                    style={{ cursor: t.sessionId ? 'pointer' : 'default', flex: 1, minWidth: 0 }}
                  >
                    <span className="wcp-terminal-name">{t.label}</span>
                    {t.agent && <span className="wcp-terminal-agent">{t.agent}</span>}
                  </span>
                )}
                {t.model && <span className="wcp-terminal-model">{t.model}</span>}
                {['running', 'asking', 'stopped', 'over', 'closed'].includes(t.status) && (
                  <span
                    className={`wcp-terminal-status ${statusLabel(t.status).cls}`}
                    title={
                      t.status === 'asking'
                        ? 'CLI is waiting for your input (question prompt)'
                        : t.status === 'running'
                          ? 'Agent task in progress'
                          : t.status === 'stopped'
                            ? 'Terminal running — no task in flight'
                            : t.status === 'over'
                              ? 'Task completed'
                              : 'Process exited'
                    }
                  >
                    {statusLabel(t.status).text}
                  </span>
                )}
                {t.sessionId && !isEditing && (
                  <button
                    className="wcp-terminal-rename-btn"
                    title="Rename terminal"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingId(t.sessionId);
                      setEditName(t.label);
                    }}
                  >
                    <svg
                      width="11"
                      height="11"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                    </svg>
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {/* + New Terminal opens a CHOOSER (attach existing / open new) instead
            of spawning instantly — matches the empty-pane pattern in grid view. */}
        <NewTerminalChooser
          attachableSessions={attachableSessions}
          onAttach={onAttachTerminal}
          onOpenNew={onNewTerminal}
          onQuickLaunch={onQuickLaunch}
          defaultProjectPath={defaultProjectPath}
        />
      </div>

      {/* ── Selected terminal details ── */}
      {selectedTerminal?.sessionId && selectedTerminal.entry && (
        <div className="wcp-section">
          <div className="wcp-section-title">Terminal Details</div>
          <div className="wcp-details">
            <div className="wcp-detail-row">
              <span className="wcp-detail-label">Terminal</span>
              <span className="wcp-detail-value mono">{selectedTerminal.sessionId}</span>
            </div>
            <div className="wcp-detail-row">
              <span className="wcp-detail-label">Status</span>
              <span className={`wcp-detail-value ${statusLabel(selectedTerminal.status).cls}`}>
                {selectedTerminal.status === 'running'
                  ? '● Running — task in progress'
                  : selectedTerminal.status === 'asking'
                    ? '● Asking — CLI waiting for input'
                    : selectedTerminal.status === 'stopped'
                      ? '○ Stopped — no task in flight'
                      : selectedTerminal.status === 'over'
                        ? '✓ Over — task completed'
                        : selectedTerminal.status === 'closed'
                          ? '✕ Exited — process closed'
                          : '○ Empty'}
              </span>
            </div>
            {selectedTerminal.status === 'asking' && (
              <div className="wcp-detail-row">
                <span className="wcp-detail-label">Question</span>
                <span className="wcp-detail-value question">
                  {(() => {
                    // Exact question from the sidecar (opencode DB) when it
                    // reads as a question; otherwise the on-screen buffer
                    // (permission/confirm prompts render in the TUI).
                    const lines = TerminalManager.lastLines(selectedTerminal.sessionId!, 4);
                    const buffer = lines.join(' ');
                    const ocText = (
                      selectedTerminal.entry?.opencode_status?.last_text ?? ''
                    ).trim();
                    const raw = /[?]\s*$/.test(buffer)
                      ? buffer
                      : ocText.endsWith('?')
                        ? ocText
                        : buffer;
                    return raw && raw.trim()
                      ? raw.trim().slice(0, 300)
                      : 'CLI is waiting for your input…';
                  })()}
                </span>
              </div>
            )}
            {selectedTerminal.agent && (
              <div className="wcp-detail-row">
                <span className="wcp-detail-label">Agent</span>
                <span className="wcp-detail-value">{selectedTerminal.agent}</span>
              </div>
            )}
            {selectedTerminal.entry.cwd && (
              <div className="wcp-detail-row">
                <span className="wcp-detail-label">Directory</span>
                <span className="wcp-detail-value mono" title={selectedTerminal.entry.cwd}>
                  {selectedTerminal.entry.cwd}
                </span>
              </div>
            )}
            {selectedTerminal.entry.current_task &&
              !['done', 'cancelled', 'blocked'].includes(
                selectedTerminal.entry.current_task.status,
              ) && (
                <div className="wcp-detail-row">
                  <span className="wcp-detail-label">Current Task</span>
                  <span className="wcp-detail-value task">
                    {selectedTerminal.entry.current_task.description}
                  </span>
                </div>
              )}
          </div>
        </div>
      )}

      {/* ── Task summary ── */}
      <div className="wcp-section">
        <div className="wcp-section-title">Task Summary</div>
        <div className="wcp-task-stats">
          <div className="wcp-task-stat">
            <span className="wcp-task-stat-num">{taskStats.inProgress}</span>
            <span className="wcp-task-stat-label">In Progress</span>
          </div>
          <div className="wcp-task-stat">
            <span className="wcp-task-stat-num done">{taskStats.completed}</span>
            <span className="wcp-task-stat-label">Completed</span>
          </div>
          {taskStats.failed > 0 && (
            <div className="wcp-task-stat">
              <span className="wcp-task-stat-num failed">{taskStats.failed}</span>
              <span className="wcp-task-stat-label">Failed</span>
            </div>
          )}
        </div>
      </div>

      {/* ── Token usage ── */}
      {tokenUsage && (
        <div className="wcp-section wcp-token-card">
          {/* Header with model badge */}
          <div className="wcp-token-header">
            <span className="wcp-token-title">Token Usage</span>
            {(() => {
              // Try to find model from terminal tokens — cleaned: opencode rows
              // can store '{"id":"...","providerID":...}' which must never leak.
              const entry = Object.values(terminals).find((u) => u.tokens?.cost != null);
              const model = cleanModel(entry?.tokens?.model || '');
              return model ? <span className="wcp-token-model">{model}</span> : null;
            })()}
          </div>

          {/* Progress bar with % alongside (outside the bar so it can't be clipped) */}
          <div className="wcp-token-progress">
            <div className="wcp-token-bar-track">
              <div
                className="wcp-token-bar-fill"
                style={{
                  width: `${
                    tokenUsage.totals.available > 0
                      ? Math.min(100, (tokenUsage.totals.used / tokenUsage.totals.available) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <span className="wcp-token-pct">
              {tokenUsage.totals.available > 0
                ? `${Math.min(100, Math.round((tokenUsage.totals.used / tokenUsage.totals.available) * 100))}%`
                : '—'}
            </span>
            <div className="wcp-token-main">
              <span>
                {formatTokens(tokenUsage.totals.used)} / {formatTokens(tokenUsage.totals.available)}
              </span>
            </div>
          </div>

          {/* Detail rows */}
          <div className="wcp-token-details">
            <div className="wcp-token-row">
              <span className="wcp-token-label">Used</span>
              <span className="wcp-token-value">{formatTokens(tokenUsage.totals.used)}</span>
            </div>
            <div className="wcp-token-row">
              <span className="wcp-token-label">Available</span>
              <span className="wcp-token-value">{formatTokens(tokenUsage.totals.available)}</span>
            </div>
            <div className="wcp-token-row">
              <span className="wcp-token-label">Left</span>
              <span className="wcp-token-value">{formatTokens(tokenUsage.totals.left)}</span>
            </div>
            {(() => {
              // Cost estimate from terminal tokens if available
              const entry = Object.values(terminals).find((u) => u.tokens?.cost != null);
              const cost = entry?.tokens?.cost;
              if (cost != null && cost > 0) {
                return (
                  <div className="wcp-token-row wcp-token-cost">
                    <span className="wcp-token-label">Est. cost</span>
                    <span className="wcp-token-value">${cost.toFixed(4)}</span>
                  </div>
                );
              }
              return null;
            })()}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * "+ New Terminal" chooser — clicking the button reveals the same options the
 * empty-pane cells offer: attach an existing session, or open a brand-new
 * terminal. Nothing spawns until the user picks an action.
 */
function NewTerminalChooser({
  attachableSessions,
  onAttach,
  onOpenNew,
  onQuickLaunch,
  defaultProjectPath,
}: {
  attachableSessions?: { id: string; label: string }[];
  onAttach?: (sessionId: string) => void;
  onOpenNew: () => void;
  onQuickLaunch?: (path: string, cmd: string, count: number) => void;
  defaultProjectPath?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [showQuickLaunch, setShowQuickLaunch] = useState(false);
  const [qlPath, setQlPath] = useState(defaultProjectPath || '');
  const [qlCmd, setQlCmd] = useState('opencode');
  const [qlCount, setQlCount] = useState(4);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div className="wcp-newterm" ref={wrapRef} style={{ position: 'relative' }}>
      <button className="wcp-new-terminal" onClick={() => setOpen((v) => !v)}>
        + New Terminal
      </button>
      {open && (
        <div className="wcp-newterm-menu" role="menu">
          {showQuickLaunch ? (
            /* ── Quick Launch form ── */
            <div className="wcp-ql">
              <div className="wcp-ql-title">⚡ Quick Launch</div>
              <input
                className="wcp-ql-input"
                placeholder="/path/to/project"
                value={qlPath}
                onChange={(e) => setQlPath(e.target.value)}
                autoFocus
              />
              <input
                className="wcp-ql-input"
                placeholder="Command (e.g. opencode, claude)"
                value={qlCmd}
                onChange={(e) => setQlCmd(e.target.value)}
              />
              <div className="wcp-ql-row">
                <label className="wcp-ql-label">Terminals:</label>
                <input
                  className="wcp-ql-num"
                  type="number"
                  min={1}
                  max={16}
                  value={qlCount}
                  onChange={(e) => setQlCount(parseInt(e.target.value) || 4)}
                />
              </div>
              <div className="wcp-ql-actions">
                <button
                  className="btn primary small"
                  onClick={() => {
                    if (onQuickLaunch && qlPath.trim()) {
                      onQuickLaunch(qlPath.trim(), qlCmd.trim(), qlCount);
                      setOpen(false);
                      setShowQuickLaunch(false);
                    }
                  }}
                  disabled={!qlPath.trim()}
                >
                  ⚡ Launch
                </button>
                <button
                  className="btn small"
                  onClick={() => setShowQuickLaunch(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            /* ── Default menu ── */
            <>
              <select
                className="wcp-newterm-select"
                value=""
                onChange={(e) => {
                  if (e.target.value && onAttach) {
                    onAttach(e.target.value);
                    setOpen(false);
                  }
                }}
              >
                <option value="">Open / attach terminal…</option>
                {(attachableSessions ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    🔗 {s.label}
                  </option>
                ))}
              </select>
              <button
                className="wcp-newterm-action"
                role="menuitem"
                onClick={() => {
                  onOpenNew();
                  setOpen(false);
                }}
              >
                + Open new terminal
              </button>
              {onQuickLaunch && (
                <button
                  className="wcp-newterm-action ql-toggle"
                  role="menuitem"
                  onClick={() => setShowQuickLaunch(true)}
                >
                  ⚡ Quick Launch…
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
