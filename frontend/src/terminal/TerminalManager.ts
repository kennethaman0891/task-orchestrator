// TerminalManager (spec §7, §28, §36).
//
// Owns one persistent renderer handle per terminal session. Creating T5 never
// rebuilds T1–T4: each session has its own xterm instance, its own write queue,
// its own Tauri output channel.
//
// Responsibilities:
// - attach/detach channels per session (Rust keeps the PTY alive either way)
// - forward input/resize/title/tui/focus/visibility to Rust
// - watchdog recovery: recreate the renderer if xterm stalls (PTY untouched)
// - expose per-session diagnostics

import type { Terminal } from '@xterm/xterm';
import { tauri, outputChannel, exitChannel } from './channels';
import { WriteQueue } from './writeQueue';
import { SynchronizedOutputFilter } from './synchronizedOutputFilter';

export interface RendererHandle {
  sessionId: string;
  term: Terminal;
  host: HTMLDivElement;
  queue: WriteQueue;
  attached: boolean;
  focused: boolean;
  visible: boolean;
  onExit: (() => void) | null;
  /** Fires on TUI (alternate-screen) transitions — used for auto-expand layout. */
  onTuiChange: ((active: boolean) => void) | null;
}

class TerminalManagerImpl {
  private renderers = new Map<string, RendererHandle>();

  /**
   * Register a freshly-created xterm instance for a session and open the
   * Tauri output channel. Idempotent: re-registering the same session id
   * replaces the handle (recovery path).
   */
  register(opts: {
    sessionId: string;
    term: Terminal;
    host: HTMLDivElement;
    onExit?: () => void;
    onStall?: (sessionId: string) => void;
    onTuiChange?: (active: boolean) => void;
  }): RendererHandle {
    const prev = this.renderers.get(opts.sessionId);
    if (prev) {
      // Recovery path: dispose the old renderer wiring, keep the session.
      prev.queue.reset();
    }

    const synchronizedOutput = new SynchronizedOutputFilter();
    const queue = new WriteQueue({
      deliver: (data, done) => {
        const filtered = synchronizedOutput.filter(data);
        // The filter can intentionally remove a complete ED2 sequence. xterm
        // would not call its write callback for an empty payload, so settle the
        // queue synchronously in that case.
        if (filtered.byteLength === 0) done();
        else opts.term.write(filtered, done);
      },
      onStall: () => opts.onStall?.(opts.sessionId),
    });

    const handle: RendererHandle = {
      sessionId: opts.sessionId,
      term: opts.term,
      host: opts.host,
      queue,
      attached: false,
      focused: false,
      visible: true,
      onExit: opts.onExit ?? null,
      onTuiChange: opts.onTuiChange ?? null,
    };

    this.renderers.set(opts.sessionId, handle);
    this.attach(handle).catch(() => {});
    return handle;
  }

  /** Open the Tauri channel for a renderer handle (reattach-safe). */
  async attach(handle: RendererHandle): Promise<void> {
    const onOutput = outputChannel((data) => {
      // Output bypasses React entirely: straight into the serialized write queue.
      handle.queue.push(Uint8Array.from(data));
    });
    const onExit = exitChannel(() => {
      handle.onExit?.();
    });

    await tauri.attach(handle.sessionId, onOutput, onExit);
    handle.attached = true;
  }

  /** Detach renderer from the Rust session. PTY keeps running (spec §28). */
  async detach(sessionId: string): Promise<void> {
    const handle = this.renderers.get(sessionId);
    if (!handle) return;
    handle.attached = false;
    try {
      await tauri.detach(sessionId);
    } catch {
      /* session may already be gone */
    }
  }

  unregister(sessionId: string): void {
    const handle = this.renderers.get(sessionId);
    if (!handle) return;
    handle.queue.reset();
    this.renderers.delete(sessionId);
  }

  has(sessionId: string): boolean {
    return this.renderers.has(sessionId);
  }

  get(sessionId: string): RendererHandle | undefined {
    return this.renderers.get(sessionId);
  }

  all(): RendererHandle[] {
    return Array.from(this.renderers.values());
  }

  /** Keyboard input → PTY (bypasses React). */
  write(sessionId: string, data: string): void {
    const enc = new TextEncoder();
    tauri.write(sessionId, enc.encode(data)).catch(() => {});
  }

  /**
   * Fetch the full persistent output history for a session (FIX: full-history
   * replay). Called after (re)creating a renderer so the terminal shows the
   * ENTIRE output instead of only the newest buffered chunks.
   */
  async getScrollback(sessionId: string): Promise<Uint8Array | null> {
    try {
      const raw = await tauri.getScrollback(sessionId);
      return Uint8Array.from(raw);
    } catch {
      return null;
    }
  }

  sendCommand(sessionId: string, command: string): void {
    tauri.sendCommand(sessionId, command).catch(() => {});
  }

  resize(sessionId: string, cols: number, rows: number): void {
    tauri.resize(sessionId, cols, rows).catch(() => {});
  }

  setTitle(sessionId: string, title: string): void {
    tauri.setTitle(sessionId, title).catch(() => {});
  }

  setTui(sessionId: string, active: boolean): void {
    // Notify the renderer owner (App layout) on TUI transitions — used for
    // auto-expanding the pane so the CLI gets a full-workspace canvas.
    const handle = this.renderers.get(sessionId);
    if (handle) handle.onTuiChange?.(active);
    tauri.setTui(sessionId, active).catch(() => {});
  }

  setFocus(sessionId: string, focused: boolean): void {
    const handle = this.renderers.get(sessionId);
    if (handle) handle.focused = focused;
    tauri.setFocus(sessionId, focused).catch(() => {});
  }

  setVisible(sessionId: string, visible: boolean): void {
    const handle = this.renderers.get(sessionId);
    if (handle) handle.visible = visible;
    tauri.setVisible(sessionId, visible).catch(() => {});
  }

  /** Watchdog recovery: recreate the renderer (spec §9/§28). */
  recover(sessionId: string): void {
    const handle = this.renderers.get(sessionId);
    if (!handle) return;
    // Detach from Rust (session keeps running), reset queue state.
    this.detach(sessionId).catch(() => {});
    handle.queue.reset();
    // The owning React component re-registers via register() when it detects
    // the recovery flag; meanwhile the Rust side re-buffers output.
    handle.attached = false;
  }

  async diagnostics(): Promise<unknown[]> {
    try {
      const diags = await tauri.diagnostics();
      return diags.map((d) => ({
        ...d,
        frontend_dropped: this.renderers.get(d.id)?.queue.dropped ?? 0,
        frontend_flushed: this.renderers.get(d.id)?.queue.flushed ?? 0,
      }));
    } catch {
      return [];
    }
  }
}

export const TerminalManager = new TerminalManagerImpl();
