import { useState } from 'react';
import type { Agent } from '../types/agent';
import { AgentIcon } from './AgentIcon';

interface Props {
  agents: Agent[];
  sessions: Array<{
    id: string;
    title: string;
    agentId: string;
    status: string;
    updatedAt: number;
  }>;
  activeSessionId: string | null;
  activeAgentId: string;
  onSelectSession: (id: string) => void;
  onSelectAgent: (id: string) => void;
  onNewSession: (agentId: string) => void;
  onDeleteSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => void;
}

function SessionRow({
  s,
  agentIcon,
  statusIcon,
  active,
  onSelect,
  onDelete,
  onRename,
  timeLabel,
}: {
  s: { id: string; title: string; updatedAt: number };
  agentIcon?: string;
  statusIcon: string;
  active: boolean;
  onSelect: () => void;
  onDelete: () => void;
  onRename: (title: string) => void;
  timeLabel: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const startEdit = () => {
    setDraft(s.title);
    setEditing(true);
  };
  const commit = () => {
    setEditing(false);
    if (draft.trim() && draft.trim() !== s.title) onRename(draft.trim());
  };
  const cancel = () => setEditing(false);

  return (
    <div className={`aw-session-item ${editing ? 'editing' : ''}`}>
      <button
        className={`aw-session-btn ${active ? 'active' : ''}`}
        onClick={onSelect}
        title={s.title}
      >
        <span className="aw-session-status">{statusIcon}</span>
        <div className="aw-session-info">
          {editing ? (
            <input
              className="aw-session-title-input"
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit();
                else if (e.key === 'Escape') cancel();
              }}
              aria-label="Rename session"
            />
          ) : (
            <span className="aw-session-title" onDoubleClick={startEdit}>
              {s.title}
            </span>
          )}
          <span className="aw-session-meta">
            {agentIcon} · {timeLabel}
          </span>
        </div>
      </button>
      {!editing && (
        <button
          className="aw-session-rename"
          onClick={(e) => {
            e.stopPropagation();
            startEdit();
          }}
          title="Rename session"
          aria-label={`Rename session ${s.title}`}
        >
          ✎
        </button>
      )}
      <button
        className="aw-session-delete"
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
        title="Close session"
        aria-label={`Close session ${s.title}`}
      >
        ×
      </button>
    </div>
  );
}

export function AgentSidebar({
  agents,
  sessions,
  activeSessionId,
  activeAgentId,
  onSelectSession,
  onSelectAgent,
  onNewSession,
  onDeleteSession,
  onRenameSession,
}: Props) {
  // Session search/filter state (title + agent id, case-insensitive).
  const [searchQuery, setSearchQuery] = useState('');

  const formatTime = (ts: number) => {
    const d = new Date(ts);
    const now = new Date();
    const diff = now.getTime() - d.getTime();
    if (diff < 60000) return 'just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return d.toLocaleDateString();
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'running':
        return '\u25B6'; // ▶
      case 'completed':
        return '\u2713'; // ✓
      case 'error':
        return '\u2717'; // ✗
      default:
        return '\u25CB'; // ○
    }
  };

  const agentMap = new Map(agents.map((a) => [a.id, a]));

  return (
    <div className="aw-sidebar">
      {/* ── Agents Section ── */}
      <div className="aw-sidebar-section">
        <div className="aw-sidebar-section-header">
          <span className="aw-sidebar-section-title">Agents</span>
          <span className="aw-sidebar-count">{agents.length}</span>
        </div>
        <div className="aw-agent-list">
          {agents.map((agent) => (
            <button
              key={agent.id}
              className={`aw-agent-item ${activeAgentId === agent.id ? 'active' : ''}`}
              onClick={() => onSelectAgent(agent.id)}
              title={agent.description}
            >
              <span className="aw-agent-icon"><AgentIcon agentId={agent.id} /></span>
              <div className="aw-agent-info">
                <span className="aw-agent-name">{agent.name}</span>
                <span className="aw-agent-model">
                  {agent.model.split('-').slice(0, 2).join('-')}
                </span>
              </div>
              <span
                className={`aw-agent-status aw-agent-status-${agent.status}`}
                role="status"
                aria-label={`Agent status: ${agent.status}`}
              >
                <span className="aw-agent-status-dot" aria-hidden="true"></span>
                <span className="aw-agent-status-label">{agent.status}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* ── Sessions Section ── */}
      <div className="aw-sidebar-section">
        <div className="aw-sidebar-section-header">
          <span className="aw-sidebar-section-title">Sessions</span>
          <span className="aw-sidebar-count">{sessions.length}</span>
        </div>
        <div className="aw-session-search">
          <input
            className="aw-session-search-input"
            type="search"
            placeholder="Search sessions…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search sessions by title"
          />
          {searchQuery && (
            <button
              className="aw-session-search-clear"
              onClick={() => setSearchQuery('')}
              title="Clear search"
              aria-label="Clear session search"
            >
              ×
            </button>
          )}
        </div>
        <div className="aw-session-list">
          {sessions.length === 0 && <div className="aw-sidebar-empty">No sessions yet.</div>}
          {/* Most recently updated first — the active thread is where the work is. */}
          {[...sessions]
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .filter((s) => {
              const q = searchQuery.trim().toLowerCase();
              if (!q) return true;
              return (
                s.title.toLowerCase().includes(q) || s.agentId.toLowerCase().includes(q)
              );
            })
            .map((s) => (
              <SessionRow
                key={s.id}
                s={s}
                agentIcon={agentMap.get(s.agentId)?.icon}
                statusIcon={getStatusIcon(s.status)}
                active={activeSessionId === s.id}
                onSelect={() => onSelectSession(s.id)}
                onDelete={() => onDeleteSession(s.id)}
                onRename={(title) => onRenameSession(s.id, title)}
                timeLabel={formatTime(s.updatedAt)}
              />
            ))}
          {sessions.length > 0 &&
            searchQuery.trim() &&
            !sessions.some((s) =>
              s.title.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
              s.agentId.toLowerCase().includes(searchQuery.trim().toLowerCase()),
            ) && <div className="aw-sidebar-empty">No sessions match "{searchQuery.trim()}".</div>}
        </div>
        <button
          className="aw-new-session-btn"
          onClick={() => onNewSession(activeAgentId)}
          aria-label="Create new session"
        >
          $ new session
        </button>
      </div>
    </div>
  );
}
