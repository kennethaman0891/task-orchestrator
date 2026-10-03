'use client';

import { useMemo, useState, useEffect } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { scrollbarStyle } from '@/lib/theme';
import type { UnifiedTerminal } from '@/types';
import type { Workspace } from '@/lib/workspace';
import { templateCols, GRID_GAP } from '@/lib/workspace';
import { TerminalAnchor } from '@/components/terminal/TerminalPool';
import { isClosed } from '@/lib/format';
import { deriveTaskStatus, statusLabel, minTerminal } from '@/lib/status';
import { Maximize2, Minimize2, X } from 'lucide-react';
import { extractDropPaths } from '@/terminal/dropPaths';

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
  onRemovePane: (paneId: string) => void;
  onDropToTerminal?: (sessionId: string, paths: string[]) => void;
}

export function GridView({
  activeWorkspace, terminals, expandedPane, selectedPane,
  onExpandPane, onSelectPane, onRemovePane, onDropToTerminal,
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
      {/* Terminals fill the FULL height — the old "pane toolbar" row (live
          count / + Add / Unmaximize) was removed on purpose: adding terminals
          now happens from the sidebar, and unmaximize is available on each
          tile's floating controls, so nothing was lost by dropping the bar. */}
      <div style={gridStyle}>
        {paneRows.map(({ pane, label }) => {
          // Skip empty panes — no point rendering a useless box.
          if (!pane.tty) return null;
          const isExpanded = expandedPane === pane.id;
          const isSelected = selectedPane === pane.id;

          return (
            <div
              key={pane.id}
              className="term-pane"
              data-tto-session={pane.tty}
              data-drop-target="terminal"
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
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const paths = extractDropPaths(e.dataTransfer);
                if (paths.length > 0 && onDropToTerminal && pane.tty) {
                  onDropToTerminal(pane.tty, paths);
                }
              }}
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
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = 'rgba(239, 68, 68, 0.35)';
                      e.currentTarget.style.color = '#f87171';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'rgba(10,10,10,0.75)';
                      e.currentTarget.style.color = t.colors.text.muted;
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