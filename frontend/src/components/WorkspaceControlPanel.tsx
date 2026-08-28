import { useMemo, useState, useRef, useEffect } from 'react';
import type { Workspace } from '../workspace';
import type { UnifiedTerminal } from '../types';
import { isClosed, formatTokens, cleanModel } from '../lib/format';

export type ViewMode = 'focus' | 'split' | 'grid';

interface Props {
  workspaces: Workspace[];
  activeId: string;
  terminals: Record<string, UnifiedTerminal>;
  focusedTerminal: string | null;
  viewMode: ViewMode;
  onSelectTerminal: (sessionId: string) => void;
  onSetViewMode: (mode: ViewMode) => void;
  onNewTerminal: () => void;
  onRenameTerminal: (sessionId: string, name: string) => void;
  /** Switch the active workspace (wires up the workspace dropdown). */
  onSelectWorkspace?: (id: string) => void;
  /** Token usage summary from the sidecar. */
  tokenUsage?: { totals: { used: number; available: number; left: number } } | null;
}

/**
 * Right-side workspace control panel (~35-40% width).
 *
 * Sections:
 *   1. Workspace selector dropdown
 *   2. View mode toggle (Focus / Split / Grid)
 *   3. Terminal list (compact rows, NOT cards)
 *   4. Selected terminal details
 *   5. Task summary
 *   6. Token usage summary
 */
