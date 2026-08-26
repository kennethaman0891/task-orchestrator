import { useCallback, useRef, useState } from 'react';
import { TerminalManager } from './TerminalManager';
import { isTauri } from './channels';

/**
 * Always-visible prompt bar at the bottom of each terminal pane.
 * Type a command + Enter to send it to the PTY — no need to find xterm focus.
 * Style: single line, translucent, sits flush against the pane bottom.
 */
export function TerminalInput({ sessionId }: { sessionId: string }) {
  const [val, setVal] = useState('');
  const ref = useRef<HTMLInputElement>(null);

  const send = useCallback(() => {
    if (!val || !isTauri()) return;
    // Append \r (Enter) — same as typing in a real terminal.
    TerminalManager.write(sessionId, val + '\r');
    setVal('');
    ref.current?.focus();
  }, [val, sessionId]);

  if (!isTauri()) return null;

  return (
    <form
      className="ws-input"
      onSubmit={(e) => { e.preventDefault(); send(); }}
    >
      <span className="ws-input-prompt">❯</span>
      <input
        ref={ref}
        className="ws-input-field"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        placeholder="type a command…"
        spellCheck={false}
        autoComplete="off"
      />
    </form>
  );
}
