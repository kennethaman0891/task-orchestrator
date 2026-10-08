// AgentChatPanel — the chat UI that sits ALONGSIDE a CLI running in the
// focused terminal (OpenCode, Claude Code, Codex, Prime Agent, ...).
//
// Data (read): live sidecar terminal entry — opencode_status (working /
// waiting / off, last assistant text), current/next task, queue, tokens.
// Data (write): the message input writes text + Enter straight into that
// terminal's PTY via TerminalManager — a real control channel into the
// CLI's prompt, not a fake UI.
//
// Message history: fetched from /api/opencode/sessions/{session_id}/messages
// and displayed as a conversation thread. Polls for updates while panel open.

import { useEffect, useRef, useState, useCallback } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import type { UnifiedTerminal, Task } from '@/types';
import { TerminalManager } from '@/terminal/TerminalManager';
import { CliLogo } from '@/lib/cliLogos';
import { X, Send, MessageSquare, Loader2, ChevronDown, ChevronUp } from 'lucide-react';

/** CLIs that run an agent conversation in the TUI — the chat panel applies
 *  to these (plus any session the sidecar flags as opencode/claude running). */
export const AGENT_CLIS = new Set([
  'opencode', 'claude', 'claude-code', 'codex', 'codex-cli',
  'gemini', 'gemini-cli', 'prime', 'prime-agent', 'antigravity',
  'cursor', 'cursor-agent', 'qwen',
]);

export function isAgentCli(entry?: UnifiedTerminal): boolean {
  if (!entry) return false;
  const c = (entry.cli || '').toLowerCase().trim();
  if (AGENT_CLIS.has(c)) return true;
  return Boolean(entry.opencode_running || entry.claude_running);
}

/** Live state pill for the panel header. */
function agentState(entry: UnifiedTerminal): { label: string; color: string } {
  const oc = (entry as { opencode_status?: { state: string } }).opencode_status;
  if (oc?.state === 'working') return { label: 'WORKING', color: '#22c55e' };
  if (oc?.state === 'waiting') return { label: 'WAITING', color: '#a855f7' };
  const running = entry.opencode_running || entry.claude_running || oc?.state === 'working';
  if (running) return { label: 'ACTIVE', color: '#3b82f6' };
  if (isAgentCli(entry)) return { label: 'IDLE', color: '#6b7280' };
  return { label: 'OFF', color: '#374151' };
}

function TaskRow({ task, kind }: { task: Task; kind: 'current' | 'next' | 'queue' }) {
  const { theme: t } = useTheme();
  const color =
    task.status === 'done' ? '#22c55e'
    : task.status === 'blocked' ? '#ef4444'
    : kind === 'current' ? '#3b82f6' : t.colors.text.muted;
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', padding: '4px 0' }}>
      <span style={{
        width: 6, height: 6, borderRadius: '50%', background: color,
        marginTop: '5px', flexShrink: 0,
      }} />
      <div style={{ minWidth: 0 }}>
        <div style={{
          fontSize: 11, fontWeight: kind === 'current' ? 600 : 400,
          color: t.colors.text.primary, wordBreak: 'break-word',
        }}>
          {task.description || '(untitled task)'}
        </div>
        <div style={{
          fontSize: 9, color: t.colors.text.muted, fontFamily: t.fontFamily.mono,
          textTransform: 'uppercase', letterSpacing: '0.4px', marginTop: '1px',
        }}>
          {task.status}
        </div>
      </div>
    </div>
  );
}

/** Message part from opencode API */
interface OpencodePart {
  type: string;
  text?: string;
  tool?: string;
  callID?: string;
  state?: { status: string; input?: any; output?: any; error?: string };
  reason?: string;
  time?: { start: number; end: number };
}

/** Message from opencode API */
interface OpencodeMessage {
  info: {
    id: string;
    role: 'user' | 'assistant' | 'system';
    time: { created: number; completed?: number };
    finish?: string;
    modelID?: string;
    cost?: number;
    tokens?: { total: number; input: number; output: number; reasoning: number };
  };
  parts: OpencodePart[];
}

