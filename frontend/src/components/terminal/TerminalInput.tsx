'use client';

import { useRef, useState, useCallback } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { inputBase, buttonBase, buttonSize, buttonVariant } from '@/lib/theme';
import { TerminalManager } from '@/terminal/TerminalManager';
import { ArrowUp, ArrowDown, Send } from 'lucide-react';

/**
 * TerminalInput — command prompt bar that sends typed commands to the PTY
 * via TerminalManager.write(). Keeps per-session command history.
 */
export function TerminalInput({ sessionId }: { sessionId: string }) {
  const { theme: t } = useTheme();
  const [val, setVal] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = useCallback(() => {
    const line = val.trim();
    if (!line || !sessionId) return;
    // Send the command + newline to the PTY
    TerminalManager.write(sessionId, `${line}\r`).catch((err) => {
      console.error('[TerminalInput] write failed:', err);
    });
    setHistory((prev) => [...prev, line]);
    setHistIdx(-1);
    setVal('');
  }, [val, sessionId]);

  const handleKey = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const next = histIdx <= 0 ? history.length - 1 : histIdx - 1;
      setHistIdx(next);
      setVal(history[next] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (history.length === 0) return;
      const next = histIdx >= history.length - 1 ? -1 : histIdx + 1;
      setHistIdx(next);
      setVal(next === -1 ? '' : history[next] ?? '');
    }
  }, [history, histIdx, submit]);

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: t.spacing.sm,
      padding: `${t.spacing.xs} ${t.spacing.md}`,
      borderTop: `1px solid ${t.colors.border.subtle}`,
      background: t.colors.bg.secondary,
      flexShrink: 0,
      height: '34px',
    }}>
      <ArrowUp size={10} style={{ color: t.colors.text.muted, opacity: 0.6 }} />
      <ArrowDown size={10} style={{ color: t.colors.text.muted, opacity: 0.6 }} />
      <input
        ref={inputRef}
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={handleKey}
        placeholder="Type a command for this terminal…"
        style={{
          ...inputBase(t),
          flex: 1,
          height: '24px',
          fontSize: t.fontSize.xs,
          fontFamily: t.fontFamily.mono,
        }}
      />
      <button
        onClick={submit}
        style={{
          ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'primary'),
          height: '24px',
        }}
        title="Send command (Enter)"
      >
        <Send size={10} />
      </button>
    </div>
  );
}