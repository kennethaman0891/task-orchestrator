// ═══════════════════════════════════════════════════════════════════════════
// JARVIS MANAGER (Universal Continuous Silent Supervisor & Call Coordinator)
// Silently monitors ALL assigned terminals in real time regardless of CLI,
// speaking proactively ONLY when a terminal requests permission or asks a question.
// ═══════════════════════════════════════════════════════════════════════════

import { JarvisAgent } from './JarvisAgent';
import type { JarvisPermission, JarvisStatus } from '../types';
import { sessionContextStore } from '../contextStore';
import { speechCoordinator } from '../speechCoordinator';

type AgentUpdateListener = () => void;

const STORAGE_KEY = 'tto_jarvis_assignments_v2';

class JarvisManager {
  private agents: Map<string, JarvisAgent> = new Map();
  private listeners: Set<AgentUpdateListener> = new Set();
  private initialized = false;
  private activeCallTerminalIds: Set<string> = new Set();
  private speakerMutedTerminalIds: Set<string> = new Set();
  private focusedCallTerminalId: string | null = null;
  private supervisorTimer: number | null = null;

  constructor() {
    sessionContextStore.subscribe((contexts) => {
      if (!this.initialized) {
        this.loadFromStorage();
        this.initialized = true;
      }
      for (const [id, agent] of this.agents.entries()) {
        const ctx = contexts[id];
        if (ctx) {
          agent.syncContext(ctx);
        }
      }
      this.notify();
    });

    this.startBackgroundSupervisor();
  }

  private resolveId(terminalId: string): string {
    return sessionContextStore.resolveCanonicalId(terminalId);
  }

  /**
   * Continuous Silent Supervisor:
   * Runs every 700ms across all assigned Jarvis agents (even when no voice call
   * window is open!). Never speaks normal CLI output; speaks ONLY when a CLI
   * asks a question or requests permission!
   */
  private startBackgroundSupervisor(): void {
    if (typeof window === 'undefined') return;
    if (this.supervisorTimer) window.clearInterval(this.supervisorTimer);

    this.supervisorTimer = window.setInterval(() => {
      let anyChanged = false;

      for (const [id, agent] of this.agents.entries()) {
        if (agent.status === 'UNASSIGNED') continue;

        const ctx = sessionContextStore.get(id);
        if (ctx) {
          agent.syncContext(ctx);
        }

        // Foreground focused call manages its own live caption + speech in useTerminalCall;
        // JarvisManager handles all assigned terminals NOT currently in the foreground call UI
        // (including background calls and silent assigned agents).
        if (this.focusedCallTerminalId === id) {
          continue;
        }

        const obs = agent.checkTerminalObservation();
        if (obs.isNewPrompt && obs.prompt) {
          anyChanged = true;
          if (!this.speakerMutedTerminalIds.has(id)) {
            const termName = ctx?.terminalName ? ` in ${ctx.terminalName}` : '';
            const alertText = termName && !obs.prompt.spokenPrompt.includes(ctx!.terminalName)
              ? `${obs.prompt.spokenPrompt.replace(/\.$/, '')}${termName}.`
              : obs.prompt.spokenPrompt;
            void speechCoordinator.speak(alertText, {
              terminalId: id,
              alertKey: obs.prompt.id,
              cooldownMs: 30_000,
            });
          }
        } else if (obs.isCompleted) {
          anyChanged = true;
          // Only speak completion aloud if user is in a background voice call with this terminal
          if (this.activeCallTerminalIds.has(id) && !this.speakerMutedTerminalIds.has(id)) {
            const nameNow = (ctx?.terminalName || id).trim();
            void speechCoordinator.speak(`The task in ${nameNow} has finished.`, {
              terminalId: id,
              alertKey: `done-${Date.now()}`,
              cooldownMs: 3000,
            });
          }
        }
      }

      if (anyChanged) {
        this.saveToStorage();
        this.notify();
      }
    }, 700);
  }

  setTerminalSpeakerMuted(terminalId: string, muted: boolean): void {
    const id = this.resolveId(terminalId);
    if (muted) this.speakerMutedTerminalIds.add(id);
    else this.speakerMutedTerminalIds.delete(id);
  }

  subscribe(listener: AgentUpdateListener): () => void {
    this.listeners.add(listener);
    listener();
    return () => {
      this.listeners.delete(listener);
    };
  }

  getAgent(terminalId: string): JarvisAgent {
    const id = this.resolveId(terminalId);
    if (!this.agents.has(id)) {
      const ctx = sessionContextStore.get(id);
      const agent = new JarvisAgent(id, ctx);
      agent.onChange = () => {
        this.saveToStorage();
        this.notify();
      };
      this.agents.set(id, agent);
    }
    return this.agents.get(id)!;
  }

  assignAgent(terminalId: string, permissions?: JarvisPermission[]): JarvisAgent {
    const id = this.resolveId(terminalId);
    const agent = this.getAgent(id);
    const ctx = sessionContextStore.get(id);
    agent.assign(permissions || ['OBSERVE', 'READ', 'EXECUTE', 'CONTROL'], ctx);
    this.saveToStorage();
    this.notify();
    return agent;
  }

