// TerminalManager — owns persistent per-session xterm instances (the "pool").
// Views render TerminalAnchor that reposition the host div. Input, resize,
// attach, scrollback-replay, and synchronized-output filters all live here.
// `tauri.attach()` is the ONLY source of terminal streaming.

import type { Terminal } from '@xterm/xterm';
import { WriteQueue } from './writeQueue';
import { SynchronizedOutputFilter } from './synchronizedOutputFilter';

interface Handle {
  sessionId: string;
  term: Terminal;
  host: HTMLDivElement;
  queue: WriteQueue;
  attached: boolean;
  fit: () => void;
  onExit?: () => void;
  /** Unix ms of the most recent terminal output delivered to xterm. */
  lastOutputAt: number;
  /** Whether the session is currently in an alternate-screen TUI. */
  tuiActive: boolean;
  /** Fires on TUI transitions — used for auto-expand layout. */
  onTuiChange?: (active: boolean) => void;
}

// Cached Tauri IPC references (imported once, reused for every write/resize/etc.)
let _invoke: ((cmd: string, args?: Record<string, unknown>) => Promise<any>) | null = null;
let _Channel: (new (...args: any[]) => any) | null = null;

/** Park style — the host is hidden off-screen until an anchor claims it. */
const POOL_HOST_STYLE =
  'position:absolute;left:-99999px;top:0;width:800px;height:600px;';

async function ensureTauri() {
  if (_invoke) return;
  const mod = await import('@tauri-apps/api/core');
  _invoke = mod.invoke;
  _Channel = mod.Channel;
  console.log('[TerminalManager] Tauri IPC initialized');
}

function cachedInvoke(cmd: string, args?: Record<string, unknown>): Promise<any> {
  if (!_invoke) throw new Error('Tauri not initialized');
  return _invoke(cmd, args);
}

