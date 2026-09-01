import { useCallback, useEffect, useRef, useState } from 'react';
import { TerminalAnchor } from './TerminalHost';
import { TerminalInput } from '../terminal/TerminalInput';
import { TerminalManager } from '../terminal/TerminalManager';
import { isTauri } from '../terminal/channels';
import { cleanModel, isClosed } from '../lib/format';
import type { UnifiedTerminal } from '../types';

interface Props {
  /** Session id of the terminal to display (the "focused" terminal). */
  sessionId: string | null;
  /** Every workspace pane session id to keep MOUNTED (persistent panes across
   *  all workspaces). Only the focused one is visible; the rest are hidden via
   *  CSS so their xterm instances (and scrollback) survive tab switches. */
  sessionIds: string[];
  /** All unified terminals for metadata lookups. */
  terminals: Record<string, UnifiedTerminal>;
  /** Restart a terminal. */
  onRestart?: (sessionId: string) => void;
  /** Kill a terminal. */
  onKill?: (sessionId: string) => void;
  /** Create a new terminal. */
  onNewTerminal?: () => void;
  /** Whether this workspace is currently visible (drives xterm visibility/focus). */
  visible: boolean;
  /** Number of pending new lines while user is scrolled up. */
  pendingLines: number;
  /** Callback when user scrolls to bottom (clears pending indicator). */
  onScrollToBottom?: () => void;
  /** Drop files into the focused terminal (called with session id + paths). */
  onDrop?: (sessionId: string, paths: string[]) => void;
  /** Toast notification callback. */
  onToast?: (msg: string, error?: boolean) => void;
}

/**
 * The primary terminal viewport — occupies the LEFT side of the workspace.
 *
 * Structure:
 *   ┌──────────────────────────────────┐
 *   │ TERMINAL HEADER (fixed, ~36px)   │
 *   ├──────────────────────────────────┤
 *   │                                  │
 *   │  SCROLLABLE TERMINAL OUTPUT      │
 *   │  (xterm.js, full height)         │
 *   │                                  │
 *   │  No max-height.                  │
 *   │  No card wrapper.                │
 *   │  No content clipping.            │
 *   │                                  │
 *   ├──────────────────────────────────┤
 *   │ COMMAND INPUT (fixed, ~32px)     │
 *   └──────────────────────────────────┘
 *
 * The terminal output area uses `flex: 1; min-height: 0` to consume ALL
 * remaining vertical space.  xterm.js handles its own scrolling natively.
 */