  unassignAgent(terminalId: string): void {
    const id = this.resolveId(terminalId);
    const agent = this.agents.get(id);
    if (agent) {
      if (this.activeCallTerminalIds.has(id)) {
        this.endCall(id);
      }
      agent.unassign();
      this.saveToStorage();
      this.notify();
    }
  }

  /** Voice Call: Start an interactive call with a terminal's Jarvis agent */
  startCall(terminalId: string): JarvisAgent {
    const id = this.resolveId(terminalId);
    const agent = this.getAgent(id);
    if (agent.status === 'UNASSIGNED') {
      const ctx = sessionContextStore.get(id);
      agent.assign(['OBSERVE', 'READ', 'EXECUTE', 'CONTROL'], ctx);
    }
    this.activeCallTerminalIds.add(id);
    this.focusedCallTerminalId = id;
    agent.startCall();
    this.saveToStorage();
    this.notify();
    return agent;
  }

  /** Voice Call: End a specific call or the currently focused call */
  endCall(terminalId?: string): void {
    const targetId = terminalId ? this.resolveId(terminalId) : this.focusedCallTerminalId;
    if (!targetId) return;

    if (this.focusedCallTerminalId === targetId) {
      speechCoordinator.stopAll();
    }

    const agent = this.agents.get(targetId);
    if (agent) {
      agent.endCall();
    }
    this.activeCallTerminalIds.delete(targetId);
    this.speakerMutedTerminalIds.delete(targetId);

    if (this.focusedCallTerminalId === targetId) {
      const remaining = Array.from(this.activeCallTerminalIds);
      this.focusedCallTerminalId = remaining.length > 0 ? remaining[remaining.length - 1] : null;
    }

    this.saveToStorage();
    this.notify();
  }

  /** Voice Call: End all active voice calls */
  endAllCalls(): void {
    speechCoordinator.stopAll();
    for (const tId of this.activeCallTerminalIds) {
      const agent = this.agents.get(tId);
      if (agent) {
        agent.endCall();
      }
    }
    this.activeCallTerminalIds.clear();
    this.speakerMutedTerminalIds.clear();
    this.focusedCallTerminalId = null;
    this.saveToStorage();
    this.notify();
  }

  /** Switch focused call to another terminal that is currently in an active call */
  switchCall(terminalId: string): void {
    const id = this.resolveId(terminalId);
    if (this.activeCallTerminalIds.has(id)) {
      this.focusedCallTerminalId = id;
      this.notify();
    }
  }

  isCallActive(terminalId: string): boolean {
    const id = this.resolveId(terminalId);
    return this.activeCallTerminalIds.has(id) || this.activeCallTerminalIds.has(terminalId);
  }

  getActiveCallTerminalIds(): string[] {
    return Array.from(this.activeCallTerminalIds);
  }

  getFocusedCallTerminalId(): string | null {
    return this.focusedCallTerminalId;
  }

  /** Backwards compatibility getter */
  getActiveCallTerminalId(): string | null {
    return this.focusedCallTerminalId;
  }

  getActiveCallAgent(): JarvisAgent | null {
    return this.focusedCallTerminalId ? this.getAgent(this.focusedCallTerminalId) : null;
  }

  async assignTask(terminalId: string, taskDescription: string): Promise<boolean> {
    const id = this.resolveId(terminalId);
    const agent = this.getAgent(id);
    const res = await agent.assignTask(taskDescription);
    this.saveToStorage();
    this.notify();
    return res;
  }

  getAllAgents(): JarvisAgent[] {
    return Array.from(this.agents.values());
  }

  getAssignedAgents(): JarvisAgent[] {
    return Array.from(this.agents.values()).filter((a) => a.status !== 'UNASSIGNED');
  }

  saveToStorage(): void {
    if (typeof window === 'undefined') return;
    try {
      const contexts = sessionContextStore.getAll();
      const data: Record<string, { status: JarvisStatus; permissions: JarvisPermission[]; task?: string }> = {};
      for (const [id, agent] of this.agents.entries()) {
        // Only persist assignments for live sessions to prevent stale corpse IDs across app restarts
        if (agent.status !== 'UNASSIGNED' && contexts[id]) {
          data[id] = {
            status: agent.status === 'WORKING' ? 'OBSERVING' : agent.status,
            permissions: Array.from(agent.permissions),
            task: agent.userGaveTask ? agent.workingMemory.task : undefined,
          };
        }
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {}
  }

  loadFromStorage(): void {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const contexts = sessionContextStore.getAll();
      const data = JSON.parse(raw);
      for (const id in data) {
        if (!contexts[id]) continue; // Ignore dead session IDs from previous runs
        const item = data[id];
        if (!item || !item.status || item.status === 'UNASSIGNED') continue;
        const agent = this.getAgent(id);
        agent.status = item.status === 'WORKING' ? 'OBSERVING' : item.status;
        agent.permissions = new Set(item.permissions || ['OBSERVE', 'READ', 'EXECUTE', 'CONTROL']);
        if (item.task) {
          agent.workingMemory.task = item.task;
          agent.userGaveTask = true;
        }
      }
    } catch {}
  }

  private notify(): void {
    for (const l of this.listeners) {
      try {
        l();
      } catch (e) {
        console.error('[JarvisManager] notify error:', e);
      }
    }
  }
}

export const jarvisManager = new JarvisManager();