export const TerminalManager = {
  handles: new Map<string, Handle>(),
  registered: [] as string[],
  // Pool container: TerminalPool publishes its hidden div here so park() can
  // re-parent hosts back into it (the previous park() only restyled the host
  // but left it orphaned in a removed DOM subtree → isConnected=false → blank).
  _poolRoot: null as HTMLElement | null,
  setPoolRoot(el: HTMLElement): void { TerminalManager._poolRoot = el; },

  has(id: string): boolean { return TerminalManager.handles.has(id); },

  register(opts: {
    sessionId: string; term: Terminal; host: HTMLDivElement;
    deliver?: (data: Uint8Array) => void; fit?: () => void; onExit?: () => void;
  }): Handle {
    const existing = TerminalManager.handles.get(opts.sessionId);
    if (existing) {
      existing.host.remove();
      existing.term.dispose();
    }

    const syncFilter = new SynchronizedOutputFilter();
    const deliverFn = opts.deliver || ((data: Uint8Array) => {
      opts.term.write(data);
    });

    const handle: Handle = {
      sessionId: opts.sessionId,
      term: opts.term,
      host: opts.host,
      queue: new WriteQueue({
        deliver: (data: Uint8Array, done: () => void) => {
          deliverFn(syncFilter.filter(data));
          done();
        },
      }),
      attached: false,
      fit: opts.fit || (() => {}),
      onExit: opts.onExit,
      lastOutputAt: 0,
      tuiActive: false,
      onTuiChange: undefined,
    };
    TerminalManager.handles.set(opts.sessionId, handle);
    if (!TerminalManager.registered.includes(opts.sessionId)) {
      TerminalManager.registered.push(opts.sessionId);
      TerminalManager._notify(opts.sessionId);
    }
    console.log(`[TerminalManager] Registered session ${opts.sessionId}`);
    return handle;
  },

  unregister(id: string): void {
    const h = TerminalManager.handles.get(id);
    if (h) { h.host.remove(); h.term.dispose(); }
    TerminalManager.handles.delete(id);
    TerminalManager.registered = TerminalManager.registered.filter((r) => r !== id);
    // Detach from Rust PTY so the output channel is released and output
    // stops accumulating in the bounded queue.
    ensureTauri()
      .then(() => cachedInvoke('terminal_detach', { id }))
      .catch(() => {});
  },

  /**
   * Attach to the Rust PTY output stream. This is the critical connection:
   * Rust PTY output → Tauri Channel → WriteQueue → xterm.write().
   */
  async attachToPty(id: string, onExit?: () => void): Promise<void> {
    const h = TerminalManager.handles.get(id);
    if (!h || h.attached) {
      console.log(`[TerminalManager] attachToPty skip: id=${id} handle=${!!h} attached=${h?.attached}`);
      return;
    }
    h.attached = true;
    h.onExit = onExit;

    console.log(`[TerminalManager] attachToPty start: id=${id}`);

    await ensureTauri();
    if (!_Channel) {
      console.error('[TerminalManager] _Channel is null after ensureTauri');
      h.attached = false;
      return;
    }

    // Output channel: PTY bytes → WriteQueue → xterm
    const outputChannel = new _Channel();
    let chunkCount = 0;
    outputChannel.onmessage = (data: number[]) => {
      chunkCount++;
      if (chunkCount <= 3) {
        console.log(`[TerminalManager] Channel output chunk #${chunkCount} for ${id}: ${data.length} bytes`);
      }
      h.lastOutputAt = Date.now();
      h.queue.push(new Uint8Array(data));
    };

    // Exit channel: PTY exited → cleanup
    const exitChannel = new _Channel();
    exitChannel.onmessage = () => {
      console.log(`[TerminalManager] Channel exit for ${id}`);
      h.attached = false;
      h.onExit?.();
    };

    try {
      await cachedInvoke('terminal_attach', {
        id,
        // Tauri v2 maps Rust `on_output` / `on_exit` to camelCase JS keys.
        // Sending snake_case here silently drops the channels and every
        // attach fails with "missing required key onOutput" => blank terminal.
        onOutput: outputChannel,
        onExit: exitChannel,
      });
      console.log(`[TerminalManager] terminal_attach SUCCESS for ${id}`);
    } catch (err) {
      console.error(`[TerminalManager] terminal_attach FAILED for ${id}:`, err);
      h.attached = false;
      return;
    }

    // Replay scrollback so the terminal shows full history
    try {
      const scrollback = await cachedInvoke('terminal_get_scrollback', { id }) as unknown as number[];
      console.log(`[TerminalManager] Scrollback for ${id}: ${Array.isArray(scrollback) ? scrollback.length : 'N/A'} bytes`);
      if (Array.isArray(scrollback) && scrollback.length > 0) {
        h.queue.push(new Uint8Array(scrollback));
      }
    } catch (err) {
      console.warn(`[TerminalManager] Scrollback failed for ${id}:`, err);
    }
  },

  /** Legacy attach (kept for API compat) */
  attach(id: string, _onOutput: (chunk: number[]) => void, onExit: () => void): void {
    const h = TerminalManager.handles.get(id);
    if (!h || h.attached) return;
    h.attached = true;
    h.onExit = onExit;
  },

  get(id: string): Handle | undefined {
    return TerminalManager.handles.get(id);
  },

  all(): Handle[] {
    return Array.from(TerminalManager.handles.values());
  },

  async write(id: string, data: string): Promise<void> {
    const h = TerminalManager.handles.get(id);
    if (!h) return;
    await ensureTauri();
    const bytes = Array.from(new TextEncoder().encode(data));
    try {
      await cachedInvoke('terminal_write', { id, data: bytes });
    } catch {}
  },

  async resize(id: string, cols: number, rows: number): Promise<void> {
    await ensureTauri();
    try {
      await cachedInvoke('terminal_resize', { id, cols, rows });
    } catch {}
  },

  async setVisible(id: string, visible: boolean): Promise<void> {
    await ensureTauri();
    try {
      await cachedInvoke('terminal_set_visible', { id, visible });
    } catch {}
  },

  async setFocus(id: string, focused: boolean): Promise<void> {
    await ensureTauri();
    try {
      await cachedInvoke('terminal_set_focus', { id, focused });
    } catch {}
  },

  /**
   * Fit a terminal to the CURRENT size of its host element, but ONLY when the
   * host is actually visible (not parked in the hidden pool). Sizes are
   * re-measured, so it's safe to call on ResizeObserver events, window resizes,
   * and TUI transitions. When the host is parked, this is a no-op — a stale
   * anchor can never resize a terminal that a different anchor owns.
   */
  fitNow(id: string): boolean {
    const h = TerminalManager.handles.get(id);
    if (!h) return false;
    // Ownership guard: only fit when the host div is a live child of its
    // current container (i.e. visible). The hidden pool host is parked at
    // left:-99999px and must NOT be measured/fitted.
    if (!h.host.isConnected) return false;
    const fitAddon = (h.host as any).__ttoFitAddon as
      | { fit(): void }
      | undefined;
    if (!fitAddon) return false;
    try {
      fitAddon.fit();
      return true;
    } catch {
      // DOM not ready (host hidden/detached) — harmless, try again next event.
      return false;
    }
  },

  /** True when the terminal's host is currently a child of the given anchor. */
  isOwnedBy(id: string, container: HTMLElement): boolean {
    const h = TerminalManager.handles.get(id);
    return !!h && h.host.parentElement === container;
  },

  /** Park a host back into the pool container (orphan-safe).
   *  Previous park() only restyled the host, leaving it orphaned in a
   *  removed DOM subtree → isConnected=false → fitNow bails → blank. */
  park(id: string): void {
    const h = TerminalManager.handles.get(id);
    if (!h) return;
    // Already in the pool — nothing to do.
    if (TerminalManager._poolRoot && h.host.parentElement === TerminalManager._poolRoot) return;
    const root = TerminalManager._poolRoot;
    if (root) {
      root.appendChild(h.host);
    }
    h.host.style.cssText = POOL_HOST_STYLE;
    TerminalManager.setVisible(id, false).catch(() => {});
    TerminalManager.setFocus(id, false).catch(() => {});
  },

  _listeners: new Set<(id: string) => void>(),
  _notify(id: string): void { for (const l of TerminalManager._listeners) l(id); },
  onRegister(fn: (id: string) => void): () => void {
    TerminalManager._listeners.add(fn);
    for (const id of TerminalManager.registered) fn(id);
    return () => { TerminalManager._listeners.delete(fn); };
  },

  // ── Status tracking (ported from src-legacy) ────────────────────────

  /** Mark a session as TUI active/inactive. Fires onTuiChange callback. */
  setTui(id: string, active: boolean): void {
    const h = TerminalManager.handles.get(id);
    if (h) {
      h.tuiActive = active;
      h.onTuiChange?.(active);
    }
    // Notify Rust so the scheduler knows the presentation context
    ensureTauri().then(() => {
      try { cachedInvoke('terminal_set_tui', { id, active }); } catch {}
    }).catch(() => {});
  },

  /** Whether a session is in an alternate-screen TUI (opencode/vim/htop). */
  isTui(id: string): boolean {
    return TerminalManager.handles.get(id)?.tuiActive ?? false;
  },

  /** Unix ms of the last terminal output delivered to xterm (0 = unknown). */
  outputAt(id: string): number {
    return TerminalManager.handles.get(id)?.lastOutputAt ?? 0;
  },

  /** True if the session produced output within the given window. */
  recentlyActive(id: string, windowMs = 4000): boolean {
    const h = TerminalManager.handles.get(id);
    if (!h) return false;
    return Date.now() - h.lastOutputAt < windowMs;
  },

  /** Last N rendered lines of a session's active xterm buffer. */
  lastLines(id: string, n = 3): string[] {
    const h = TerminalManager.handles.get(id);
    if (!h) return [];
    try {
      const buf = h.term.buffer.active;
      const out: string[] = [];
      for (let i = buf.length - 1; i >= Math.max(0, buf.length - n); i--) {
        out.unshift(buf.getLine(i)?.translateToString(true) ?? '');
      }
      return out.filter((l) => l.trim().length > 0);
    } catch {
      return [];
    }
  },
};
