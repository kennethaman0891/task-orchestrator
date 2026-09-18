'use client';

import { useState, useMemo } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { scrollbarStyle, badgeBase, buttonBase, buttonSize, buttonVariant, selectBase } from '@/lib/theme';
import type { UnifiedTerminal } from '@/types';
import type { Workspace } from '@/lib/workspace';
import { TerminalAnchor } from '@/components/terminal/TerminalPool';
import { isClosed, termName, cleanModel } from '@/lib/format';
import { deriveTaskStatus, statusLabel, minTerminal } from '@/lib/status';
import { TerminalSquare, Columns, X } from 'lucide-react';
import { TaskInput } from '@/components/ui/TaskInput';
import { TokenUsageView } from '@/components/ui/TokenUsage';
import { TerminalInput } from '@/components/terminal/TerminalInput';

interface Props {
  activeWorkspace?: Workspace;
  workspaces: Workspace[];
  terminals: Record<string, UnifiedTerminal>;
  tokenUsage?: { by_session: Record<string, { tokens_input: number; tokens_output: number; cost: number; model: string; session_title?: string }>; by_model: Record<string, { tokens_input: number; tokens_output: number; cost: number; sessions: number }>; total_cost: number; totals: { tokens_input: number; tokens_output: number } } | null;
  focusedTerminal: string | null;
  viewMode: 'focus' | 'split' | 'grid';
  openFiles: { path: string; name: string; dirty?: boolean }[];
  activeFile: string | null;
  gotoNonce: number;
  onSelectTerminal: (id: string | null) => void;
  onSetViewMode: (mode: 'focus' | 'split' | 'grid') => void;
  onOpenFile: (path: string, name: string) => void;
  onCloseFile: (path: string) => void;
  onSetGotoNonce: (n: number) => void;
  onToast: (msg: string, error?: boolean) => void;
  onSetProjectPath: (id: string, path: string) => void;
}

