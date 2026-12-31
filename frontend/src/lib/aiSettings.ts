// Shared settings and CLI-agnostic routing helpers for Qwen Prime & Skydive (Freefall).
// Persisted locally under localStorage so the Settings tab and Chat UI stay in sync.

import { detectCLI } from '@/jarvis/adapters';

export type ExecutionMode = 'ask' | 'auto' | 'dry-run';
export type OrchestratorStrategy = 'fastest' | 'reasoning';
export type SkydiveMode = 'terminal-only' | 'terminal-and-gui';
export type SkydiveOperatingMode = 'dry-run' | 'background' | 'drive' | 'guide';
export type WakeWordEngine = 'sherpa-onnx' | 'openwakeword' | 'web-speech';
export type WakeChimeKind = 'orbital' | 'terminal' | 'stealth' | 'none';

export const DEFAULT_SKYDIVE_APP_ALLOWLIST: readonly string[] = [
  'Task Orchestrator',
  'Terminal',
  'Google Chrome',
  'Cursor',
  'Visual Studio Code',
];

export interface SkydiveSettings {
  enabled: boolean;
  mode: SkydiveMode;
  operatingMode: SkydiveOperatingMode;
  voiceEnabled: boolean;
  voiceHotkey: string;
  screenFps: number;
  visionModel: string;
  dryRun: boolean;
  wakeWordEnabled: boolean;
  wakeWordPhrase: string;
  wakeWordEngine: WakeWordEngine;
  wakeWordSensitivity: number;
  speakerLock: boolean;
  wakeChime: WakeChimeKind;
  allowCloudFallback: boolean;
  brainModel: string;
  brainRuntime: string;
  appAllowlist: string[];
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
export const SKYDIVE_LIVE_MIGRATION_KEY = 'tto_skydive_live_v2';
export const SKYDIVE_VOICE_MIGRATION_KEY = 'tto_skydive_voice_v1';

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
    operatingMode: 'background',
    voiceEnabled: true,
    voiceHotkey: '⌥Space',
    screenFps: 1,
    visionModel: '',
    dryRun: false,
    wakeWordEnabled: true,
    wakeWordPhrase: 'Hey Task Orchestrator',
    wakeWordEngine: 'sherpa-onnx',
    wakeWordSensitivity: 0.72,
    speakerLock: true,
    wakeChime: 'orbital',
    allowCloudFallback: false,
    brainModel: '',
    brainRuntime: '',
    appAllowlist: [...DEFAULT_SKYDIVE_APP_ALLOWLIST],
  },
};

export const AI_SETTINGS_EVENT = 'tto:ai-settings-changed';

function cloneDefaultSettings(): AiOrchestratorSettings {
  return {
    ...DEFAULT_AI_SETTINGS,
    skydive: {
      ...DEFAULT_AI_SETTINGS.skydive,
      appAllowlist: [...DEFAULT_AI_SETTINGS.skydive.appAllowlist],
    },
  };
}

function parseOperatingMode(value: unknown): SkydiveOperatingMode | null {
  if (value === 'dry-run' || value === 'background' || value === 'drive' || value === 'guide') {
    return value;
  }
  return null;
}

function parseWakeWordEngine(value: unknown): WakeWordEngine {
  if (value === 'openwakeword' || value === 'web-speech') return value;
  return 'sherpa-onnx';
}

function parseWakeChime(value: unknown): WakeChimeKind {
  if (value === 'terminal' || value === 'stealth' || value === 'none') return value;
  return 'orbital';
}

