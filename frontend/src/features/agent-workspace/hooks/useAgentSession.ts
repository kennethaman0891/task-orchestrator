import { useEffect, useRef, useState, useCallback } from 'react';
import { OpenCodeAdapter } from '../services/OpenCodeAdapter';
import type { AgentSession, AgentEvent } from '../types/agent';

/**
 * Manages a single agent session's lifecycle and events.
 */
export function useAgentSession(sessionId: string | null) {
  const [session, setSession] = useState<AgentSession | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const unsubRef = useRef<(() => void) | null>(null);

  const refresh = useCallback(() => {
    if (sessionId) {
      setSession(OpenCodeAdapter.getSession(sessionId) ?? null);
    }
  }, [sessionId]);

  useEffect(() => {
    refresh();

    if (sessionId) {
      unsubRef.current = OpenCodeAdapter.subscribeToEvents((event: AgentEvent) => {
        if (event.sessionId === sessionId) {
          setIsStreaming(event.type === 'streaming' || event.type === 'thinking');
          refresh();
        }
      });
      // Rehydrate from the server on mount / tab re-entry. If the live stream
      // dropped while we were away (e.g. a WorkspaceBar view switch throttled
      // the webview fetch), replay the run's progress from the message archive
      // and reconcile the true status — never a stale "stopped" artifact.
      void OpenCodeAdapter.syncSessionMessages(sessionId).then(() => refresh());
    }

    return () => {
      if (unsubRef.current) unsubRef.current();
    };
  }, [sessionId, refresh]);

  const sendMessage = useCallback(
    async (content: string, sid?: string, agentId?: string, model?: string) => {
      const targetId = sid ?? sessionId;
      if (!targetId) return;
      setIsStreaming(true);
      try {
        // agentId overrides the session's agent per-message (the composer
        // agent chips change the agent the NEXT message is sent to); model
        // overrides the per-message model when the user picks one.
        await OpenCodeAdapter.sendMessage(targetId, content, { agentId, model });
      } finally {
        setIsStreaming(false);
        refresh();
      }
    },
    [sessionId, refresh],
  );

  const stopStreaming = useCallback(() => {
    setIsStreaming(false);
    // REAL stop: abort the in-flight opencode request. Before this fix the
    // Stop button only cleared the local flag while the fetch kept running
    // and kept appending messages to the timeline.
    OpenCodeAdapter.stopStreaming();
  }, []);

  return { session, isStreaming, sendMessage, stopStreaming, refresh };
}

/**
 * Manages the list of sessions and creation/deletion.
 */
export function useAgentSessions() {
  const [sessions, setSessions] = useState<AgentSession[]>([]);

  const refresh = useCallback(() => {
    setSessions(OpenCodeAdapter.listSessions());
  }, []);

  useEffect(() => {
    refresh();
    const unsub = OpenCodeAdapter.subscribeToEvents(refresh);
    // Import real opencode server sessions + poll for live status. Before
    // this these were wired nowhere: the sidebar only ever showed locally
    // created sessions and statuses never updated after the initial message.
    void OpenCodeAdapter.refreshAgents().catch(() => {});
    void OpenCodeAdapter.syncSessions().then(() => refresh());
    const stopPolling = OpenCodeAdapter.startPolling(refresh);
    return () => {
      unsub();
      stopPolling();
    };
  }, [refresh]);

  const createSession = useCallback(
    async (opts: { agentId: string; cwd?: string }) => {
      const s = await OpenCodeAdapter.createSession(opts);
      refresh();
      return s;
    },
    [refresh],
  );

  const deleteSession = useCallback(
    (sessionId: string) => {
      OpenCodeAdapter.deleteSession(sessionId);
      refresh();
    },
    [refresh],
  );

  return { sessions, createSession, deleteSession, refresh };
}
