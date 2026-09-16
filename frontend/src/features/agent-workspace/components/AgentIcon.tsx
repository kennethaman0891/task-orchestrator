/**
 * Professional outline SVG icons for agent identities.
 *
 * Replaces the emoji strings (🤖 🔬) that shipped with the fallback agent
 * config. Each icon is a thin-stroke outline rendered at 14×14 to match the
 * `--agent-mono-md` line-height used by the sidebar and composer chips.
 */

interface Props {
  agentId: string;
  className?: string;
  /** Override size in px (default 14). */
  size?: number;
  /** Override stroke color (inherits currentColor by default). */
  color?: string;
}

export function AgentIcon({ agentId, className, size = 14, color }: Props) {
  const s = color ? { color } : undefined;
  const cls = className ? `agent-icon ${className}` : 'agent-icon';

  switch (agentId) {
    /* ── Build agent: terminal + wrench — code-centric builder ────────── */
    case 'build':
      return (
        <svg
          className={cls}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={s}
          aria-hidden="true"
        >
          <polyline points="4 17 10 11 4 5" />
          <line x1="12" y1="19" x2="20" y2="19" />
        </svg>
      );

    /* ── Plan agent: clipboard + compass — analysis & strategy ────────── */
    case 'plan':
      return (
        <svg
          className={cls}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={s}
          aria-hidden="true"
        >
          <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
          <rect x="8" y="2" width="8" height="4" rx="1" />
          <line x1="9" y1="12" x2="15" y2="12" />
          <line x1="9" y1="16" x2="13" y2="16" />
        </svg>
      );

    /* ── UI/UX agent: palette ────────────────────────────────────────── */
    case 'uiux-agent':
    case 'uiux':
      return (
        <svg
          className={cls}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={s}
          aria-hidden="true"
        >
          <circle cx="13.5" cy="6.5" r="2.5" />
          <circle cx="19" cy="11.5" r="2.5" />
          <circle cx="6" cy="12" r="2.5" />
          <circle cx="12" cy="17.5" r="2.5" />
        </svg>
      );

    /* ── Python backend: brackets + gear ──────────────────────────────── */
    case 'python-backend':
      return (
        <svg
          className={cls}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={s}
          aria-hidden="true"
        >
          <polyline points="16 18 22 12 16 6" />
          <polyline points="8 6 2 12 8 18" />
        </svg>
      );

    /* ── Explore agent: compass ───────────────────────────────────────── */
    case 'explore':
      return (
        <svg
          className={cls}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={s}
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88" />
        </svg>
      );

    /* ── Fixer agent: wrench ──────────────────────────────────────────── */
    case 'fixer':
      return (
        <svg
          className={cls}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={s}
          aria-hidden="true"
        >
          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z" />
        </svg>
      );

    /* ── Fallback: generic terminal prompt ────────────────────────────── */
    default:
      return (
        <svg
          className={cls}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={s}
          aria-hidden="true"
        >
          <rect x="2" y="3" width="20" height="18" rx="2" />
          <polyline points="7 8 11 12 7 16" />
          <line x1="13" y1="16" x2="17" y2="16" />
        </svg>
      );
  }
}
