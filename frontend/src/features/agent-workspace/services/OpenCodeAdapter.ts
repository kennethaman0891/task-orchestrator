// ── OpenCode Adapter ────────────────────────────────────────────────────────
//
// Bridges the OpenCode Server (http://localhost:4096) into normalized
// AgentEvent streams via the tto Python sidecar (http://127.0.0.1:8765).
//
// The sidecar proxies all OpenCode requests so the browser never hits
// port 4096 directly (avoids CORS).
//
// Usage:
//   1. Start opencode server: `opencode serve --port 4096`
//   2. The adapter auto-detects it and connects.

import { apiBase } from '../../../api/base';

import type { AgentEvent, AgentSession, Agent, AgentHandoff } from '../types/agent';

// ── State ──────────────────────────────────────────────────────────────────

const sessions = new Map<string, AgentSession>();
const eventCallbacks = new Set<(event: AgentEvent) => void>();
let _opencodeUrl = '';
let _healthChecked = false;

// Monotonic sequence for event ids. Multiple events can be emitted in the SAME
// millisecond (e.g. a user message followed by the thinking stub), and React
// uses event.id as the timeline key — plain `${Date.now()}` ids collided and
// produced garbled/duplicate bubbles.
let _seq = 0;
function evtId(prefix: string): string {
  return `${prefix}-${Date.now()}-${(_seq++).toString(36)}`;
}

// Default model for Agent Workspace messages. opencode's own session default
// (auto/coding:free) is slow; the sidecar's fast local fallback is the model
// it switches to after a 300s timeout — we pick it up-front instead
// (main.py OMNIROUTE_FALLBACK_MODEL).
const DEFAULT_MODEL = 'omniroute/auto/best-coding-fast';

// opencode session id of the in-flight message so Stop can kill generation
// server-side (/abort), not just abort the browser fetch.
let _activeOcSessionId: string | null = null;

// ── Helpers ────────────────────────────────────────────────────────────────

async function ocFetch(path: string, init?: RequestInit): Promise<Response> {
  const url = `${apiBase()}/api/opencode${path}`;
  const resp = await fetch(url, init);
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`OpenCode ${resp.status}: ${text.slice(0, 200)}`);
  }
  return resp;
}

async function checkOpencodeHealth(force = false): Promise<boolean> {
  if (_healthChecked && !force) return !!_opencodeUrl;
  _healthChecked = true;
  try {
    const resp = await fetch(`${apiBase()}/api/opencode/health`);
    const data = await resp.json().catch(() => ({}));
    if (data.healthy) {
      _opencodeUrl = 'http://127.0.0.1:4096';
      return true;
    }
  } catch {
    /* not running */
  }
  return false;
}

/** Poll for health every 5s until the server appears. */
function pollHealth(onUp: () => void): () => void {
  const interval = setInterval(async () => {
    if (await checkOpencodeHealth()) {
      clearInterval(interval);
      onUp();
    }
  }, 5000);
  return () => clearInterval(interval);
}

// ── Session Management ─────────────────────────────────────────────────────

export async function createSession(opts: {
  agentId: string;
  cwd?: string;
  opencodeSessionId?: string;
}): Promise<AgentSession> {
  const id = `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let opencodeSessionId = opts.opencodeSessionId;

  // Create a real OpenCode session if none exists
  if (!opencodeSessionId) {
    try {
      const resp = await ocFetch('/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent: opts.agentId, directory: opts.cwd || '/' }),
      });
      const data = (await resp.json()) as { id: string };
      opencodeSessionId = data.id;
    } catch (e: any) {
      console.warn('Failed to create OpenCode session:', e?.message);
    }
  }

  const session: AgentSession = {
    id,
    title: 'New Session',
    agentId: opts.agentId,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [],
    todos: [],
    status: 'idle',
    opencodeSessionId,
    cwd: opts.cwd,
  };
  sessions.set(id, session);
  return session;
}

export function getSession(sessionId: string): AgentSession | undefined {
  return sessions.get(sessionId);
}

export function listSessions(): AgentSession[] {
  return Array.from(sessions.values());
}

export function deleteSession(sessionId: string): void {
  const s = sessions.get(sessionId);
  sessions.delete(sessionId);
  // Best-effort: also delete the real opencode server session. Before this
  // the server session survived and re-appeared on the next syncSessions()
  // (resurrection bug — closed sessions came back).
  if (s?.opencodeSessionId) {
    ocFetch(`/session/${s.opencodeSessionId}`, { method: 'DELETE' }).catch(() => {});
  }
}

export async function renameSession(sessionId: string, title: string): Promise<void> {
  const trimmed = title.trim();
  const s = sessions.get(sessionId);
  if (!s) return;
  if (!trimmed || trimmed === s.title) return;
  // New object reference so React re-renders (header + sidebar row).
  sessions.set(sessionId, { ...s, title: trimmed });
  if (s.opencodeSessionId) {
    // Persist the rename to the opencode server (sidecar PATCH proxy).
    await ocFetch(`/session/${s.opencodeSessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: trimmed }),
    }).catch(() => {
      /* offline-safe: local rename still applies */
    });
  }
}

