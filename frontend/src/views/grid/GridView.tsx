'use client';

import { useMemo, useState, useEffect, useCallback, useRef, memo } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { getTerminalSurfaceBg } from '@/lib/theme';
import type { UnifiedTerminal } from '@/types';
import type { Workspace, Pane, GridMode, TemplateKey } from '@/lib/workspace';
import { TerminalAnchor } from '@/components/terminal/TerminalPool';
import { CliLogo } from '@/lib/cliLogos';
import { isClosed, cleanModel } from '@/lib/format';
import {
  deriveTaskStatus,
  statusLabel,
  getTerminalWorkDuration,
  type TermStatus,
} from '@/lib/status';
import { TerminalManager } from '@/terminal/TerminalManager';
import { detectCLI } from '@/jarvis/adapters';
import { detectTerminalPrompt } from '@/jarvis/terminalPromptDetector';
import { sessionContextStore } from '@/jarvis/contextStore';
import type { SessionContext } from '@/jarvis/types';
import { isTauri, tauri } from '@/lib/tauri';
import { extractDropPaths } from '@/terminal/dropPaths';
import {
  Plus,
  GripVertical,
  Maximize2,
  Minimize2,
  X,
  SquareTerminal,
  ArrowUpRight,
  Check,
  RotateCcw,
  Terminal,
  Command,
} from 'lucide-react';
import { GridNotch } from './GridNotch';
import {
  loadNotchState,
  subscribeNotchState,
  updateNotchState,
  type LayoutPreset,
  type RightRailTab,
  type NotchBounds,
  type NotchState,
} from './notchState';
import {
  deriveWorkbenchTier,
  sortWorkbenchAgents,
  selectStageAgents,
  findNextBlocker,
  extractTailLine,
  isBlockerTier,
  presetMaxPanes,
  type WorkbenchAgentItem,
  type WorkbenchTier,
} from './stageModel';
import { RightRail } from './RightRail';

export const GRID_TEMPLATES: { key: TemplateKey; label: string; count: number }[] = [
  { key: 1, label: 'Single (1)', count: 1 },
  { key: 2, label: 'Split (2)', count: 2 },
  { key: 4, label: 'Quad (4)', count: 4 },
  { key: 6, label: 'Six (6)', count: 6 },
  { key: 8, label: 'Eight (8)', count: 8 },
  { key: 10, label: 'Ten (10)', count: 10 },
  { key: 12, label: 'Twelve (12)', count: 12 },
  { key: 14, label: 'Fourteen (14)', count: 14 },
  { key: 16, label: 'Sixteen (16)', count: 16 },
];

export const MAX_GRID_TERMINALS = 16;

interface Props {
  activeWorkspace?: Workspace;
  workspaces: Workspace[];
  terminals: Record<string, UnifiedTerminal>;
  expandedPane: string | null;
  selectedPane: string | null;
  focusedTerminal?: string | null;
  onSelectTerminal?: (id: string | null) => void;
  onExpandPane: (id: string | null) => void;
  onSelectPane: (id: string | null) => void;
  onToast: (msg: string, error?: boolean) => void;
  onOpenFile: (path: string, name: string) => void;
  onRemovePane: (paneId: string) => void;
  onReorderPanes?: (
    workspaceId: string,
    fromPaneOrIndex: string | number,
    toPaneOrIndex: string | number,
    position?: 'before' | 'after' | 'swap',
  ) => void;
  onDropToTerminal?: (sessionId: string, paths: string[]) => void;
  onRenameTerminal?: (idOrTty: string, newLabel: string) => void;
  onAddPane?: (targetSlotIndex?: number) => void;
  onSetPaneSizeMode?: (paneId: string, mode: GridMode) => void;
  onSetWorkspaceTemplate?: (template: TemplateKey) => void;
  onSetWorkspaceLayoutMode?: (mode: GridMode) => void;
  layoutPreset?: LayoutPreset;
  onSetLayoutPreset?: (preset: LayoutPreset) => void;
  rightRailOpen?: boolean;
  onSetRightRailOpen?: (open: boolean) => void;
  rightRailTab?: RightRailTab;
  onSetRightRailTab?: (tab: RightRailTab) => void;
  onOpenCommandPalette?: () => void;
}

interface PreviewOverride {
  tier?: WorkbenchTier;
  status?: TermStatus;
  tailLine?: string;
}

const IDLE_CLI_IDS = ['', 'shell', 'zsh', 'bash', 'sh', 'fish', 'node', 'nodejs'];
function resolveLogoCli(rawCli: string, agent: string): string {
  const c = (rawCli || '').toLowerCase();
  if (!IDLE_CLI_IDS.includes(c)) return c;
  return agent || c;
}

function tierDisplayColor(tier: WorkbenchTier, statusColor: string): string {
  switch (tier) {
    case 'ASKING':
      return '#f59e0b';
    case 'ERROR':
      return '#ef4444';
    case 'RUNNING':
      return '#4ade80';
    default:
      return statusColor || '#94a3b8';
  }
}

