import type { ICLIAdapter, CLIAdapterResult, SessionContext } from '../types';
import { AntigravityAdapter } from './AntigravityAdapter';
import { CodexAdapter } from './CodexAdapter';
import { ClaudeCodeAdapter } from './ClaudeCodeAdapter';
import { GeminiAdapter } from './GeminiAdapter';
import { OpenCodeAdapter } from './OpenCodeAdapter';
import { CursorAdapter } from './CursorAdapter';
import { QwenAdapter } from './QwenAdapter';
import { PrimeAgentAdapter } from './PrimeAgentAdapter';
import { GenericShellAdapter } from './GenericShellAdapter';
import { analyzeUniversalTerminalState } from '../universalCliAnalyzer';

export const ADAPTERS: ICLIAdapter[] = [
  new AntigravityAdapter(),
  new CodexAdapter(),
  new ClaudeCodeAdapter(),
  new OpenCodeAdapter(),
  new GeminiAdapter(),
  new CursorAdapter(),
  new QwenAdapter(),
  new PrimeAgentAdapter(),
  new GenericShellAdapter(), // Fallback last
];

const KNOWN_CLI_MAP: Record<string, { id: string; name: string }> = {
  antigravity: { id: 'antigravity', name: 'Antigravity' },
  agy: { id: 'antigravity', name: 'Antigravity' },
  jetski: { id: 'antigravity', name: 'Antigravity' },
  claude: { id: 'claude', name: 'Claude Code' },
  'claude-code': { id: 'claude', name: 'Claude Code' },
  codex: { id: 'codex', name: 'Codex' },
  'codex-cli': { id: 'codex', name: 'Codex' },
  'openai-codex': { id: 'codex', name: 'Codex' },
  opencode: { id: 'opencode', name: 'OpenCode' },
  gemini: { id: 'gemini', name: 'Gemini CLI' },
  'gemini-cli': { id: 'gemini', name: 'Gemini CLI' },
  cursor: { id: 'cursor', name: 'Cursor' },
  'cursor-agent': { id: 'cursor', name: 'Cursor' },
  qwen: { id: 'qwen', name: 'Qwen' },
  'qwen-cli': { id: 'qwen', name: 'Qwen' },
  prime: { id: 'prime', name: 'Prime Agent' },
  'prime-agent': { id: 'prime', name: 'Prime Agent' },
  primeagent: { id: 'prime', name: 'Prime Agent' },
  aider: { id: 'aider', name: 'Aider' },
  python: { id: 'python', name: 'Python' },
  python3: { id: 'python', name: 'Python' },
  ipython: { id: 'python', name: 'IPython' },
  node: { id: 'node', name: 'Node.js' },
  npm: { id: 'npm', name: 'npm' },
  pnpm: { id: 'pnpm', name: 'pnpm' },
  yarn: { id: 'yarn', name: 'Yarn' },
  bun: { id: 'bun', name: 'Bun' },
  cargo: { id: 'cargo', name: 'Cargo' },
  pytest: { id: 'pytest', name: 'Pytest' },
  docker: { id: 'docker', name: 'Docker' },
  git: { id: 'git', name: 'Git' },
  vim: { id: 'vim', name: 'Vim' },
  nvim: { id: 'nvim', name: 'Neovim' },
  htop: { id: 'htop', name: 'htop' },
  tmux: { id: 'tmux', name: 'tmux' },
  ssh: { id: 'ssh', name: 'SSH' },
};

const SHELL_NAMES = new Set(['', 'zsh', 'bash', 'sh', 'fish', 'shell', 'login', 'unknown', 'tto-agent']);

function resolveProcessCli(processCli?: string, ttyAgent?: string): { id: string; name: string } | null {
  for (const raw of [processCli, ttyAgent]) {
    const clean = (raw || '').toLowerCase().trim();
    if (!clean || SHELL_NAMES.has(clean)) continue;
    if (KNOWN_CLI_MAP[clean]) return KNOWN_CLI_MAP[clean];
    for (const [key, val] of Object.entries(KNOWN_CLI_MAP)) {
      if (clean.includes(key)) return val;
    }
    return {
      id: clean,
      name: clean.charAt(0).toUpperCase() + clean.slice(1),
    };
  }
  return null;
}

export interface DetectCliHints {
  lastOutputAt?: number;
  isTui?: boolean;
  opencodeState?: string;
  sidecarTaskStatus?: string;
}

