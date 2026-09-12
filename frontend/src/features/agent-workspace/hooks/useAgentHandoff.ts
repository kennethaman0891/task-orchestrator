import { useEffect, useState, useCallback } from 'react';
import { OpenCodeAdapter } from '../services/OpenCodeAdapter';
import type { Agent } from '../types/agent';

/**
 * Manages the list of available agents.
 */
export function useAgents() {
  const [agents, setAgents] = useState<Agent[]>(OpenCodeAdapter.agents);

  const refresh = useCallback(() => {
    // Fetch the REAL opencode agent list (26 agents from /api/opencode/agents)
    // instead of the 4-agent static fallback.
    OpenCodeAdapter.refreshAgents()
      .then((list) => setAgents(list))
      .catch(() => setAgents(OpenCodeAdapter.agents));
  }, []);

  useEffect(() => {
    refresh();
    // Self-heal: a mount-time fetch failure leaves us stuck on the 4-agent
    // fallback forever. Retry periodically until the real roster loads.
    const retry = setInterval(() => {
      if (OpenCodeAdapter.agents.length <= 4) refresh();
    }, 8000);
    return () => clearInterval(retry);
  }, [refresh]);

  return { agents, refresh };
}

/**
 * Manages agent handoffs.
 */
export function useAgentHandoffs(sessionId?: string) {
  const [handoffs, setHandoffs] = useState<
    Array<{
      id: string;
      sourceAgentId: string;
      targetAgentId: string;
      task: string;
      context?: string;
      parentSessionId?: string;
      parentMessageId?: string;
      status: 'queued' | 'running' | 'completed' | 'failed';
      createdAt: string;
    }>
  >([]);

  const refresh = useCallback(() => {
    setHandoffs(OpenCodeAdapter.getHandoffs(sessionId));
  }, [sessionId]);

  useEffect(() => {
    refresh();
    const unsub = OpenCodeAdapter.subscribeToEvents(refresh);
    return () => unsub();
  }, [refresh]);

  const createHandoff = useCallback(
    (opts: { sourceAgentId: string; targetAgentId: string; task: string; context?: string }) => {
      const h = OpenCodeAdapter.createHandoff({ ...opts, parentSessionId: sessionId });
      refresh();
      return h;
    },
    [sessionId, refresh],
  );

  return { handoffs, createHandoff, refresh };
}