/** Ticks once a second only while a terminal is running or asking. */
const LiveDuration = memo(function LiveDuration({
  tty,
  status,
}: {
  tty: string;
  status: TermStatus;
}) {
  const live = status === 'running' || status === 'asking';
  const [durationStr, setDurationStr] = useState(
    () => getTerminalWorkDuration(tty, status).durationStr,
  );

  useEffect(() => {
    const update = () => {
      setDurationStr(getTerminalWorkDuration(tty, status).durationStr);
    };
    update();
    if (!live) return;
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [tty, status, live]);

  if (!durationStr) return null;
  return <span>{durationStr}</span>;
});

interface GridCardProps {
  agent: WorkbenchAgentItem;
  isExpanded: boolean;
  isSelected: boolean;
  focusedTerminal?: string | null;
  isDraggingThis: boolean;
  isDraggingAny: boolean;
  isOverThis: boolean;
  dropPosition: 'before' | 'after' | null;
  totalPanes: number;
  tuiActive: boolean;
  onFocusAgent: (paneId: string, tty: string) => void;
  onInspectAgent: (paneId: string, tty: string) => void;
  onExpandPane: (id: string | null) => void;
  onRemovePane: (paneId: string) => void;
  onApproveBlocker: (agent: WorkbenchAgentItem) => Promise<void> | void;
  onRejectBlocker: (agent: WorkbenchAgentItem) => Promise<void> | void;
  onRetryBlocker: (agent: WorkbenchAgentItem) => Promise<void> | void;
  onDragStart: (e: React.DragEvent, paneId: string) => void;
  onDragEnd: () => void;
  onDragOver: (e: React.DragEvent, paneId: string, position: 'before' | 'after') => void;
  onDragLeave: (e: React.DragEvent, paneId: string) => void;
  onDrop: (
    e: React.DragEvent,
    targetPaneId: string,
    position: 'before' | 'after',
    tty: string | null,
  ) => void;
  onRenameTerminal?: (idOrTty: string, newLabel: string) => void;
}

const GridCard = memo(function GridCard({
  agent,
  isExpanded,
  isSelected,
  focusedTerminal,
  isDraggingThis,
  isDraggingAny,
  isOverThis,
  dropPosition,
  totalPanes,
  tuiActive,
  onFocusAgent,
  onInspectAgent,
  onExpandPane,
  onRemovePane,
  onApproveBlocker,
  onRejectBlocker,
  onRetryBlocker,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  onRenameTerminal,
}: GridCardProps) {
  const { theme: t } = useTheme();
  const cardRef = useRef<HTMLDivElement>(null);
  const { pane, status, tier, cli, cliName, logoCli, displayName, model, entry } = agent;
  const [isEditing, setIsEditing] = useState(false);
  const [renameDraft, setRenameDraft] = useState(displayName);

  const label = statusLabel(status);
  const badgeColor = tierDisplayColor(tier, label.color);
  const isCardActive = isSelected || focusedTerminal === pane.tty;
  const showPreviewTranscript = !isTauri() && !TerminalManager.has(pane.tty);
  const previewContent =
    entry?.live_output || entry?.opencode_status?.last_text || agent.tailLine || '';

  useEffect(() => {
    if (!isEditing) setRenameDraft(displayName);
  }, [displayName, isEditing]);

  const commitRename = () => {
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== displayName && onRenameTerminal) {
      onRenameTerminal(pane.tty, trimmed);
    }
    setIsEditing(false);
  };

  const refitPane = () => {
    setTimeout(() => {
      TerminalManager.fitNow(pane.tty);
      TerminalManager.repaint(pane.tty);
      if (isTauri()) TerminalManager.focus(pane.tty);
    }, 50);
  };

  return (
    <div
      ref={cardRef}
      className={`ws-pane ws-pane-term state-${tier}${isExpanded ? ' ws-pane-expanded' : ''}${isCardActive ? ' ws-pane-selected' : ''}`}
      data-agent={cli}
      data-tto-session={pane.tty}
      data-drop-target="terminal"
      style={{
        position: 'relative',
        minWidth: 0,
        minHeight: 0,
        opacity: isExpanded ? 1 : isDraggingThis ? 0.35 : 1,
        transform: isExpanded ? 'none' : isDraggingThis ? 'scale(0.98)' : 'none',
        ...(isOverThis
          ? {
              border: `1.5px solid ${t.colors.accent.primary}`,
              boxShadow:
                dropPosition === 'before'
                  ? `inset 4px 0 0 0 ${t.colors.accent.primary}, 0 0 16px ${t.colors.accent.primary}35`
                  : `inset -4px 0 0 0 ${t.colors.accent.primary}, 0 0 16px ${t.colors.accent.primary}35`,
            }
          : isCardActive
            ? {
                boxShadow: `0 0 0 1px ${t.colors.accent.primary}, 0 0 14px ${t.colors.accent.primary}25`,
              }
            : {}),
      }}
      onClick={() => onFocusAgent(pane.id, pane.tty)}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const rect = cardRef.current?.getBoundingClientRect();
        if (rect) {
          const isHorizontal = rect.width >= rect.height;
          const ratio = isHorizontal
            ? (e.clientX - rect.left) / rect.width
            : (e.clientY - rect.top) / rect.height;
          onDragOver(e, pane.id, ratio < 0.5 ? 'before' : 'after');
        }
      }}
      onDragLeave={(e) => onDragLeave(e, pane.id)}
      onDrop={(e) => onDrop(e, pane.id, dropPosition || 'after', pane.tty)}
      title={`${displayName} — ${tier}`}
    >
      <div className="ws-pane-head">
        <div className="ws-pane-head-primary">
          {!isExpanded && (
            <span
              draggable={!isEditing}
              onDragStart={(e) => onDragStart(e, pane.id)}
              onDragEnd={onDragEnd}
              title="Drag to reorder terminal"
              style={{
                display: 'flex',
                alignItems: 'center',
                color: t.colors.text.muted,
                opacity: 0.6,
                cursor: isEditing ? 'default' : 'grab',
                flexShrink: 0,
              }}
            >
              <GripVertical size={13} />
            </span>
          )}

          <CliLogo cli={logoCli} size={13} />

          <div className="ws-pane-title">
            <span className="ws-pane-agent">{cliName || cli}</span>
            {model && <span className="ws-pane-model">{model}</span>}
            {isEditing ? (
              <input
                type="text"
                value={renameDraft}
                autoFocus
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  if (e.key === 'Escape') {
                    setRenameDraft(displayName);
                    setIsEditing(false);
                  }
                }}
                onClick={(e) => e.stopPropagation()}
                style={{
                  background: '#111',
                  border: '1px solid #38bdf8',
                  borderRadius: '3px',
                  color: '#fff',
                  fontSize: '11px',
                  padding: '0 4px',
                  outline: 'none',
                  fontFamily: 'inherit',
                  minWidth: 0,
                  maxWidth: '200px',
                }}
              />
            ) : (
              <span
                className="ws-pane-id ws-pane-title-text"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setIsEditing(true);
                }}
                title={`${displayName} (double-click to rename)`}
              >
                {displayName}
              </span>
            )}
            {tuiActive && (
              <span
                title="Full-screen TUI"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  color: t.colors.text.muted,
                  flexShrink: 0,
                  opacity: 0.85,
                }}
              >
                <SquareTerminal size={12} />
              </span>
            )}
          </div>
        </div>

        <div className="ws-pane-head-actions">
          <span
            className={`ws-pane-tier-pill tier-${tier}`}
            style={{
              background: `${badgeColor}18`,
              borderColor: `${badgeColor}45`,
              color: badgeColor,
            }}
          >
            <span
              className="ws-pane-tier-dot"
              style={{
                background: badgeColor,
                boxShadow:
                  tier === 'RUNNING' || tier === 'ASKING' ? `0 0 5px ${badgeColor}` : 'none',
              }}
            />
            <span>{tier}</span>
            {(status === 'running' || status === 'asking') && (
              <LiveDuration tty={pane.tty} status={status} />
            )}
          </span>

          <button
            type="button"
            className="ws-pane-icon-btn wide"
            onClick={(e) => {
              e.stopPropagation();
              onInspectAgent(pane.id, pane.tty);
            }}
            title="Inspect agent in Right Rail"
          >
            <span>Inspect</span>
            <ArrowUpRight size={11} />
          </button>

          {isExpanded ? (
            <button
              type="button"
              className="ws-pane-icon-btn wide"
              onClick={(e) => {
                e.stopPropagation();
                onExpandPane(null);
                refitPane();
              }}
              title="Restore stage layout (Esc)"
            >
              <Minimize2 size={12} />
              <span>Restore</span>
            </button>
          ) : (
            <button
              type="button"
              className="ws-pane-icon-btn"
              onClick={(e) => {
                e.stopPropagation();
                onFocusAgent(pane.id, pane.tty);
                onExpandPane(pane.id);
                refitPane();
              }}
              title="Zoom pane (⌘⇧Z)"
            >
              <Maximize2 size={12} />
            </button>
          )}

          {totalPanes > 1 && (
            <button
              type="button"
              className="ws-pane-icon-btn danger"
              onClick={(e) => {
                e.stopPropagation();
                onRemovePane(pane.id);
              }}
              title="Close terminal"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {tier === 'ASKING' && (
        <div
          className="ws-pane-asking-banner"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="asking-banner-content">
            <span className="asking-banner-badge">ASKING</span>
            <span className="asking-banner-text">
              {agent.blockerReason || agent.tailLine || 'Waiting for approval or input'}
            </span>
          </div>
          <div className="asking-banner-actions">
            <button
              type="button"
              className="btn-asking-allow"
              onClick={(e) => {
                e.stopPropagation();
                void onApproveBlocker(agent);
              }}
            >
              <Check size={11} />
              <span>Approve</span>
            </button>
            <button
              type="button"
              className="btn-asking-deny"
              onClick={(e) => {
                e.stopPropagation();
                void onRejectBlocker(agent);
              }}
            >
              <X size={11} />
              <span>Reject</span>
            </button>
          </div>
        </div>
      )}

      {tier === 'ERROR' && (
        <div
          className="ws-pane-error-banner"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="error-banner-content">
            <span className="error-banner-badge">ERROR</span>
            <span className="error-banner-text">
              {agent.blockerReason || agent.tailLine || 'Session stopped or failed'}
            </span>
          </div>
          <div className="error-banner-actions">
            <button
              type="button"
              className="btn-error-retry"
              onClick={(e) => {
                e.stopPropagation();
                void onRetryBlocker(agent);
              }}
            >
              <RotateCcw size={11} />
              <span>Retry</span>
            </button>
            <button
              type="button"
              className="btn-error-focus"
              onClick={(e) => {
                e.stopPropagation();
                onFocusAgent(pane.id, pane.tty);
              }}
            >
              <Terminal size={11} />
              <span>Focus</span>
            </button>
          </div>
        </div>
      )}

      <div
        className="term-pane-slot"
        style={{
          flex: 1,
          position: 'relative',
          height: '100%',
          minHeight: 0,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: getTerminalSurfaceBg(t),
          pointerEvents: isDraggingAny ? 'none' : 'auto',
        }}
      >
        <TerminalAnchor sessionId={pane.tty} />
        {showPreviewTranscript && previewContent && (
          <div className="ws-preview-transcript" aria-label="Preview terminal output">
            <pre>{previewContent}</pre>
          </div>
        )}
      </div>
    </div>
  );
});

