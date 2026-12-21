'use client';

import React, { useState, useMemo } from 'react';
import { CliLogo } from '@/lib/cliLogos';
import { baseName } from '@/lib/format';
import { TerminalManager } from '@/terminal/TerminalManager';
import type { SessionContext } from '@/jarvis/types';
import type { LayoutPreset, RightRailTab } from './notchState';
import {
  extractTelemetry,
  type WorkbenchAgentItem,
  type WorkbenchTier,
} from './stageModel';
import {
  Zap,
  ArrowUpRight,
  Check,
  X,
  RotateCcw,
  Terminal,
  FileCode,
  Send,
  Plus,
} from 'lucide-react';

export interface RightRailProps {
  open: boolean;
  tab: RightRailTab;
  onSetTab: (tab: RightRailTab) => void;
  agents: WorkbenchAgentItem[];
  stagePaneIds: Set<string>;
  focusedAgent: WorkbenchAgentItem | null;
  blockerCount: number;
  layoutPreset: LayoutPreset;
  sessionContexts: Record<string, SessionContext>;
  onJumpToBlocker: () => void;
  onFocusAgent: (paneId: string, tty: string) => void;
  onInspectAgent: (paneId: string, tty: string) => void;
  onApproveBlocker: (agent: WorkbenchAgentItem) => Promise<void> | void;
  onRejectBlocker: (agent: WorkbenchAgentItem) => Promise<void> | void;
  onRetryBlocker: (agent: WorkbenchAgentItem) => Promise<void> | void;
  onSendQuickInput: (tty: string, text: string) => Promise<void> | void;
  onOpenFile: (path: string, name: string) => void;
  onAddPane?: () => void;
}

function tierBadgeClass(tier: WorkbenchTier): string {
  switch (tier) {
    case 'ASKING':
      return 'rail-status-pill st-ASKING';
    case 'ERROR':
      return 'rail-status-pill st-ERROR';
    case 'RUNNING':
      return 'rail-status-pill st-RUNNING';
    default:
      return 'rail-status-pill st-IDLE';
  }
}

