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
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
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

export function isClosed(t: TerminalEntry): boolean {
  return (t.agent || '').includes('closed') || t.is_live === false;
}
