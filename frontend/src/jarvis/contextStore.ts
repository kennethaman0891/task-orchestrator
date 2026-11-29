// ═══════════════════════════════════════════════════════════════════════════
// JARVIS SESSION CONTEXT STORE (Phase 1 — Continuous Event-Driven Monitor)
// Normalizes and continuously tracks live session context across ALL terminals
// and ALL CLIs via real-time PTY output listeners + settle heartbeats.
// ═══════════════════════════════════════════════════════════════════════════

import type { SessionContext } from './types';
import { detectCLI } from './adapters';
import { eventBus } from './eventBus';
import { TerminalManager } from '@/terminal/TerminalManager';
import { getAutoTerminalName } from '@/terminal/autoTerminalName';
import type { UnifiedTerminal } from '@/types';
import type { Workspace } from '@/lib/workspace';

type ContextListener = (contexts: Record<string, SessionContext>) => void;

const PLACEHOLDER_TASKS = new Set([
  'Unassigned',
  'Antigravity Session',
  'Claude Code Session',
  'Codex Agent Session',
  'Gemini CLI Session',
  'Cursor Agent Session',
  'Qwen Session',
  'Prime Agent Session',
  'Interactive Shell',
  'Interactive Development Session',
  'OpenCode Autonomous Session',
  'Awaiting prompt',
  'Ready for prompt',
  'Ready for command',
  'Executing turn',
]);

/** Adapter filler titles are not a task the user gave. */
export function realTaskTitle(value?: string): string | undefined {
  const text = (value || '').trim();
  if (!text || PLACEHOLDER_TASKS.has(text)) return undefined;
  return text;
}

/** Fields that should wake listeners. Elapsed time is left out on purpose. */
function contextStamp(ctx?: SessionContext): string {
  if (!ctx) return '';
  return [
    ctx.state,
    ctx.currentActivity || '',
    ctx.currentTaskTitle || '',
    ctx.detectedCli || '',
    ctx.terminalName || '',
    ctx.cliName || '',
    ctx.cwd || '',
    (ctx.recentActivity || []).join('\n'),
    (ctx.errors || []).map((e) => e.message).join('\n'),
  ].join('|');
}

class SessionContextStore {
  private contexts: Record<string, SessionContext> = {};
  private listeners: Set<ContextListener> = new Set();
  private pollInterval: number | null = null;
  private prevLineHashes: Record<string, string> = {};
  private lastSyncSignatures = new Map<string, string>();
  private outputUnsubscribers = new Map<string, () => void>();
  private throttleTimers = new Map<string, ReturnType<typeof setTimeout>>();

  // Cached app-level metadata so event-driven output refreshes have full workspace/sidecar context
  private latestTerminals: Record<string, UnifiedTerminal> = {};
  private latestWorkspaces: Workspace[] = [];
  private latestActiveWorkspace?: Workspace;

  constructor() {
    this.attachTerminalManagerHooks();
    this.startPolling();
  }

  /** Resolve canonical session ID so /dev/ttys*, ttys*, and t-1-* never create 3 duplicate contexts */
  resolveCanonicalId(id: string, term?: UnifiedTerminal): string {
    if (!id) return id;
    if (term?.session_id && TerminalManager.has(term.session_id)) {
      return term.session_id;
    }
    const resolved = TerminalManager.resolveSessionId(id);
    if (resolved && resolved !== id) return resolved;
    if (id.startsWith('/dev/')) return id.slice(5);
    return id;
  }

  private attachTerminalManagerHooks(): void {
    if (typeof window === 'undefined') return;
    TerminalManager.onRegister((sessionId) => {
      this.ensureOutputSubscription(sessionId);
      this.scheduleSync(sessionId, 60);
    });
  }

  private ensureOutputSubscription(sessionId: string): void {
    if (this.outputUnsubscribers.has(sessionId)) return;
    const unsub = TerminalManager.onOutput(sessionId, () => {
      // 140ms re-parsed every streaming terminal and re-rendered Jarvis.
      this.scheduleSync(sessionId, 400);
    });
    this.outputUnsubscribers.set(sessionId, unsub);
  }

  private scheduleSync(sessionId: string, delayMs = 140): void {
    if (this.throttleTimers.has(sessionId)) return;
    const timer = setTimeout(() => {
      this.throttleTimers.delete(sessionId);
      const canonical = this.resolveCanonicalId(sessionId);
      const term = this.latestTerminals[canonical] || this.latestTerminals[sessionId];
      const ws =
        this.latestWorkspaces.find((w) => w.panes.some((p) => p.tty === canonical || p.tty === sessionId)) ||
        this.latestActiveWorkspace;
      this.syncTerminal(canonical, term, ws);
    }, delayMs);
    this.throttleTimers.set(sessionId, timer);
  }