export function TerminalWorkspace({
  sessionId,
  sessionIds,
  terminals,
  onRestart,
  onKill,
  onNewTerminal,
  visible,
  pendingLines,
  onScrollToBottom,
  onDrop,
  onToast,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // `sessionId` is the Rust session id (== pane.tty in Tauri). `terminals`
  // (unifiedTerminals) is keyed by OS tty and carries the Rust id on its
  // `session_id` field — so `terminals[sessionId]` MISSES native sessions.
  // Fall back to a session_id match so the header shows agent/model/status
  // and the renamed title in Tauri.
  const entry = sessionId
    ? (terminals[sessionId] || Object.values(terminals).find((u) => u.session_id === sessionId))
    : undefined;
  const agent = entry?.agent || '';
  const model = entry?.model || (entry as any)?.applied_model || '';
  const shortModel = model ? cleanModel(model) : '';
  const cwd = entry?.cwd || '';
  const title = entry?.session_name || sessionId || '';
  const isRunning = entry && !isClosed(entry);
  const statusText = isRunning ? 'Running' : entry ? 'Exited' : 'No terminal';
  const statusClass = isRunning ? 'running' : entry ? 'exited' : 'empty';

  // Context menu close on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handler);
    return () => window.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  // Auto-focus the terminal when it becomes the focused terminal
  useEffect(() => {
    if (!sessionId || !visible) return;
    const handle = TerminalManager.get(sessionId);
    if (handle?.term) {
      try { handle.term.focus(); } catch { /* disposed */ }
    }
  }, [sessionId, visible]);

  const handleRestart = useCallback(() => {
    if (sessionId) {
      onRestart?.(sessionId);
      setMenuOpen(false);
    }
  }, [sessionId, onRestart]);

  const handleKill = useCallback(() => {
    if (!sessionId) return;
    const confirmed = window.confirm(
      `Kill terminal "${title || sessionId}"?\n\nThis destroys the running session and any in-progress agent work in it. This cannot be undone.`,
    );
    if (confirmed) {
      onKill?.(sessionId);
    }
    setMenuOpen(false);
  }, [sessionId, title, onKill]);

  const handleClear = useCallback(() => {
    if (!sessionId) return;
    const handle = TerminalManager.get(sessionId);
    if (handle?.term) {
      try { handle.term.clear(); } catch { /* noop */ }
    }
    setMenuOpen(false);
  }, [sessionId]);

  const handleCopy = useCallback(() => {
    if (!sessionId) return;
    const handle = TerminalManager.get(sessionId);
    if (handle?.term) {
      const sel = handle.term.getSelection();
      if (sel) navigator.clipboard.writeText(sel).catch(() => {});
    }
    setMenuOpen(false);
  }, [sessionId]);

  const handlePaste = useCallback(() => {
    if (!sessionId) return;
    navigator.clipboard.readText().then((text) => {
      if (text) TerminalManager.write(sessionId, text);
    }).catch(() => {});
    setMenuOpen(false);
  }, [sessionId]);

  // ── Persistent slot anchors ───────────────────────────────────────────
  // This view no longer renders xterm instances directly — TerminalHost (App
  // level, always mounted) owns ONE <TerminalPane> per session and physically
  // moves each session's slot div into the anchor rendered below. All anchors
  // stay mounted here across focus changes, so switching the focused terminal
  // is a pure CSS show/hide: no xterm is disposed, no scrollback is lost.
  // Anchors keep today's offscreen-parking semantics: the ACTIVE anchor is
  // displayed in place, the rest are parked OFFSCREEN at full size (never
  // display:none) — collapsing xterm's host to 0×0 invalidates its render
  // dimensions and the row cache never recovers.
  const mountedIds = Array.from(
    new Set([...sessionIds, ...(sessionId ? [sessionId] : [])]),
  );

  // ── Drop zone: catch file drops from the sidebar ────────────────────────
  // The sidebar's FileBrowser sets text/plain data on dragstart. When the
  // user drops onto this workspace, we read the path and route it to the
  // focused terminal via onDrop. Without this, drops from the sidebar miss
  // the terminal pane's native handlers because xterm's canvas intercepts
  // the event before it reaches the .term-pane host.
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!sessionId || !onDrop) return;
    const dt = e.dataTransfer;
    // 1) OS file drag
    const files = Array.from(dt.files);
    const filePaths = files.map((f: any) => f.path || f.name).filter(Boolean);
    if (filePaths.length > 0) {
      onDrop(sessionId, filePaths);
      onToast?.(`Dropped ${filePaths.length} file(s)`);
      return;
    }
    // 2) Sidebar drag: file path in text data
    const textPath = dt.getData('text/plain') || dt.getData('application/x-tto-file');
    if (textPath) {
      onDrop(sessionId, [textPath]);
      onToast?.(`Dropped file into terminal`);
    }
  }, [sessionId, onDrop, onToast]);

  return (
    <div className="terminal-workspace" onDragOver={handleDragOver} onDrop={handleDrop}>
      {/* ── Fixed header ── */}
      <div className="tw-header">
        <span className={`tw-status-dot ${statusClass}`} />
        <span className="tw-title">
          {sessionId ? title : 'No Terminal Selected'}
          {agent && <span className="tw-agent">{agent}</span>}
          {shortModel && <span className="tw-model">{shortModel}</span>}
        </span>
        {sessionId && <span className="tw-status">{statusText}</span>}
        {cwd && <span className="tw-cwd" title={cwd}>📁 {cwd}</span>}

        <div className="tw-header-spacer" />

        {/* Pending lines indicator */}
        {pendingLines > 0 && sessionId && (
          <button
            className="tw-pending-indicator"
            onClick={() => {
              onScrollToBottom?.();
              // Scroll the xterm viewport to bottom
              const handle = TerminalManager.get(sessionId);
              if (handle?.term) {
                try {
                  handle.term.scrollToBottom();
                  handle.term.focus();
                } catch { /* noop */ }
              }
            }}
            title={`${pendingLines} new lines — click to scroll down`}
          >
            ↓ {pendingLines} new
          </button>
        )}

        {/* Context menu */}
        {sessionId && (
          <div className="tw-menu-wrap" ref={menuRef}>
            <button
              className="tw-menu-btn"
              onClick={() => setMenuOpen((o) => !o)}
              title="Terminal menu"
            >
              ⋮
            </button>
            {menuOpen && (
              <div className="tw-menu">
                <button className="tw-menu-item" onClick={handleCopy}>Copy</button>
                <button className="tw-menu-item" onClick={handlePaste}>Paste</button>
                <button className="tw-menu-item" onClick={handleClear}>Clear</button>
                <div className="tw-menu-sep" />
                <button className="tw-menu-item" onClick={handleRestart}>Restart</button>
                <button className="tw-menu-item danger" onClick={handleKill}>Kill</button>
                {onNewTerminal && (
                  <>
                    <div className="tw-menu-sep" />
                    <button className="tw-menu-item" onClick={() => { onNewTerminal(); setMenuOpen(false); }}>
                      New Terminal
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Persistent terminal panes — only the focused one is visible ── */}
      <div className="tw-output">
        {mountedIds.map((sid) => {
          const active = sid === sessionId;
          return (
          <div
            key={sid}
            aria-hidden={!active}
            className="tw-pane-slot"
            style={
              active
                ? { display: 'flex', flexDirection: 'column', flex: '1 1 0%', minHeight: 0 }
                : // Inactive panes are parked OFFSCREEN at full size rather than
                  // display:none. Collapsing the host to 0×0 invalidates xterm's
                  // render dimensions and its row cache never recovers → the pane
                  // comes back blank. Keeping real dimensions also means no
                  // resize fires on show/hide, so the CLI gets no SIGWINCH burst.
                  {
                    display: 'flex',
                    flexDirection: 'column',
                    position: 'absolute',
                    left: '-99999px',
                    top: 0,
                    width: '100%',
                    height: '100%',
                    minHeight: 0,
                    pointerEvents: 'none',
                  }
            }
          >
            <TerminalAnchor sessionId={sid} />
          </div>
          );
        })}

        {/* Empty state overlays when nothing is focused, WITHOUT unmounting the
            hidden panes above (so other workspaces' terminals aren't disposed). */}
        {!sessionId && (
          <div className="tw-empty">
            <img src="/desktop-icon.png" alt="tto" className="tw-empty-logo" />
            <div className="tw-empty-title">Select a terminal</div>
            <div className="tw-empty-sub">
              Choose a terminal from the control panel on the right,
              or create a new one.
            </div>
            {onNewTerminal && (
              <button className="btn primary" onClick={onNewTerminal}>
                + New Terminal
              </button>
            )}
          </div>
        )}
      </div>

      {/* ── Fixed command input ── */}
      {isTauri() && sessionId && (
        <div className="tw-input-bar">
          <TerminalInput sessionId={sessionId} />
        </div>
      )}
    </div>
  );
}
