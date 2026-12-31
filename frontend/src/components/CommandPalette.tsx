'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Command,
  LayoutGrid,
  Maximize2,
  Minimize2,
  PanelRight,
  SlidersHorizontal,
  CircleDot,
  Monitor,
  Terminal,
  Code2,
  Building2,
  Activity,
  Zap,
  Plus,
  Eraser,
  Sparkles,
  Mic,
  ListChecks,
  OctagonAlert,
} from 'lucide-react';
import { loadAiSettings, saveAiSettings, subscribeAiSettings } from '@/lib/aiSettings';
import { useActionBus } from '@/lib/actionBus';
import type { View, Workspace } from '@/lib/workspace';
import type { UnifiedTerminal } from '@/types';
import { isClosed, cleanModel } from '@/lib/format';
import { deriveTaskStatus, getTerminalWorkDuration } from '@/lib/status';
import { TerminalManager } from '@/terminal/TerminalManager';
import { detectCLI } from '@/jarvis/adapters';
import { CliLogo } from '@/lib/cliLogos';
import type { LayoutPreset, NotchMode, RightRailTab } from '@/views/grid/notchState';
import {
  deriveWorkbenchTier,
  sortWorkbenchAgents,
  extractTailLine,
  isBlockerTier,
  type WorkbenchTier,
} from '@/views/grid/stageModel';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  view: View;
  layoutPreset: LayoutPreset;
  isZoomed: boolean;
  rightRailOpen: boolean;
  rightRailTab: RightRailTab;
  notchMode: NotchMode;
  activeWorkspace?: Workspace;
  workspaces: Workspace[];
  terminals: Record<string, UnifiedTerminal>;
  focusedTerminal: string | null;
  blockerCount: number;
  onSetLayoutPreset: (preset: LayoutPreset) => void;
  onToggleZoom: () => void;
  onToggleRightRail: () => void;
  onToggleRightRailTab: () => void;
  onCycleNotchMode: () => void;
  onSwitchView: (view: View) => void;
  onJumpToBlocker: () => void;
  onAddPane: () => void | Promise<void>;
  onClearActiveTerminal: () => void;
  onSelectAgent: (workspaceId: string, paneId: string, tty: string) => void;
}

type PaletteCategory =
  | 'Layout Presets'
  | 'Panels & Notch'
  | 'Blocker Triage & Terminal Actions'
  | 'Skydive / Voice'
  | 'Live Agents / Sessions';

interface PaletteItem {
  id: string;
  category: PaletteCategory;
  label: string;
  subtitle?: string;
  shortcut?: string;
  keywords: string;
  badgeTier?: WorkbenchTier;
  active?: boolean;
  icon: React.ReactNode;
  run: () => void;
}

const IDLE_CLI_IDS = ['', 'shell', 'zsh', 'bash', 'sh', 'fish', 'node', 'nodejs'];
function resolveLogoCli(rawCli: string, agent: string): string {
  const c = (rawCli || '').toLowerCase();
  if (!IDLE_CLI_IDS.includes(c)) return c;
  return agent || c;
}

function tierBadgeStyle(tier: WorkbenchTier): React.CSSProperties {
  switch (tier) {
    case 'ASKING':
      return {
        color: '#fbbf24',
        background: 'rgba(245, 158, 11, 0.16)',
        border: '1px solid rgba(245, 158, 11, 0.45)',
      };
    case 'ERROR':
      return {
        color: '#f87171',
        background: 'rgba(239, 68, 68, 0.16)',
        border: '1px solid rgba(239, 68, 68, 0.45)',
      };
    case 'RUNNING':
      return {
        color: '#4ade80',
        background: 'rgba(34, 197, 94, 0.14)',
        border: '1px solid rgba(34, 197, 94, 0.35)',
      };
    default:
      return {
        color: '#94a3b8',
        background: 'rgba(148, 163, 184, 0.1)',
        border: '1px solid rgba(148, 163, 184, 0.25)',
      };
  }
}