// ── Event Emission ─────────────────────────────────────────────────────────

export function emitEvent(event: AgentEvent): void {
  const session = sessions.get(event.sessionId);
  if (session) {
    // IMPORTANT: create a NEW object reference on every mutation. React's
    // useState uses Object.is() to decide whether to re-render, so mutating
    // the same object in place never triggers a re-render (the conversation
    // would appear blank when a new message arrives).
    const nextStatus =
      event.type === 'completed'
        ? 'completed'
        : event.type === 'error'
          ? 'error'
          : event.type === 'thinking' || event.type === 'streaming'
            ? 'running'
            : session.status;
    const next: AgentSession = {
      ...session,
      messages: [...session.messages, event],
      updatedAt: Date.now(),
      status: nextStatus,
    };
    sessions.set(event.sessionId, next);
  }
  eventCallbacks.forEach((cb) => cb(event));
}

export function subscribeToEvents(cb: (event: AgentEvent) => void): () => void {
  eventCallbacks.add(cb);
  return () => eventCallbacks.delete(cb);
}

// ── Part-id tracking (live stream vs archive dedupe) ───────────────────────
// The live SSE stream and the server message-history archive expose the SAME
// part ids. We record every id consumed live; rehydration (syncSessionMessages)
// skips ids already seen so a tab-switch revisit never duplicates events.
function recordSeen(sessionId: string, partId?: string | null): void {
  if (!partId) return;
  const session = sessions.get(sessionId);
  if (!session) return;
  if (!session.serverPartIds) session.serverPartIds = new Set<string>();
  session.serverPartIds.add(partId);
}

// ── Send Message (real OpenCode call) ──────────────────────────────────────

let _abortController: AbortController | null = null;

