import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { TerminalPane } from '../terminal/TerminalPane';
import { TerminalInput } from '../terminal/TerminalInput';
import { TerminalManager } from '../terminal/TerminalManager';
import { isTauri } from '../terminal/channels';
import { cleanModel, isClosed } from '../lib/format';
import type { UnifiedTerminal } from '../types';

/** Memoized terminal renderer — one terminal changing never re-renders the rest. */
const TerminalPaneMemo = memo(TerminalPane);

interface Props {
  /** Session id of the terminal to display (the "focused" terminal). */
  sessionId: string | null;
  /** Every workspace pane session id to keep MOUNTED (persistent panes across
   *  all workspaces). Only the focused one is visible; the rest are hidden via
   *  CSS so their xterm instances (and scrollback) survive tab switches. */
  sessionIds: string[];
  /** All unified terminals for metadata lookups. */
  terminals: Record<string, UnifiedTerminal>;
  /** Toast callback. */
  onToast?: (msg: string, error?: boolean) => void;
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
  /** Called when terminal output contains a clickable file-path link. */
  onLinkClick?: (filePath: string, lineNumber?: number) => void;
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
  onToast,
  onRestart,
  onKill,
  onNewTerminal,
  visible,
  pendingLines,
  onScrollToBottom,
  onLinkClick,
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

  // ── Persistent multiplexer ────────────────────────────────────────────
  // Render ONE xterm pane for EVERY workspace session (deduped), not just the
  // focused one. Only the focused pane is shown (display:flex); the rest are
  // hidden (display:none) but stay mounted. This mirrors the grid view and is
  // what fixes "panels go blank when I switch tabs": previously this component
  // rendered a single pane keyed to the focused session, so every tab switch
  // changed sessionId/paneId → the old xterm was disposed and a fresh, EMPTY
  // one was created (no scrollback replay) → blank until the next output.
  // Keeping panes mounted means switching focus is just a CSS show/hide.
  const mountedIds = Array.from(
    new Set([...sessionIds, ...(sessionId ? [sessionId] : [])]),
  );

  return (
    <div className="terminal-workspace">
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
            <TerminalPaneMemo
              sessionId={sid}
              paneId={`workspace-${sid}`}
              onToast={onToast}
              onRestart={onRestart}
              onKill={onKill}
              onNewTerminal={onNewTerminal}
              visible={visible && sid === sessionId}
              focused={visible && sid === sessionId}
              onLinkClick={onLinkClick}
            />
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