export function CommandPalette({
  open,
  onClose,
  view,
  layoutPreset,
  isZoomed,
  rightRailOpen,
  rightRailTab,
  notchMode,
  activeWorkspace,
  workspaces,
  terminals,
  focusedTerminal,
  blockerCount,
  onSetLayoutPreset,
  onToggleZoom,
  onToggleRightRail,
  onToggleRightRailTab,
  onCycleNotchMode,
  onSwitchView,
  onJumpToBlocker,
  onAddPane,
  onClearActiveTerminal,
  onSelectAgent,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [skydiveEnabled, setSkydiveEnabled] = useState<boolean>(() => loadAiSettings().skydive.enabled);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    setSkydiveEnabled(loadAiSettings().skydive.enabled);
    return subscribeAiSettings((next) => {
      setSkydiveEnabled(next.skydive.enabled);
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    if (!open) return [];

    const layoutItems: PaletteItem[] = [
      {
        id: 'preset-1up',
        category: 'Layout Presets',
        label: '1-Up Zen',
        subtitle: 'Single hero pane full stage',
        shortcut: '⌘⇧1',
        keywords: 'layout preset 1up zen single focus',
        active: view === 'grid' && !isZoomed && layoutPreset === '1up',
        icon: <LayoutGrid size={14} />,
        run: () => onSetLayoutPreset('1up'),
      },
      {
        id: 'preset-2up',
        category: 'Layout Presets',
        label: '2-Up Diff',
        subtitle: 'Two panes side by side',
        shortcut: '⌘⇧2',
        keywords: 'layout preset 2up diff split two',
        active: view === 'grid' && !isZoomed && layoutPreset === '2up',
        icon: <LayoutGrid size={14} />,
        run: () => onSetLayoutPreset('2up'),
      },
      {
        id: 'preset-1plus2',
        category: 'Layout Presets',
        label: '1+2 Main & Stack',
        subtitle: 'Primary pane + 2 stacked',
        shortcut: '⌘⇧3',
        keywords: 'layout preset 1plus2 main stack three',
        active: view === 'grid' && !isZoomed && layoutPreset === '1plus2',
        icon: <LayoutGrid size={14} />,
        run: () => onSetLayoutPreset('1plus2'),
      },
      {
        id: 'preset-2x2',
        category: 'Layout Presets',
        label: '2×2 Quad',
        subtitle: 'Four panes in balanced quad',
        shortcut: '⌘⇧4',
        keywords: 'layout preset 2x2 quad four',
        active: view === 'grid' && !isZoomed && layoutPreset === '2x2',
        icon: <LayoutGrid size={14} />,
        run: () => onSetLayoutPreset('2x2'),
      },
      {
        id: 'toggle-zoom',
        category: 'Layout Presets',
        label: isZoomed ? 'Restore Stage from Zoom' : 'Toggle Pane Zoom',
        subtitle: isZoomed ? 'Return to tiled preset' : 'Maximize focused agent non-destructively',
        shortcut: '⌘⇧Z',
        keywords: 'zoom maximize restore pane stage',
        active: isZoomed,
        icon: isZoomed ? <Minimize2 size={14} /> : <Maximize2 size={14} />,
        run: () => onToggleZoom(),
      },
    ];

    const panelItems: PaletteItem[] = [
      {
        id: 'toggle-right-rail',
        category: 'Panels & Notch',
        label: rightRailOpen ? 'Hide Right Unified Rail' : 'Show Right Unified Rail',
        subtitle: `Currently ${rightRailOpen ? 'open' : 'collapsed'} (${rightRailTab})`,
        shortcut: '⌘\\',
        keywords: 'right rail panel sidebar toggle drawer',
        icon: <PanelRight size={14} />,
        run: () => onToggleRightRail(),
      },
      {
        id: 'switch-rail-tab',
        category: 'Panels & Notch',
        label:
          rightRailTab === 'agents'
            ? 'Switch Right Rail to Inspector Tab'
            : 'Switch Right Rail to Agents Tab',
        subtitle: 'Toggle [Agents | Inspector] tab',
        shortcut: '⌘I',
        keywords: 'rail tab agents inspector telemetry context',
        icon: <SlidersHorizontal size={14} />,
        run: () => onToggleRightRailTab(),
      },
      {
        id: 'cycle-notch-mode',
        category: 'Panels & Notch',
        label:
          notchMode === 'orb'
            ? 'Expand Floating Notch from Orb'
            : 'Minimize Floating Notch to Orb',
        subtitle: `Current notch mode: ${notchMode}`,
        shortcut: '⌘.',
        keywords: 'notch island rail orb cycle minimize expand',
        icon: <CircleDot size={14} />,
        run: () => onCycleNotchMode(),
      },
      {
        id: 'view-grid',
        category: 'Panels & Notch',
        label: 'Switch to Grid View',
        subtitle: '1+4+6 Unified Workbench Stage',
        keywords: 'view grid workbench stage',
        active: view === 'grid',
        icon: <LayoutGrid size={14} />,
        run: () => onSwitchView('grid'),
      },
      {
        id: 'view-workspace',
        category: 'Panels & Notch',
        label: 'Switch to Workspace View',
        subtitle: 'Full-screen tabbed terminal view',
        keywords: 'view workspace terminal tabs',
        active: view === 'workspace',
        icon: <Monitor size={14} />,
        run: () => onSwitchView('workspace'),
      },
      {
        id: 'view-ide',
        category: 'Panels & Notch',
        label: 'Switch to IDE View',
        subtitle: 'Code editor & integrated terminal',
        keywords: 'view ide editor code files',
        active: view === 'ide',
        icon: <Code2 size={14} />,
        run: () => onSwitchView('ide'),
      },
      {
        id: 'view-city',
        category: 'Panels & Notch',
        label: 'Switch to City View',
        subtitle: '3D Developer City overview',
        keywords: 'view city 3d developer',
        active: view === 'city',
        icon: <Building2 size={14} />,
        run: () => onSwitchView('city'),
      },
      {
        id: 'view-dashboard',
        category: 'Panels & Notch',
        label: 'Switch to Dashboard View',
        subtitle: 'Jarvis mission telemetry & overview',
        keywords: 'view dashboard jarvis overview telemetry',
        active: view === 'dashboard',
        icon: <Activity size={14} />,
        run: () => onSwitchView('dashboard'),
      },
    ];

    const triageItems: PaletteItem[] = [
      {
        id: 'jump-next-blocker',
        category: 'Blocker Triage & Terminal Actions',
        label: 'Jump to Next Blocker',
        subtitle:
          blockerCount > 0
            ? `${blockerCount} active blocker${blockerCount === 1 ? '' : 's'} (ASKING / ERROR)`
            : 'No active blockers in workspace',
        shortcut: '⌘⇧B',
        keywords: 'blocker asking error triage jump next',
        badgeTier: blockerCount > 0 ? 'ASKING' : undefined,
        icon: <Zap size={14} />,
        run: () => onJumpToBlocker(),
      },
      {
        id: 'spawn-terminal',
        category: 'Blocker Triage & Terminal Actions',
        label: 'Spawn New Terminal',
        subtitle: activeWorkspace ? `Add session to ${activeWorkspace.name}` : 'Create terminal',
        shortcut: '⌘T',
        keywords: 'spawn new terminal add pane tab session',
        icon: <Plus size={14} />,
        run: () => {
          void onAddPane();
        },
      },
      {
        id: 'clear-active-terminal',
        category: 'Blocker Triage & Terminal Actions',
        label: 'Clear Active Terminal',
        subtitle: focusedTerminal ? `Clear scrollback for ${focusedTerminal}` : 'No terminal focused',
        keywords: 'clear active terminal scrollback reset buffer',
        icon: <Eraser size={14} />,
        run: () => onClearActiveTerminal(),
      },
    ];

    const skydiveItems: PaletteItem[] = [
      {
        id: 'skydive-toggle-engine',
        category: 'Skydive / Voice',
        label: skydiveEnabled ? 'Disable Skydive Engine' : 'Enable Skydive Engine',
        subtitle: skydiveEnabled
          ? 'Disarm voice wake-word & Freefall automation'
          : 'Arm Skydive voice & Freefall automation engine',
        keywords: 'skydive freefall voice engine toggle enable disable arm disarm',
        active: skydiveEnabled,
        icon: <Sparkles size={14} />,
        run: () => {
          const current = loadAiSettings();
          const nextEnabled = !current.skydive.enabled;
          saveAiSettings({
            ...current,
            skydive: { ...current.skydive, enabled: nextEnabled },
          });
          useActionBus.getState().setHudState(nextEnabled ? 'armed' : 'disarmed');
        },
      },
      {
        id: 'skydive-open-studio',
        category: 'Skydive / Voice',
        label: 'Open Wake-Word & Skill Training Studio',
        subtitle: 'Train custom wake phrase, test chimes, and manage voice skills',
        keywords: 'skydive wake word studio skill training microphone voice chime',
        icon: <Mic size={14} />,
        run: () => {
          useActionBus.getState().setStudioOpen(true);
        },
      },
      {
        id: 'skydive-open-timeline',
        category: 'Skydive / Voice',
        label: 'Open Skydive Action Timeline',
        subtitle: 'Inspect dispatched actions, approve pending commands, or review dry-runs',
        keywords: 'skydive action timeline drawer history audit approval log',
        icon: <ListChecks size={14} />,
        run: () => {
          useActionBus.getState().setDrawerOpen(true);
        },
      },
      {
        id: 'skydive-kill-switch',
        category: 'Skydive / Voice',
        label: 'Emergency Kill Switch',
        subtitle: 'Immediately halt all running Skydive actions and send Ctrl+C to terminals',
        keywords: 'skydive emergency kill switch stop abort halt panic',
        badgeTier: 'ERROR',
        icon: <OctagonAlert size={14} />,
        run: () => {
          useActionBus.getState().triggerKillSwitch();
        },
      },
    ];

    const buildAgentsForWs = (ws: Workspace) => {
      const raw = ws.panes
        .map((pane, slotIndex) => {
          if (!pane || !pane.tty) return null;
          const tty = pane.tty;
          const entry = terminals[tty];
          const closed = entry ? isClosed(entry) : false;
          const meta = TerminalManager.getTerminalMetadata(
            tty,
            entry,
            closed,
            detectCLI,
            deriveTaskStatus,
            getTerminalWorkDuration,
            'shell',
          );
          const lines = TerminalManager.lastLines(tty, 45);
          const tier = deriveWorkbenchTier(meta.status, entry, lines);
          const agentName = entry?.agent?.trim() || '';
          const logoCli = resolveLogoCli(entry?.cli || meta.cli, agentName);
          const rawModel = entry?.model || entry?.tokens?.model || entry?.opencode_model || '';
          const model = rawModel ? cleanModel(rawModel) : '';
          const defaultName =
            meta.cliName && meta.cli !== 'shell'
              ? `${meta.cliName} · ${slotIndex + 1}`
              : entry?.session_name || entry?.pane_title || `Terminal ${slotIndex + 1}`;
          const displayName =
            pane.label ||
            meta.autoName ||
            entry?.current_task?.description ||
            defaultName;
          const tailLine = extractTailLine(lines, entry);

          return {
            paneId: pane.id,
            tty,
            slotIndex,
            tier,
            isBlocker: isBlockerTier(tier),
            cliName: meta.cliName || meta.cli,
            logoCli,
            model,
            displayName,
            tailLine,
            wsId: ws.id,
            wsName: ws.name,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      return sortWorkbenchAgents(raw);
    };

    const agentItems: PaletteItem[] = [];
    const activeId = activeWorkspace?.id;
    const orderedWorkspaces = activeWorkspace
      ? [activeWorkspace, ...workspaces.filter((w) => w.id !== activeId)]
      : workspaces;

    for (const ws of orderedWorkspaces) {
      const isCurrentWs = ws.id === activeId;
      const sorted = buildAgentsForWs(ws);
      sorted.forEach((ag, idx) => {
        const badgePrefix = isCurrentWs ? `#${idx + 1} · ` : `${ws.name} · `;
        const subtitleParts = [ag.cliName, ag.model, ag.tailLine].filter(Boolean);
        agentItems.push({
          id: `agent-${ws.id}-${ag.paneId}`,
          category: 'Live Agents / Sessions',
          label: `${badgePrefix}${ag.displayName}`,
          subtitle: subtitleParts.join(' · '),
          shortcut: isCurrentWs && idx < 9 ? `⌘${idx + 1}` : undefined,
          keywords: `agent session ${ag.displayName} ${ag.cliName} ${ag.tier} ${ag.wsName} ${ag.tty} ${ag.tailLine}`,
          badgeTier: ag.tier,
          active: ag.tty === focusedTerminal,
          icon:
            ag.logoCli === 'shell' || ag.logoCli === 'zsh' || ag.logoCli === 'bash' ? (
              <Terminal size={13} />
            ) : (
              <CliLogo cli={ag.logoCli} size={13} />
            ),
          run: () => onSelectAgent(ag.wsId, ag.paneId, ag.tty),
        });
      });
    }

    return [...layoutItems, ...panelItems, ...triageItems, ...skydiveItems, ...agentItems];
  }, [
    open,
    view,
    layoutPreset,
    isZoomed,
    rightRailOpen,
    rightRailTab,
    notchMode,
    activeWorkspace,
    workspaces,
    terminals,
    focusedTerminal,
    blockerCount,
    skydiveEnabled,
    onSetLayoutPreset,
    onToggleZoom,
    onToggleRightRail,
    onToggleRightRailTab,
    onCycleNotchMode,
    onSwitchView,
    onJumpToBlocker,
    onAddPane,
    onClearActiveTerminal,
    onSelectAgent,
  ]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const terms = q.split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      const hay = `${item.label} ${item.subtitle || ''} ${item.category} ${item.keywords}`.toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
  }, [items, query]);

  useEffect(() => {
    setActiveIndex((prev) => {
      if (filteredItems.length === 0) return 0;
      return Math.max(0, Math.min(prev, filteredItems.length - 1));
    });
  }, [filteredItems.length]);

  useEffect(() => {
    const row = rowRefs.current[activeIndex];
    if (row) {
      row.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  if (!open) return null;

  const executeItem = (item: PaletteItem) => {
    onClose();
    item.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredItems.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredItems[activeIndex];
      if (target) {
        executeItem(target);
      }
    }
  };

  // Group filtered items by category while preserving flat index
  const categories: PaletteCategory[] = [
    'Layout Presets',
    'Panels & Notch',
    'Blocker Triage & Terminal Actions',
    'Skydive / Voice',
    'Live Agents / Sessions',
  ];

  let flatCursor = 0;

  return (
    <div
      className="cmd-palette-overlay"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        className="cmd-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cmd-palette-header">
          <span className="cmd-palette-icon" aria-hidden="true">
            <Command size={16} />
          </span>
          <input
            ref={inputRef}
            type="text"
            className="cmd-palette-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Type a command, layout preset, or agent session…"
            aria-label="Search commands and agents"
          />
          <span className="cmd-palette-esc">ESC</span>
        </div>

        <div className="cmd-palette-body" role="listbox" aria-label="Command Palette Results">
          {filteredItems.length === 0 ? (
            <div className="cmd-palette-empty">
              No matching commands or live agents for &ldquo;{query}&rdquo;
            </div>
          ) : (
            categories.map((cat, catIdx) => {
              const catItems = filteredItems.filter((it) => it.category === cat);
              if (catItems.length === 0) return null;
              const showDivider =
                catIdx > 0 &&
                categories
                  .slice(0, catIdx)
                  .some((prevCat) => filteredItems.some((it) => it.category === prevCat));

              return (
                <React.Fragment key={cat}>
                  {showDivider && <div className="cmd-palette-divider" />}
                  <div
                    style={{
                      padding: '4px 14px 3px',
                      fontSize: '10px',
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: '0.06em',
                      color: 'var(--muted)',
                    }}
                  >
                    {cat}
                  </div>
                  {catItems.map((item) => {
                    const idx = flatCursor++;
                    const isRowActive = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          rowRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isRowActive}
                        className={`cmd-palette-row${isRowActive ? ' active' : ''}`}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => executeItem(item)}
                      >
                        <span className="cmd-palette-action-icon">{item.icon}</span>
                        <span
                          className="cmd-palette-action-label"
                          style={{
                            minWidth: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '1px',
                          }}
                        >
                          <span
                            style={{
                              color: isRowActive || item.active ? 'var(--text)' : undefined,
                              fontWeight: item.active ? 600 : 500,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.label}
                          </span>
                          {item.subtitle && (
                            <span
                              style={{
                                fontSize: '11px',
                                color: 'var(--muted)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {item.subtitle}
                            </span>
                          )}
                        </span>
                        {item.badgeTier && (
                          <span
                            style={{
                              ...tierBadgeStyle(item.badgeTier),
                              fontSize: '9.5px',
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: '9999px',
                              letterSpacing: '0.04em',
                              flexShrink: 0,
                            }}
                          >
                            {item.badgeTier}
                          </span>
                        )}
                        {item.shortcut && (
                          <span
                            className="cmd-palette-file-path"
                            style={{
                              padding: '1px 5px',
                              borderRadius: '4px',
                              border: '1px solid var(--border)',
                              background: 'var(--bg)',
                              fontSize: '10.5px',
                            }}
                          >
                            {item.shortcut}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </React.Fragment>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