export async function sendMessage(
  sessionId: string,
  content: string,
  opts?: { agentId?: string; model?: string },
): Promise<void> {
  const session = sessions.get(sessionId);
  if (!session) throw new Error(`Session ${sessionId} not found`);

  // Cancel any in-flight request
  if (_abortController) {
    try {
      _abortController.abort();
    } catch {}
  }
  _abortController = new AbortController();

  session.status = 'running';
  session.updatedAt = Date.now();

  // Emit user message
  emitEvent({
    id: evtId('user'),
    type: 'message',
    timestamp: Date.now(),
    sessionId,
    agentId: opts?.agentId,
    content: `[User] ${content}`,
  });

  // Emit thinking
  emitEvent({
    id: evtId('think'),
    type: 'thinking',
    timestamp: Date.now(),
    sessionId,
    agentId: opts?.agentId,
    content: 'Thinking...',
  });

  try {
    // Use OpenCode session ID if available, otherwise use local ID
    const ocSessionId = session.opencodeSessionId || sessionId;
    _activeOcSessionId = ocSessionId;
    const model = opts?.model || session.model || DEFAULT_MODEL;
    const resp = await ocFetch(`/session/${ocSessionId}/message_stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: content,
        model,
        agent: opts?.agentId,
        no_reply: false,
        stream: true,
      }),
      signal: _abortController.signal,
    });

    const contentType = resp.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      // ── STREAMING PATH ────────────────────────────────────────────────
      // Read opencode's SSE live: text parts grow a live bubble (reused id →
      // same React key → bubble grows in place), completed parts become
      // message events, and tool/other parts go through parsePart.
      const reader = resp.body?.getReader();
      if (!reader) throw new Error('Streaming response has no body');
      const decoder = new TextDecoder();
      let buffer = '';
      // partId -> { text, evtId, lastEmit }
      const parts = new Map<string, { text: string; evtId: string; lastEmit: number }>();
      let doneEmitted = false;

      const flushLine = (line: string) => {
        if (!line.startsWith('data:')) return;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') return;
        let obj: any;
        try {
          obj = JSON.parse(raw);
        } catch {
          return;
        }
        const part = obj?.part;
        const info = obj?.info;

        if (obj?.error || obj?.serde?.internal?.error) {
          emitEvent({
            id: evtId('err'),
            type: 'error',
            timestamp: Date.now(),
            sessionId,
            content: String(obj?.error || obj?.serde?.internal?.error).slice(0, 500),
          });
          return;
        }

        if (part) {
          const pid = String(part.id || `${part.type}-${Date.now()}`);
          // Remember the server part id so an archive replay later skips it.
          recordSeen(sessionId, part.id ? String(part.id) : null);
          const finished = part?.state?.kind === 'completed' || part?.finished === true;
          if (part.type === 'text') {
            const text = String(part.text || '');
            if (finished) {
              const prev = parts.get(pid);
              parts.delete(pid);
              emitEvent({
                id: evtId('msg'),
                type: 'message',
                timestamp: Date.now(),
                sessionId,
                agentId: opts?.agentId,
                content: text || prev?.text || '',
              });
            } else {
              const prev = parts.get(pid);
              const now = Date.now();
              // Rate-limit per part so we don't emit one event per token.
              if (!prev || now - prev.lastEmit > 60 || text.length - prev.text.length > 40) {
                const evtIdVal = prev?.evtId || evtId('stream');
                parts.set(pid, { text, evtId: evtIdVal, lastEmit: now });
                emitEvent({
                  id: evtIdVal, // REUSED id → same React key → grows in place
                  type: 'streaming',
                  timestamp: now,
                  sessionId,
                  agentId: opts?.agentId,
                  content: text,
                  delta: text.slice(prev?.text.length || 0),
                });
              } else if (prev) {
                prev.text = text;
              }
            }
          } else if (finished) {
            // tool / reasoning / file / diff parts — existing parser
            void parsePart(part, sessionId, opts?.agentId);
          }
        }

        if (info && !doneEmitted) {
          if (info.id && !info.error) {
            doneEmitted = true;
            emitEvent({
              id: evtId('done'),
              type: 'completed',
              timestamp: Date.now(),
              sessionId,
              content: 'Done.',
            });
          } else if (info.error) {
            doneEmitted = true;
            emitEvent({
              id: evtId('err'),
              type: 'error',
              timestamp: Date.now(),
              sessionId,
              content: String(info.error).slice(0, 500),
            });
          }
        }
      };

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';
        for (const chunk of chunks) {
          for (const line of chunk.split('\n')) flushLine(line);
        }
      }
      if (buffer.trim()) {
        for (const line of buffer.split('\n')) flushLine(line);
      }
      // Stream closed without an explicit completion → still mark done.
      if (!doneEmitted) {
        emitEvent({
          id: evtId('done'),
          type: 'completed',
          timestamp: Date.now(),
          sessionId,
          content: 'Done.',
        });
      }
    } else {
      // ── BLOCKING FALLBACK (server ignored stream / JSON reply) ───────
      const data = (await resp.json()) as { info?: any; parts?: any[] };
      if (data.parts) {
        for (const part of data.parts) {
          await parsePart(part, sessionId, opts?.agentId);
        }
      }
      if (data.info) {
        emitEvent({
          id: evtId('done'),
          type: 'completed',
          timestamp: Date.now(),
          sessionId,
          content: 'Done.',
        });
      }
    }

    // Title the session from the first user message. IMPORTANT: `session`
    // above is a STALE reference — emitEvent() replaces the map entry with a
    // NEW object on every event, so mutating `session.title` silently no-ops.
    // Re-read the live entry instead, then write the rename back as a new ref
    // so React picks it up (the done event below copies the fresh object).
    const live = sessions.get(sessionId);
    if (live) {
      const firstUserMsg = live.messages.find((m) => m.content?.startsWith('[User]'));
      if (firstUserMsg?.content) {
        const title =
          firstUserMsg.content.slice(7, 40) + (firstUserMsg.content.length > 40 ? '…' : '');
        sessions.set(sessionId, { ...live, title });
      }
    }
  } catch (e: any) {
    if (e.name === 'AbortError') {
      emitEvent({
        id: evtId('abort'),
        type: 'completed',
        timestamp: Date.now(),
        sessionId,
        content: 'Stopped.',
      });
      return;
    }
    emitEvent({
      id: evtId('err'),
      type: 'error',
      timestamp: Date.now(),
      sessionId,
      content: e?.message || 'Unknown error',
    });
    session.status = 'error';
  } finally {
    _abortController = null;
    _activeOcSessionId = null;
  }
}

/** Stop a running agent response. */
export function stopStreaming(): void {
  if (_abortController) {
    _abortController.abort();
    _abortController = null;
  }
  // Kill generation SERVER-side, not just the browser fetch. Before this,
  // Stop left the sidecar+opencode generating for the full run (up to 300s).
  const ocId = _activeOcSessionId;
  _activeOcSessionId = null;
  if (ocId) {
    ocFetch(`/session/${ocId}/abort`, { method: 'POST' }).catch(() => {});
  }
}

// ── Part Parsing ────────────────────────────────────────────────────────────

interface OcPart {
  type: string;
  subtype?: string;
  content?: string;
  text?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_output?: string;
  tool_error?: string;
  status?: string;
  // File diff fields
  path?: string;
  diff?: string;
  old_content?: string;
  new_content?: string;
  // Todo fields
  todos?: Array<{ id: string; text: string; done: boolean }>;
  // Thinking fields
  thinking?: string;
  // ── Archive (server message history) fields — opencode 1.18.x stores parts
  // as { type:'tool', tool, state:{status,input,output,...} } and
  // { type:'file'|'patch', file, patch }.
  id?: string;
  tool?: string;
  state?: {
    status?: string;
    input?: Record<string, unknown>;
    output?: string;
    error?: string;
    metadata?: Record<string, unknown>;
  };
  file?: string;
  patch?: string;
  items?: Array<{ id: string; text: string; done: boolean }>;
  error?: string;
}

async function parsePart(part: OcPart, sessionId: string, agentId?: string): Promise<void> {
  // Remember the server part id so an archive replay later skips it.
  recordSeen(sessionId, part.id);
  const base = { timestamp: Date.now(), sessionId, agentId } as const;

  switch (part.type) {
    case 'text':
    case 'assistant':
      if (part.thinking) {
        emitEvent({
          ...base,
          id: evtId('think'),
          type: 'thinking',
          content: part.thinking,
        });
      }
      if (part.text || part.content) {
        emitEvent({
          ...base,
          id: evtId('msg'),
          type: 'message',
          content: part.text || part.content,
        });
      }
      break;

    case 'tool_use':
      emitEvent({
        ...base,
        id: evtId('tool'),
        type: 'tool_call',
        tool: {
          name: part.tool_name || part.subtype || 'Tool',
          input: part.tool_input,
        },
      });
      break;

    case 'tool_result':
      emitEvent({
        ...base,
        id: evtId('tres'),
        type: 'tool_result',
        tool: {
          name: part.tool_name || 'Tool',
          output: part.text || part.content || part.tool_output,
          error: part.tool_error,
        },
      });
      break;

    case 'thinking':
      emitEvent({
        ...base,
        id: evtId('think'),
        type: 'thinking',
        content: part.text || part.content || part.thinking,
      });
      break;

    case 'update':
      if (part.todos) {
        const session = sessions.get(sessionId);
        if (session) session.todos = part.todos;
        emitEvent({
          ...base,
          id: evtId('todo'),
          type: 'todo_update',
          todos: part.todos,
        });
      }
      break;

    case 'diff':
    case 'file_write':
      emitEvent({
        ...base,
        id: evtId('diff'),
        type: 'diff',
        file: { path: part.path || '', diff: part.diff || part.new_content || '' },
      });
      break;

    case 'error':
      emitEvent({
        ...base,
        id: evtId('err'),
        type: 'error',
        content: part.text || part.content || 'An error occurred',
      });
      break;

    default:
      // For unknown types, emit as a message if there's content
      if (part.text || part.content) {
        emitEvent({
          ...base,
          id: evtId('unknown'),
          type: 'message',
          content: `${part.type}: ${part.text || part.content}`,
        });
      }
  }
}

// ── Archive replay (server message history) ────────────────────────────────
// The server's message history stores parts in a slightly different shape than
// the live SSE stream: {type:'tool', tool, state:{status,input,output}},
// {type:'reasoning', text}, {type:'file'|'patch', file, ...}. This replays a
// stored message into AgentEvents for rehydration after a disconnect (e.g. a
// tab switch that dropped the live stream mid-run).
async function replayArchivePart(
  part: OcPart,
  sessionId: string,
  agentId?: string,
): Promise<void> {
  const base = { timestamp: Date.now(), sessionId, agentId } as const;

  switch (part.type) {
    case 'text': {
      const text = String(part.text || part.content || '').trim();
      if (text) {
        emitEvent({ ...base, id: evtId('msg'), type: 'message', content: text });
      }
      break;
    }
    case 'reasoning': {
      const text = String(part.text || part.content || part.thinking || '').trim();
      if (text) {
        emitEvent({ ...base, id: evtId('think'), type: 'thinking', content: text });
      }
      break;
    }
    case 'tool': {
      const name = part.tool || part.tool_name || part.subtype || 'Tool';
      const state = part.state || {};
      if (state.input !== undefined) {
        emitEvent({
          ...base,
          id: evtId('tool'),
          type: 'tool_call',
          tool: { name, input: state.input },
        });
      }
      const output = state.output ?? part.tool_output;
      const error = state.error ?? part.tool_error;
      if (output !== undefined || error) {
        emitEvent({
          ...base,
          id: evtId('tres'),
          type: 'tool_result',
          tool: {
            name,
            output: output !== undefined ? String(output) : undefined,
            error: error ? String(error) : undefined,
          },
        });
      }
      break;
    }
    case 'todo': {
      const todos = part.todos || part.items || [];
      if (todos.length) {
        const session = sessions.get(sessionId);
        if (session) session.todos = todos;
        emitEvent({ ...base, id: evtId('todo'), type: 'todo_update', todos });
      }
      break;
    }
    case 'file':
    case 'patch': {
      const filePath = part.file || part.path || '';
      if (filePath) {
        emitEvent({
          ...base,
          id: evtId('diff'),
          type: 'diff',
          file: { path: filePath, diff: part.diff || part.patch || '' },
        });
      }
      break;
    }
    case 'error': {
      emitEvent({
        ...base,
        id: evtId('err'),
        type: 'error',
        content: part.error || part.text || part.content || 'An error occurred',
      });
      break;
    }
    default:
      // step-start / step-finish / snapshot / agent / … — not user-visible.
      break;
  }
}

// ── Session rehydration after a disconnect ─────────────────────────────────
// Fetches the server message history and replays any parts NOT already seen by
// the live stream, then reconciles the session status from the tail message.
// This is what makes a tab-switch revisit truthful: a run that kept going
// server-side shows as running/completed with its full output, never a fake
// "stopped" artifact.
export async function syncSessionMessages(
  sessionId: string,
  limit = 40,
): Promise<AgentSession | undefined> {
  const session = sessions.get(sessionId);
  if (!session) return undefined;
  const ocId = session.opencodeSessionId;
  // Local-only session (created but never sent to the server) — nothing to sync.
  if (!ocId) return session;

  // Seed the dedupe Set on the CURRENT map value BEFORE replaying: every
  // emitEvent() during the replay replaces the map entry with a NEW object that
  // spreads this one — spreading shares the same Set REFERENCE, so a Set seeded
  // after the first emit would live only on a stale object and re-import every
  // part on the next visit (duplicates). Seeding up-front makes the reference
  // travel with every copy.
  if (!session.serverPartIds) session.serverPartIds = new Set<string>();
  const seen = session.serverPartIds;

  try {
    const resp = await ocFetch(`/sessions/${ocId}/messages?limit=${limit}`);
    const messages = (await resp.json()) as Array<{
      info?: { role?: string; error?: string; time?: { created?: number; completed?: number } };
      parts?: OcPart[];
    }>;
    if (!Array.isArray(messages) || messages.length === 0) return session;

    for (const msg of messages) {
      for (const part of msg?.parts || []) {
        const pid = part.id ? String(part.id) : null;
        // Skip parts the live stream already consumed (no duplicates).
        if (pid && seen.has(pid)) continue;
        await replayArchivePart(part, sessionId, session.agentId);
        if (pid) seen.add(pid);
      }
    }

    // Reconcile status from the tail message. IMPORTANT: `session` is a STALE
    // reference — emitEvent replaced the map entry with new objects. Re-read it.
    const live = sessions.get(sessionId);
    if (!live) return undefined;
    const tail = messages[messages.length - 1];
    const t = tail?.info?.time || {};
    const hasError = tail?.info?.error;
    if (hasError) {
      if (live.status !== 'error') {
        emitEvent({
          id: evtId('err'),
          type: 'error',
          timestamp: Date.now(),
          sessionId,
          content: String(hasError).slice(0, 500),
        });
      }
    } else if (t.completed) {
      if (live.status !== 'completed') {
        emitEvent({
          id: evtId('done'),
          type: 'completed',
          timestamp: Date.now(),
          sessionId,
          content: 'Done.',
        });
      }
    } else if (t.created) {
      // In-progress: make it visible as live (the 'thinking' event renders
      // nothing but flips status → running and lights the typing indicator).
      if (live.status !== 'running') {
        emitEvent({
          id: evtId('think'),
          type: 'thinking',
          timestamp: Date.now(),
          sessionId,
          content: 'Thinking…',
        });
      }
    }
    return sessions.get(sessionId);
  } catch {
    // Server pruned this session / temporarily unreachable — keep local state.
    return sessions.get(sessionId);
  }
}

// ── Agents ─────────────────────────────────────────────────────────────────

// Fallback agents shown when the OpenCode server is unreachable. IDs must match
// REAL OpenCode agent names — a fabricated id (e.g. 'main') makes the server
// reject messages with 400 "agent not found". 'build' is opencode's default.
const FALLBACK_AGENTS: Agent[] = [
  {
    id: 'build',
    name: 'Main Agent',
    description: 'General-purpose coding assistant (default opencode agent)',
    model: '',
    icon: '🤖',
    color: '#3b9cff',
    status: 'idle',
  },
  {
    id: 'planner',
    name: 'Research Agent',
    description: 'Deep dive and analysis specialist',
    model: '',
    icon: '🔬',
    color: '#a78bfa',
    status: 'idle',
  },
  {
    id: 'uiux-agent',
    name: 'Frontend Agent',
    description: 'UI/UX and frontend specialist',
    model: '',
    icon: '🎨',
    color: '#34d399',
    status: 'idle',
  },
  {
    id: 'python-backend',
    name: 'Backend Agent',
    description: 'API and infrastructure specialist',
    model: '',
    icon: '⚙️',
    color: '#fbbf24',
    status: 'idle',
  },
];

let _agents: Agent[] = FALLBACK_AGENTS;

export async function refreshAgents(): Promise<Agent[]> {
  try {
    const resp = await fetch(`${apiBase()}/api/opencode/agents`);
    const data = (await resp.json()) as Array<{
      name: string;
      description?: string;
      mode?: string;
      model?: { id?: string } | string | null;
    }>;
    if (Array.isArray(data) && data.length > 0) {
      // opencode's /agent payload identifies agents by `name` (there is no
      // `id` field) — mapping a.id here produced agents with undefined ids and
      // every message 400-ing with "agent not found".
      const palette = ['#3b9cff', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#fb923c'];
      _agents = data
        .filter((a) => a.name && a.name !== 'main')
        .map((a, i) => ({
          id: a.name,
          name: a.name,
          description:
            a.description ||
            (a.mode === 'primary' ? 'Primary agent' : 'Specialist sub-agent'),
          model: typeof a.model === 'string' ? a.model : a.model?.id || '',
          icon: ['🤖', '🔬', '🎨', '⚙️'][i % 4],
          color: palette[i % palette.length],
          status: 'idle' as const,
        }))
        // Primary agents first (build, plan, …), then sub-agents.
        .sort((a, b) => {
          const ia = data.findIndex((x) => x.name === a.id);
          const ib = data.findIndex((x) => x.name === b.id);
          const ma = data[ia]?.mode === 'primary' ? 0 : 1;
          const mb = data[ib]?.mode === 'primary' ? 0 : 1;
          return ma - mb || a.name.localeCompare(b.name);
        });
    }
  } catch {
    // Keep fallback agents
  }
  return _agents;
}

// ── Handoffs ────────────────────────────────────────────────────────────────

const handoffs = new Map<string, AgentHandoff>();

export function createHandoff(opts: {
  sourceAgentId: string;
  targetAgentId: string;
  task: string;
  context?: string;
  parentSessionId?: string;
  parentMessageId?: string;
}): AgentHandoff {
  const handoff: AgentHandoff = {
    id: `handoff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ...opts,
    status: 'queued',
    createdAt: new Date().toISOString(),
  };
  handoffs.set(handoff.id, handoff);

  // Emit as an event too
  emitEvent({
    id: evtId('handoff'),
    type: 'handoff',
    timestamp: Date.now(),
    sessionId: opts.parentSessionId || '',
    handoff,
  });

  return handoff;
}

export function getHandoffs(sessionId?: string): AgentHandoff[] {
  if (sessionId) {
    return Array.from(handoffs.values()).filter((h) => h.parentSessionId === sessionId);
  }
  return Array.from(handoffs.values());
}

export function updateHandoffStatus(id: string, status: AgentHandoff['status']): void {
  const h = handoffs.get(id);
  if (h) h.status = status;
}

// ── Load existing OpenCode sessions ────────────────────────────────────────

export async function syncSessions(): Promise<AgentSession[]> {
  const alive = await checkOpencodeHealth();
  if (!alive) return listSessions();

  try {
    const resp = await ocFetch('/sessions');
    const data = (await resp.json()) as Array<{
      id: string;
      title?: string;
      created_at?: number;
      updated_at?: number;
    }>;
    for (const s of data) {
      // Import only if not already known. Local sessions key the map by their
      // OWN id (`session-…`) with `opencodeSessionId` pointing at the server —
      // checking sessions.get(s.id) alone re-imported the same opencode
      // session as a SECOND entry (duplicate rows in the sidebar).
      const local = sessions.get(s.id) || Array.from(sessions.values()).find(
        (x) => x.opencodeSessionId === s.id,
      );
      if (!local) {
        const session: AgentSession = {
          id: s.id,
          title: s.title || 'Untitled',
          // 'build' is opencode's universal default; 'main' is NOT a real
          // agent and made messages fail with 400 "agent not found".
          agentId: 'build',
          createdAt: s.created_at || Date.now(),
          updatedAt: s.updated_at || Date.now(),
          messages: [],
          todos: [],
          status: 'idle',
          opencodeSessionId: s.id,
        };
        sessions.set(s.id, session);
      }
    }
  } catch {
    // Ignore — server may not be running yet
  }
  return listSessions();
}

// ── Polling for real-time updates ──────────────────────────────────────────

let _pollTimer: ReturnType<typeof setInterval> | null = null;

// Track when each session was last seen running so a session absent from the
// busy map for a couple of polls can be reconciled to 'completed' instead of
// flipping on a single transient miss. opencode's /session/status only lists
// sessions that are BUSY — finished sessions simply disappear from the map.
const _runningSince = new Map<string, number>();
const _POLL_MS = 3000;

// Throttle the live message re-sync per opencode session: each busy poll tick
// re-pulls /sessions/{id}/messages so timelines, changed-files and todos stay
// live even when the run was dispatched OUTSIDE the workspace (e.g. Telegram
// /go). Pulling every tick would be fine too, but 6s keeps the network quiet
// for long running sessions.
const _lastMsgSync = new Map<string, number>();
const _MSG_SYNC_MS = _POLL_MS * 2;

/**
 * Resolve a local session by its OPENCODE server id (`ses_...`). Locally
 * created sessions are keyed in the map by a `session-...` id, while
 * /sessions/status (and Telegram-dispatched runs) address sessions by the
 * opencode server id — a `sessions.get(sid)` alone misses those.
 */
function findSessionByOpenCodeId(ocSid: string): AgentSession | undefined {
  const direct = sessions.get(ocSid);
  if (direct) return direct;
  return Array.from(sessions.values()).find((s) => s.opencodeSessionId === ocSid);
}

export function startPolling(refreshCallback: () => void): () => void {
  _pollTimer = setInterval(async () => {
    // Force a real health probe each tick so a server that dropped between
    // polls is detected (the non-forced path caches `up` forever).
    const alive = await checkOpencodeHealth(true);
    if (alive) {
      try {
        // Import sessions created OUTSIDE the workspace (Telegram /new, API,
        // another tab) so they appear in the sidebar without a reload.
        // syncSessions() only stores sessions it hasn't seen, so this is
        // cheap on every tick.
        await syncSessions();

        const resp = await ocFetch('/sessions/status');
        const statuses = (await resp.json()) as Record<
          string,
          { state?: string; type?: string }
        >;
        const busySids = new Set<string>();
        for (const [sid, status] of Object.entries(statuses)) {
          busySids.add(sid);
          const session = findSessionByOpenCodeId(sid);
          if (!session) continue;
          // opencode reports the live run as {type:'busy'} (no per-session
          // entries for idle/finished). Normalize both shapes defensively.
          const state = status.state || (status.type === 'busy' ? 'running' : status.type);
          if (state === 'running') {
            session.status = 'running';
            if (!_runningSince.has(sid)) _runningSince.set(sid, Date.now());
            // Pull the run's message stream via the archive so messages,
            // changed files and todos render live for externally-dispatched
            // runs (Telegram /go) without the user having to click in.
            const last = _lastMsgSync.get(sid) || 0;
            if (Date.now() - last >= _MSG_SYNC_MS) {
              _lastMsgSync.set(sid, Date.now());
              void syncSessionMessages(session.id, 60);
            }
          } else if (state === 'completed') {
            session.status = 'completed';
            _runningSince.delete(sid);
          } else if (state === 'error') {
            session.status = 'error';
            _runningSince.delete(sid);
          }
        }
        // Sessions we saw running but that are no longer busy have finished.
        // Wait one grace interval before flipping so a single dropped poll
        // can't mark a still-running session as completed. Match the busy set
        // by opencode server id (the status map key), not the local session
        // id — both are used in this map.
        const now = Date.now();
        const tracked = sessions.values();
        for (const session of Array.from(tracked)) {
          if (session.status !== 'running') continue;
          const ocSid = session.opencodeSessionId || session.id;
          if (busySids.has(ocSid)) continue;
          const since = _runningSince.get(ocSid);
          if (since !== undefined && now - since >= _POLL_MS * 2) {
            session.status = 'completed';
            _runningSince.delete(ocSid);
          }
        }
        // Clear throttle entries for sessions that are no longer running so a
        // later re-run syncs immediately instead of waiting out the throttle.
        for (const ocSid of Array.from(_lastMsgSync.keys())) {
          if (!busySids.has(ocSid)) _lastMsgSync.delete(ocSid);
        }
        refreshCallback();
      } catch {
        /* ignore */
      }
    }
  }, _POLL_MS);
  return () => {
    if (_pollTimer) clearInterval(_pollTimer);
  };
}

// ── Public API ─────────────────────────────────────────────────────────────

export const OpenCodeAdapter = {
  // Health
  checkHealth: checkOpencodeHealth,
  pollHealth,
  // Sessions
  createSession,
  getSession,
  listSessions,
  deleteSession,
  renameSession,
  syncSessions,
  syncSessionMessages,
  // Events
  emitEvent,
  subscribeToEvents,
  // Actions
  sendMessage,
  stopStreaming,
  // Agents
  get agents() {
    return _agents;
  },
  refreshAgents,
  // Handoffs
  createHandoff,
  getHandoffs,
  updateHandoffStatus,
  // Polling
  startPolling,
};
