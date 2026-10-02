'use client';

import { useState, useEffect, useMemo } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { scrollbarStyle, buttonBase, buttonSize, buttonVariant } from '@/lib/theme';
import type { UnifiedTerminal, TokenUsage } from '@/types';
import type { Workspace } from '@/lib/workspace';
import { TerminalAnchor } from '@/components/terminal/TerminalPool';
import { isClosed, termName, formatUptime } from '@/lib/format';
import { deriveTaskStatus, statusLabel, minTerminal } from '@/lib/status';
import { TerminalSquare, Plus, X, Pencil } from 'lucide-react';
import { DropChipStrip, type DropChip } from '@/components/DroppedFileChip';
import { extractDropPaths } from '@/terminal/dropPaths';
import { CliLogo } from '@/lib/cliLogos';

interface Props {
  activeWorkspace?: Workspace;
  workspaces: Workspace[];
  terminals: Record<string, UnifiedTerminal>;
  tokenUsage?: TokenUsage | null;
  focusedTerminal: string | null;
  viewMode: 'focus' | 'split' | 'grid';
  gotoNonce: number;
  onSelectTerminal: (id: string | null) => void;
  onSetViewMode: (mode: 'focus' | 'split' | 'grid') => void;
  onSetGotoNonce: (n: number) => void;
  onToast: (msg: string, error?: boolean) => void;
  onSetProjectPath: (id: string, path: string) => void;
  onAddPane: () => void;
  onRemovePane: (paneId: string) => void;
  onDropToTerminal?: (sessionId: string, paths: string[]) => void;
  dropChips?: Record<string, DropChip[]>;
  onDismissChip?: (id: number) => void;
  onClearChips?: (sessionId: string) => void;
  onRenameTerminal?: (tty: string, currentLabel: string) => void;
}