  subscribe(listener: ContextListener): () => void {
    this.listeners.add(listener);
    listener(this.contexts);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getAll(): Record<string, SessionContext> {
    return { ...this.contexts };
  }

  get(terminalId: string): SessionContext | undefined {
    const canonical = this.resolveCanonicalId(terminalId);
    return this.contexts[canonical] || this.contexts[terminalId];
  }

  renameTerminal(terminalId: string, name: string): void {
    const canonical = this.resolveCanonicalId(terminalId);
    const ctx = this.contexts[canonical] || this.contexts[terminalId];
    if (ctx) {
      ctx.terminalName = name;
      this.notify();
    }
  }

  /** Record an explicit user or Jarvis action so RECENT and CURRENT ACTIVITY update immediately */
  recordActivity(terminalId: string, recentAction: string, currentActivity?: string): void {
    const canonical = this.resolveCanonicalId(terminalId);
    const ctx = this.contexts[canonical] || this.contexts[terminalId];
    if (!ctx) return;
    const clean = recentAction.trim();
    if (clean) {
      const existingIdx = ctx.recentActivity.indexOf(clean);
      if (existingIdx !== 0) {
        if (existingIdx > 0) ctx.recentActivity.splice(existingIdx, 1);
        ctx.recentActivity.unshift(clean);
        if (ctx.recentActivity.length > 10) ctx.recentActivity.pop();
      }
    }
    if (currentActivity) {
      ctx.currentActivity = currentActivity;
    }
    ctx.lastActivityTimestamp = Date.now();
    this.notify();
  }

  /** Global sync entry point called from App.tsx & DashboardView.tsx with deduplication */
  syncAllFromApp(
    terminals: Record<string, UnifiedTerminal>,
    workspaces: Workspace[],
    activeWorkspace?: Workspace,
  ): void {
    this.latestTerminals = terminals;
    this.latestWorkspaces = workspaces;
    this.latestActiveWorkspace = activeWorkspace;

    const seenCanonical = new Set<string>();
    let anyChanged = false;

    // 1. Sync all workspace panes first (preserves exact pane labels & workspace associations)
    for (const ws of workspaces) {
      for (const p of ws.panes) {
        if (!p.tty) continue;
        const canonical = this.resolveCanonicalId(p.tty, terminals[p.tty]);
        if (seenCanonical.has(canonical)) continue;
        seenCanonical.add(canonical);
        this.ensureOutputSubscription(canonical);
        const termEntry = terminals[canonical] || terminals[p.tty];
        const liveOut = termEntry?.live_output || '';
        const liveSig = liveOut ? `${liveOut.length}:${liveOut.slice(-48)}` : '';
        const sig = `${TerminalManager.outputAt(canonical)}|${liveSig}|${termEntry?.opencode_status?.state || ''}|${termEntry?.cli || ''}|${termEntry?.current_task?.status || ''}|${termEntry?.cwd || ws.projectPath || ''}|${ws.id}|${ws.name || ''}|${p.label || ''}`;
        if (this.contexts[canonical] && this.lastSyncSignatures.get(canonical) === sig) {
          continue;
        }
        this.lastSyncSignatures.set(canonical, sig);
        this.syncTerminal(canonical, termEntry, ws, true);
        anyChanged = true;
      }
    }

    // 2. Sync remaining system/sidecar terminals without creating /dev/ttys* or slave-tty duplicates
    for (const [rawKey, term] of Object.entries(terminals)) {
      if (rawKey.startsWith('/dev/')) continue;
      const canonical = this.resolveCanonicalId(rawKey, term);
      if (seenCanonical.has(canonical)) {
        // Remove stale alias entries if any were previously inserted
        if (rawKey !== canonical && this.contexts[rawKey]) {
          delete this.contexts[rawKey];
          this.lastSyncSignatures.delete(rawKey);
          anyChanged = true;
        }
        continue;
      }
      seenCanonical.add(canonical);
      if (TerminalManager.has(canonical)) {
        this.ensureOutputSubscription(canonical);
      }
      const ws =
        workspaces.find((w) => w.panes.some((p) => p.tty === canonical || p.tty === rawKey)) ||
        activeWorkspace;
      const liveOut = term?.live_output || '';
      const liveSig = liveOut ? `${liveOut.length}:${liveOut.slice(-48)}` : '';
      const sig = `${TerminalManager.outputAt(canonical)}|${liveSig}|${term?.opencode_status?.state || ''}|${term?.cli || ''}|${term?.current_task?.status || ''}|${term?.cwd || ws?.projectPath || ''}|${ws?.id || ''}|${ws?.name || ''}|`;
      if (this.contexts[canonical] && this.lastSyncSignatures.get(canonical) === sig) {
        continue;
      }
      this.lastSyncSignatures.set(canonical, sig);
      this.syncTerminal(canonical, term, ws, true);
      anyChanged = true;
    }

    // 3. Prune stale cached signatures for sessions no longer present
    if (seenCanonical.size > 0) {
      for (const cachedKey of Array.from(this.lastSyncSignatures.keys())) {
        if (!seenCanonical.has(cachedKey)) {
          this.lastSyncSignatures.delete(cachedKey);
        }
      }
    }

    if (anyChanged) {
      this.notify();
    }
  }

  /** Extract live screen lines from xterm pool OR fallback to sidecar tmux live_output */
  getScreenLines(sessionId: string, count = 60, term?: UnifiedTerminal): string[] {
    const xtermLines = TerminalManager.lastLines(sessionId, count);
    if (xtermLines.length > 0) return xtermLines;
    const liveOut = term?.live_output || this.latestTerminals[sessionId]?.live_output || '';
    if (liveOut.trim()) {
      return liveOut
        .split('\n')
        .map((l) => l.trimEnd())
        .filter((l) => l.trim().length > 0)
        .slice(-count);
    }
    return [];
  }

  /** Update or create a normalized context from live terminal & workspace data */
  syncTerminal(
    rawSessionId: string,
    term?: UnifiedTerminal,
    activeWorkspace?: Workspace,
    suppressNotify = false,
  ): SessionContext {
    const sessionId = this.resolveCanonicalId(rawSessionId, term);
    const effectiveTerm = term || this.latestTerminals[sessionId] || this.latestTerminals[rawSessionId];
    const existing = this.contexts[sessionId];
    const now = Date.now();

    // 1. Extract buffer lines (60 lines so banners & recent tool calls don't vanish)
    const lines = this.getScreenLines(sessionId, 60, effectiveTerm);
    const lastOutputAt = TerminalManager.outputAt(sessionId);
    const lineHash = `${lines.slice(-25).join('|')}::${effectiveTerm?.opencode_status?.state || ''}::${effectiveTerm?.cli || ''}`;
    const hasNewOutput = this.prevLineHashes[sessionId] !== lineHash;
    this.prevLineHashes[sessionId] = lineHash;

    // 2. Run universal CLI detection + screen analyzer (detectCLI already runs analyzeUniversalTerminalState)
    const parsed = detectCLI(lines, effectiveTerm?.cli, effectiveTerm?.agent, existing, {
      lastOutputAt,
      isTui: TerminalManager.isTui(sessionId),
      opencodeState: effectiveTerm?.opencode_status?.state,
      sidecarTaskStatus: effectiveTerm?.current_task?.status,
    });

    // 3. Emit events when state or activity changes
    if (existing && existing.detectedCli !== parsed.cli && parsed.cli !== 'unknown') {
      eventBus.emit(
        'cli_detected',
        sessionId,
        `Detected ${parsed.cliName}`,
        `CLI changed to ${parsed.cliName} on session ${sessionId}`,
        { cli: parsed.cli },
      );
    }

    if (parsed.error && (!existing || existing.errors[0]?.message !== parsed.error)) {
      eventBus.emit(
        'error_detected',
        sessionId,
        'Terminal error detected',
        parsed.error,
        { error: parsed.error },
      );
    }

    if (parsed.waitingForInput && (!existing || existing.state !== 'waiting_for_input')) {
      eventBus.emit(
        'waiting_for_input',
        sessionId,
        'Waiting for input',
        `Process is waiting for input on session ${sessionId}`,
      );
    }

    // 4. Assemble recent activity list from universal milestones + adapter actions
    const recentActivity = existing ? [...existing.recentActivity] : [];
    const candidateActions = [...(parsed.recentActions || [])];
    if (parsed.recentAction && !candidateActions.includes(parsed.recentAction)) {
      candidateActions.unshift(parsed.recentAction);
    }
    // Insert oldest-to-newest so newest ends up at index 0
    for (let i = candidateActions.length - 1; i >= 0; i--) {
      const act = candidateActions[i];
      if (act && !recentActivity.includes(act)) {
        recentActivity.unshift(act);
      }
    }
    if (recentActivity.length > 10) {
      recentActivity.length = 10;
    }

    // 5. Build recent errors list
    const errors = existing ? [...existing.errors] : [];
    if (parsed.error && (!errors.length || errors[0].message !== parsed.error)) {
      errors.unshift({ timestamp: now, message: parsed.error });
      if (errors.length > 5) errors.pop();
    } else if (!parsed.error && parsed.state === 'running' && errors.length > 0 && now - errors[0].timestamp > 15_000) {
      // Clear stale error banner once new work has been running cleanly
      errors.length = 0;
    }

    const createdAt = TerminalManager.createdAt(sessionId);
    const startTs =
      existing?.sessionStartTimestamp ||
      (effectiveTerm?.registered_at ? effectiveTerm.registered_at * 1000 : createdAt || now);
    const lastActivity =
      lastOutputAt > 0
        ? lastOutputAt
        : hasNewOutput
          ? now
          : existing?.lastActivityTimestamp || now;

    const ownerWs =
      activeWorkspace?.panes?.some((p) => p.tty === sessionId || p.tty === rawSessionId)
        ? activeWorkspace
        : this.latestWorkspaces.find((w) => w.panes.some((p) => p.tty === sessionId || p.tty === rawSessionId)) ||
          activeWorkspace;
    const pane = ownerWs?.panes?.find((p) => p.tty === sessionId || p.tty === rawSessionId);
    const autoName = getAutoTerminalName(
      sessionId,
      this.getScreenLines(sessionId, 120, effectiveTerm),
      parsed.cli,
      lastActivity,
    );
    const cleanSessionName = (effectiveTerm?.session_name || '').replace(/^tto\s*[·•-]\s*/i, '').trim();
    const resolvedTerminalName =
      pane?.label ||
      autoName ||
      existing?.terminalName ||
      cleanSessionName ||
      parsed.cliName ||
      sessionId;

    const parsedTitle = realTaskTitle(parsed.taskTitle);
    const previousTitle = realTaskTitle(existing?.currentTaskTitle);

    const updated: SessionContext = {
      terminalId: sessionId,
      workspaceId: ownerWs?.id || existing?.workspaceId || 'default',
      workspaceName: ownerWs?.name || existing?.workspaceName || 'System',
      terminalName: resolvedTerminalName,
      cwd: effectiveTerm?.cwd || ownerWs?.projectPath || existing?.cwd || '',
      processInfo: {
        tty: effectiveTerm?.tty || sessionId,
        shell: effectiveTerm?.agent,
      },
      detectedCli: parsed.cli,
      cliName: parsed.cliName,
      sessionStartTimestamp: startTs,
      lastActivityTimestamp: lastActivity,
      elapsedMs: Math.max(0, now - startTs),
      state: parsed.state || (hasNewOutput ? 'running' : 'idle'),
      currentTaskTitle: parsedTitle || previousTitle || effectiveTerm?.current_task?.description,
      currentActivity: parsed.currentActivity || (hasNewOutput ? 'Producing output' : 'Ready'),
      recentCommands: existing?.recentCommands || [],
      recentActivity,
      relevantFiles: existing?.relevantFiles || [],
      errors,
    };

    const prevStamp = contextStamp(existing);
    const nextStamp = contextStamp(updated);
    this.contexts[sessionId] = updated;
    if (!suppressNotify && prevStamp !== nextStamp) {
      this.notify();
    }
    return updated;
  }

  private notify(): void {
    for (const l of this.listeners) {
      try {
        l(this.contexts);
      } catch (e) {
        console.error('[SessionContextStore] notify error:', e);
      }
    }
  }

  private startPolling(): void {
    if (typeof window === 'undefined') return;
    this.pollInterval = window.setInterval(() => {
      const now = Date.now();
      let changed = false;

      // Ensure any newly registered TerminalManager handles are hooked
      for (const h of TerminalManager.all()) {
        this.ensureOutputSubscription(h.sessionId);
      }

      for (const id of Object.keys(this.contexts)) {
        const ctx = this.contexts[id];
        if (!ctx) continue;
        // Elapsed time is read by views that already tick. Notifying here
        // re-rendered the dashboard on every poll even when nothing changed.
        ctx.elapsedMs = Math.max(0, now - ctx.sessionStartTimestamp);

        // Settle check: if a terminal was running or had recent output within the last 5s,
        // re-sync its buffer so transitions from 'running' -> 'waiting_for_input' / 'idle'
        // or newly settled CLI questions are detected promptly even after output stops!
        const outAt = TerminalManager.outputAt(id);
        const outAgo = outAt > 0 ? now - outAt : Number.POSITIVE_INFINITY;
        if (ctx.state === 'running' || (outAgo >= 450 && outAgo <= 4500)) {
          const before = contextStamp(ctx);
          const term = this.latestTerminals[id];
          const ws = this.latestWorkspaces.find((w) => w.id === ctx.workspaceId) || this.latestActiveWorkspace;
          this.syncTerminal(id, term, ws, true);
          if (contextStamp(this.contexts[id]) !== before) changed = true;
        }
      }

      if (changed) this.notify();
    }, 850);
  }

  stopPolling(): void {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }
}

export const sessionContextStore = new SessionContextStore();