export function WorkspaceControlPanel({
  workspaces,
  activeId,
  terminals,
  focusedTerminal,
  viewMode,
  onSelectTerminal,
  onSetViewMode,
  onNewTerminal,
  onRenameTerminal,
  onSelectWorkspace,
  tokenUsage,
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const editRef = useRef<HTMLInputElement>(null);
  // Optimistic local renames — applied immediately, overridden when sidecar broadcasts
  const [renamedMap, setRenamedMap] = useState<Record<string, string>>({});

  useEffect(() => {
    if (editingId && editRef.current) editRef.current.focus();
  }, [editingId]);
  const activeWs = workspaces.find((w) => w.id === activeId) || workspaces[0];

  // `terminals` (unifiedTerminals) is keyed by OS tty, but a WorkspacePane's
  // `tty` field actually holds the Rust session id in Tauri. Index by session_id
  // so we can resolve a pane to its entry in native mode too — without this the
  // rows showed no name/agent/model and renames never appeared.
  const bySessionId = useMemo(() => {
    const m: Record<string, UnifiedTerminal> = {};
    for (const u of Object.values(terminals)) {
      if (u.session_id) m[u.session_id] = u;
    }
    return m;
  }, [terminals]);

  // Resolve terminals for the active workspace
  const resolvedTerminals = useMemo(() => {
    if (!activeWs) return [];
    return activeWs.panes.map((pane, i) => {
      const tty = pane.tty;
      const entry = tty ? (terminals[tty] || bySessionId[tty]) : undefined;
      const closed = entry ? isClosed(entry) : true;
      const hasTask = entry?.current_task && !['done', 'cancelled', 'blocked'].includes(entry.current_task.status);
      const agent = entry?.agent || '';
      const model = entry?.model || '';
      const shortModel = model ? cleanModel(model) : '';
      const sessionTitle = renamedMap[tty || ''] || entry?.session_name || entry?.pane_title || entry?.tokens?.session_title || '';
      const status = !tty ? 'empty' : closed ? 'closed' : hasTask ? 'running' : 'idle';

      return {
        num: i + 1,
        paneId: pane.id,
        sessionId: tty,
        label: sessionTitle || tty || `Terminal ${i + 1}`,
        agent,
        model: shortModel,
        status,
        entry,
      };
    });
  }, [activeWs, terminals, bySessionId, renamedMap]);

  const selectedTerminal = focusedTerminal
    ? resolvedTerminals.find((t) => t.sessionId === focusedTerminal)
    : resolvedTerminals.find((t) => t.status === 'running') || resolvedTerminals[0];

  const liveCount = resolvedTerminals.filter((t) => t.status !== 'empty' && t.status !== 'closed').length;
  const activeCount = resolvedTerminals.filter((t) => t.status === 'running').length;

  // Task stats — scoped to the active workspace's terminals only
  const taskStats = useMemo(() => {
    let completed = 0;
    let inProgress = 0;
    let failed = 0;
    // Get only terminals belonging to the active workspace
    const wsTerminals = workspaces.find((w) => w.id === activeId)?.panes
      ?.map((p) => p.tty)
      .filter(Boolean) || [];
    for (const t of Object.values(terminals)) {
      // Skip if this terminal doesn't belong to the active workspace
      if ((t as any).tty && !wsTerminals.includes((t as any).tty)) continue;
      if (t.history) {
        for (const h of t.history) {
          if (h.status === 'done') completed++;
          else if (h.status === 'blocked') failed++;
        }
      }
      if (t.current_task && (t.current_task.status === 'running' || t.current_task.status === 'pending')) {
        inProgress++;
      }
    }
    return { completed, inProgress, failed };
  }, [terminals, activeId, workspaces]);

  return (
    <div className="wcp">
      {/* ── Workspace selector ── */}
      <div className="wcp-section">
        <div className="wcp-section-title">Workspace</div>
        <div className="wcp-ws-row">
          <select
            className="wcp-ws-select"
            value={activeId}
            onChange={(e) => onSelectWorkspace?.(e.target.value)}
            title="Active workspace"
          >
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>
          <span
            className="wcp-ws-dot"
            style={{ background: activeWs?.color || '#666' }}
          />
        </div>
        {activeWs?.projectPath && (
          <div className="wcp-ws-path" title={activeWs.projectPath}>
            📁 {activeWs.projectPath}
          </div>
        )}
      </div>

       {/* ── View mode toggle ── */}
       <div className="wcp-section">
         <div className="wcp-section-title">View Mode</div>
         <div className="wcp-viewmodes" role="radiogroup" aria-label="Terminal layout mode">
           {(['focus', 'split', 'grid'] as ViewMode[]).map((mode) => (
             <button
               key={mode}
               role="radio"
               aria-checked={viewMode === mode}
               className={`wcp-viewmode ${viewMode === mode ? 'active' : ''}`}
               onClick={() => onSetViewMode(mode)}
               title={`${
                 mode === 'focus' ? 'One terminal fills the left panel' :
                 mode === 'split' ? '2-4 terminals in resizable panes' :
                 '5-16 terminals displayed compactly'
               }`}
             >
               {mode === 'focus' ? '⊞' : mode === 'split' ? '⊟' : '▦'}
               {' '}{mode.charAt(0).toUpperCase() + mode.slice(1)}
             </button>
           ))}
         </div>
      </div>

      {/* ── Terminal list ── */}
      <div className="wcp-section wcp-terminals-section">
        <div className="wcp-section-title">
          <span>Terminals</span>
          <span className="wcp-section-count">{liveCount} / {resolvedTerminals.length}</span>
        </div>
        <div className="wcp-terminal-list">
          {resolvedTerminals.map((t) => {
            const isFocused = t.sessionId === focusedTerminal;
            const isEditing = editingId === t.sessionId;
            return (
              <div
                key={t.paneId}
                className={`wcp-terminal-row ${isFocused ? 'focused' : ''} ${t.status}`}
              >
                <span className="wcp-terminal-num">{String(t.num).padStart(2, '0')}</span>
                <span className={`wcp-terminal-dot ${t.status}`} />
                {isEditing ? (
                  <input
                    ref={editRef}
                    className="wcp-terminal-rename-input"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && editName.trim() && t.sessionId) {
                        onRenameTerminal(t.sessionId, editName.trim());
                        setRenamedMap((prev) => ({ ...prev, [t.sessionId!]: editName.trim() }));
                        setEditingId(null);
                      }
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                    onBlur={() => {
                      if (editName.trim() && t.sessionId) {
                        onRenameTerminal(t.sessionId, editName.trim());
                        setRenamedMap((prev) => ({ ...prev, [t.sessionId!]: editName.trim() }));
                      }
                      setEditingId(null);
                    }}
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <span
                    className="wcp-terminal-info"
                    onClick={() => t.sessionId && onSelectTerminal(t.sessionId)}
                    style={{ cursor: t.sessionId ? 'pointer' : 'default', flex: 1, minWidth: 0 }}
                  >
                    <span className="wcp-terminal-name">{t.label}</span>
                    {t.agent && <span className="wcp-terminal-agent">{t.agent}</span>}
                  </span>
                )}
                {t.model && <span className="wcp-terminal-model">{t.model}</span>}
                {t.status === 'running' && (
                  <span className="wcp-terminal-status running">RUNNING</span>
                )}
                {t.status === 'idle' && (
                  <span className="wcp-terminal-status idle">IDLE</span>
                )}
                {t.sessionId && !isEditing && (
                  <button
                    className="wcp-terminal-rename-btn"
                    title="Rename terminal"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingId(t.sessionId);
                      setEditName(t.label);
                    }}
                  >
                    ✎
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <button className="wcp-new-terminal" onClick={onNewTerminal}>
          + New Terminal
        </button>
      </div>

      {/* ── Selected terminal details ── */}
      {selectedTerminal?.sessionId && selectedTerminal.entry && (
        <div className="wcp-section">
          <div className="wcp-section-title">
            Terminal Details
          </div>
          <div className="wcp-details">
            <div className="wcp-detail-row">
              <span className="wcp-detail-label">Terminal</span>
              <span className="wcp-detail-value mono">{selectedTerminal.sessionId}</span>
            </div>
            <div className="wcp-detail-row">
              <span className="wcp-detail-label">Status</span>
              <span className={`wcp-detail-value ${selectedTerminal.status}`}>
                {selectedTerminal.status === 'running' ? '● Running' :
                 selectedTerminal.status === 'idle' ? '○ Idle' :
                 selectedTerminal.status === 'closed' ? '● Closed' : '○ Empty'}
              </span>
            </div>
            {selectedTerminal.agent && (
              <div className="wcp-detail-row">
                <span className="wcp-detail-label">Agent</span>
                <span className="wcp-detail-value">{selectedTerminal.agent}</span>
              </div>
            )}
            {selectedTerminal.entry.cwd && (
              <div className="wcp-detail-row">
                <span className="wcp-detail-label">Directory</span>
                <span className="wcp-detail-value mono" title={selectedTerminal.entry.cwd}>
                  {selectedTerminal.entry.cwd}
                </span>
              </div>
            )}
            {selectedTerminal.entry.current_task && !['done', 'cancelled', 'blocked'].includes(selectedTerminal.entry.current_task.status) && (
              <div className="wcp-detail-row">
                <span className="wcp-detail-label">Current Task</span>
                <span className="wcp-detail-value task">
                  {selectedTerminal.entry.current_task.description}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Task summary ── */}
      <div className="wcp-section">
        <div className="wcp-section-title">Task Summary</div>
        <div className="wcp-task-stats">
          <div className="wcp-task-stat">
            <span className="wcp-task-stat-num">{activeCount}</span>
            <span className="wcp-task-stat-label">In Progress</span>
          </div>
          <div className="wcp-task-stat">
            <span className="wcp-task-stat-num done">{taskStats.completed}</span>
            <span className="wcp-task-stat-label">Completed</span>
          </div>
          {taskStats.failed > 0 && (
            <div className="wcp-task-stat">
              <span className="wcp-task-stat-num failed">{taskStats.failed}</span>
              <span className="wcp-task-stat-label">Failed</span>
            </div>
          )}
        </div>
      </div>

      {/* ── Token usage ── */}
      {tokenUsage && (
        <div className="wcp-section">
          <div className="wcp-section-title">Token Usage</div>
          <div className="wcp-token-bar">
            <div className="wcp-token-bar-track">
              <div
                className="wcp-token-bar-fill"
                style={{
                  width: `${tokenUsage.totals.available > 0
                    ? Math.min(100, (tokenUsage.totals.used / tokenUsage.totals.available) * 100)
                    : 0}%`
                }}
              />
            </div>
            <div className="wcp-token-labels">
              <span>{formatTokens(tokenUsage.totals.used)} used</span>
              <span>{formatTokens(tokenUsage.totals.left)} left</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
