// TerminalHistory — "Session history" reader.
//
// WHY IT EXISTS: xterm's alternate-screen buffer has NO scrollback. While a
// full-screen TUI (opencode, vim, htop) is running, everything it scrolled
// past is unreachable — the app only ever shows the live TUI viewport, like a
// 100-page book you can only read the last 5 pages of. TerminalManager keeps
// a per-session raw-output journal (replay base from the Rust persistent
// scrollback + every live chunk). This overlay renders that journal as a
// flattened, searchable transcript of the ENTIRE session, readable anytime.
//
// Flattening: alternate-screen toggles and cursor-move/erase sequences are
// stripped so TUI frames collapse into a continuous log instead of
// overlapping redraws. Colors are stripped too — the transcript is text.

import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { TerminalManager } from './TerminalManager';
import { patchXtermDecrqm } from './xtermPatches';
import { permGuard } from '../lib/permGuard';

const HISTORY_FONT =
  '"SF Mono", Menlo, Monaco, "Fira Code", "Cascadia Mono", Consolas, "Liberation Mono", monospace';

function readHistoryFont(): number {
  try {
    const v = parseInt(localStorage.getItem('terminalFontSize') || '', 10);
    if (!Number.isNaN(v)) return Math.max(8, Math.min(20, v));
  } catch {
    /* ignore */
  }
  return 11;
}

const ESC = String.fromCharCode(27);

/**
 * Collapse a raw PTY stream into a readable running transcript:
 * - drop alternate-screen enter/exit (the TUI screen-swap resets)
 * - drop cursor-home / cursor-move / erase-line / erase-screen / save-restore
 *   cursor sequences so every TUI frame's text runs together as a log
 * (RegExps are built dynamically — lint's no-control-regex forbids raw ESC
 * literals, the PTY control bytes only exist at runtime)
 */
export function flattenTranscript(bytes: Uint8Array): string {
  let s = new TextDecoder().decode(bytes);
  s = s
    .replace(new RegExp(ESC + '\\[\\?1049[hl]', 'g'), '\n')
    .replace(new RegExp(ESC + '\\[\\?47[hl]', 'g'), '\n');
  s = s.replace(new RegExp(ESC + '\\[[0-9;]*[HfABCDGJKsu]', 'g'), '');
  return s;
}

/** Strip remaining ANSI CSI/OSC sequences, leaving plain text. */
function stripAnsi(s: string): string {
  s = s.replace(new RegExp(ESC + '\\[[0-9;?]*[ -/]*[@-~]', 'g'), '');
  s = s.replace(new RegExp(ESC + '\\][^\\x07]*\\x07', 'g'), '');
  return s;
}

interface Props {
  sessionId: string;
  onClose: () => void;
}

export function TerminalHistory({ sessionId, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [byteCount, setByteCount] = useState(0);

  // Escape closes the reader.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const term = new Terminal({
      cursorBlink: false,
      fontFamily: HISTORY_FONT,
      fontSize: readHistoryFont(),
      lineHeight: 1.25,
      // Effectively unbounded — the whole session must be scrollable.
      scrollback: 1_000_000,
      theme: {
        background: '#000000',
        foreground: '#e8e8e8',
        cursor: '#4a9eff',
        selectionBackground: 'rgba(74,158,255,0.3)',
        black: '#000000',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#facc15',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#e8e8e8',
        brightBlack: '#555555',
        brightRed: '#f87171',
        brightGreen: '#4ade80',
        brightYellow: '#facc15',
        brightBlue: '#93c5fd',
        brightMagenta: '#d8b4fe',
        brightCyan: '#67e8f9',
        brightWhite: '#ffffff',
      },
    });
    patchXtermDecrqm(term); // journal bytes may contain DECRQM — never crash the reader
    term.open(host);

    const raw = TerminalManager.getJournal(sessionId);
    setByteCount(raw?.byteLength ?? 0);
    const transcript = stripAnsi(flattenTranscript(raw ?? new Uint8Array()));
    term.write(transcript || '(no session output yet)');
    term.scrollToBottom();

    return () => {
      try {
        term.dispose();
      } catch {
        /* noop */
      }
    };
  }, [sessionId]);

  const copyAll = async () => {
    const cb = permGuard('clipboard');
    if (!cb.ok) return;
    const raw = TerminalManager.getJournal(sessionId);
    if (!raw) return;
    try {
      await navigator.clipboard.writeText(stripAnsi(flattenTranscript(raw)));
    } catch {
      /* clipboard denied */
    }
  };

  return (
    <div className="tto-history">
      <div className="tto-history-bar">
        <span className="tto-history-title">Session history</span>
        <span className="tto-history-meta">
          {byteCount > 0 ? `${(byteCount / 1024).toFixed(0)} KB` : 'empty'} · snapshot
        </span>
        <div className="tto-history-actions">
          <button className="tto-history-btn" onClick={copyAll}>
            Copy all
          </button>
          <button className="tto-history-btn primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <div className="tto-history-body" ref={hostRef} />
      <div className="tto-history-hint">Esc to close · scroll up to read the full session</div>
    </div>
  );
}