export function WorkspaceView({
  activeWorkspace, terminals, focusedTerminal,
  onSelectTerminal,
  onAddPane, onRemovePane,
  onDropToTerminal,
  dropChips,
  onDismissChip,
  onClearChips,
  onRenameTerminal,
}: Props) {
  const { theme: t } = useTheme();
  const [tick, setTick] = useState(0);
  const [dragOverTerminal, setDragOverTerminal] = useState(false);
  // Per-terminal rename state
  const [editingTty, setEditingTty] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Poll status every 500ms so status dots stay current
  useEffect(() => {
    const id = window.setInterval(() => setTick((v) => v + 1), 500);
    return () => window.clearInterval(id);
  }, []);

  const terminalList = useMemo(() => {
    if (!activeWorkspace) return [];
    return activeWorkspace.panes
      .filter((p) => p.tty)
      .map((p) => {
        const entry = terminals[p.tty!];
        const closed = isClosed(entry || minTerminal(p.tty!));
        const status = deriveTaskStatus(p.tty!, entry, closed);
        return { paneId: p.id, tty: p.tty!, entry, status, paneLabel: p.label, registeredAt: entry?.registered_at };
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspace, terminals, tick]);

  const displayLabel = (entry: UnifiedTerminal | undefined, paneLabel?: string): string => {
    if (paneLabel) return paneLabel;
    return termName(entry || { tty: '', agent: '', cli: '', session_name: '' } as any);
  };

  const startRename = (tty: string, label: string) => {
    setEditingTty(tty);
    setRenameDraft(label);
  };

  const commitRename = (tty: string) => {
    const name = renameDraft.trim();
    if (name && onRenameTerminal) onRenameTerminal(tty, name);
    setEditingTty(null);
    setRenameDraft('');
  };

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* ── Terminal area ── */}
      {focusedTerminal ? (
        <div
          className={`term-pane${dragOverTerminal ? ' drag-over' : ''}`}
          data-tto-session={focusedTerminal}
          data-drop-target="terminal"
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
            setDragOverTerminal(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragOverTerminal(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragOverTerminal(false);
            const paths = extractDropPaths(e.dataTransfer);
            if (paths.length > 0 && onDropToTerminal && focusedTerminal) {
              onDropToTerminal(focusedTerminal, paths);
            }
          }}
          style={{
            flex: 1, position: 'relative', background: t.colors.bg.primary,
            minHeight: 0, minWidth: 0,
            display: 'flex', flexDirection: 'column',
          }}
        >
          {dropChips && focusedTerminal && dropChips[focusedTerminal]?.length > 0 && (
            <div style={{
              padding: '4px 10px',
              background: t.colors.bg.secondary,
              borderBottom: `1px solid ${t.colors.border.subtle}`,
              zIndex: 20,
            }}>
              <DropChipStrip
                chips={dropChips[focusedTerminal]}
                onDismiss={(id) => onDismissChip?.(id)}
                onClearAll={() => onClearChips?.(focusedTerminal)}
              />
            </div>
          )}
          <TerminalAnchor sessionId={focusedTerminal} />
        </div>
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

      {/* ── Terminal list bar with status dots & rename ── */}
      <div style={{
        display: 'flex', gap: '1px',
        borderTop: `1px solid ${t.colors.border.subtle}`,
        background: t.colors.bg.tertiary,
        overflow: 'auto', ...scrollbarStyle(t, false),
        height: '32px', flexShrink: 0,
      }}>
        {terminalList.map(({ paneId, tty, entry, status, paneLabel, registeredAt }) => {
          const { color } = statusLabel(status);
          const label = displayLabel(entry, paneLabel);
          const isEditing = editingTty === tty;
          const cliVal = (entry?.cli || '').toLowerCase().trim();
          const uptime = formatUptime(registeredAt ? Math.max(0, Date.now() / 1000 - registeredAt) : 0);
          return (
            <div
              key={tty}
              style={{
                display: 'flex', alignItems: 'center', gap: '4px',
                background: tty === focusedTerminal ? t.colors.bg.hover : 'transparent',
                border: 'none',
                borderBottom: tty === focusedTerminal ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
                borderRadius: 0,
                padding: `0 ${t.spacing.sm} 0 ${t.spacing.md}`,
                fontSize: t.fontSize.xxs,
                whiteSpace: 'nowrap',
                minWidth: 0,
                maxWidth: '160px',
                overflow: 'hidden',
                height: '100%',
              }}
            >
              <button
                style={{
                  ...buttonBase(t), display: 'flex', alignItems: 'center', gap: '4px',
                  background: 'transparent', color: tty === focusedTerminal ? t.colors.text.primary : t.colors.text.muted,
                  border: 'none', borderRadius: 0, padding: 0,
                  fontSize: t.fontSize.xxs, whiteSpace: 'nowrap', minWidth: 0, maxWidth: '160px',
                  overflow: 'hidden', height: '100%', cursor: 'pointer',
                }}
                onClick={() => onSelectTerminal(tty)}
                onDoubleClick={() => startRename(tty, label)}
                title={`${label} — ${statusLabel(status).text} (double-click to rename)`}
              >
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, flexShrink: 0 }} />
                {cliVal && (
                  <CliLogo cli={cliVal} size={10} />
                )}
                {cliVal && (
                  <span style={{ fontSize: '8.5px', color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.3px', flexShrink: 0, fontFamily: t.fontFamily.mono }}>
                    {cliVal}
                  </span>
                )}
                {uptime && (
                  <span style={{ fontSize: '8px', color: t.colors.text.secondary, flexShrink: 0, fontFamily: t.fontFamily.mono, opacity: 0.7 }}>
                    {uptime}
                  </span>
                )}
                {isEditing ? (
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={() => commitRename(tty)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename(tty);
                      if (e.key === 'Escape') { setEditingTty(null); setRenameDraft(''); }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      outline: 'none',
                      color: t.colors.text.primary,
                      fontSize: t.fontSize.xxs,
                      width: '100%',
                      fontFamily: t.fontFamily.sans,
                    }}
                  />
                ) : (
                  <span style={{
                    overflow: 'hidden', textOverflow: 'ellipsis',
                    fontWeight: tty === focusedTerminal ? 500 : 400,
                  }}>
                    {label}
                  </span>
                )}
              </button>
              {terminalList.length > 1 && (
                <span
                  role="button"
                  onClick={(e) => { e.stopPropagation(); onRemovePane(paneId); }}
                  title="Close pane"
                  style={{ marginLeft: '2px', flexShrink: 0, color: t.colors.text.muted, cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                >
                  <X size={8} />
                </span>
              )}
              <span
                role="button"
                onClick={(e) => { e.stopPropagation(); startRename(tty, label); }}
                title="Rename terminal"
                style={{ flexShrink: 0, color: t.colors.text.muted, cursor: 'pointer', display: 'flex', alignItems: 'center', opacity: 0.6 }}
                onMouseEnter={(e) => { e.currentTarget.style.opacity = '1'; }}
                onMouseLeave={(e) => { e.currentTarget.style.opacity = '0.6'; }}
              >
                <Pencil size={8} />
              </span>
            </div>
          );
        })}
        <button
          onClick={onAddPane}
          title="Add terminal"
          style={{
            ...buttonBase(t), ...buttonSize(t, 'sm'),
            display: 'flex', alignItems: 'center', gap: '2px',
            padding: '0 6px', fontSize: t.fontSize.xxs,
            color: t.colors.text.muted, borderRadius: 0,
            borderBottom: '2px solid transparent',
            flexShrink: 0,
          }}
        >
          <Plus size={10} />
        </button>

        {/* Focus mode toggle — editor is now managed in the sidebar */}
        <div style={{ display: 'flex', gap: '1px', marginLeft: 'auto', flexShrink: 0 }}>
          <button
            style={{
              ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'),
              fontSize: t.fontSize.xxs, padding: '0 6px', height: '24px',
              borderRadius: 0,
            }}
            onClick={() => onRenameTerminal && onRenameTerminal(focusedTerminal!, displayLabel(terminals?.[focusedTerminal!], undefined))}
            title="Rename focused terminal"
          >
            <Pencil size={10} />
          </button>
        </div>
      </div>
    </div>
  );
}
