// Shared settings and CLI-agnostic routing helpers for Qwen Prime & Skydive (Freefall).
// Persisted locally under localStorage so the Settings tab and Chat UI stay in sync.

import { detectCLI } from '@/jarvis/adapters';

export type ExecutionMode = 'ask' | 'auto' | 'dry-run';
export type OrchestratorStrategy = 'fastest' | 'reasoning';
export type SkydiveMode = 'terminal-only' | 'terminal-and-gui';

export interface SkydiveSettings {
  enabled: boolean;
  mode: SkydiveMode;
  voiceEnabled: boolean;
  voiceHotkey: string;
  screenFps: number;
  visionModel: string;
  dryRun: boolean;
}

export interface AiOrchestratorSettings {
  defaultRuntime: string;
  defaultModel: string;
  strategy: OrchestratorStrategy;
  customEndpointUrl: string;
  executionMode: ExecutionMode;
  confirmDestructive: boolean;
  maxParallel: number;
  skydive: SkydiveSettings;
}

export const AI_SETTINGS_STORAGE_KEY = 'tto_ai_orchestrator_settings_v1';

export const DEFAULT_AI_SETTINGS: AiOrchestratorSettings = {
  defaultRuntime: '',
  defaultModel: '',
  strategy: 'fastest',
  customEndpointUrl: '',
  executionMode: 'ask',
  confirmDestructive: true,
  maxParallel: 4,
  skydive: {
    enabled: false,
    mode: 'terminal-only',
    voiceEnabled: false,
    voiceHotkey: '⌥Space',
    screenFps: 1,
    visionModel: '',
    dryRun: true,
  },
};

export const AI_SETTINGS_EVENT = 'tto:ai-settings-changed';

export function mergeAiSettings(raw: unknown): AiOrchestratorSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_AI_SETTINGS, skydive: { ...DEFAULT_AI_SETTINGS.skydive } };
  const input = raw as Partial<AiOrchestratorSettings> & { skydive?: Partial<SkydiveSettings> };
  const strategy: OrchestratorStrategy = input.strategy === 'reasoning' ? 'reasoning' : 'fastest';
  const executionMode: ExecutionMode =
    input.executionMode === 'auto' || input.executionMode === 'dry-run' ? input.executionMode : 'ask';
  const skydiveMode: SkydiveMode =
    input.skydive?.mode === 'terminal-and-gui' ? 'terminal-and-gui' : 'terminal-only';
  const maxParallelNum = Number(input.maxParallel);
  const maxParallel = Number.isFinite(maxParallelNum) ? Math.min(16, Math.max(1, Math.round(maxParallelNum))) : 4;
  const fpsNum = Number(input.skydive?.screenFps);
  const screenFps = Number.isFinite(fpsNum) ? Math.min(5, Math.max(0.5, fpsNum)) : 1;

  return {
    defaultRuntime: typeof input.defaultRuntime === 'string' ? input.defaultRuntime.trim() : '',
    defaultModel: typeof input.defaultModel === 'string' ? input.defaultModel.trim() : '',
    strategy,
    customEndpointUrl: typeof input.customEndpointUrl === 'string' ? input.customEndpointUrl.trim() : '',
    executionMode,
    confirmDestructive: typeof input.confirmDestructive === 'boolean' ? input.confirmDestructive : true,
    maxParallel,
    skydive: {
      enabled: Boolean(input.skydive?.enabled),
      mode: skydiveMode,
      voiceEnabled: Boolean(input.skydive?.voiceEnabled),
      voiceHotkey:
        typeof input.skydive?.voiceHotkey === 'string' && input.skydive.voiceHotkey.trim()
          ? input.skydive.voiceHotkey.trim()
          : '⌥Space',
      screenFps,
      visionModel: typeof input.skydive?.visionModel === 'string' ? input.skydive.visionModel.trim() : '',
      dryRun: typeof input.skydive?.dryRun === 'boolean' ? input.skydive.dryRun : true,
    },
  };
}

export function loadAiSettings(): AiOrchestratorSettings {
  try {
    if (typeof localStorage === 'undefined') return mergeAiSettings(null);
    const raw = localStorage.getItem(AI_SETTINGS_STORAGE_KEY);
    if (!raw) return mergeAiSettings(null);
    return mergeAiSettings(JSON.parse(raw));
  } catch {
    return mergeAiSettings(null);
  }
}

export function saveAiSettings(next: AiOrchestratorSettings): AiOrchestratorSettings {
  const normalized = mergeAiSettings(next);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(AI_SETTINGS_EVENT, { detail: normalized }));
    }
  } catch {
    // Ignore storage quota errors in restricted WebViews.
  }
  return normalized;
}