export function WorkspaceView({
  activeWorkspace, terminals, tokenUsage, focusedTerminal, viewMode,
  openFiles, activeFile,
  onSelectTerminal, onSetViewMode, onOpenFile, onCloseFile,
  onToast,
}: Props) {
  const { theme: t } = useTheme();
  const [tick, setTick] = useState(0);

  // Poll status every 500ms so status dots stay current
  useState(() => {
    const id = window.setInterval(() => setTick((v) => v + 1), 500);
    return () => window.clearInterval(id);
  });

  const terminalList = useMemo(() => {
    if (!activeWorkspace) return [];
    return activeWorkspace.panes
      .filter((p) => p.tty)
      .map((p) => {
        const entry = terminals[p.tty!];
        const closed = isClosed(entry || minTerminal(p.tty!));
        const status = deriveTaskStatus(p.tty!, entry, closed);
        return { paneId: p.id, tty: p.tty!, entry, status };
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspace, terminals, tick]);

  const focusedEntry = focusedTerminal ? terminals[focusedTerminal] : null;
  const focusedStatus = focusedTerminal
    ? deriveTaskStatus(focusedTerminal, focusedEntry, isClosed(focusedEntry || minTerminal(focusedTerminal)))
    : null;

  // Task stats across all terminals
  const taskStats = useMemo(() => {
    let inProgress = 0, completed = 0, failed = 0;
    for (const entry of Object.values(terminals)) {
      if (entry.current_task) {
        const st = entry.current_task.status;
        if (st === 'running' || st === 'pending') inProgress++;
        else if (st === 'done') completed++;
        else if (st === 'failed') failed++;
      }
      completed += entry.history?.filter((h) => h.status === 'done').length || 0;
    }
    return { inProgress, completed, failed };
  }, [terminals]);

  return (
    <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
      {/* ── Left: Terminal panel ── */}
      <div style={{
        flex: viewMode === 'split' ? '1 1 50%' : '1 1 100%',
        display: 'flex', flexDirection: 'column',
        borderRight: viewMode === 'split' ? `1px solid ${t.colors.border.primary}` : 'none',
        minWidth: 0,
      }}>
        {/* Terminal toolbar */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: t.spacing.sm,
          padding: `${t.spacing.xs} ${t.spacing.md}`,
          borderBottom: `1px solid ${t.colors.border.subtle}`,
          background: t.colors.bg.secondary,
          height: '36px', flexShrink: 0,
        }}>
          <span style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted }}>Terminal</span>
          <div style={{ flex: 1 }} />

          {/* View mode toggle */}
          <div style={{ display: 'flex', gap: '1px' }}>
            {(['focus', 'split'] as const).map((mode) => (
              <button
                key={mode}
                style={{
                  ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, viewMode === mode ? 'secondary' : 'ghost'),
                  fontSize: t.fontSize.xxs, padding: '2px 8px', height: '24px',
                }}
                onClick={() => onSetViewMode(mode)}
                title={mode === 'focus' ? 'Focus: single terminal' : 'Split: terminals side-by-side'}
              >
                {mode === 'focus' ? <TerminalSquare size={10} /> : <Columns size={10} />}
                <span style={{ textTransform: 'capitalize' }}>{mode}</span>
              </button>
            ))}
          </div>

          {/* Session selector */}
          <select
            value={focusedTerminal || ''}
            onChange={(e) => onSelectTerminal(e.target.value)}
            style={{ ...selectBase(t), width: '200px', height: '24px', fontSize: t.fontSize.xxs }}
          >
            {terminalList.map(({ tty, entry }) => (
              <option key={tty} value={tty}>
                {termName(entry || { tty, agent: '', cli: '', session_name: tty } as any)}
              </option>
            ))}
          </select>
        </div>

        {/* Terminal area */}
        {focusedTerminal ? (
          <>
            <div style={{
              flex: 1, position: 'relative', background: t.colors.bg.primary,
              minHeight: 0, minWidth: 0,
              display: 'flex', flexDirection: 'column',
            }}>
              <TerminalAnchor sessionId={focusedTerminal} />
            </div>
            {/* Command input bar */}
            {viewMode === 'focus' && <TerminalInput sessionId={focusedTerminal} />}
          </>
        ) : (
          <div style={{
            flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            gap: t.spacing.md, color: t.colors.text.muted,
          }}>
            <TerminalSquare size={48} strokeWidth={1} />
            <div style={{ fontSize: t.fontSize.md }}>No terminal selected</div>
            <div style={{ fontSize: t.fontSize.xs }}>Create a workspace or select a terminal</div>
          </div>
        )}

        {/* Terminal list bar with status dots */}
        <div style={{
          display: 'flex', gap: '1px',
          borderTop: `1px solid ${t.colors.border.subtle}`,
          background: t.colors.bg.tertiary,
          overflow: 'auto', ...scrollbarStyle(t, false),
          height: '32px', flexShrink: 0,
        }}>
          {terminalList.map(({ tty, entry, status }) => {
            const { color } = statusLabel(status);
            return (
              <button
                key={tty}
                style={{
                  ...buttonBase(t),
                  display: 'flex', alignItems: 'center', gap: '4px',
                  background: tty === focusedTerminal ? t.colors.bg.hover : 'transparent',
                  color: tty === focusedTerminal ? t.colors.text.primary : t.colors.text.muted,
                  border: 'none',
                  borderBottom: tty === focusedTerminal ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
                  borderRadius: 0,
                  padding: `0 ${t.spacing.md}`,
                  fontSize: t.fontSize.xxs,
                  whiteSpace: 'nowrap',
                  minWidth: 0,
                  maxWidth: '160px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
                onClick={() => onSelectTerminal(tty)}
                title={`${termName(entry || { tty, agent: '', cli: '', session_name: tty } as any)} — ${statusLabel(status).text}`}
              >
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, flexShrink: 0 }} />
                {termName(entry || { tty, agent: '', cli: '', session_name: tty } as any)}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Right: Control panel (split mode) ── */}
      {viewMode === 'split' && (
        <div style={{
          flex: '1 1 50%', display: 'flex', flexDirection: 'column',
          overflow: 'hidden', minWidth: 0,
        }}>
          {/* Tabs: Details + Editor */}
          <div style={{
            display: 'flex', gap: '1px',
            borderBottom: `1px solid ${t.colors.border.subtle}`,
            background: t.colors.bg.secondary,
            height: '36px', flexShrink: 0,
          }}>
            <span style={{
              padding: `0 ${t.spacing.md}`,
              display: 'flex', alignItems: 'center',
              fontSize: t.fontSize.xs, color: t.colors.text.muted,
              borderBottom: `2px solid ${t.colors.accent.primary}`,
            }}>
              Details
            </span>
            <span style={{
              padding: `0 ${t.spacing.md}`,
              display: 'flex', alignItems: 'center',
              fontSize: t.fontSize.xs, color: t.colors.text.muted,
            }}>
              Editor
            </span>
          </div>

          {/* Right panel content */}
          <div style={{ flex: 1, overflow: 'auto', ...scrollbarStyle(t), padding: t.spacing.md }}>
            {/* Terminal details */}
            {focusedEntry && focusedStatus && (
              <div style={{ marginBottom: t.spacing.lg }}>
                <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: t.spacing.sm }}>
                  Terminal Details
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: t.spacing.xs }}>
                  <DetailRow label="Status" value={statusLabel(focusedStatus).text} color={statusLabel(focusedStatus).color} />
                  {focusedEntry.agent && <DetailRow label="Agent" value={focusedEntry.agent} />}
                  {focusedEntry.cli && <DetailRow label="CLI" value={focusedEntry.cli} />}
                  {focusedEntry.cwd && <DetailRow label="Directory" value={focusedEntry.cwd} mono />}
                  {focusedEntry.current_task && (
                    <DetailRow label="Current Task" value={focusedEntry.current_task.description} />
                  )}
                  {focusedEntry.suggested_task && (
                    <DetailRow label="Suggested" value={focusedEntry.suggested_task} color={t.colors.accent.primary} />
                  )}
                </div>
              </div>
            )}

            {/* Task summary */}
            <div style={{ marginBottom: t.spacing.lg }}>
              <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: t.spacing.sm }}>
                Task Summary
              </div>
              <div style={{ display: 'flex', gap: t.spacing.md }}>
                <StatChip num={taskStats.inProgress} label="Active" color={t.colors.warning.primary} />
                <StatChip num={taskStats.completed} label="Done" color={t.colors.success.primary} />
                {taskStats.failed > 0 && <StatChip num={taskStats.failed} label="Failed" color={t.colors.danger.primary} />}
              </div>
            </div>

            {/* Tasks */}
            <div style={{ marginBottom: t.spacing.lg }}>
              <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: t.spacing.sm }}>
                Tasks
              </div>
              <TaskInput
                tty={focusedTerminal}
                currentTask={focusedEntry?.current_task}
                suggestedTask={focusedEntry?.suggested_task}
                queue={focusedEntry?.queue}
                history={focusedEntry?.history}
                onToast={onToast}
              />
            </div>

            {/* Token usage */}
            <div style={{ marginBottom: t.spacing.lg }}>
              <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: t.spacing.sm }}>
                Token Usage
              </div>
              <TokenUsageView usage={tokenUsage} />
            </div>

            {/* File tabs */}
            {openFiles.length > 0 && (
              <div>
                <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: t.spacing.sm }}>
                  Open Files
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                  {openFiles.map((f) => (
                    <button
                      key={f.path}
                      style={{
                        ...buttonBase(t),
                        display: 'flex', alignItems: 'center', gap: t.spacing.xs,
                        background: f.path === activeFile ? t.colors.bg.hover : 'transparent',
                        color: f.path === activeFile ? t.colors.text.primary : t.colors.text.muted,
                        border: 'none',
                        padding: `${t.spacing.xs} ${t.spacing.sm}`,
                        fontSize: t.fontSize.xxs,
                        textAlign: 'left',
                      }}
                      onClick={() => onOpenFile(f.path, f.name)}
                    >
                      {f.dirty && <span style={{ color: t.colors.warning.primary }}>●</span>}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                      <span
                        role="button"
                        onClick={(e) => { e.stopPropagation(); onCloseFile(f.path); }}
                        style={{ marginLeft: 'auto', color: t.colors.text.muted, cursor: 'pointer' }}
                      >
                        ×
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Helper components ──

function DetailRow({ label, value, color, mono }: { label: string; value: string; color?: string; mono?: boolean }) {
  const { theme: t } = useTheme();
  return (
    <div style={{ display: 'flex', gap: t.spacing.sm, fontSize: t.fontSize.xs }}>
      <span style={{ color: t.colors.text.muted, minWidth: '80px', flexShrink: 0 }}>{label}</span>
      <span style={{ color: color || t.colors.text.secondary, fontFamily: mono ? t.fontFamily.mono : undefined, overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {value}
      </span>
    </div>
  );
}

function StatChip({ num, label, color }: { num: number; label: string; color?: string }) {
  const { theme: t } = useTheme();
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.xs }}>
      <span style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: color || t.colors.text.primary }}>{num}</span>
      <span style={{ fontSize: t.fontSize.xxs, color: t.colors.text.muted }}>{label}</span>
    </div>
  );
}
