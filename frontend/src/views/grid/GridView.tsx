'use client';

import { useMemo, useState, useEffect } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { scrollbarStyle, buttonBase, buttonSize, buttonVariant } from '@/lib/theme';
import type { UnifiedTerminal } from '@/types';
import type { Workspace } from '@/lib/workspace';
import { templateCols, GRID_GAP } from '@/lib/workspace';
import { TerminalAnchor } from '@/components/terminal/TerminalPool';
import { isClosed } from '@/lib/format';
import { deriveTaskStatus, statusLabel, minTerminal } from '@/lib/status';
import { Maximize2, Minimize2, Plus, X } from 'lucide-react';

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
  onAddPane: () => void;
  onRemovePane: (paneId: string) => void;
}

export function GridView({
  activeWorkspace, terminals, expandedPane, selectedPane,
  onExpandPane, onSelectPane, onAddPane, onRemovePane,
}: Props) {
  const { theme: t } = useTheme();
  // Live status refresh — re-derives pane status every 500ms so the status
  // dots track the sidecar without waiting on a push event.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((v) => v + 1), 500);
    return () => window.clearInterval(id);
  }, []);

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

  const panes = activeWorkspace?.panes ?? [];

  // Per-pane derived state. `tick` is a real dependency here — bumping it is
  // what re-runs `deriveTaskStatus` against the latest terminal data.
  const paneRows = useMemo(
    () =>
      panes.map((pane) => {
        const entry = pane.tty ? terminals[pane.tty] : undefined;
        const closed = pane.tty ? isClosed(entry || minTerminal(pane.tty)) : true;
        const status = pane.tty ? deriveTaskStatus(pane.tty, entry, closed) : 'empty';
        return { pane, entry, label: statusLabel(status) };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [panes, terminals, tick]
  );

  if (!activeWorkspace) {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: t.colors.text.muted }}>
        No workspace selected
      </div>
    );
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* Pane toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.sm, padding: `${t.spacing.xs} ${t.spacing.md}`, borderBottom: `1px solid ${t.colors.border.subtle}`, background: t.colors.bg.secondary, height: '30px', flexShrink: 0 }}>
        <span style={{ fontSize: t.fontSize.xxs, color: t.colors.text.muted }}>
          {paneRows.filter((r) => !r.label.text.includes('empty')).length} live · {panes.length} panes
        </span>
        <div style={{ flex: 1 }} />
        <button
          onClick={onAddPane}
          title="Add terminal"
          style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), fontSize: t.fontSize.xxs }}
        >
          <Plus size={10} /> Add
        </button>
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
        {paneRows.map(({ pane, label }) => {
          // Skip empty panes — no point rendering a useless box.
          if (!pane.tty) return null;
          const isExpanded = expandedPane === pane.id;
          const isSelected = selectedPane === pane.id;

          return (
            <div
              key={pane.id}
              style={{
                display: 'flex', flexDirection: 'column',
                position: 'relative',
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
              {/* Floating controls (top-right). These were a 22px header bar
                  above the terminal, which read as a stray box over the shell
                  prompt. Absolutely positioned so they overlay the corner and
                  take zero vertical space above the prompt. */}
              <div style={{
                position: 'absolute', top: '4px', right: '4px', zIndex: 10,
                display: 'flex', alignItems: 'center', gap: '4px',
                opacity: 0.55, transition: 'opacity 0.12s',
              }}
                onMouseEnter={(e) => { e.currentTarget.style.opacity = '1'; }}
                onMouseLeave={(e) => { e.currentTarget.style.opacity = '0.55'; }}
              >
                <span
                  title={label.text}
                  style={{
                    width: 6, height: 6, borderRadius: '50%',
                    background: label.color, flexShrink: 0,
                    boxShadow: '0 0 3px rgba(0,0,0,0.9)',
                  }}
                />
                {pane.tty && (
                  <span
                    role="button"
                    onClick={(e) => { e.stopPropagation(); onExpandPane(isExpanded ? null : pane.id); }}
                    style={{
                      cursor: 'pointer', display: 'flex', alignItems: 'center',
                      background: 'rgba(10,10,10,0.75)', borderRadius: '3px', padding: '2px',
                      color: t.colors.text.muted,
                    }}
                    title={isExpanded ? 'Collapse' : 'Maximize'}
                  >
                    {isExpanded ? <Minimize2 size={10} /> : <Maximize2 size={10} />}
                  </span>
                )}
                {panes.length > 1 && (
                  <span
                    role="button"
                    onClick={(e) => { e.stopPropagation(); onRemovePane(pane.id); }}
                    style={{
                      cursor: 'pointer', display: 'flex', alignItems: 'center',
                      background: 'rgba(10,10,10,0.75)', borderRadius: '3px', padding: '2px',
                      color: t.colors.text.muted,
                    }}
                    title="Close pane"
                  >
                    <X size={10} />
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
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}