export function subscribeAiSettings(cb: (settings: AiOrchestratorSettings) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (e: Event) => {
    const detail = (e as CustomEvent<AiOrchestratorSettings>).detail;
    cb(detail ? mergeAiSettings(detail) : loadAiSettings());
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === AI_SETTINGS_STORAGE_KEY) cb(loadAiSettings());
  };
  window.addEventListener(AI_SETTINGS_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(AI_SETTINGS_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

// ── CLI-agnostic classification ─────────────────────────────────────────────

export type CliCategory = 'agent' | 'shell' | 'blocked';

const AGENT_CLI_IDS = new Set([
  'claude',
  'claude-code',
  'codex',
  'opencode',
  'gemini',
  'cursor',
  'qwen',
  'antigravity',
  'grok',
  'aider',
  'prime',
  'prime-agent',
]);

const SHELL_CLI_IDS = new Set(['shell', 'zsh', 'bash', 'sh', 'fish', 'powershell', 'cmd']);
const BLOCKED_CLI_IDS = new Set(['vim', 'nvim', 'vi', 'htop', 'top', 'btop', 'less', 'man', 'tmux']);

export function resolveCliName(cliHint?: string, labelHint?: string, bufferLines: string[] = []): string {
  const hint = (cliHint || '').trim().toLowerCase();
  if (hint && hint !== 'unknown' && hint !== 'shell') {
    if (hint.startsWith('claude')) return 'claude';
    return hint;
  }
  try {
    const lines = bufferLines.length > 0 ? bufferLines : (labelHint ? [labelHint] : []);
    const detected = detectCLI(
      lines,
      cliHint || undefined,
      cliHint || undefined,
    );
    if (detected && typeof detected.cli === 'string' && detected.cli.trim()) {
      const normalized = detected.cli.trim().toLowerCase();
      if (normalized === 'generic' || normalized === 'shell' || normalized === 'unknown') return 'shell';
      return normalized;
    }
  } catch {
    // Fallback to hint below when adapter detection is unavailable.
  }
  return hint || 'shell';
}

export function classifyCli(cli: string): CliCategory {
  const name = (cli || '').trim().toLowerCase();
  if (BLOCKED_CLI_IDS.has(name)) return 'blocked';
  if (SHELL_CLI_IDS.has(name) || !name) return 'shell';
  if (AGENT_CLI_IDS.has(name) || name.startsWith('claude')) return 'agent';
  return 'agent';
}

export function actionTypeForCli(cli: string): 'agent_prompt' | 'shell_command' {
  return classifyCli(cli) === 'shell' ? 'shell_command' : 'agent_prompt';
}

// ── Destructive command guard (Freefall-style safety check) ─────────────────

const RISKY_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\brm\s+-[a-z]*r[a-z]*f\b|\brm\s+-[a-z]*f[a-z]*r\b/i, reason: 'Recursive force delete (rm -rf)' },
  { pattern: /\bgit\s+push\s+.*(--force|-f)\b/i, reason: 'Force push overwrites remote history' },
  { pattern: /\bgit\s+reset\s+--hard\b/i, reason: 'Hard reset discards uncommitted work' },
  { pattern: /\bgit\s+clean\s+-[a-z]*f/i, reason: 'git clean -f deletes untracked files' },
  { pattern: /\b(drop\s+table|drop\s+database|truncate\s+table)\b/i, reason: 'Destructive database command' },
  { pattern: /\bsudo\b/i, reason: 'Elevated privileges (sudo)' },
  { pattern: /\bchmod\s+(-R\s+)?777\b/i, reason: 'Overly permissive chmod 777' },
  { pattern: /\bkill\s+-9\b|\bkillall\b/i, reason: 'Force-kills running processes' },
  { pattern: /\bmkfs\b|\bdd\s+if=/i, reason: 'Low-level disk operation' },
  { pattern: /\bcurl\b[^|]*\|\s*(sh|bash|zsh)\b/i, reason: 'Pipes remote script directly into shell' },
];

export function detectRiskyCommand(command: string): string | null {
  const text = (command || '').trim();
  if (!text) return null;
  for (const rule of RISKY_PATTERNS) {
    if (rule.pattern.test(text)) return rule.reason;
  }
  return null;
}

export function summarizeCliCounts(clis: string[]): Array<{ cli: string; count: number }> {
  const counts = new Map<string, number>();
  for (const raw of clis) {
    const key = (raw || 'shell').trim().toLowerCase() || 'shell';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([cli, count]) => ({ cli, count }))
    .sort((a, b) => b.count - a.count || a.cli.localeCompare(b.cli));
}
