import type { TerminalEntry } from '../types';

/** Last path segment — works with both POSIX (/foo/bar) and Windows (C:\\foo\\bar) separators. */
export function baseName(p: string): string {
  if (!p) return '';
  const trimmed = p.replace(/[\\/]+$/, '');
  // Find the last separator (either / or \\)
  const lastSlash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
}

/** Platform-aware modifier key label: "⌘" on macOS, "Ctrl" elsewhere. */
export function modifierLabel(): string {
  return navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl';
}

/** Split a path into segments regardless of separator style. */
export function splitPath(p: string): string[] {
  if (!p) return [];
  return p.split(/[\\/]/).filter(Boolean);
}

export function formatTime(ts?: number | null): string {
  if (!ts) return '—';
  return new Date(ts * 1000).toLocaleString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatTokens(n: number): string {
  if (!n) return '0';
  if (n >= 1000000000) return (n / 1000000000).toFixed(2).replace(/\.?0+$/, '') + 'B';
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(n);
}

export function cleanModel(model: string): string {
  return model.replace(/\{"id":"([^"]+)".*/, '$1');
}

/**
 * Shell-quote a single token for POSIX shells (bash, zsh, sh, dash).
 *
 * The result is safe to splice into a `cmd` string that will be typed into
 * a terminal. Uses single-quotes and escapes any embedded single quotes
 * via the standard `'\''` trick — so the token is treated as a literal
 * value by the shell: no metacharacters (`;`, `&`, `|`, `$`, `` ` ``, `*`,
 * `?`, `~`, redirects, etc.) inside the token can break out of quoting.
 *
 * Use this for anything from user/UI/API input that gets concatenated into
 * a command string typed into a terminal — especially model keys, file
 * paths, project paths, and terminal commands.
 */
export function shellQuote(token: string): string {
  if (token == null) return "''";
  const s = String(token);
  if (s === '') return "''";
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/**
 * Reject any model key that contains shell metacharacters. The backend
 * also re-validates (`_safe_model`); this is a defence-in-depth filter so
 * a tampered UI value cannot become `` opencode -m <weird> `` and inject
 * a second command when typed into a terminal.
 *
 * Allowed: letters, digits, slash, dot, dash, underscore, colon, plus.
 * (Provider / model key chars: `openai/gpt-4o`, `opencode/deepseek-v4`,
 *  `claude-3-5-sonnet:free`, `gemini-2.5_pro+exp`, etc.)
 */
export function isSafeModelKey(model: string): boolean {
  if (!model) return false;
  return /^[A-Za-z0-9_./:+-]{1,128}$/.test(model) && !model.includes('..');
}

export function isClosed(t: TerminalEntry): boolean {
  return (t.agent || '').includes('closed') || t.is_live === false;
}

/**
 * Shorten a long session id (e.g. "ses_f75c638f4fferFPEGhlz7US1hR") to a
 * compact readable form: strip the "ses_" prefix, keep the first chunk of
 * hex-ish chars, cap to N chars, append an ellipsis when truncated.
 *
 *   shortId("ses_f75c638f4fferFPEGhlz7US1hR") → "f75c638f…"
 *   shortId("terminal-abc-3")                → "terminal-abc-3"
 */
export function shortId(id: string | undefined | null, max = 9): string {
  if (!id) return '';
  const trimmed = id.startsWith('ses_') ? id.slice(4) : id;
  const clean = trimmed.replace(/[^A-Za-z0-9_-]/g, '');
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max)}…`;
}

/**
 * Smart-priority display name for a terminal entry — short & clean instead
 * of the long 29-char opencode session id.
 *
 *   1. User-set name            (session_name, e.g. "web-app" or "claude")
 *   2. opencode session title   (truncated ~42, e.g. "Memorizing 21AI44 …")
 *   3. opencode slug            (e.g. "jolly-mountain")
 *   4. cwd folder (+ agent)     (e.g. "c › opencode", "tto-web › claude")
 *   5. Friendly fallback        (native ids → "Terminal 9"; otherwise a
 *                               short id like "f75c638f…" or "ttys004")
 */
export function termName(
  u: Partial<TerminalEntry> & { session_name?: string; agent?: string; cwd?: string } | null | undefined,
): string {
  if (!u) return 'Terminal';
  // 1. User-set / renamed name wins.
  if (u.session_name && u.session_name.trim() && u.session_name.trim() !== 'tto · shell') {
    return u.session_name.trim();
  }
  // 2. opencode session title (human, often the task being worked on).
  const ost = (u as { opencode_status?: { session_title?: string; session_slug?: string; session_id?: string } }).opencode_status;
  if (ost?.session_title && ost.session_title.trim()) {
    const t = ost.session_title.trim();
    return t.length > 42 ? `${t.slice(0, 42)}…` : t;
  }
  // 3. opencode slug.
  if (ost?.session_slug && ost.session_slug.trim()) {
    return ost.session_slug.trim();
  }
  // 4. cwd folder (+ agent when present).
  if (u.cwd && u.cwd.trim()) {
    const folder = baseName(u.cwd) || u.cwd.trim();
    return u.agent && u.agent.trim() && !u.agent.includes('closed')
      ? `${folder} › ${u.agent.trim()}`
      : folder;
  }
  // 5. Native Rust ids (`t-{n}-{salt}` / legacy `terminal-{n}-{salt}`) →
  //    friendly "Terminal N" instead of the raw id. The first number IS the
  //    per-run terminal counter, so this is stable and matches what the Task
  //    Center shows.
  const sid = (u as { session_id?: string }).session_id;
  const raw = sid || (u as { tty?: string }).tty || '';
  if (raw) {
    const m = /^(?:t|terminal)-(\d+)(?:-|$)/.exec(raw);
    if (m) return `Terminal ${m[1]}`;
    return shortId(raw);
  }
  return 'Terminal';
}
