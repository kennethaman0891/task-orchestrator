// ═══════════════════════════════════════════════════════════════════════════
// UNIVERSAL CLI SCREEN & ACTIVITY ANALYZER
// CLI-agnostic terminal state, live activity, error, and milestone extractor.
// Works uniformly across Antigravity, Claude Code, Codex, OpenCode, Gemini CLI,
// Cursor, Qwen, Prime Agent, Aider, REPLs, build tools, SSH, and shells.
// ═══════════════════════════════════════════════════════════════════════════

import type { TerminalState } from './types';
import {
  detectTerminalPrompt,
  normalizePromptLine,
  stripAnsi,
  type DetectedTerminalPrompt,
} from './terminalPromptDetector';

export interface UniversalAnalysisInput {
  rawLines: string[];
  cliId: string;
  cliName: string;
  lastOutputAt: number;
  isTui?: boolean;
  opencodeState?: string;
  sidecarTaskStatus?: string;
}

export interface UniversalAnalysisOutput {
  state: TerminalState;
  waitingForInput: boolean;
  currentActivity: string;
  recentActions: string[];
  taskTitle?: string;
  error?: string;
  detectedPrompt?: DetectedTerminalPrompt | null;
}

const SPINNER_OR_ACTIVE_RE =
  /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏✻✢✳✶◐◓◑◒]|(?:\b(?:thinking|generating|streaming|analyzing|searching|compiling|building|bundling|testing|installing|downloading|fetching|indexing)\.{0,3}\b)|(?:\bpress\s+esc\s+to\s+(?:interrupt|cancel)\b)|(?:\besc\s+to\s+interrupt\b)/i;

