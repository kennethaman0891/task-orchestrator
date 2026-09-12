import { useState, useCallback, useEffect } from 'react';
import { useAgentSessions, useAgentSession } from '../hooks/useAgentSession';
import { useAgents } from '../hooks/useAgentHandoff';
import { OpenCodeAdapter } from '../services/OpenCodeAdapter';
import { AgentSidebar } from '../components/AgentSidebar';
import { AgentTimeline } from '../components/AgentTimeline';
import { AgentComposer } from '../components/AgentComposer';
import { ChangedFilesPanel } from '../components/ChangedFilesPanel';
import { TodoPanel } from '../components/TodoPanel';

export function AgentWorkspace({ projectPath }: { projectPath?: string }) {
  const { agents } = useAgents();
  const { sessions, createSession, deleteSession } = useAgentSessions();
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  // 'build' is opencode's default agent; 'main' is NOT a real opencode agent
  // and makes every message fail with 400.
  const [activeAgentId, setActiveAgentId] = useState<string>('build');
  // Per-session model override ('' = adapter default = fast local model).
  const [sessionModel, setSessionModel] = useState<string>('');
  // Session sidebar open/collapsed (hamburger). Collapsed hides the agent +
  // session sidebar and expands the chat — agents keep running either way
  // (session state lives in module scope, not in the mounted component).
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [showRightPanel, setShowRightPanel] = useState(false);

  const { session, isStreaming, sendMessage, stopStreaming, refresh } =
    useAgentSession(activeSessionId);

  // Model override applies to ONE session — reset when switching.
  useEffect(() => {
    setSessionModel('');
  }, [activeSessionId]);

  const handleSelectSession = useCallback((id: string) => {
    setActiveSessionId(id);
  }, []);

  const handleSelectAgent = useCallback((id: string) => {
    setActiveAgentId(id);
  }, []);

  const handleNewSession = useCallback(
    async (agentId: string) => {
      // cwd = the active project (not '/'!) so agents operate on the real repo.
      const s = await createSession({ agentId, cwd: projectPath });
      setActiveSessionId(s.id);
    },
    [createSession, projectPath],
  );

  const handleDeleteSession = useCallback(
    (id: string) => {
      deleteSession(id);
      if (activeSessionId === id) {
        setActiveSessionId(sessions.find((s) => s.id !== id)?.id ?? null);
      }
    },
    [activeSessionId, deleteSession, sessions],
  );

  const handleSend = useCallback(
    async (message: string) => {
      if (!activeSessionId) {
        // Create a new session if none active
        const s = await createSession({ agentId: activeAgentId, cwd: projectPath });
        setActiveSessionId(s.id);
        // NOTE: sendMessage signature is (content, sessionId, agentId, model).
        await sendMessage(message, s.id, activeAgentId, sessionModel || undefined);
      } else {
        await sendMessage(message, activeSessionId, activeAgentId, sessionModel || undefined);
      }
    },
    [activeSessionId, activeAgentId, createSession, sendMessage, projectPath, sessionModel],
  );

  const handleRenameSession = useCallback(
    (id: string, title: string) => {
      void OpenCodeAdapter.renameSession(id, title).then(() => refresh());
    },
    [refresh],
  );

  // Build agent lookup map
  const agentMap = new Map(
    agents.map((a) => [a.id, { name: a.name, color: a.color, icon: a.icon }]),
  );

  return (
    <div className={`aw-container ${sidebarOpen ? '' : 'collapsed'}`}>
      {/* ── Left Sidebar ── */}
      <div className="aw-sidebar-wrap">
        <AgentSidebar
          agents={agents}
          sessions={sessions.map((s) => ({
            id: s.id,
            title: s.title,
            agentId: s.agentId,
            status: s.status,
            updatedAt: s.updatedAt,
          }))}
          activeSessionId={activeSessionId}
          activeAgentId={activeAgentId}
          onSelectSession={handleSelectSession}
          onSelectAgent={handleSelectAgent}
          onNewSession={handleNewSession}
          onDeleteSession={handleDeleteSession}
          onRenameSession={handleRenameSession}
        />
      </div>

      {/* ── Main Area ── */}
      <div className="aw-main">
        {/* Header */}
        <div className="aw-header">
          <div className="aw-header-left">
            {/* Sidebar hamburger — collapse to pure chat; agents keep running */}
            <button
              className={`aw-hamburger ${sidebarOpen ? '' : 'closed'}`}
              onClick={() => setSidebarOpen((o) => !o)}
              title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
            >
              &#9776;
            </button>
            {/* Mac traffic-light dots */}
            <div className="aw-mac-dots" aria-hidden="true">
              <span className="aw-mac-dot aw-mac-dot--close"></span>
              <span className="aw-mac-dot aw-mac-dot--minimize"></span>
              <span className="aw-mac-dot aw-mac-dot--maximize"></span>
            </div>
            <span className="aw-header-title">{session?.title || 'Agent Workspace'}</span>
            {session && (
              <span
                className={`aw-status-badge aw-status-${session.status}`}
                role="status"
                aria-label={`Session status: ${session.status}`}
              >
                {session.status === 'running'
                  ? 'Running'
                  : session.status === 'completed'
                    ? 'Done'
                    : session.status === 'error'
                      ? 'Error'
                      : 'Idle'}
              </span>
            )}
          </div>
          <div className="aw-header-right">
            <button
              className={`aw-panel-toggle ${showRightPanel ? 'active' : ''}`}
              onClick={() => setShowRightPanel(!showRightPanel)}
              title="Toggle files/todo panel"
              aria-label="Toggle files and todo panel"
              aria-pressed={showRightPanel}
            >
              &#9776;
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="aw-content">
          <div className="aw-timeline-wrap">
            {session ? (
              <>
                <AgentTimeline
                  events={session.messages}
                  agentMap={agentMap}
                  isStreaming={isStreaming}
                />
              </>
            ) : (
              <div className="aw-empty">
                <div className="aw-empty-icon" aria-hidden="true">
                  $
                </div>
                <div className="aw-empty-title">Agent Workspace</div>
                <div className="aw-empty-hint">Select an agent and start a conversation</div>
                <button className="aw-start-btn" onClick={() => handleNewSession(activeAgentId)}>
                  Start New Session
                </button>
              </div>
            )}
          </div>

          {/* Right Panel */}
          {showRightPanel && session && (
            <div className="aw-right-panel">
              <ChangedFilesPanel events={session.messages} />
              <TodoPanel events={session.messages} />
            </div>
          )}
        </div>

        {/* Composer */}
        <AgentComposer
          onSend={handleSend}
          onStop={stopStreaming}
          isStreaming={isStreaming}
          model={sessionModel}
          onModelChange={setSessionModel}
          agents={agents.map((a) => ({ id: a.id, name: a.name, icon: a.icon }))}
          activeAgentId={activeAgentId}
          onAgentChange={handleSelectAgent}
        />
      </div>
    </div>
  );
}