function normalizeAppAllowlist(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_AI_SETTINGS.skydive.appAllowlist];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function mergeAiSettings(raw: unknown): AiOrchestratorSettings {
  if (!raw || typeof raw !== 'object') return cloneDefaultSettings();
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

  const explicitOpMode = parseOperatingMode(input.skydive?.operatingMode);
  const hasExplicitDryRun = typeof input.skydive?.dryRun === 'boolean';
  let operatingMode: SkydiveOperatingMode;
  let dryRun: boolean;
  if (explicitOpMode !== null) {
    operatingMode = explicitOpMode;
    dryRun = hasExplicitDryRun ? Boolean(input.skydive?.dryRun) : explicitOpMode === 'dry-run';
  } else if (hasExplicitDryRun) {
    dryRun = Boolean(input.skydive?.dryRun);
    operatingMode = dryRun ? 'dry-run' : 'background';
  } else {
    operatingMode = DEFAULT_AI_SETTINGS.skydive.operatingMode;
    dryRun = DEFAULT_AI_SETTINGS.skydive.dryRun;
  }

  const sensitivityRaw: unknown = input.skydive?.wakeWordSensitivity;
  const sensitivityNum =
    typeof sensitivityRaw === 'number' || (typeof sensitivityRaw === 'string' && sensitivityRaw.trim() !== '')
      ? Number(sensitivityRaw)
      : Number.NaN;
  const wakeWordSensitivity = Number.isFinite(sensitivityNum)
    ? Math.min(0.95, Math.max(0.4, sensitivityNum))
    : DEFAULT_AI_SETTINGS.skydive.wakeWordSensitivity;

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
      operatingMode,
      voiceEnabled:
        typeof input.skydive?.voiceEnabled === 'boolean'
          ? input.skydive.voiceEnabled
          : DEFAULT_AI_SETTINGS.skydive.voiceEnabled,
      voiceHotkey:
        typeof input.skydive?.voiceHotkey === 'string' && input.skydive.voiceHotkey.trim()
          ? input.skydive.voiceHotkey.trim()
          : '⌥Space',
      screenFps,
      visionModel: typeof input.skydive?.visionModel === 'string' ? input.skydive.visionModel.trim() : '',
      dryRun,
      wakeWordEnabled:
        typeof input.skydive?.wakeWordEnabled === 'boolean'
          ? input.skydive.wakeWordEnabled
          : DEFAULT_AI_SETTINGS.skydive.wakeWordEnabled,
      wakeWordPhrase:
        typeof input.skydive?.wakeWordPhrase === 'string' && input.skydive.wakeWordPhrase.trim()
          ? input.skydive.wakeWordPhrase.trim()
          : DEFAULT_AI_SETTINGS.skydive.wakeWordPhrase,
      wakeWordEngine: parseWakeWordEngine(input.skydive?.wakeWordEngine),
      wakeWordSensitivity,
      speakerLock:
        typeof input.skydive?.speakerLock === 'boolean'
          ? input.skydive.speakerLock
          : DEFAULT_AI_SETTINGS.skydive.speakerLock,
      wakeChime: parseWakeChime(input.skydive?.wakeChime),
      allowCloudFallback:
        typeof input.skydive?.allowCloudFallback === 'boolean'
          ? input.skydive.allowCloudFallback
          : DEFAULT_AI_SETTINGS.skydive.allowCloudFallback,
      brainModel: typeof input.skydive?.brainModel === 'string' ? input.skydive.brainModel.trim() : '',
      brainRuntime: typeof input.skydive?.brainRuntime === 'string' ? input.skydive.brainRuntime.trim() : '',
      appAllowlist: normalizeAppAllowlist(input.skydive?.appAllowlist),
    },
  };
}

export function loadAiSettings(): AiOrchestratorSettings {
  try {
    if (typeof localStorage === 'undefined') return mergeAiSettings(null);
    const raw = localStorage.getItem(AI_SETTINGS_STORAGE_KEY);
    const loaded = raw ? mergeAiSettings(JSON.parse(raw)) : mergeAiSettings(null);
    let current = loaded;
    let dirty = false;

    if (localStorage.getItem(SKYDIVE_LIVE_MIGRATION_KEY) !== '1') {
      localStorage.setItem(SKYDIVE_LIVE_MIGRATION_KEY, '1');
      if (current.skydive.dryRun || current.skydive.operatingMode === 'dry-run') {
        current = {
          ...current,
          skydive: {
            ...current.skydive,
            dryRun: false,
            operatingMode: 'background',
          },
        };
        dirty = true;
      }
    }

    if (localStorage.getItem(SKYDIVE_VOICE_MIGRATION_KEY) !== '1') {
      localStorage.setItem(SKYDIVE_VOICE_MIGRATION_KEY, '1');
      if (!current.skydive.voiceEnabled && current.skydive.wakeWordEnabled) {
        current = {
          ...current,
          skydive: {
            ...current.skydive,
            voiceEnabled: true,
          },
        };
        dirty = true;
      }
    }

    if (dirty) {
      localStorage.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(current));
    }

    return current;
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
