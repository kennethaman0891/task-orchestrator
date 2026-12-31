'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCheck,
  Clock,
  OctagonX,
  Play,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import {
  buttonBase,
  buttonSize,
  buttonVariant,
  scrollbarStyle,
  type Theme,
} from '@/lib/theme';
import {
  useActionBus,
  type ActionTimelineEntry,
  type ActionTimelineStatus,
} from '@/lib/actionBus';
import type { RiskLevel } from '@/lib/safetyClassifier';
import { playSkydiveChime } from '@/lib/wakeChime';
import { invoke } from '@/lib/tauri';

function tierLabel(tier: 1 | 2 | 3): string {
  if (tier === 1) return 'T1 Bus';
  if (tier === 2) return 'T2 PTY';
  return 'T3 GUI';
}

function riskColors(risk: RiskLevel, t: Theme): { bg: string; fg: string } {
  switch (risk) {
    case 'SAFE':
      return { bg: t.colors.success.light, fg: t.colors.success.primary };
    case 'MUTATE':
      return { bg: t.colors.info.light, fg: t.colors.info.primary };
    case 'DANGEROUS':
      return { bg: t.colors.warning.light, fg: t.colors.warning.primary };
    case 'BLOCKED':
      return { bg: t.colors.danger.light, fg: t.colors.danger.primary };
  }
}