export function RightRail({
  open,
  tab,
  onSetTab,
  agents,
  stagePaneIds,
  focusedAgent,
  blockerCount,
  layoutPreset,
  sessionContexts,
  onJumpToBlocker,
  onFocusAgent,
  onInspectAgent,
  onApproveBlocker,
  onRejectBlocker,
  onRetryBlocker,
  onSendQuickInput,
  onOpenFile,
  onAddPane,
}: RightRailProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const focusedContext = useMemo(() => {
    if (!focusedAgent) return undefined;
    return (
      sessionContexts[focusedAgent.pane.tty] ||
      (focusedAgent.entry?.session_id
        ? sessionContexts[focusedAgent.entry.session_id]
        : undefined)
    );
  }, [focusedAgent, sessionContexts]);

  const focusedTelemetry = useMemo(() => {
    if (!focusedAgent) return null;
    return extractTelemetry({
      cli: focusedAgent.cli,
      cliName: focusedAgent.cliName,
      entry: focusedAgent.entry,
      context: focusedContext,
      elapsedStr: focusedAgent.elapsedStr,
      lastTaskDurationStr: focusedAgent.lastTaskDurationStr,
      layoutPreset,
    });
  }, [focusedAgent, focusedContext, layoutPreset]);

  const recentActivityLines = useMemo(() => {
    if (!focusedAgent) return [];
    const fromCtx = (focusedContext?.recentActivity || []).filter(Boolean);
    if (fromCtx.length > 0) return fromCtx.slice(0, 5);

    const liveLines = TerminalManager.lastLines(focusedAgent.pane.tty, 8)
      .map((l) => l.trim())
      .filter(Boolean);
    if (liveLines.length > 0) return liveLines.slice(-4);

    const preview = (
      focusedAgent.entry?.live_output ||
      focusedAgent.entry?.opencode_status?.last_text ||
      ''
    )
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    return preview.slice(-4);
  }, [focusedAgent, focusedContext]);

  const touchedFiles = useMemo(() => {
    const files = focusedContext?.relevantFiles || [];
    return files.filter((f) => typeof f === 'string' && f.trim().length > 0);
  }, [focusedContext]);

  const handleSubmitQuickInput = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!focusedAgent || sending) return;
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    try {
      await onSendQuickInput(focusedAgent.pane.tty, text);
      setDraft('');
    } finally {
      setSending(false);
    }
  };

  return (
    <aside
      className={`right-rail${open ? '' : ' is-collapsed'}`}
      aria-label="Workbench Unified Rail"
      aria-hidden={!open}
    >
      {blockerCount > 0 && (
        <button
          type="button"
          className="rail-blocker-header"
          onClick={onJumpToBlocker}
          title="Jump to next blocker (⌘⇧B)"
        >
          <span className="rail-blocker-label">
            <Zap size={13} />
            <span>
              {blockerCount} blocker{blockerCount === 1 ? '' : 's'}
            </span>
          </span>
          <span className="rail-blocker-next">Next · ⌘⇧B</span>
        </button>
      )}

      <div className="rail-tabs" role="tablist" aria-label="Right Rail Tabs">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'agents'}
          className={`rail-tab${tab === 'agents' ? ' is-active' : ''}`}
          onClick={() => onSetTab('agents')}
        >
          Agents ({agents.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'inspector'}
          className={`rail-tab${tab === 'inspector' ? ' is-active' : ''}`}
          onClick={() => onSetTab('inspector')}
        >
          Inspector
        </button>
      </div>

      {tab === 'agents' ? (
        <div className="rail-scroll" role="tabpanel" aria-label="Agents List">
          {agents.length === 0 ? (
            <div className="rail-empty">
              <span>No active terminals in this workspace.</span>
              {onAddPane && (
                <button
                  type="button"
                  className="rail-action-btn primary"
                  onClick={onAddPane}
                >
                  <Plus size={12} />
                  <span>Spawn Terminal</span>
                </button>
              )}
            </div>
          ) : (
            agents.map((agent, index) => {
              const isFocused = focusedAgent?.pane.id === agent.pane.id;
              const isOnStage = stagePaneIds.has(agent.pane.id);
              const metaParts = [
                agent.cliName || agent.cli,
                isOnStage ? 'ON STAGE' : 'OFF STAGE',
                agent.elapsedStr,
              ].filter(Boolean);
              return (
                <div
                  key={agent.pane.id}
                  role="button"
                  tabIndex={0}
                  className={`rail-agent-card state-${agent.tier}${isFocused ? ' active' : ''}`}
                  onClick={() => onFocusAgent(agent.pane.id, agent.pane.tty)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onFocusAgent(agent.pane.id, agent.pane.tty);
                    }
                  }}
                >
                  <div className="rail-card-top">
                    <div className="rail-card-identity">
                      <span className="rail-priority-idx">#{index + 1}</span>
                      <CliLogo cli={agent.logoCli} size={13} />
                      <span className="rail-card-title" title={agent.displayName}>
                        {agent.displayName}
                      </span>
                    </div>
                    <span className={tierBadgeClass(agent.tier)}>
                      <span className="rail-status-dot" />
                      <span>{agent.tier}</span>
                    </span>
                  </div>

                  {agent.tailLine && (
                    <div className="rail-card-tail" title={agent.tailLine}>
                      {agent.tailLine}
                    </div>
                  )}

                  <div className="rail-card-foot">
                    <span className="rail-card-meta" title={metaParts.join(' · ')}>
                      {metaParts.join(' · ')}
                    </span>
                    <button
                      type="button"
                      className="rail-inspect-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectAgent(agent.pane.id, agent.pane.tty);
                      }}
                      title={`Inspect ${agent.displayName}`}
                    >
                      <span>Inspect</span>
                      <ArrowUpRight size={11} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="rail-inspector-wrap" role="tabpanel" aria-label="Agent Inspector">
          {!focusedAgent ? (
            <div className="rail-scroll">
              <div className="rail-empty">
                <span>Select or spawn an agent to inspect telemetry and context.</span>
                {onAddPane && (
                  <button
                    type="button"
                    className="rail-action-btn primary"
                    onClick={onAddPane}
                  >
                    <Plus size={12} />
                    <span>Spawn Terminal</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="rail-scroll">
                <div className="rail-inspector-header">
                  <div className="rail-card-top">
                    <div className="rail-card-identity">
                      <CliLogo cli={focusedAgent.logoCli} size={14} />
                      <span className="rail-card-title" title={focusedAgent.displayName}>
                        {focusedAgent.displayName}
                      </span>
                    </div>
                    <span className={tierBadgeClass(focusedAgent.tier)}>
                      <span className="rail-status-dot" />
                      <span>{focusedAgent.tier}</span>
                    </span>
                  </div>
                  <div className="rail-inspector-meta">
                    {[
                      focusedAgent.cliName || focusedAgent.cli,
                      stagePaneIds.has(focusedAgent.pane.id) ? 'ON STAGE' : 'OFF STAGE',
                      focusedAgent.elapsedStr,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>

                {focusedAgent.tier === 'ASKING' && (
                  <div className="rail-blocker-gate is-asking">
                    <div className="rail-blocker-gate-title">
                      Waiting for approval or input
                    </div>
                    {focusedAgent.blockerReason && (
                      <div className="rail-blocker-gate-desc">{focusedAgent.blockerReason}</div>
                    )}
                    <div className="rail-blocker-gate-actions">
                      <button
                        type="button"
                        className="rail-action-btn approve"
                        onClick={() => void onApproveBlocker(focusedAgent)}
                      >
                        <Check size={12} />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        className="rail-action-btn reject"
                        onClick={() => void onRejectBlocker(focusedAgent)}
                      >
                        <X size={12} />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                )}

                {focusedAgent.tier === 'ERROR' && (
                  <div className="rail-blocker-gate is-error">
                    <div className="rail-blocker-gate-title">Session stopped or failed</div>
                    {focusedAgent.blockerReason && (
                      <div className="rail-blocker-gate-desc">{focusedAgent.blockerReason}</div>
                    )}
                    <div className="rail-blocker-gate-actions">
                      <button
                        type="button"
                        className="rail-action-btn retry"
                        onClick={() => void onRetryBlocker(focusedAgent)}
                      >
                        <RotateCcw size={12} />
                        <span>Retry</span>
                      </button>
                      <button
                        type="button"
                        className="rail-action-btn"
                        onClick={() => onFocusAgent(focusedAgent.pane.id, focusedAgent.pane.tty)}
                      >
                        <Terminal size={12} />
                        <span>Focus TTY</span>
                      </button>
                    </div>
                  </div>
                )}

                {focusedTelemetry && (
                  <div className="rail-inspector-box">
                    <div className="rail-inspector-section-label">Telemetry</div>
                    <div className="rail-inspector-kv">
                      <span>Runtime</span>
                      <code>{focusedTelemetry.runtime}</code>
                    </div>
                    <div className="rail-inspector-kv">
                      <span>Workspace / Branch</span>
                      <code>{focusedTelemetry.workspaceBranch}</code>
                    </div>
                    <div className="rail-inspector-kv">
                      <span>Elapsed</span>
                      <code>{focusedTelemetry.elapsed}</code>
                    </div>
                    <div className="rail-inspector-kv">
                      <span>Stage Preset</span>
                      <code>{focusedTelemetry.presetLabel}</code>
                    </div>
                  </div>
                )}

                <div className="rail-inspector-box">
                  <div className="rail-inspector-section-label">Context &amp; Activity</div>
                  {focusedContext?.currentTaskTitle && (
                    <div className="rail-context-task">{focusedContext.currentTaskTitle}</div>
                  )}
                  <div className="rail-context-activity">
                    {focusedContext?.currentActivity ||
                      focusedAgent.entry?.session_summary ||
                      focusedAgent.tailLine ||
                      'Idle — ready for prompt'}
                  </div>
                  {recentActivityLines.length > 0 && (
                    <div className="rail-activity-list">
                      {recentActivityLines.map((line, i) => (
                        <div key={`${i}-${line.slice(0, 16)}`} className="rail-activity-line">
                          {line}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rail-inspector-box">
                  <div className="rail-inspector-section-label">Touched Files</div>
                  {touchedFiles.length === 0 ? (
                    <div className="rail-muted-hint">No touched files recorded yet</div>
                  ) : (
                    <div className="rail-files-list">
                      {touchedFiles.map((filePath) => {
                        const fileName = baseName(filePath) || filePath;
                        return (
                          <button
                            key={filePath}
                            type="button"
                            className="rail-file-btn"
                            title={filePath}
                            onClick={() => onOpenFile(filePath, fileName)}
                          >
                            <FileCode size={12} />
                            <span className="rail-file-name">{fileName}</span>
                            <span className="rail-file-path">{filePath}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <form className="rail-quick-input-form" onSubmit={(e) => void handleSubmitQuickInput(e)}>
                <input
                  type="text"
                  className="rail-quick-input"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={`Message ${focusedAgent.displayName}…`}
                  aria-label="Send prompt to focused agent"
                  disabled={sending}
                />
                <button
                  type="submit"
                  className="rail-send-btn"
                  disabled={sending || !draft.trim()}
                  title="Send prompt (↵)"
                >
                  <Send size={11} />
                  <span>Send ↵</span>
                </button>
              </form>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
