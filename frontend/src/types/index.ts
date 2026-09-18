// ═══════════════════════════════════════════════════════════════════════════
// tto Types — consolidated from legacy
// ═══════════════════════════════════════════════════════════════════════════

export interface TerminalEntry {
  tty: string;
  agent: string;
  cli: string;
  cwd: string;
  is_live: boolean;
  model?: string;
  applied_model?: string;
  opencode_running?: boolean;
  opencode_pid?: number;
  tokens: TokenUsageEntry;
  session_name: string;
  window_name: string;
  pane_title: string;
  session_context: string;
  session_summary: string;
  pending_cli: boolean;
  live_output: string;
  suggested_task: string;
  current_task: Task | null;
  next_task: Task | null;
  queue: Task[];
  history: Task[];
}

export interface Task {
  id: string;
  description: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  summary?: string;
  model?: string;
  created_at: number;
}

export interface TokenUsageEntry {
  tokens_input: number;
  tokens_output: number;
  cost: number;
  model: string;
  session_title?: string;
}

export interface TokenUsage {
  by_session: Record<string, TokenUsageEntry>;
  by_model: Record<string, { tokens_input: number; tokens_output: number; cost: number; sessions: number }>;
  total_cost: number;
  totals: { tokens_input: number; tokens_output: number };
}

export interface UnifiedTerminal {
  tty: string;
  agent: string;
  cli: string;
  cwd: string;
  is_live: boolean;
  model?: string;
  tokens: TokenUsageEntry;
  session_name: string;
  window_name: string;
  pane_title: string;
  session_context: string;
  session_summary: string;
  pending_cli: boolean;
  live_output: string;
  suggested_task: string;
  current_task: Task | null;
  next_task: Task | null;
  queue: Task[];
  history: Task[];
  session_id?: string;
  rust_status?: string;
  applied_model?: string;
  opencode_running?: boolean;
  opencode_pid?: number;
}

export interface SessionMeta {
  id: string;
  workspace_id: string;
  shell: string;
  cwd: string;
  title: string;
  status: 'running' | 'exited';
  agent: string;
  cli?: string;
  created_at: number;
  last_activity: number;
  cols: number;
  rows: number;
  tui_active: boolean;
  pid: number;
  tty: string;
  grid_mode?: string;
}

export interface Annotation {
  id: string;
  comment: string;
  elementTag: string;
  elementClass: string;
  componentName: string;
  sourceFile?: string;
  projectPath?: string;
  boundingBox: { x: number; y: number; w: number; h: number };
  timestamp: number;
}

export interface AgentConfig {
  enabled: boolean;
  model: string;
  poll_interval: number;
  max_retries: number;
}

export interface AgentStatus {
  running: boolean;
  last_run: number;
  current_action: string;
  error: string | null;
}

export interface AgentAction {
  id: string;
  type: string;
  status: string;
  description: string;
  created_at: number;
}

export interface OrchestratorRun {
  id: string;
  task: string;
  workspace_id: string;
  workspace_name: string;
  status: string;
  created_at: number;
  terminals: { tty: string; label: string }[];
  subtasks: { id: string; description: string; status: string; terminal: string }[];
  agent_enabled: boolean;
}

export interface NativeSessionEntry {
  id: string;
  tty: string;
  agent?: string;
  cli?: string;
  cwd?: string;
  status: 'running' | 'exited';
  title: string;
}