function statusMeta(
  status: ActionTimelineStatus,
  t: Theme,
): { label: string; bg: string; fg: string } {
  switch (status) {
    case 'done':
      return { label: 'DONE', bg: t.colors.success.light, fg: t.colors.success.primary };
    case 'running':
      return { label: 'RUNNING', bg: t.colors.info.light, fg: t.colors.info.primary };
    case 'awaiting_approval':
      return { label: 'AWAITING APPROVAL', bg: t.colors.warning.light, fg: t.colors.warning.primary };
    case 'dry_run':
      return { label: 'DRY-RUN', bg: t.colors.warning.light, fg: t.colors.warning.primary };
    case 'rejected':
      return { label: 'REJECTED', bg: t.colors.danger.light, fg: t.colors.danger.primary };
    case 'failed':
      return { label: 'FAILED', bg: t.colors.danger.light, fg: t.colors.danger.primary };
    case 'killed':
      return { label: 'KILLED', bg: t.colors.danger.light, fg: t.colors.danger.primary };
    case 'pending':
    default:
      return { label: 'PENDING', bg: t.colors.bg.tertiary, fg: t.colors.text.secondary };
  }
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatCommandBox(entry: ActionTimelineEntry): string {
  if (entry.action === 'pane.sendCommand' && typeof entry.params.command === 'string') {
    return `$ ${entry.params.command}`;
  }
  const keys = Object.keys(entry.params || {});
  if (keys.length === 0) return entry.action;
  try {
    return `${entry.action} ${JSON.stringify(entry.params)}`;
  } catch {
    return entry.action;
  }
}

function formatOutput(output: unknown): string {
  if (output === undefined || output === null) return '';
  if (typeof output === 'string') return output;
  try {
    return JSON.stringify(output, null, 2);
  } catch {
    return String(output);
  }
}

export function ActionTimelineDrawer() {
  const { theme: t } = useTheme();
  const [mounted, setMounted] = useState(false);

  const drawerOpen = useActionBus((s) => s.drawerOpen);
  const setDrawerOpen = useActionBus((s) => s.setDrawerOpen);
  const timeline = useActionBus((s) => s.timeline);
  const clearTimeline = useActionBus((s) => s.clearTimeline);
  const approveEntry = useActionBus((s) => s.approveEntry);
  const rejectEntry = useActionBus((s) => s.rejectEntry);
  const approveAllPending = useActionBus((s) => s.approveAllPending);
  const triggerKillSwitch = useActionBus((s) => s.triggerKillSwitch);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted || !drawerOpen) return null;

  const pendingCount = timeline.filter((e) => e.status === 'awaiting_approval').length;

  const handleKill = () => {
    triggerKillSwitch();
    playSkydiveChime('kill');
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      invoke('skydive_set_kill_switch', { killed: true }).catch(() => {});
    }
  };

  const pillStyle = (bg: string, fg: string): CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    padding: '2px 6px',
    borderRadius: t.borderRadius.full,
    background: bg,
    color: fg,
    fontSize: t.fontSize.xxs,
    fontWeight: t.fontWeight.bold,
    fontFamily: t.fontFamily.mono,
    letterSpacing: '0.03em',
    lineHeight: '1.3',
    whiteSpace: 'nowrap',
  });

  return createPortal(
    <aside
      data-testid="skydive-timeline-drawer"
      aria-label="Skydive Action Timeline"
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: t.layout.statusbarHeight,
        width: '416px',
        maxWidth: 'calc(100vw - 60px)',
        zIndex: 9996,
        background: t.colors.bg.secondary,
        borderLeft: `1px solid ${t.colors.border.primary}`,
        boxShadow: t.shadow.xl,
        display: 'flex',
        flexDirection: 'column',
        fontFamily: t.fontFamily.sans,
        color: t.colors.text.primary,
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: t.spacing.sm,
          padding: `${t.spacing.md} ${t.spacing.lg}`,
          borderBottom: `1px solid ${t.colors.border.primary}`,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.sm, minWidth: 0 }}>
          <Activity size={16} color={t.colors.accent.primary} style={{ flexShrink: 0 }} />
          <span
            style={{
              fontSize: t.fontSize.md,
              fontWeight: t.fontWeight.semibold,
              whiteSpace: 'nowrap',
            }}
          >
            Action Timeline
          </span>
          <span style={pillStyle(t.colors.bg.tertiary, t.colors.text.secondary)}>
            {timeline.length}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close Action Timeline"
          style={{
            ...buttonBase(t),
            width: '28px',
            height: '28px',
            padding: 0,
            flexShrink: 0,
            background: 'transparent',
            color: t.colors.text.secondary,
          }}
        >
          <X size={15} />
        </button>
      </div>

      {/* Top Action Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: t.spacing.sm,
          rowGap: t.spacing.xs,
          padding: `10px ${t.spacing.lg}`,
          borderBottom: `1px solid ${t.colors.border.subtle}`,
          background: t.colors.bg.primary,
          flexShrink: 0,
          flexWrap: 'wrap',
        }}
      >
        <button
          type="button"
          disabled={pendingCount === 0}
          onClick={() => {
            void approveAllPending();
          }}
          style={{
            ...buttonBase(t),
            ...buttonSize(t, 'sm'),
            ...buttonVariant(t, 'success'),
            opacity: pendingCount === 0 ? 0.45 : 1,
            cursor: pendingCount === 0 ? 'not-allowed' : 'pointer',
          }}
        >
          <CheckCheck size={13} />
          <span>Approve All{pendingCount > 0 ? ` (${pendingCount})` : ''}</span>
        </button>

        <button
          type="button"
          onClick={handleKill}
          style={{
            ...buttonBase(t),
            ...buttonSize(t, 'sm'),
            ...buttonVariant(t, 'danger'),
          }}
        >
          <OctagonX size={13} />
          <span>Kill Switch</span>
        </button>

        <button
          type="button"
          disabled={timeline.length === 0}
          onClick={clearTimeline}
          style={{
            ...buttonBase(t),
            ...buttonSize(t, 'sm'),
            ...buttonVariant(t, 'secondary'),
            marginLeft: 'auto',
            opacity: timeline.length === 0 ? 0.45 : 1,
            cursor: timeline.length === 0 ? 'not-allowed' : 'pointer',
          }}
        >
          <Trash2 size={13} />
          <span>Clear</span>
        </button>
      </div>

      {/* Entries List */}
      <div
        style={{
          flex: 1,
          padding: t.spacing.md,
          paddingRight: t.spacing.lg,
          paddingBottom: '72px',
          scrollbarGutter: 'stable',
          display: 'flex',
          flexDirection: 'column',
          gap: t.spacing.sm,
          ...scrollbarStyle(t, true),
        }}
      >
        {timeline.length === 0 ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: t.spacing.sm,
              color: t.colors.text.muted,
              textAlign: 'center',
              padding: t.spacing.xl,
            }}
          >
            <ShieldCheck size={28} />
            <div style={{ fontSize: t.fontSize.sm, color: t.colors.text.secondary }}>
              No Skydive actions yet
            </div>
            <div style={{ fontSize: t.fontSize.xs }}>
              Use ⌥Space, your wake phrase, or the HUD command box to dispatch actions.
            </div>
          </div>
        ) : (
          timeline.map((entry) => {
            const riskStyle = riskColors(entry.risk, t);
            const stMeta = statusMeta(entry.status, t);
            const outputText = formatOutput(entry.output);
            const isErrorStatus =
              entry.status === 'failed' ||
              entry.status === 'rejected' ||
              entry.status === 'killed';
            const accentBorderColor =
              entry.status === 'awaiting_approval'
                ? t.colors.warning.primary
                : isErrorStatus
                  ? t.colors.danger.primary
                  : null;
            const subtleBorder = accentBorderColor
              ? `1px solid ${accentBorderColor}66`
              : `1px solid ${t.colors.border.primary}`;

            return (
              <div
                key={entry.id}
                style={{
                  background: t.colors.bg.tertiary,
                  borderTop: subtleBorder,
                  borderRight: subtleBorder,
                  borderBottom: subtleBorder,
                  borderLeft: accentBorderColor
                    ? `3px solid ${accentBorderColor}`
                    : subtleBorder,
                  borderRadius: t.borderRadius.lg,
                  padding: t.spacing.md,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: t.spacing.sm,
                }}
              >
                {/* Badges Row */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={pillStyle(t.colors.bg.elevated, t.colors.text.primary)}>
                    {tierLabel(entry.tier)}
                  </span>
                  <span style={pillStyle(riskStyle.bg, riskStyle.fg)}>{entry.risk}</span>
                  <span style={pillStyle(stMeta.bg, stMeta.fg)}>{stMeta.label}</span>
                  <span
                    style={{
                      marginLeft: 'auto',
                      fontSize: t.fontSize.xxs,
                      color: t.colors.text.muted,
                      fontFamily: t.fontFamily.mono,
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                    }}
                  >
                    {formatTime(entry.timestamp)}
                  </span>
                </div>

                {/* Summary */}
                <div
                  style={{
                    fontSize: t.fontSize.sm,
                    fontWeight: t.fontWeight.medium,
                    color: t.colors.text.primary,
                    lineHeight: '1.35',
                    overflowWrap: 'anywhere',
                  }}
                >
                  {entry.summary}
                </div>

                {/* Risk Reason Banner */}
                {entry.riskReason && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '6px',
                      fontSize: t.fontSize.xs,
                      lineHeight: '1.4',
                      color:
                        entry.risk === 'BLOCKED'
                          ? t.colors.danger.primary
                          : t.colors.warning.primary,
                      background:
                        entry.risk === 'BLOCKED'
                          ? t.colors.danger.light
                          : t.colors.warning.light,
                      padding: '6px 8px',
                      borderRadius: t.borderRadius.sm,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {entry.risk === 'BLOCKED' ? (
                      <ShieldAlert size={13} style={{ flexShrink: 0, marginTop: '1px' }} />
                    ) : (
                      <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: '1px' }} />
                    )}
                    <span>{entry.riskReason}</span>
                  </div>
                )}

                {/* Monospace Command / Params Box */}
                <pre
                  style={{
                    margin: 0,
                    padding: '6px 8px',
                    borderRadius: t.borderRadius.sm,
                    background: t.colors.bg.primary,
                    border: `1px solid ${t.colors.border.subtle}`,
                    fontFamily: t.fontFamily.mono,
                    fontSize: t.fontSize.xs,
                    lineHeight: '1.45',
                    color: t.colors.text.secondary,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    overflowWrap: 'anywhere',
                    maxHeight: '100px',
                    ...scrollbarStyle(t, true),
                  }}
                >
                  {formatCommandBox(entry)}
                </pre>

                {/* Duration & Source Metadata */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: t.spacing.sm,
                    rowGap: '2px',
                    fontSize: t.fontSize.xxs,
                    color: t.colors.text.muted,
                  }}
                >
                  <span>source: {entry.source}</span>
                  {typeof entry.durationMs === 'number' && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                      <Clock size={10} />
                      {entry.durationMs}ms
                    </span>
                  )}
                </div>

                {/* Output / Error */}
                {outputText && (
                  <pre
                    style={{
                      margin: 0,
                      padding: '6px 8px',
                      borderRadius: t.borderRadius.sm,
                      background: isErrorStatus ? t.colors.danger.light : t.colors.bg.secondary,
                      border: `1px solid ${t.colors.border.subtle}`,
                      color: isErrorStatus ? t.colors.danger.primary : t.colors.text.secondary,
                      fontFamily: t.fontFamily.mono,
                      fontSize: t.fontSize.xxs,
                      lineHeight: '1.45',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      overflowWrap: 'anywhere',
                      maxHeight: '90px',
                      ...scrollbarStyle(t, true),
                    }}
                  >
                    {outputText}
                  </pre>
                )}

                {/* Dry-Run One-Click Live Execution */}
                {entry.status === 'dry_run' && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: t.spacing.sm,
                      marginTop: '4px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        void useActionBus.getState().dispatchAction({
                          action: entry.action,
                          params: entry.params,
                          source: entry.source,
                          transcript: entry.transcript,
                          tier: entry.tier,
                          summary: entry.summary,
                          skydiveSettings: { dryRun: false, operatingMode: 'background' },
                        });
                      }}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'primary'),
                      }}
                    >
                      <Play size={12} />
                      <span>Run Live</span>
                    </button>
                  </div>
                )}

                {/* Approval Buttons */}
                {entry.status === 'awaiting_approval' && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: t.spacing.sm,
                      marginTop: '4px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        void approveEntry(entry.id);
                      }}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'success'),
                        flex: 1,
                      }}
                    >
                      <Check size={13} />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => rejectEntry(entry.id)}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'danger'),
                        flex: 1,
                      }}
                    >
                      <X size={13} />
                      <span>Reject</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>,
    document.body,
  );
}