/** Render a single message in the chat history */
function MessageBubble({ message, theme }: { message: OpencodeMessage; theme: ReturnType<typeof useTheme>['theme'] }) {
  const t = theme;
  const isUser = message.info.role === 'user';
  
  // Extract text content from parts
  const textParts = message.parts
    .filter(p => p.type === 'text' && p.text && p.text.trim())
    .map(p => p.text!.trim());
  
  const toolParts = message.parts.filter(p => p.type === 'tool');
  const reasoningParts = message.parts.filter(p => p.type === 'reasoning' && p.text);
  const hasContent = textParts.length > 0 || toolParts.length > 0 || reasoningParts.length > 0;
  if (!hasContent) return null;

  const timeStr = new Date(message.info.time.created).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  
  return (
    <div style={{
      display: 'flex', gap: '8px', marginBottom: '12px',
      flexDirection: isUser ? 'row-reverse' : 'row',
      alignItems: 'flex-start',
    }}>
      {!isUser && (
        <div style={{
          width: 20, height: 20, borderRadius: '50%', flexShrink: 0,
          background: t.colors.accent.primary, display: 'flex', alignItems: 'center', justifyContent: 'center',
          marginTop: '2px',
        }}>
          <MessageSquare size={10} style={{ color: '#fff' }} />
        </div>
      )}
      <div style={{
        flex: 1, minWidth: 0, maxWidth: '85%',
        display: 'flex', flexDirection: 'column', gap: '4px',
      }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: '6px',
          fontSize: '9px', color: t.colors.text.muted, fontFamily: t.fontFamily.mono,
        }}>
          <span style={{ fontWeight: 600, color: isUser ? t.colors.text.primary : t.colors.accent.primary }}>
            {isUser ? 'You' : 'Assistant'}
          </span>
          <span>{timeStr}</span>
          {message.info.modelID && (
            <span style={{ opacity: 0.6 }}>{message.info.modelID}</span>
          )}
          {message.info.cost && message.info.cost > 0 && (
            <span style={{ opacity: 0.6 }}>${message.info.cost.toFixed(4)}</span>
          )}
        </div>
        <div style={{
          fontSize: 11, lineHeight: 1.5,
          background: isUser ? t.colors.accent.primary : t.colors.bg.elevated,
          border: `1px solid ${isUser ? t.colors.accent.primary : t.colors.border.subtle}`,
          borderRadius: '8px', padding: '8px 10px', whiteSpace: 'pre-wrap',
          wordBreak: 'break-word', maxWidth: '100%',
          color: isUser ? '#fff' : t.colors.text.primary,
        }}>
          {textParts.map((text, idx) => (
            <div key={idx}>{text}</div>
          ))}
          {reasoningParts.length > 0 && (
            <details style={{ marginTop: '6px' }}>
              <summary style={{
                fontSize: '9px', color: t.colors.text.muted, cursor: 'pointer',
                fontFamily: t.fontFamily.mono, textTransform: 'uppercase',
              }}>
                Reasoning
              </summary>
              <div style={{
                fontSize: '9px', lineHeight: 1.4, color: t.colors.text.muted,
                marginTop: '4px', padding: '6px', background: t.colors.bg.tertiary,
                borderRadius: '4px', fontFamily: t.fontFamily.mono, whiteSpace: 'pre-wrap',
              }}>
                {reasoningParts.map((p, i) => <div key={i}>{p.text}</div>)}
              </div>
            </details>
          )}
          {toolParts.length > 0 && (
            <details style={{ marginTop: '6px' }}>
              <summary style={{
                fontSize: '9px', color: t.colors.text.muted, cursor: 'pointer',
                fontFamily: t.fontFamily.mono, textTransform: 'uppercase',
              }}>
                Tools ({toolParts.length})
              </summary>
              <div style={{
                fontSize: '9px', lineHeight: 1.4, color: t.colors.text.secondary,
                marginTop: '4px', padding: '6px', background: t.colors.bg.tertiary,
                borderRadius: '4px', fontFamily: t.fontFamily.mono, whiteSpace: 'pre-wrap',
              }}>
                {toolParts.map((p, i) => (
                  <div key={i} style={{ marginBottom: '4px', fontFamily: t.fontFamily.mono }}>
                    <div style={{ fontWeight: 600, color: t.colors.text.primary }}>
                      {p.tool} {p.callID ? `(${p.callID.slice(0, 12)})` : ''}
                    </div>
                    {p.state?.status === 'error' && p.state?.error && (
                      <div style={{ color: '#ef4444', marginTop: '2px' }}>Error: {p.state.error}</div>
                    )}
                    {p.state?.status === 'completed' && p.state?.output && (
                      <div style={{ marginTop: '2px', opacity: 0.8 }}>
                        Output: {String(p.state.output).slice(0, 200)}{String(p.state.output).length > 200 ? '…' : ''}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
        {isUser && (
          <div style={{
            width: 20, height: 20, borderRadius: '50%', flexShrink: 0,
            background: t.colors.bg.tertiary, display: 'flex', alignItems: 'center', justifyContent: 'center',
            marginTop: '2px', alignSelf: 'flex-end',
          }}>
            <span style={{ fontSize: '8px', fontWeight: 700, color: t.colors.text.muted }}>U</span>
          </div>
        )}
      </div>
    </div>
  );
}

interface Props {
  /** The focused terminal session id the panel is wired to. */
  sessionId: string;
  /** Live sidecar entry for that terminal. */
  entry: UnifiedTerminal;
  onClose: () => void;
  /** Panel width (320 default; grid cards use a narrower 280). */
  width?: number;
}

export function AgentChatPanel({ sessionId, entry, onClose, width = 320 }: Props) {
  const { theme: t } = useTheme();
  const [draft, setDraft] = useState('');
  const [sentFlash, setSentFlash] = useState(false);
  const [messages, setMessages] = useState<OpencodeMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const pollIntervalRef = useRef<number | null>(null);
  const lastMessageCountRef = useRef(0);

  const oc = (entry as { opencode_status?: { last_text?: string; session_title?: string; session_slug?: string; session_id?: string } }).opencode_status;
  const sessionIdFromStatus = oc?.session_id;
  const lastText = (oc?.last_text || '').trim();
  const sessionTitle = oc?.session_title || oc?.session_slug || entry.session_name || '';
  const cliVal = (entry.cli || entry.agent || '').toLowerCase().trim();
  const hasTokens = entry.tokens && (entry.tokens.tokens_input > 0 || entry.tokens.tokens_output > 0);
  const state = agentState(entry);

  // Fetch message history from opencode API
  const fetchMessages = useCallback(async () => {
    if (!sessionIdFromStatus) return;
    setLoadingMessages(true);
    setMessagesError(null);
    try {
      const resp = await fetch(`/api/opencode/sessions/${sessionIdFromStatus}/messages?limit=50`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      // Reverse to show oldest first
      const msgs = [...data].reverse() as OpencodeMessage[];
      setMessages(msgs);
      lastMessageCountRef.current = msgs.length;
    } catch (err) {
      setMessagesError(err instanceof Error ? err.message : 'Failed to load messages');
    } finally {
      setLoadingMessages(false);
    }
  }, [sessionIdFromStatus]);

  // Poll for new messages while panel is open
  useEffect(() => {
    if (!sessionIdFromStatus) return;
    
    // Initial fetch
    fetchMessages();
    
    // Poll every 3 seconds for new messages
    pollIntervalRef.current = window.setInterval(() => {
      fetchMessages();
    }, 3000);
    
    return () => {
      if (pollIntervalRef.current) {
        window.clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
  }, [sessionIdFromStatus, fetchMessages]);

  // Show a brief sent-flash so the user sees their message left the panel
  useEffect(() => {
    if (!sentFlash) return;
    const id = window.setTimeout(() => setSentFlash(false), 1200);
    return () => window.clearTimeout(id);
  }, [sentFlash]);

  const send = () => {
    const msg = draft.trim();
    if (!msg || !sessionId) return;
    void TerminalManager.write(sessionId, `${msg}
`);
    setDraft('');
    setSentFlash(true);
    inputRef.current?.focus();
  };

  return (
    <div
      style={{
        width: `${width}px`, flexShrink: 0, display: 'flex', flexDirection: 'column',
        borderLeft: `1px solid ${t.colors.border.subtle}`,
        background: t.colors.bg.secondary, height: '100%', overflow: 'hidden',
      }}
      data-tto-chat-panel={sessionId}
    >
      {/* ── Header: who + state + close ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: '8px',
        padding: '8px 10px', borderBottom: `1px solid ${t.colors.border.subtle}`,
        background: t.colors.bg.tertiary, flexShrink: 0,
      }}>
        {cliVal && <CliLogo cli={cliVal} size={14} />}
        <span style={{
          fontSize: 12, fontWeight: 600, color: t.colors.text.primary,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1,
        }} title={sessionTitle}>
          {cliVal ? (cliVal === 'claude-code' ? 'Claude Code' : cliVal === 'prime-agent' ? 'Prime Agent' : cliVal.charAt(0).toUpperCase() + cliVal.slice(1)) : 'Agent'}
          {sessionTitle && cliVal ? <span style={{ color: t.colors.text.muted, fontWeight: 400 }}> · {sessionTitle}</span> : null}
        </span>
        <span style={{
          fontSize: '9px', padding: '1px 6px', borderRadius: '8px', flexShrink: 0,
          background: `${state.color}22`, border: `1px solid ${state.color}55`,
          color: state.color, fontWeight: 700, letterSpacing: '0.5px',
        }}>
          {state.label}
        </span>
        <button
          onClick={onClose}
          title="Hide chat panel"
          style={{
            width: '20px', height: '20px', borderRadius: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'transparent', border: 'none', color: t.colors.text.muted, cursor: 'pointer', padding: 0, flexShrink: 0,
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = t.colors.bg.elevated; e.currentTarget.style.color = t.colors.text.primary; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = t.colors.text.muted; }}
        >
          <X size={12} />
        </button>
      </div>

      {/* ── Same-session identity strip ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: '6px',
        padding: '4px 10px', flexShrink: 0,
        borderBottom: `1px solid ${t.colors.border.subtle}`,
        background: t.colors.bg.tertiary,
        fontSize: '9px', fontFamily: t.fontFamily.mono, color: t.colors.text.muted,
      }}>
        <span style={{
          width: 6, height: 6, borderRadius: '50%', flexShrink: 0,
          background: entry.is_live ? '#22c55e' : '#6b7280',
          boxShadow: entry.is_live ? '0 0 5px #22c55e88' : 'none',
        }} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          live session · {sessionId}
        </span>
        {sessionIdFromStatus ? (
          <span style={{ opacity: 0.75, flexShrink: 0 }}>agent {String(sessionIdFromStatus).slice(0, 12)}</span>
        ) : null}
      </div>

      {/* ── Chat history toggle ── */}
      <button
        onClick={() => setShowHistory(!showHistory)}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
          padding: '6px 10px', flexShrink: 0,
          borderBottom: `1px solid ${t.colors.border.subtle}`,
          background: t.colors.bg.tertiary, color: t.colors.text.primary,
          fontSize: 11, fontWeight: 500, cursor: 'pointer',
        }}
      >
        <span>{showHistory ? 'Hide' : 'Show'} history</span>
        {showHistory ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        <span style={{ fontSize: '9px', color: t.colors.text.muted, fontFamily: t.fontFamily.mono }}>
          ({messages.length} messages)
        </span>
      </button>

      {/* ── Live agent feed / Chat history ── */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '10px 12px' }}>
        {showHistory && sessionIdFromStatus && (
          <>
            {loadingMessages && messages.length === 0 && (
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                height: '100px', gap: '8px', color: t.colors.text.muted,
              }}>
                <Loader2 size={16} className="animate-spin" />
                <span>Loading conversation…</span>
              </div>
            )}
            {messagesError && (
              <div style={{
                color: '#ef4444', fontSize: 11, padding: '8px',
                background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px',
              }}>
                Failed to load messages: {messagesError}
                <button onClick={fetchMessages} style={{
                  marginLeft: '8px', padding: '2px 8px', fontSize: '9px',
                  background: t.colors.accent.primary, color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer',
                }}>Retry</button>
              </div>
            )}
            {messages.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {messages.map((msg) => (
                  <MessageBubble key={msg.info.id} message={msg} theme={t} />
                ))}
              </div>
            )}
            {messages.length === 0 && !loadingMessages && !messagesError && (
              <div style={{
                fontSize: 11, color: t.colors.text.muted, lineHeight: 1.5,
                display: 'flex', gap: '8px', alignItems: 'flex-start', height: '100%',
                justifyContent: 'center', flexDirection: 'column',
              }}>
                <MessageSquare size={24} style={{ opacity: 0.3 }} />
                <span>No messages yet. Start a conversation!</span>
              </div>
            )}
          </>
        )}

        {!showHistory && (
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {/* ── Latest message (legacy view) ── */}
            {lastText && (
              <div style={{ marginBottom: '12px' }}>
                <div style={{
                  fontSize: '9px', color: t.colors.text.muted, fontWeight: 700,
                  letterSpacing: '0.6px', textTransform: 'uppercase', marginBottom: '4px',
                }}>
                  Latest message
                </div>
                <div style={{
                  fontSize: 11, lineHeight: 1.45, color: t.colors.text.primary,
                  background: t.colors.bg.elevated, border: `1px solid ${t.colors.border.subtle}`,
                  borderRadius: '6px', padding: '8px 10px', whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word', maxHeight: '180px', overflowY: 'auto',
                }}>
                  {lastText.length > 900 ? `${lastText.slice(0, 900)}…` : lastText}
                </div>
              </div>
            )}

            {entry.current_task && (
              <div style={{ marginBottom: '12px' }}>
                <div style={{
                  fontSize: '9px', color: t.colors.text.muted, fontWeight: 700,
                  letterSpacing: '0.6px', textTransform: 'uppercase', marginBottom: '2px',
                }}>
                  Current task
                </div>
                <TaskRow task={entry.current_task} kind="current" />
              </div>
            )}

            {entry.next_task && (
              <div style={{ marginBottom: '12px' }}>
                <div style={{
                  fontSize: '9px', color: t.colors.text.muted, fontWeight: 700,
                  letterSpacing: '0.6px', textTransform: 'uppercase', marginBottom: '2px',
                }}>
                  Next up
                </div>
                <TaskRow task={entry.next_task} kind="next" />
              </div>
            )}

            {entry.queue.length > 0 && (
              <div style={{ marginBottom: '12px' }}>
                <div style={{
                  fontSize: '9px', color: t.colors.text.muted, fontWeight: 700,
                  letterSpacing: '0.6px', textTransform: 'uppercase', marginBottom: '2px',
                }}>
                  Queue ({entry.queue.length})
                </div>
                {entry.queue.map((task) => <TaskRow key={task.id} task={task} kind="queue" />)}
              </div>
            )}

            {entry.session_summary && (
              <div style={{ marginBottom: '12px' }}>
                <div style={{
                  fontSize: '9px', color: t.colors.text.muted, fontWeight: 700,
                  letterSpacing: '0.6px', textTransform: 'uppercase', marginBottom: '4px',
                }}>
                  Session summary
                </div>
                <div style={{
                  fontSize: 11, lineHeight: 1.4, color: t.colors.text.secondary,
                  whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                }}>
                  {entry.session_summary}
                </div>
              </div>
            )}

            {hasTokens && (
              <div style={{
                fontSize: '9.5px', color: t.colors.text.muted, fontFamily: t.fontFamily.mono,
                display: 'flex', gap: '10px', padding: '4px 0',
              }}>
                <span>↑ {entry.tokens.tokens_input.toLocaleString()}</span>
                <span>↓ {entry.tokens.tokens_output.toLocaleString()}</span>
                {entry.tokens.cost > 0 && <span>${entry.tokens.cost.toFixed(4)}</span>}
                {entry.tokens.model && <span>{entry.tokens.model}</span>}
              </div>
            )}

            {!lastText && !entry.current_task && !entry.next_task && entry.queue.length === 0 && !entry.session_summary && !hasTokens && (
              <div style={{
                fontSize: 11, color: t.colors.text.muted, lineHeight: 1.5,
                display: 'flex', gap: '8px', alignItems: 'flex-start',
              }}>
                <MessageSquare size={14} style={{ flexShrink: 0, opacity: 0.6 }} />
                <span>
                  No live agent feed yet. Messages you send below go into
                  this terminal's own running CLI session (same session —
                  a new one is never created).
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Composer: writes into the terminal's PTY ── */}
      <div style={{
        padding: '8px 10px', borderTop: `1px solid ${t.colors.border.subtle}`,
        display: 'flex', gap: '6px', flexShrink: 0, alignItems: 'center',
      }}>
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder={`Message ${cliVal || 'agent'}…`}
          style={{
            flex: 1, minWidth: 0, fontSize: 11, padding: '7px 9px',
            background: t.colors.bg.elevated, border: `1px solid ${t.colors.border.subtle}`,
            borderRadius: '6px', color: t.colors.text.primary, outline: 'none',
            fontFamily: t.fontFamily.sans,
          }}
        />
        <button
          onClick={send}
          disabled={!draft.trim()}
          title="Send into terminal"
          style={{
            width: '30px', height: '30px', borderRadius: '6px', flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: draft.trim() ? t.colors.accent.primary : t.colors.bg.elevated,
            border: `1px solid ${draft.trim() ? t.colors.accent.primary : t.colors.border.subtle}`,
            color: draft.trim() ? '#fff' : t.colors.text.muted,
            cursor: draft.trim() ? 'pointer' : 'default', padding: 0,
          }}
        >
          <Send size={13} />
        </button>
      </div>
      {sentFlash && (
        <div style={{
          fontSize: '9px', color: '#22c55e', textAlign: 'center',
          padding: '4px 0 6px', borderTop: `1px solid ${t.colors.border.subtle}`,
          flexShrink: 0,
        }}>
          Sent into this terminal's live session — response appears in the CLI.
        </div>
      )}
    </div>
  );
}