export function detectCLI(
  bufferLines: string[],
  processCli?: string,
  ttyAgent?: string,
  currentContext?: Partial<SessionContext>,
  hints?: DetectCliHints,
): CLIAdapterResult {
  // 1. Active screen buffer signature scoring across ALL adapters fairly
  let bestBufferAdapter: ICLIAdapter | null = null;
  let bestScore = 0;

  if (bufferLines && bufferLines.length > 0) {
    for (const adapter of ADAPTERS) {
      if (adapter.id === 'shell') continue;
      if (typeof (adapter as any).detectBuffer !== 'function') continue;

      if ((adapter as any).detectBuffer(bufferLines)) {
        const score = scoreBufferMatch(adapter.id, bufferLines);
        if (score > bestScore) {
          bestScore = score;
          bestBufferAdapter = adapter;
        }
      }
    }
  }

  // 2. Ground-truth OS foreground child process (works for ANY CLI, even after startup banner scrolls off!)
  const procCli = resolveProcessCli(processCli, ttyAgent);

  let resolvedId = 'shell';
  let resolvedName = 'Shell';
  let chosenAdapter: ICLIAdapter | null = null;

  if (bestBufferAdapter && bestScore >= 2) {
    // Strong active screen signature wins
    chosenAdapter = bestBufferAdapter;
    resolvedId = chosenAdapter.id;
    resolvedName = chosenAdapter.name;
  } else if (procCli) {
    // OS child process knows the exact running binary (claude, codex, gemini, opencode, agy, aider, pytest, docker, etc.)
    resolvedId = procCli.id;
    resolvedName = procCli.name;
    chosenAdapter = ADAPTERS.find((ad) => ad.id === resolvedId) || null;
  } else if (bestBufferAdapter) {
    chosenAdapter = bestBufferAdapter;
    resolvedId = chosenAdapter.id;
    resolvedName = chosenAdapter.name;
  } else if (
    currentContext?.detectedCli &&
    currentContext.detectedCli !== 'shell' &&
    currentContext.detectedCli !== 'unknown' &&
    !SHELL_NAMES.has((processCli || '').toLowerCase().trim())
  ) {
    // Sticky CLI identity when banner scrolled off and process didn't revert to bare shell
    resolvedId = currentContext.detectedCli;
    resolvedName = currentContext.cliName || KNOWN_CLI_MAP[resolvedId]?.name || resolvedId;
    chosenAdapter = ADAPTERS.find((ad) => ad.id === resolvedId) || null;
  } else {
    for (const adapter of ADAPTERS) {
      if (adapter.detect(bufferLines, processCli, ttyAgent)) {
        chosenAdapter = adapter;
        resolvedId = adapter.id;
        resolvedName = adapter.name;
        break;
      }
    }
  }

  const baseParsed = chosenAdapter
    ? chosenAdapter.parse(bufferLines, currentContext)
    : {
        detected: true,
        cli: resolvedId,
        cliName: resolvedName,
      };

  // 3. Universal live state, activity, prompt, and milestone analysis for EVERY CLI
  const universal = analyzeUniversalTerminalState({
    rawLines: bufferLines,
    cliId: resolvedId,
    cliName: resolvedName,
    lastOutputAt: hints?.lastOutputAt ?? 0,
    isTui: hints?.isTui,
    opencodeState: hints?.opencodeState,
    sidecarTaskStatus: hints?.sidecarTaskStatus,
  });

  return {
    detected: resolvedId !== 'unknown',
    cli: resolvedId,
    cliName: resolvedName,
    state: universal.state,
    taskTitle: universal.taskTitle || baseParsed.taskTitle,
    currentActivity: universal.currentActivity,
    recentAction: universal.recentActions[0] || baseParsed.recentAction,
    recentActions: universal.recentActions,
    error: universal.error || baseParsed.error,
    waitingForInput: universal.waitingForInput,
  };
}

/**
 * Score how strongly the buffer matches a specific CLI adapter.
 */
function scoreBufferMatch(adapterId: string, bufferLines: string[]): number {
  const text = bufferLines.join('\n');
  let score = 0;

  if (adapterId === 'antigravity') {
    const patterns = [
      /\bantigravity\b/i,
      /\bagy\b/i,
      /antigravity-cli/i,
      /google\s+antigravity/i,
      /google\s+deepmind/i,
      /advanced agentic coding/i,
      /BypassSandbox/i,
      /Requesting permission for:/i,
      /\/grill-me\b/i,
      /\/teamwork\b/i,
    ];
    for (const p of patterns) {
      if (p.test(text)) score++;
    }
  } else if (adapterId === 'codex') {
    const patterns = [
      /\bcodex\b/i,
      /openai-codex/i,
      /codex-cli/i,
      /openai\s+codex/i,
      /codex\s*>/i,
      /Ask\s+Codex/i,
    ];
    for (const p of patterns) {
      if (p.test(text)) score++;
    }
  } else if (adapterId === 'cursor') {
    const patterns = [/cursor-agent/i, /cursor\s+ai\b/i, /\bcursor-cli\b/i];
    for (const p of patterns) {
      if (p.test(text)) score++;
    }
  } else if (adapterId === 'opencode') {
    const patterns = [
      /opencode/i,
      /ask anything\b/i,
      /tab agents\b/i,
      /ctrl\+p commands\b/i,
      /build\s*[·•]\s*\S+\s+\S+/i,
      /plan\s*[·•]\s*\S+\s+\S+/i,
      /\/connect\s+to\s+add/i,
      /\b\d+\s*mcp\s*\/status/i,
    ];
    for (const p of patterns) {
      if (p.test(text)) score++;
    }
  } else if (adapterId === 'claude') {
    const patterns = [
      /claude\s*>/i,
      /claude\s+code\b/i,
      /anthropics?\/claude\b/i,
      /@anthropic-ai\/claude/i,
      /welcome to claude\b/i,
      /\bauto mode on\b/i,
      /shift\+tab to cycle\b/i,
      /api usage billing\b/i,
      /[⏺]\s*(?:Bash|Read|Edit|Write|Update)\s*\(/,
    ];
    for (const p of patterns) {
      if (p.test(text)) score++;
    }
  } else if (adapterId === 'gemini') {
    const patterns = [/gemini-cli/i, /google-genai/i, /gemini\s+model/i, /gemini\s+cli/i];
    for (const p of patterns) {
      if (p.test(text)) score++;
    }
  } else if (adapterId === 'qwen') {
    const patterns = [/qwen-cli/i, /qwen2\.5/i, /tongyi\s+qianwen/i];
    for (const p of patterns) {
      if (p.test(text)) score++;
    }
  } else if (adapterId === 'prime' || adapterId === 'prime-agent') {
    const patterns = [
      /\bprime-agent\b/i,
      /\bprimeagent\b/i,
      /prime\s+intellect/i,
      /\bprime\s+run\b/i,
      /\bprime\s+task\b/i,
      /\bprime\s+agent\b/i,
      /prime\s*>/i,
    ];
    for (const p of patterns) {
      if (p.test(text)) score++;
    }
  } else {
    score = 1;
  }

  return score;
}
