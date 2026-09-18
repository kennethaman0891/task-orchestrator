'use client';

import { useMemo, useState } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { scrollbarStyle, buttonBase, buttonSize, buttonVariant, badgeBase } from '@/lib/theme';
import type { UnifiedTerminal } from '@/types';
import type { Workspace } from '@/lib/workspace';
import { templateCols, GRID_GAP } from '@/lib/workspace';
import { TerminalAnchor } from '@/components/terminal/TerminalPool';
import { isClosed, termName, cleanModel, formatTokens } from '@/lib/format';
import { deriveTaskStatus, statusLabel, minTerminal } from '@/lib/status';
import { Maximize2, Minimize2 } from 'lucide-react';

interface Props {
  activeWorkspace?: Workspace;
  workspaces: Workspace[];
  terminals: Record<string, UnifiedTerminal>;
  expandedPane: string | null;
  selectedPane: string | null;
  onExpandPane: (id: string | null) => void;
  onSelectPane: (id: string | null) => void;
  onToast: (msg: string, error?: boolean) => void;
  onOpenFile: (path: string, name: string) => void;
}

export function GridView({
  activeWorkspace, terminals, expandedPane, selectedPane,
  onExpandPane, onSelectPane,
}: Props) {
  const { theme: t } = useTheme();
  // Live status refresh
  useState(() => {
    const id = window.setInterval(() => {}, 500);
    return () => window.clearInterval(id);
  });

  const gridStyle = useMemo(() => {
    if (!activeWorkspace) return {};
    const cols = templateCols(activeWorkspace.template);
    return {
      display: 'grid',
      gridTemplateColumns: `repeat(${cols}, 1fr)`,
      gap: `${GRID_GAP}px`,
      padding: t.spacing.md,
      flex: 1,
      overflow: 'auto',
      ...scrollbarStyle(t),
    };
  }, [activeWorkspace, t]);

  if (!activeWorkspace) {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: t.colors.text.muted }}>
        No workspace selected
      </div>
    );
  }

  const cols = templateCols(activeWorkspace.template);
  const panes = activeWorkspace.panes;

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* Pane toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.sm, padding: `${t.spacing.xs} ${t.spacing.md}`, borderBottom: `1px solid ${t.colors.border.subtle}`, background: t.colors.bg.secondary, height: '30px', flexShrink: 0 }}>
        <span style={{ fontSize: t.fontSize.xxs, color: t.colors.text.muted }}>
          {panes.filter((p) => p.tty && terminals[p.tty!] && !isClosed(terminals[p.tty!])).length} live · {panes.length} panes
        </span>
        <div style={{ flex: 1 }} />
        {expandedPane && (
          <button
            style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), fontSize: t.fontSize.xxs }}
            onClick={() => onExpandPane(null)}
            title="Collapse all"
          >
            <Minimize2 size={10} /> Unmaximize
          </button>
        )}
      </div>

      <div style={gridStyle}>
        {panes.map((pane) => {
          const entry = pane.tty ? terminals[pane.tty] : undefined;
          const closed = pane.tty ? isClosed(entry || minTerminal(pane.tty)) : true;
          const status = pane.tty ? deriveTaskStatus(pane.tty, entry, closed) : 'empty';
          const label = statusLabel(status);
          const isExpanded = expandedPane === pane.id;
          const isSelected = selectedPane === pane.id;

          return (
            <div
              key={pane.id}
              style={{
                display: 'flex', flexDirection: 'column',
                border: `1px solid ${isSelected ? t.colors.accent.primary : t.colors.border.subtle}`,
                borderRadius: '4px',
                overflow: 'hidden',
                background: t.colors.bg.secondary,
                minHeight: '80px',
                minWidth: '120px',
                ...(isExpanded
                  ? { position: 'fixed', inset: '40px 0 0 0', zIndex: 50 }
                  : {}),
              }}
              onClick={() => onSelectPane(pane.id)}
              title={`${pane.id} — ${label.text}`}
            >
              {/* Pane header */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: '4px',
                padding: `2px ${t.spacing.sm}`,
                background: t.colors.bg.tertiary,
                height: '22px', flexShrink: 0,
                fontSize: t.fontSize.xxs,
                color: t.colors.text.secondary,
                cursor: 'pointer',
              }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: label.color, flexShrink: 0 }} title={label.text} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {entry ? termName(entry) : 'empty'}
                </span>
                {pane.tty && entry?.agent && (
                  <span style={{
                    ...badgeBase(t),
                    flexShrink: 0,
                    fontSize: '9px', padding: '0 4px', height: '14px', lineHeight: '14px',
                  }}>
                    {cleanModel(entry.agent) || entry.agent}
                  </span>
                )}
                {pane.tty && entry?.tokens?.tokens_input != null && entry.tokens.tokens_input > 0 && (
                  <span style={{ fontSize: '9px', color: t.colors.text.muted, flexShrink: 0 }}>
                    {formatTokens(entry.tokens.tokens_input + (entry.tokens.tokens_output || 0))}
                  </span>
                )}
                <div style={{ flex: 1 }} />
                {/* Quick actions */}
                {pane.tty && (
                  <span
                    role="button"
                    onClick={(e) => { e.stopPropagation(); onExpandPane(isExpanded ? null : pane.id); }}
                    style={{ cursor: 'pointer', color: t.colors.text.muted, display: 'flex' }}
                    title={isExpanded ? 'Collapse' : 'Maximize'}
                  >
                    {isExpanded ? <Minimize2 size={10} /> : <Maximize2 size={10} />}
                  </span>
                )}
              </div>

              {/* Terminal content */}
              {pane.tty ? (
                <div style={{
                  flex: 1, position: 'relative', background: t.colors.bg.primary,
                  minHeight: 0, minWidth: 0,
                  display: 'flex', flexDirection: 'column',
                }}>
                  <TerminalAnchor sessionId={pane.tty} />
                </div>
              ) : (
                <div style={{
                  flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: t.colors.text.muted, fontSize: t.fontSize.xs,
                }}>
                  Click to assign terminal
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}