export function GridView({
  activeWorkspace,
  terminals,
  expandedPane,
  selectedPane,
  focusedTerminal,
  onSelectTerminal,
  onExpandPane,
  onSelectPane,
  onToast,
  onOpenFile,
  onRemovePane,
  onReorderPanes,
  onDropToTerminal,
  onRenameTerminal,
  onAddPane,
  layoutPreset,
  onSetLayoutPreset,
  rightRailOpen,
  onSetRightRailOpen,
  rightRailTab,
  onSetRightRailTab,
  onOpenCommandPalette,
}: Props) {
  const { theme: t } = useTheme();

  const [notchState, setNotchState] = useState<NotchState>(() => loadNotchState());
  useEffect(() => subscribeNotchState(setNotchState), []);

  const effectiveLayoutPreset: LayoutPreset = layoutPreset ?? notchState.layoutPreset;
  const effectiveRightRailOpen: boolean = rightRailOpen ?? notchState.rightRailOpen;
  const effectiveRightRailTab: RightRailTab = rightRailTab ?? notchState.rightRailTab;

  const handleSetLayoutPreset = useCallback(
    (preset: LayoutPreset) => {
      if (onSetLayoutPreset) {
        onSetLayoutPreset(preset);
      } else {
        updateNotchState((prev) => ({ ...prev, layoutPreset: preset }));
      }
    },
    [onSetLayoutPreset],
  );

  const handleSetRightRailOpen = useCallback(
    (open: boolean) => {
      if (onSetRightRailOpen) {
        onSetRightRailOpen(open);
      } else {
        updateNotchState((prev) => ({ ...prev, rightRailOpen: open }));
      }
    },
    [onSetRightRailOpen],
  );

  const handleSetRightRailTab = useCallback(
    (tab: RightRailTab) => {
      if (onSetRightRailTab) {
        onSetRightRailTab(tab);
      } else {
        updateNotchState((prev) => ({ ...prev, rightRailTab: tab }));
      }
    },
    [onSetRightRailTab],
  );

  const [sessionContexts, setSessionContexts] = useState<Record<string, SessionContext>>(() =>
    sessionContextStore.getAll(),
  );
  const [liveTick, setLiveTick] = useState(0);
  const [previewOverrides, setPreviewOverrides] = useState<Record<string, PreviewOverride>>({});

  useEffect(() => {
    const unsub = sessionContextStore.subscribe((contexts) => {
      setSessionContexts({ ...contexts });
    });
    const timer = window.setInterval(() => {
      setLiveTick((n) => (n + 1) % 1_000_000);
    }, 1000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, []);

  const [draggedPaneId, setDraggedPaneId] = useState<string | null>(null);
  const [dragOverInfo, setDragOverInfo] = useState<{
    paneId: string;
    position: 'before' | 'after';
  } | null>(null);
  const currentDraggedPaneIdRef = useRef<string | null>(null);

  const stageContainerRef = useRef<HTMLDivElement>(null);
  const settleTimerRef = useRef<number | null>(null);
  const [stageBounds, setStageBounds] = useState<NotchBounds | undefined>(undefined);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth - 348 : 1092,
    height: typeof window !== 'undefined' ? window.innerHeight - 76 : 824,
  }));

  const measureStageBounds = useCallback(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const next: NotchBounds = {
      left: Math.round(rect.left),
      top: Math.round(rect.top),
      right: Math.round(rect.right),
      bottom: Math.round(rect.bottom),
    };
    setStageBounds((prev) =>
      prev &&
      prev.left === next.left &&
      prev.top === next.top &&
      prev.right === next.right &&
      prev.bottom === next.bottom
        ? prev
        : next,
    );
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    setStageSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
  }, []);

  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    measureStageBounds();
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            measureStageBounds();
          })
        : null;
    ro?.observe(el);
    const onWinResize = () => measureStageBounds();
    window.addEventListener('resize', onWinResize);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', onWinResize);
    };
  }, [measureStageBounds]);

  const rawPanes = useMemo(() => activeWorkspace?.panes ?? [], [activeWorkspace?.panes]);
  const rawPanesRef = useRef(rawPanes);
  rawPanesRef.current = rawPanes;

  useEffect(() => {
    if (expandedPane && !rawPanes.some((p) => p.id === expandedPane && p.tty)) {
      onExpandPane(null);
    }
  }, [expandedPane, rawPanes, onExpandPane]);

  const workbenchAgents = useMemo(() => {
    void liveTick;
    const items: WorkbenchAgentItem[] = [];

    for (let slotIndex = 0; slotIndex < rawPanes.length; slotIndex++) {
      const pane = rawPanes[slotIndex];
      if (!pane || !pane.tty) continue;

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
      const override = !isTauri() ? previewOverrides[tty] : undefined;
      const status: TermStatus = override?.status ?? meta.status;
      const tier: WorkbenchTier =
        override?.tier ?? deriveWorkbenchTier(status, entry, lines);

      const agentName = entry?.agent?.trim() || '';
      const rawModel = entry?.model || entry?.tokens?.model || entry?.opencode_model || '';
      const shortModel = rawModel ? cleanModel(rawModel) : '';
      const logoCli = resolveLogoCli(entry?.cli || meta.cli, agentName);

      const defaultName =
        meta.cliName && meta.cli !== 'shell'
          ? `${meta.cliName} · ${slotIndex + 1}`
          : entry?.session_name || entry?.pane_title || `Terminal ${slotIndex + 1}`;
      const displayName =
        pane.label ||
        meta.autoName ||
        entry?.current_task?.description ||
        defaultName;

      const tailLine = override?.tailLine ?? extractTailLine(lines, entry);
      const ctx =
        sessionContexts[tty] ||
        (entry?.session_id ? sessionContexts[entry.session_id] : undefined);
      const blockerReason =
        tier === 'ASKING'
          ? tailLine || entry?.opencode_status?.last_text || 'Waiting for confirmation'
          : tier === 'ERROR'
            ? ctx?.errors?.[0]?.message ||
              (entry?.rust_status === 'exited' || entry?.rust_status === 'killed'
                ? `Process ${entry.rust_status}`
                : entry?.current_task?.status
                  ? `Task ${entry.current_task.status}`
                  : tailLine || 'Session stopped')
            : undefined;

      items.push({
        pane: pane as Pane & { tty: string },
        slotIndex,
        entry,
        status,
        tier,
        cli: meta.cli,
        cliName: meta.cliName,
        logoCli,
        displayName,
        model: shortModel || undefined,
        elapsedStr: meta.duration?.durationStr || '',
        lastTaskDurationStr: meta.duration?.lastTaskDurationStr,
        tailLine,
        isBlocker: isBlockerTier(tier),
        blockerReason,
        cwd: ctx?.cwd || entry?.cwd,
      });
    }

    return sortWorkbenchAgents(items);
  }, [rawPanes, terminals, sessionContexts, liveTick, previewOverrides]);

  const blockerCount = useMemo(
    () => workbenchAgents.filter((a) => a.isBlocker).length,
    [workbenchAgents],
  );

  const focusedId = selectedPane ?? focusedTerminal ?? null;
  const focusedAgent = useMemo(() => {
    if (workbenchAgents.length === 0) return null;
    if (focusedId) {
      const match = workbenchAgents.find(
        (a) => a.pane.id === focusedId || a.pane.tty === focusedId,
      );
      if (match) return match;
    }
    return workbenchAgents[0];
  }, [workbenchAgents, focusedId]);

  const isZoomed = Boolean(expandedPane);
  const maxStagePanes = presetMaxPanes(effectiveLayoutPreset);

  const visibleStageAgents = useMemo(
    () => selectStageAgents(workbenchAgents, isZoomed ? expandedPane : focusedId, maxStagePanes, isZoomed),
    [workbenchAgents, expandedPane, focusedId, maxStagePanes, isZoomed],
  );

  const stagePaneIds = useMemo(
    () => new Set(visibleStageAgents.map((a) => a.pane.id)),
    [visibleStageAgents],
  );

  const visibleStageKey = useMemo(
    () => visibleStageAgents.map((a) => `${a.pane.id}:${a.pane.tty}`).join('|'),
    [visibleStageAgents],
  );

  const refitVisibleTerminals = useCallback(() => {
    for (const [tty] of TerminalManager.handles) {
      if (TerminalManager.isParked(tty)) continue;
      TerminalManager.fitNow(tty);
      TerminalManager.repaint(tty);
    }
  }, []);

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      measureStageBounds();
      refitVisibleTerminals();
    });
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      measureStageBounds();
      refitVisibleTerminals();
    }, 220);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
    };
  }, [
    effectiveLayoutPreset,
    expandedPane,
    effectiveRightRailOpen,
    stageSize.width,
    stageSize.height,
    visibleStageKey,
    measureStageBounds,
    refitVisibleTerminals,
  ]);

  useEffect(() => {
    if (!isTauri()) return;
    const visibleTtys = new Set(visibleStageAgents.map((a) => a.pane.tty));
    for (const pane of rawPanesRef.current) {
      if (!pane.tty) continue;
      TerminalManager.setVisible(pane.tty, visibleTtys.has(pane.tty)).catch(() => {});
    }
  }, [visibleStageAgents, visibleStageKey]);

  useEffect(() => {
    if (!isTauri() || !focusedAgent?.pane.tty) return;
    const tty = focusedAgent.pane.tty;
    if (!visibleStageAgents.some((a) => a.pane.tty === tty)) return;
    const activeEl = document.activeElement;
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        (activeEl as HTMLElement).isContentEditable)
    ) {
      return;
    }
    const raf = requestAnimationFrame(() => {
      TerminalManager.focus(tty);
    });
    return () => cancelAnimationFrame(raf);
  }, [focusedAgent?.pane.id, focusedAgent?.pane.tty, visibleStageKey, visibleStageAgents]);

  const focusAgent = useCallback(
    (paneId: string, tty: string) => {
      onSelectPane(paneId);
      if (tty && onSelectTerminal) {
        onSelectTerminal(tty);
      }
      if (expandedPane !== null && expandedPane !== paneId) {
        onExpandPane(paneId);
      }
      if (tty && isTauri()) {
        TerminalManager.focus(tty);
        requestAnimationFrame(() => {
          TerminalManager.focus(tty);
        });
      }
    },
    [onSelectPane, onSelectTerminal, expandedPane, onExpandPane],
  );

  const inspectAgent = useCallback(
    (paneId: string, tty: string) => {
      focusAgent(paneId, tty);
      if (!effectiveRightRailOpen) {
        handleSetRightRailOpen(true);
      }
      handleSetRightRailTab('inspector');
    },
    [focusAgent, effectiveRightRailOpen, handleSetRightRailOpen, handleSetRightRailTab],
  );

  const handleToggleZoom = useCallback(() => {
    if (expandedPane) {
      onExpandPane(null);
      return;
    }
    const targetId = focusedAgent?.pane.id ?? visibleStageAgents[0]?.pane.id ?? null;
    if (targetId) {
      onExpandPane(targetId);
    }
  }, [expandedPane, onExpandPane, focusedAgent, visibleStageAgents]);

  const handleJumpToBlocker = useCallback(() => {
    const next = findNextBlocker(
      workbenchAgents,
      focusedAgent?.pane.id ?? focusedTerminal ?? null,
    );
    if (!next) {
      onToast('No active blockers');
      return;
    }
    focusAgent(next.pane.id, next.pane.tty);
  }, [workbenchAgents, focusedAgent, focusedTerminal, focusAgent, onToast]);

  const handleApproveBlocker = useCallback(
    async (agent: WorkbenchAgentItem) => {
      const tty = agent.pane.tty;
      if (!isTauri()) {
        setPreviewOverrides((prev) => ({
          ...prev,
          [tty]: {
            tier: 'RUNNING',
            status: 'running',
            tailLine: 'Approved prompt action (preview)',
          },
        }));
        onToast(`Approved ${agent.displayName} (preview)`);
        return;
      }

      try {
        const lines = TerminalManager.lastLines(tty, 45);
        const detected = detectTerminalPrompt(lines, agent.cliName);
        if (detected && detected.options.length > 0) {
          const opt =
            detected.options.find((o) => o.polarity === 'affirmative') ||
            detected.options.find((o) => o.polarity === 'always') ||
            detected.options[0];
          if (opt.navigationMode === 'arrow' && typeof opt.optionIndex === 'number') {
            await TerminalManager.sendMenuSelection(tty, opt.value, {
              arrowSteps: opt.optionIndex - (detected.selectedIndex ?? 0),
            });
          } else {
            await TerminalManager.sendMenuSelection(tty, opt.value, { enter: true });
          }
        } else {
          const joined = lines.join('\n');
          if (/^\s*(?:[>❯]\s*)?1[.)]\s+/m.test(joined)) {
            await TerminalManager.sendMenuSelection(tty, '1', { enter: true });
          } else {
            await TerminalManager.sendMenuSelection(tty, 'y', { enter: true });
          }
        }
        onToast(`Approved ${agent.displayName}`);
      } catch (err) {
        onToast(
          `Approve failed: ${err instanceof Error ? err.message : String(err)}`,
          true,
        );
      }
    },
    [onToast],
  );

  const handleRejectBlocker = useCallback(
    async (agent: WorkbenchAgentItem) => {
      const tty = agent.pane.tty;
      if (!isTauri()) {
        setPreviewOverrides((prev) => ({
          ...prev,
          [tty]: {
            tier: 'IDLE',
            status: 'idle',
            tailLine: 'Rejected prompt action (preview)',
          },
        }));
        onToast(`Rejected ${agent.displayName} (preview)`);
        return;
      }

      try {
        const lines = TerminalManager.lastLines(tty, 45);
        const detected = detectTerminalPrompt(lines, agent.cliName);
        if (detected && detected.options.length > 0) {
          const neg = detected.options.find((o) => o.polarity === 'negative');
          if (neg) {
            if (neg.navigationMode === 'arrow' && typeof neg.optionIndex === 'number') {
              await TerminalManager.sendMenuSelection(tty, neg.value, {
                arrowSteps: neg.optionIndex - (detected.selectedIndex ?? 0),
              });
            } else {
              await TerminalManager.sendMenuSelection(tty, neg.value, { enter: true });
            }
          } else if (detected.type === 'confirm') {
            await TerminalManager.sendMenuSelection(tty, 'n', { enter: true });
          } else {
            await TerminalManager.sendMenuSelection(tty, 'escape', { enter: false });
          }
        } else {
          const joined = lines.join('\n');
          if (/^\s*(?:[>❯]\s*)?1[.)]\s+/m.test(joined)) {
            await TerminalManager.sendMenuSelection(tty, 'escape', { enter: false });
          } else {
            await TerminalManager.sendMenuSelection(tty, 'n', { enter: true });
          }
        }
        onToast(`Rejected ${agent.displayName}`);
      } catch (err) {
        onToast(
          `Reject failed: ${err instanceof Error ? err.message : String(err)}`,
          true,
        );
      }
    },
    [onToast],
  );

  const handleRetryBlocker = useCallback(
    async (agent: WorkbenchAgentItem) => {
      const tty = agent.pane.tty;
      if (!isTauri()) {
        setPreviewOverrides((prev) => ({
          ...prev,
          [tty]: {
            tier: 'RUNNING',
            status: 'running',
            tailLine: 'Retrying session (preview)...',
          },
        }));
        onToast(`Retried ${agent.displayName} (preview)`);
        return;
      }

      try {
        if (
          agent.status === 'closed' ||
          agent.entry?.rust_status === 'exited' ||
          agent.entry?.rust_status === 'killed'
        ) {
          await tauri.restart(tty);
          await TerminalManager.attachToPty(tty);
          focusAgent(agent.pane.id, tty);
        } else {
          focusAgent(agent.pane.id, tty);
          await TerminalManager.sendPrompt(tty, '');
        }
        onToast(`Retried ${agent.displayName}`);
      } catch (err) {
        onToast(
          `Retry failed: ${err instanceof Error ? err.message : String(err)}`,
          true,
        );
      }
    },
    [focusAgent, onToast],
  );

  const handleSendQuickInput = useCallback(
    async (tty: string, text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (!isTauri()) {
        setPreviewOverrides((prev) => ({
          ...prev,
          [tty]: {
            tier: 'RUNNING',
            status: 'running',
            tailLine: `> ${trimmed}`,
          },
        }));
        onToast('Sent prompt (preview)');
        return;
      }

      try {
        await TerminalManager.sendPrompt(tty, trimmed);
        onToast('Sent prompt to terminal');
      } catch (err) {
        onToast(
          `Send failed: ${err instanceof Error ? err.message : String(err)}`,
          true,
        );
      }
    },
    [onToast],
  );

  const handleDragStart = useCallback((e: React.DragEvent, paneId: string) => {
    currentDraggedPaneIdRef.current = paneId;
    setDraggedPaneId(paneId);
    try {
      e.dataTransfer.setData('application/x-tto-grid-pane', paneId);
    } catch {}
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleDragOver = useCallback(
    (e: React.DragEvent, paneId: string, position: 'before' | 'after') => {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      setDragOverInfo((prev) => {
        if (prev?.paneId === paneId && prev.position === position) return prev;
        return { paneId, position };
      });
    },
    [],
  );

  const handleDragLeave = useCallback((e: React.DragEvent, paneId: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setDragOverInfo((prev) => (prev?.paneId === paneId ? null : prev));
  }, []);

  const handleDrop = useCallback(
    (
      e: React.DragEvent,
      targetPaneId: string,
      position: 'before' | 'after',
      tty: string | null,
    ) => {
      e.preventDefault();
      e.stopPropagation();

      const fromPaneId =
        e.dataTransfer.getData('application/x-tto-grid-pane') ||
        currentDraggedPaneIdRef.current;
      currentDraggedPaneIdRef.current = null;
      setDraggedPaneId(null);
      setDragOverInfo(null);

      if (fromPaneId && fromPaneId !== targetPaneId) {
        if (activeWorkspace && onReorderPanes) {
          onReorderPanes(activeWorkspace.id, fromPaneId, targetPaneId, position);
          setTimeout(() => {
            refitVisibleTerminals();
          }, 80);
        }
        return;
      }

      const paths = extractDropPaths(e.dataTransfer);
      if (paths.length > 0 && onDropToTerminal && tty) {
        onDropToTerminal(tty, paths);
      }
    },
    [activeWorkspace, onReorderPanes, onDropToTerminal, refitVisibleTerminals],
  );

  const handleDragEnd = useCallback(() => {
    currentDraggedPaneIdRef.current = null;
    setDraggedPaneId(null);
    setDragOverInfo(null);
  }, []);

  if (!activeWorkspace) {
    return (
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: t.colors.text.muted,
        }}
      >
        No workspace selected
      </div>
    );
  }

  return (
    <div className="workbench-shell">
      <div className="workbench-main">
        <div className="session-pill-bar" role="navigation" aria-label="Workspace Sessions">
          <div className="session-pill-list">
            {workbenchAgents.length === 0 ? (
              <span className="session-pill-empty">No active sessions</span>
            ) : (
              workbenchAgents.map((agent, index) => {
                const isFocused = focusedAgent?.pane.id === agent.pane.id;
                const isOnStage = stagePaneIds.has(agent.pane.id);
                return (
                  <button
                    key={agent.pane.id}
                    type="button"
                    className={`session-pill state-${agent.tier}${isFocused ? ' active' : ''}`}
                    onClick={() => focusAgent(agent.pane.id, agent.pane.tty)}
                    title={`${agent.displayName} · ${agent.tier} (⌘${index + 1})`}
                  >
                    <span className="session-pill-idx">#{index + 1}</span>
                    <span className={`session-pill-dot state-${agent.tier}`} />
                    <CliLogo cli={agent.logoCli} size={12} />
                    <span className="session-pill-name">{agent.displayName}</span>
                    <span className="session-pill-meta">
                      {agent.elapsedStr || agent.tier}
                    </span>
                    {isOnStage && <span className="session-pill-stage-tag">STAGE</span>}
                  </button>
                );
              })
            )}
          </div>
          {onOpenCommandPalette && (
            <button
              type="button"
              className="session-pill-cmdk"
              onClick={onOpenCommandPalette}
              title="Open Command Palette (⌘K / Ctrl+Shift+K)"
            >
              <Command size={11} />
              <span>⌘K</span>
            </button>
          )}
        </div>

        <div
          ref={stageContainerRef}
          className="stage-wrapper"
          data-notch-dock={
            notchState.mode === 'island' && (notchState.dock === 'top' || notchState.dock === 'bottom')
              ? notchState.dock
              : notchState.mode === 'rail' && (notchState.dock === 'left' || notchState.dock === 'right')
                ? notchState.dock
                : 'none'
          }
        >
          {workbenchAgents.length === 0 ? (
            <div className="stage-empty-state">
              <div className="stage-empty-title">No active terminals in {activeWorkspace.name}</div>
              <div className="stage-empty-sub">
                Spawn a terminal session to begin orchestrating agents on the Stage.
              </div>
              {onAddPane && (
                <button
                  type="button"
                  className="stage-spawn-cta"
                  onClick={() => onAddPane()}
                >
                  <Plus size={14} />
                  <span>Spawn Terminal</span>
                </button>
              )}
            </div>
          ) : (
            <div
              className={`stage-grid${isZoomed ? ' has-expanded' : ''}`}
              data-preset={isZoomed ? '1up' : effectiveLayoutPreset}
              data-count={visibleStageAgents.length}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
              }}
            >
              {visibleStageAgents.map((agent) => {
                const isExpanded = expandedPane === agent.pane.id;
                const isSelected = selectedPane === agent.pane.id;
                const isDraggingThis = draggedPaneId === agent.pane.id;
                const isOverThis = dragOverInfo?.paneId === agent.pane.id && !isDraggingThis;
                const dropPosition = isOverThis ? dragOverInfo?.position || null : null;
                const tuiActive = TerminalManager.isTui(agent.pane.tty);

                return (
                  <GridCard
                    key={agent.pane.id}
                    agent={agent}
                    isExpanded={isExpanded}
                    isSelected={isSelected}
                    focusedTerminal={focusedTerminal}
                    isDraggingThis={isDraggingThis}
                    isDraggingAny={Boolean(draggedPaneId)}
                    isOverThis={isOverThis}
                    dropPosition={dropPosition}
                    totalPanes={workbenchAgents.length}
                    tuiActive={tuiActive}
                    onFocusAgent={focusAgent}
                    onInspectAgent={inspectAgent}
                    onExpandPane={onExpandPane}
                    onRemovePane={onRemovePane}
                    onApproveBlocker={handleApproveBlocker}
                    onRejectBlocker={handleRejectBlocker}
                    onRetryBlocker={handleRetryBlocker}
                    onDragStart={handleDragStart}
                    onDragEnd={handleDragEnd}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onRenameTerminal={onRenameTerminal}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>

      <RightRail
        open={effectiveRightRailOpen}
        tab={effectiveRightRailTab}
        onSetTab={handleSetRightRailTab}
        agents={workbenchAgents}
        stagePaneIds={stagePaneIds}
        focusedAgent={focusedAgent}
        blockerCount={blockerCount}
        layoutPreset={effectiveLayoutPreset}
        sessionContexts={sessionContexts}
        onJumpToBlocker={handleJumpToBlocker}
        onFocusAgent={focusAgent}
        onInspectAgent={inspectAgent}
        onApproveBlocker={handleApproveBlocker}
        onRejectBlocker={handleRejectBlocker}
        onRetryBlocker={handleRetryBlocker}
        onSendQuickInput={handleSendQuickInput}
        onOpenFile={onOpenFile}
        onAddPane={onAddPane ? () => onAddPane() : undefined}
      />

      <GridNotch
        filledCount={workbenchAgents.length}
        maxCount={4}
        blockerCount={blockerCount}
        layoutPreset={effectiveLayoutPreset}
        onSetLayoutPreset={handleSetLayoutPreset}
        isZoomed={isZoomed}
        onToggleZoom={handleToggleZoom}
        onJumpToBlocker={handleJumpToBlocker}
        onAddPane={onAddPane ? () => onAddPane() : undefined}
        rightRailOpen={effectiveRightRailOpen}
        onToggleRightRail={() => handleSetRightRailOpen(!effectiveRightRailOpen)}
        rightRailTab={effectiveRightRailTab}
        bounds={stageBounds}
      />
    </div>
  );
}