const ACTIVE_TOOL_LINE_RE =
  /^(?:[⏺●•▸❯*]\s*)?(?:Bash|Read|Edit|Write|Update|MultiEdit|Grep|Glob|LS|Task|WebFetch|WebSearch|Fetch|Run|Running|Executing|Applying|Patching|Reading|Writing|Editing|Searching|Exploring|Analyz(?:e|ing)|Build(?:ing)?|Test(?:ing)?|Install(?:ing)?)\b[:(\s]*(.*)/i;

const SHELL_PROMPT_CMD_RE =
  /^(?:(?:\([^)]+\)\s*)?[a-zA-Z0-9_.-]+@[^\s:]+\s+[^\n$#%❯➜]*[$#%❯➜]|(?:~|\/|[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_./-]*)\s*[$#%❯➜]|[$%❯➜])\s+(.+)$/;

const MILESTONE_LINE_RE =
  /^(?:[✓✔⏺●•]\s*(?:Done|Completed|Applied|Updated|Created|Saved|Edited|Wrote|Read|Ran|Built|Passed|Installed|Committed|Fixed|Finished)\b.*|(?:PASS|✓|✔)\s+\S+.*|.*\b(?:\d+\s+passed|built in\s+[\d.]+s|compiled successfully|0 errors)\b.*)/i;

const ERROR_LINE_RE =
  /(?:\b(?:SyntaxError|TypeError|ReferenceError|ValueError|ImportError|ModuleNotFoundError|RuntimeError| CargoError|panic!|Traceback \(most recent call last\)|FATAL|ERR!|command not found|Permission denied|Segmentation fault)\b|(?:^|\s)(?:error|failed|fatal)(?:\[[A-Z0-9]+\])?:\s+\S+)/i;

const STATIC_UI_CHROME_RE =
  /^(?:\?\s*for\s*shortcuts|press\s+\?\s+to|shift\+tab\b|>>\s*auto\s+mode\b|auto\s+mode\s+on\b|ctrl\+[a-z]\s+(?:commands|to)\b|tab\s+agents\b|\/connect\s+to\s+add|api\s+usage\s+billing\b|bypass\s+permissions\b|compact\s+mode\b|(?:cost|context|tokens?):\s*[\d$.]+|[>❯]\s*(?:\[\s*\]|Try\s+["'].*|type\s+a\s+message.*|ask\s+anything.*|Ask\s+Codex.*)?$)/i;

const IDLE_PROMPT_LINE_RE =
  /^(?:(?:\([^)]+\)\s*)?[a-zA-Z0-9_.-]+@[^:]+:.*[$#%➜❯→»]\s*|[a-zA-Z0-9_.-]+@\S+\s+\S.*[$#%➜❯→»]\s*|[$#%➜❯→»]\s*|>>>\s*|\.\.\.\s*|In\s*\[\d+\]:\s*|\(Pdb\)\s*|[>❯]\s*(?:\[\s*\]|Try\s+["'].*|type\s+a\s+message.*|ask\s+anything.*|Ask\s+Codex\b.*|what\s+would\s+you\s+like.*)?|(?:sqlite|mysql|mariadb|postgres|psql|redis|mongosh|php|irb|julia|ghci|aider|ollama|claude|codex|opencode|antigravity|agy|gemini|qwen|prime)\s*>\s*|[a-zA-Z0-9_.:-]+>\s*)$/i;

const AI_CLIS = new Set([
  'antigravity',
  'agy',
  'claude',
  'codex',
  'opencode',
  'gemini',
  'cursor',
  'qwen',
  'prime',
  'aider',
]);

function cleanLine(raw: string): string {
  return normalizePromptLine(raw).replace(/\s+/g, ' ').trim();
}

function isIdlePromptZone(cleanedLines: string[]): boolean {
  if (cleanedLines.length === 0) return true;
  const zone = cleanedLines.slice(-6);
  for (let i = zone.length - 1; i >= 0; i--) {
    const line = zone[i];
    if (IDLE_PROMPT_LINE_RE.test(line)) {
      const below = zone.slice(i + 1);
      if (below.every((b) => STATIC_UI_CHROME_RE.test(b))) {
        return true;
      }
    }
  }
  return false;
}

export function analyzeUniversalTerminalState(input: UniversalAnalysisInput): UniversalAnalysisOutput {
  const now = Date.now();
  const outputAgo = input.lastOutputAt > 0 ? now - input.lastOutputAt : Number.POSITIVE_INFINITY;
  const isActivelyStreaming = outputAgo < 2200;
  const isSettledForPrompt = outputAgo >= 450 || input.lastOutputAt === 0;
  const isAiCli = AI_CLIS.has(input.cliId.toLowerCase());

  const cleaned = input.rawLines
    .map((l) => cleanLine(l))
    .filter((l) => l.length > 0);

  if (cleaned.length === 0) {
    return {
      state: 'idle',
      waitingForInput: isAiCli,
      currentActivity: isAiCli ? `Ready in ${input.cliName}` : 'Ready for command',
      recentActions: [],
      detectedPrompt: null,
    };
  }

  const tail15 = cleaned.slice(-15);
  const tail8 = cleaned.slice(-8);
  const tail8Text = tail8.join('\n');

  // 1. Extract recent milestones & shell/tool actions across the visible buffer
  const recentActions: string[] = [];
  let taskTitle: string | undefined;
  let latestToolActivity: string | undefined;
  let latestError: string | undefined;

  for (let i = cleaned.length - 1; i >= 0; i--) {
    const line = cleaned[i];
    if (!line || STATIC_UI_CHROME_RE.test(line)) continue;

    if (!taskTitle) {
      const taskMatch = line.match(/^(?:task|goal|objective|prompt|working on):\s*(.+)/i);
      if (taskMatch && taskMatch[1].trim().length > 2) {
        taskTitle = taskMatch[1].trim().slice(0, 140);
      } else if (isAiCli && /^[>❯]\s+(.{4,120})$/.test(line)) {
        const candidate = line.replace(/^[>❯]\s+/, '').trim();
        if (!/^(?:Try\s+["']|type\s+a\s+message|ask\s+anything|\[\s*\])/i.test(candidate)) {
          taskTitle = candidate;
        }
      }
    }

    if (i >= cleaned.length - 18 && !latestError && ERROR_LINE_RE.test(line)) {
      if (!/\b0\s+(?:errors?|failed)\b/i.test(line)) {
        latestError = line.slice(0, 180);
      }
    }

    if (i >= cleaned.length - 14 && !latestToolActivity) {
      const toolMatch = line.match(ACTIVE_TOOL_LINE_RE);
      if (toolMatch) {
        latestToolActivity = line.replace(/^[⏺●•▸❯*]\s*/, '').slice(0, 140);
      } else if (/thought for\s+[\d.]+s/i.test(line)) {
        latestToolActivity = line.slice(0, 140);
      }
    }

    if (recentActions.length < 6) {
      const shellMatch = line.match(SHELL_PROMPT_CMD_RE);
      if (shellMatch && shellMatch[1]) {
        const cmd = shellMatch[1].trim();
        if (cmd && !STATIC_UI_CHROME_RE.test(cmd) && cmd.length <= 120) {
          const formatted = `Ran: ${cmd}`;
          if (!recentActions.includes(formatted)) recentActions.push(formatted);
          continue;
        }
      }
      if (MILESTONE_LINE_RE.test(line)) {
        const cleanMilestone = line.replace(/^[✓✔⏺●•]\s*/, '').trim().slice(0, 120);
        if (cleanMilestone && !recentActions.includes(cleanMilestone)) {
          recentActions.push(cleanMilestone);
          continue;
        }
      }
      const toolAct = line.match(/^[⏺●•]\s*((?:Bash|Edit|Write|Update|Read|Ran|Created|Updated|Deleted)\b.+)/i);
      if (toolAct && toolAct[1]) {
        const item = toolAct[1].trim().slice(0, 120);
        if (!recentActions.includes(item)) recentActions.push(item);
      }
    }
  }

  // 2. Check for interactive permission prompt or CLI question (only when settled or explicit permission)
  const promptCandidate = detectTerminalPrompt(input.rawLines, input.cliName, {
    isStreaming: isActivelyStreaming,
    outputAgoMs: outputAgo,
  });

  if (promptCandidate && (isSettledForPrompt || promptCandidate.type === 'permission' || promptCandidate.type === 'confirm')) {
    const label = promptCandidate.type === 'permission'
      ? `Permission needed: ${(promptCandidate.command || promptCandidate.question).slice(0, 110)}`
      : `Asking: ${promptCandidate.question.slice(0, 120)}`;
    return {
      state: 'waiting_for_input',
      waitingForInput: true,
      currentActivity: label,
      recentActions,
      taskTitle,
      error: latestError,
      detectedPrompt: promptCandidate,
    };
  }

  // 3. Explicit sidecar OpenCode / task running state
  if (input.opencodeState === 'working' || input.sidecarTaskStatus === 'running') {
    const liveLine = latestToolActivity || findLastMeaningfulLine(tail15) || `Working in ${input.cliName}...`;
    return {
      state: 'running',
      waitingForInput: false,
      currentActivity: liveLine,
      recentActions,
      taskTitle,
      error: undefined,
      detectedPrompt: null,
    };
  }

  // 4. Active spinner, tool execution, or live streaming bytes
  const hasSpinnerOrWorkCue = SPINNER_OR_ACTIVE_RE.test(tail8Text);
  const atIdlePrompt = isIdlePromptZone(cleaned);

  if (hasSpinnerOrWorkCue || (isActivelyStreaming && !atIdlePrompt)) {
    const liveLine =
      latestToolActivity ||
      findLastMeaningfulLine(tail15) ||
      `Active in ${input.cliName}...`;
    return {
      state: 'running',
      waitingForInput: false,
      currentActivity: liveLine,
      recentActions,
      taskTitle,
      error: undefined,
      detectedPrompt: null,
    };
  }

  // 5. Even if a TUI keeps its prompt box at the bottom, if bytes streamed very recently (< 1200ms), treat as running
  if (outputAgo < 1200 && isAiCli) {
    const liveLine =
      latestToolActivity ||
      findLastMeaningfulLine(tail15) ||
      `${input.cliName} streaming output...`;
    return {
      state: 'running',
      waitingForInput: false,
      currentActivity: liveLine,
      recentActions,
      taskTitle,
      error: undefined,
      detectedPrompt: null,
    };
  }

  // 6. Settled at error
  if (latestError && atIdlePrompt) {
    return {
      state: 'error',
      waitingForInput: true,
      currentActivity: `Halted with error: ${latestError.slice(0, 100)}`,
      recentActions,
      taskTitle,
      error: latestError,
      detectedPrompt: null,
    };
  }

  // 7. Settled at idle prompt
  if (atIdlePrompt || input.opencodeState === 'waiting') {
    const lastMeaningful = findLastMeaningfulLine(tail15);
    const idleText = isAiCli
      ? (lastMeaningful && /thought for|✔|✓|completed|ready/i.test(lastMeaningful)
          ? `Ready · ${lastMeaningful.slice(0, 90)}`
          : 'Ready for prompt')
      : 'Ready for command';
    return {
      state: isAiCli ? 'waiting_for_input' : 'idle',
      waitingForInput: true,
      currentActivity: idleText,
      recentActions,
      taskTitle,
      error: latestError,
      detectedPrompt: null,
    };
  }

  // 8. Non-prompt quiet process (e.g. dev server, watcher, long-running command waiting on I/O)
  const fallbackLine = latestToolActivity || findLastMeaningfulLine(tail15) || `Running ${input.cliName}`;
  return {
    state: latestError ? 'error' : 'running',
    waitingForInput: false,
    currentActivity: fallbackLine,
    recentActions,
    taskTitle,
    error: latestError,
    detectedPrompt: null,
  };
}

function findLastMeaningfulLine(lines: string[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = stripAnsi(lines[i]).trim();
    if (!l || l.length < 3) continue;
    if (STATIC_UI_CHROME_RE.test(l) || IDLE_PROMPT_LINE_RE.test(l)) continue;
    if (/^[─━═\-_+╭╮╰╯│┌┐└┘├┤┬┴┼\s]+$/.test(l)) continue;
    return l.slice(0, 140);
  }
  return '';
}
