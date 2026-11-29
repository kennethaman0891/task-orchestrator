// ═══════════════════════════════════════════════════════════════════════════
// JARVIS TERMINAL PROMPT & COMPLETION DETECTOR
// Universal interactive permission, TUI menu, binary confirmation, open-ended
// CLI question, and task completion detector across ALL CLIs & shells.
// ═══════════════════════════════════════════════════════════════════════════

export interface PromptOption {
  key: string;       // "1", "2", "y", "n", "esc"
  label: string;     // "Yes, run command", "Always allow", "Cancel"
  value: string;     // keystroke or token to send
  selected?: boolean;
  polarity?: 'affirmative' | 'always' | 'negative' | 'neutral';
  navigationMode?: 'key' | 'arrow';
  optionIndex?: number;
}

export interface DetectedTerminalPrompt {
  id: string;        // Stable hash to prevent repeating the same prompt
  type: 'permission' | 'question' | 'select' | 'confirm';
  command?: string;
  question: string;
  options: PromptOption[];
  selectedIndex?: number;
  spokenPrompt: string; // Crisp 1-2 sentence spoken phrase for Jarvis
  detectedAt: number;
}

export interface DetectPromptOptions {
  isStreaming?: boolean;
  outputAgoMs?: number;
}

export interface TerminalObservationResult {
  hasPrompt: boolean;
  prompt?: DetectedTerminalPrompt;
  isAsking: boolean;
  isWorking: boolean;
  isCompleted: boolean;
  completedSummary?: string;
}

export function stripAnsi(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, '');
}

// Box-drawing, blocks, and braille are frame chrome. Selection markers (❯ › ●) are not.
// Flat character classes (zero nested quantifiers) so long progress bars like
// `[████████████████████████████████████████] 100.00%` stay strictly O(N).
const BORDER_CHARS = '\\u2500-\\u257F\\u2580-\\u259F\\u2800-\\u28FF|❘❙❚\\u23B8\\u23B9';
const LEADING_BORDER = new RegExp(`^[${BORDER_CHARS}\\s]+`, 'u');
const TRAILING_BORDER = new RegExp(`[${BORDER_CHARS}\\s]+$`, 'u');
const MARKER = '[>❯›▸*●◯○◉◇◈]';
const CURSOR_MARKER = /[>❯›▸*●◉◈]/u;
const NUMBERED_RE = new RegExp(`^(?:(${MARKER})\\s*)?(\\d+)[.)]\\s+(.+)$`, 'u');
const MARKED_LABEL_RE = new RegExp(`^(${MARKER})\\s+(.+)$`, 'u');

export function normalizePromptLine(raw: string): string {
  return stripAnsi(raw)
    .replace(/\u00a0/g, ' ')
    .trim()
    .replace(LEADING_BORDER, '')
    .replace(TRAILING_BORDER, '')
    .trim();
}

export function isPromptHintLine(line: string): boolean {
  const text = normalizePromptLine(line);
  if (!text) return false;
  if (/\? for shortcuts|\bpress\s+\?/i.test(text)) return true;
  if (/^(?:esc to cancel|esc to interrupt|enter to confirm|tab to amend|press enter|enter to select|use arrow keys|↑\/↓|↑↓)\b/i.test(text)) return true;
  if (/^(?:>>\s*auto mode|auto mode on|shift\+tab|ctrl\+[a-z]\b|tab agents\b|api usage billing\b|bypass permissions\b)/i.test(text)) return true;
  return text.length <= 90 && /(?:esc to cancel|enter to confirm|tab to amend|arrow keys to navigate)/i.test(text);
}

export function isPermissionHeaderLine(line: string): boolean {
  const text = normalizePromptLine(line);
  return /^(?:requesting permission\b|bash command\b|run this command\b|run command\b|execute command\b|do you want to proceed\b|do you want to allow\b|do you want to run\b|allow this\b|allow tool\b|allow execution\b|authorize\b|permission request\b|permission required\b|apply this change\b|approve this\b|tool approval\b|confirm execution\b|would you like to run\b)/i.test(text);
}

export function isBinaryPromptLine(line: string): boolean {
  return /(?:\[[yYnN]\/[yYnN]\]|\([yYnN]\/[yYnN]\)|\(yes\/no\)|\[yes\/no\]|\[[aA]\]llow\s*[/·|]\s*\[[dD]\]eny)/i.test(normalizePromptLine(line));
}

export function isPasswordOrInputPromptLine(line: string): boolean {
  const text = normalizePromptLine(line);
  return /^(?:\[sudo\]\s*password[^:]*:|password(?:\s+for\s+\S+)?:|enter\s+passphrase[^:]*:|are you sure you want to continue connecting\s*\(yes\/no(?:\/\[fingerprint\])?\)\??)$/i.test(text);
}

export function isQuestionLine(line: string): boolean {
  const text = normalizePromptLine(line);
  if (!/\?\s*$/.test(text)) return false;
  if (/^\?\s*$/.test(text)) return false;
  if (text.length < 6 || text.length > 220) return false;
  if (isPromptHintLine(text)) return false;
  if (/\b(?:shortcuts|hints|http:\/\/|https:\/\/)\b/i.test(text)) return false;
  return true;
}

interface ParsedOption {
  key: string;
  label: string;
  selected: boolean;
  navigationMode: 'key' | 'arrow';
}

function markerSelected(marker: string | undefined): boolean {
  return Boolean(marker && CURSOR_MARKER.test(marker));
}

export function inferOptionPolarity(label: string): 'affirmative' | 'always' | 'negative' | 'neutral' {
  const t = label.trim();
  if (/\b(?:always allow|don't ask again|dont ask again|allow for session|allow all|trust)\b/i.test(t) || /^always\b/i.test(t)) {
    return 'always';
  }
  if (/^(?:yes|yep|allow|approve|proceed|confirm|run|accept|ok|continue)\b/i.test(t)) {
    return 'affirmative';
  }
  if (/^(?:no|nope|deny|cancel|reject|abort|skip|don't|dont|never)\b/i.test(t)) {
    return 'negative';
  }
  return 'neutral';
}

export function parseNumberedOption(line: string): ParsedOption | null {
  const normalized = normalizePromptLine(line);
  const match = normalized.match(NUMBERED_RE);
  if (!match) return null;
  const key = match[2];
  const label = match[3].trim();
  // Guard against prose markdown lists: option keys in CLI menus are 1..9 and concise
  const num = parseInt(key, 10);
  if (!Number.isFinite(num) || num < 1 || num > 9) return null;
  if (!label || label.length > 110) return null;
  return {
    key,
    label,
    selected: markerSelected(match[1]),
    navigationMode: 'key',
  };
}

export function isNumberedPromptOption(line: string): boolean {
  return parseNumberedOption(line) !== null;
}

function isChoiceLabel(label: string): boolean {
  const text = label.trim();
  if (!text || text.length > 110 || /\?\s*$/.test(text)) return false;
  if (/^(?:yes|no|always allow|allow once|always|allow|deny|proceed|skip|cancel|approve|reject)\b/i.test(text)) {
    return true;
  }
  return false;
}

export function parseUnnumberedChoice(line: string): { label: string; selected: boolean; hasExplicitMarker: boolean } | null {
  const normalized = normalizePromptLine(line);
  if (!normalized || parseNumberedOption(normalized) || isPromptHintLine(normalized)) return null;
  const marked = normalized.match(MARKED_LABEL_RE);
  if (marked) {
    const label = marked[2].trim();
    if (!label || label.length > 90 || /\?\s*$/.test(label)) return null;
    // Do not confuse empty TUI prompt (`❯ Try "..."` or `❯ `) or Claude tool bullets (`⏺ Bash(...)`) with menu items
    if (/^(?:Try\s+["']|type\s+a\s+message|ask\s+anything|\[\s*\]|(?:Bash|Read|Edit|Write|Update|Grep|Glob)\s*\()/i.test(label)) {
      return null;
    }
    const selected = markerSelected(marked[1]);
    return { label, selected, hasExplicitMarker: true };
  }
  if (isChoiceLabel(normalized)) {
    return { label: normalized, selected: false, hasExplicitMarker: false };
  }
  return null;
}

export function isUnnumberedPromptChoice(line: string): boolean {
  return parseUnnumberedChoice(line) !== null;
}

function toOptions(rows: ParsedOption[], binaryValues: boolean): PromptOption[] {
  let values = rows.map((row) => row.key);
  if (binaryValues && rows.length === 2 && rows.every((r) => r.navigationMode === 'key')) {
    const p0 = inferOptionPolarity(rows[0].label);
    const p1 = inferOptionPolarity(rows[1].label);
    if ((p0 === 'affirmative' || p0 === 'always') && p1 === 'negative') values = ['y', 'n'];
    else if (p0 === 'negative' && (p1 === 'affirmative' || p1 === 'always')) values = ['n', 'y'];
  }
  return rows.map((row, index) => ({
    key: row.key,
    label: row.label,
    value: values[index],
    selected: row.selected,
    polarity: inferOptionPolarity(row.label),
    navigationMode: row.navigationMode,
    optionIndex: index,
  }));
}

function extractCommand(tail: string[]): string {
  for (let i = tail.length - 1; i >= 0; i--) {
    const line = tail[i];
    const permMatch = line.match(/(?:requesting permission for|allow command|run command|execute command|bash command)\s*:?\s*(.*)/i);
    if (permMatch) {
      const inline = (permMatch[1] || '').trim();
      if (inline && !isQuestionLine(inline)) return inline;
      if (tail[i + 1] && !isQuestionLine(tail[i + 1]) && !parseNumberedOption(tail[i + 1])) {
        return tail[i + 1].trim();
      }
    }
    const dollarCmd = line.match(/^\$\s+(.+)$/);
    if (dollarCmd && i >= tail.length - 8) {
      return dollarCmd[1].trim();
    }
  }
  return '';
}

function findQuestionNearBottom(tail: string[]): { question: string; index: number } {
  for (let i = tail.length - 1; i >= Math.max(0, tail.length - 12); i--) {
    if (!isQuestionLine(tail[i]) || parseNumberedOption(tail[i])) continue;
    return { question: tail[i], index: i };
  }
  return { question: '', index: -1 };
}

/**
 * Extracts a contiguous block of numbered options (`1. ...`, `2. ...`) near the bottom
 * of the terminal, ensuring sequential keys starting at 1 so prose lists aren't misread.
 */
function lastContiguousNumberedRun(tail: string[]): { options: ParsedOption[]; startIndex: number } | null {
  const bottom = tail.slice(-14);
  const offset = tail.length - bottom.length;
  let best: { options: ParsedOption[]; startIndex: number } | null = null;
  let current: ParsedOption[] = [];
  let runStart = -1;

  const flush = () => {
    if (current.length >= 2 && current[0].key === '1') {
      const sequential = current.every((opt, idx) => parseInt(opt.key, 10) === idx + 1);
      if (sequential) {
        best = { options: [...current], startIndex: runStart };
      }
    }
    current = [];
    runStart = -1;
  };

  for (let i = 0; i < bottom.length; i++) {
    const line = bottom[i];
    if (isPromptHintLine(line)) continue;
    const parsed = parseNumberedOption(line);
    if (parsed) {
      if (current.length === 0) runStart = offset + i;
      current.push(parsed);
    } else {
      flush();
    }
  }
  flush();
  return best;
}

function isPlausibleUnmarkedMenuRow(line: string): boolean {
  const text = normalizePromptLine(line);
  if (!text || text.length > 70) return false;
  if (isPromptHintLine(text) || isQuestionLine(text) || isPermissionHeaderLine(text) || isBinaryPromptLine(text)) {
    return false;
  }
  if (parseNumberedOption(text)) return false;
  // Exclude prose sentences, shell prompts, file paths with colons, and tool logs
  if (/[.!?:]$/.test(text)) return false;
  if (/^(?:[>❯$#%]\s*|(?:Bash|Read|Edit|Write|Update|Grep|Glob)\s*\()/i.test(text)) return false;
  if (text.split(/\s+/).length > 9) return false;
  return true;
}

function lastChoiceRun(tail: string[], questionIndex: number, hasPermission: boolean): Array<{ label: string; selected: boolean }> | null {
  const bottom = tail.slice(-12);
  const offset = tail.length - bottom.length;
  const runs: Array<Array<{ label: string; selected: boolean; knownChoice: boolean; globalIdx: number }>> = [];
  let current: Array<{ label: string; selected: boolean; knownChoice: boolean; globalIdx: number }> = [];

  const flush = () => {
    if (current.length > 0) runs.push(current);
    current = [];
  };

  for (let i = 0; i < bottom.length; i++) {
    const line = bottom[i];
    const globalIdx = offset + i;
    if (isPromptHintLine(line)) continue;
    if (isPermissionHeaderLine(line) || isQuestionLine(line) || isBinaryPromptLine(line) || parseNumberedOption(line)) {
      flush();
      continue;
    }
    const explicit = parseUnnumberedChoice(line);
    if (explicit) {
      current.push({
        label: explicit.label,
        selected: explicit.selected,
        knownChoice: isChoiceLabel(explicit.label),
        globalIdx,
      });
    } else if ((questionIndex >= 0 && globalIdx > questionIndex) || hasPermission) {
      // Unselected sibling row in an arrow-key TUI menu right underneath a question/permission header
      if (isPlausibleUnmarkedMenuRow(line)) {
        current.push({
          label: normalizePromptLine(line),
          selected: false,
          knownChoice: false,
          globalIdx,
        });
      } else {
        flush();
      }
    } else {
      flush();
    }
  }
  flush();

  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i];
    const selectedCount = run.filter((r) => r.selected).length;
    const allKnownChoices = run.every((r) => r.knownChoice);
    if (run.length >= 2 && (allKnownChoices || selectedCount === 1)) {
      return run.map(({ label, selected }) => ({ label, selected }));
    }
  }
  return null;
}

function cleanCliDisplay(cliName?: string): string {
  const trimmed = (cliName || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'unknown' || trimmed.toLowerCase() === 'unknown process') {
    return 'Terminal';
  }
  return trimmed;
}

function stablePromptHash(prefix: string, cli: string, core: string): string {
  const normalized = core.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 96);
  return `${prefix}-${cli.toLowerCase()}-${normalized}`;
}

function buildMenu(
  cliName: string,
  type: 'permission' | 'question' | 'select',
  command: string,
  question: string,
  options: PromptOption[],
): DetectedTerminalPrompt {
  const cli = cleanCliDisplay(cliName);
  const commandBrief = command ? command.slice(0, 72) : '';
  const selectedIdx = Math.max(0, options.findIndex((o) => o.selected));
  const spoken = type === 'permission' || commandBrief
    ? `${cli} needs permission${commandBrief ? ` to run ${commandBrief}` : ''}. Say yes to allow, or no to cancel.`
    : `${cli} is asking: ${question || 'Please choose an option'}. Options: ${options.map((o) => `${o.key}, ${o.label}`).slice(0, 3).join('; ')}.`;
  return {
    id: stablePromptHash('menu', cli, `${commandBrief}|${question}|${options.map((o) => o.label).join(',')}`),
    type,
    command,
    question: question || (commandBrief ? `Run ${commandBrief}?` : 'Select an option'),
    options,
    selectedIndex: selectedIdx,
    spokenPrompt: spoken,
    detectedAt: Date.now(),
  };
}

function buildBinary(cliName: string, question: string, customKeys?: { yes: string; no: string }): DetectedTerminalPrompt {
  const cli = cleanCliDisplay(cliName);
  const yesKey = customKeys?.yes || 'y';
  const noKey = customKeys?.no || 'n';
  return {
    id: stablePromptHash('binary', cli, question),
    type: 'confirm',
    question,
    options: [
      { key: '1', label: 'Yes', value: yesKey, selected: true, polarity: 'affirmative', navigationMode: 'key', optionIndex: 0 },
      { key: '2', label: 'No', value: noKey, polarity: 'negative', navigationMode: 'key', optionIndex: 1 },
    ],
    selectedIndex: 0,
    spokenPrompt: `${cli} is asking: ${question}. Say yes to proceed, or no to cancel.`,
    detectedAt: Date.now(),
  };
}

const BINARY_INLINE = /^(.+?)\s*(?:\[[yYnN]\/[yYnN]\]|\([yYnN]\/[yYnN]\)|\(yes\/no\)|\[yes\/no\])\s*[:?]?\s*$/i;
const BINARY_BARE = /^(?:\[[yYnN]\/[yYnN]\]|\([yYnN]\/[yYnN]\)|\(yes\/no\)|\[yes\/no\])\s*[:?]?\s*$/i;
const ALLOW_DENY_BAR = /\[([aA])\]llow\s*[/·|\s]+\[([dD])\]eny/i;

function findBinary(lines: string[], cliName: string): DetectedTerminalPrompt | null {
  const window = lines.slice(-8);
  for (let i = window.length - 1; i >= 0; i--) {
    const line = window[i];
    if (ALLOW_DENY_BAR.test(line)) {
      let qText = 'Allow this action?';
      for (let j = i - 1; j >= 0; j--) {
        if (isQuestionLine(window[j]) || isPermissionHeaderLine(window[j])) {
          qText = window[j];
          break;
        }
      }
      return buildBinary(cliName, qText, { yes: 'a', no: 'd' });
    }
    if (isPromptHintLine(line) && !isBinaryPromptLine(line)) continue;
    const inline = line.match(BINARY_INLINE);
    if (inline && isBinaryPromptLine(line)) {
      const qText = inline[1].trim();
      if (qText) return buildBinary(cliName, qText);
    }
    if (BINARY_BARE.test(line)) {
      let qText = 'Proceed?';
      for (let j = i - 1; j >= 0; j--) {
        if (isQuestionLine(window[j])) {
          qText = window[j];
          break;
        }
      }
      return buildBinary(cliName, qText);
    }
    if (isPasswordOrInputPromptLine(line)) {
      const cli = cleanCliDisplay(cliName);
      return {
        id: stablePromptHash('input', cli, line),
        type: 'question',
        question: line,
        options: [],
        spokenPrompt: `${cli} is waiting for input: ${line}`,
        detectedAt: Date.now(),
      };
    }
  }
  return null;
}

/**
 * Detects open-ended conversational questions when an interactive CLI finishes
 * streaming and is waiting at its input prompt after asking the user a direct question.
 */
function findSettledOpenQuestion(
  tail: string[],
  cliName: string,
  opts?: DetectPromptOptions,
): DetectedTerminalPrompt | null {
  // Never fire open-ended questions while output is still streaming!
  if (opts?.isStreaming) return null;
  if (opts?.outputAgoMs !== undefined && opts.outputAgoMs < 900) return null;

  const nonHint = tail.filter((l) => !isPromptHintLine(l));
  if (nonHint.length === 0) return null;

  // Strip trailing bare prompt cursor line (`❯`, `>`, `[ ]`) to inspect the last spoken line of the CLI
  let idx = nonHint.length - 1;
  while (
    idx >= 0 &&
    /^(?:[>❯$#%]\s*|[>❯]\s*(?:\[\s*\]|Try\s+["'].*|type\s+a\s+message.*|ask\s+anything.*))$/i.test(nonHint[idx])
  ) {
    idx--;
  }
  if (idx < 0 || nonHint.length - 1 - idx > 3) return null;

  const candidate = nonHint[idx];
  if (!isQuestionLine(candidate)) return null;
  // Ignore shell commands or user-typed lines (`❯ what is ...?`, `$ ...`)
  if (/^[>❯$#%]\s+/.test(candidate)) return null;
  // Ignore active spinner/progress lines
  if (/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏✻✢✳✶]|\b(?:thinking|running|executing|searching)\b/i.test(candidate)) return null;

  const cli = cleanCliDisplay(cliName);
  return {
    id: stablePromptHash('openq', cli, candidate),
    type: 'question',
    question: candidate,
    options: [],
    spokenPrompt: `${cli} is asking: ${candidate}`,
    detectedAt: Date.now(),
  };
}

/**
 * Parses the live terminal buffer to detect if ANY CLI or shell is waiting
 * for user permission, menu selection, confirmation, or an answer to a question.
 */
export function detectTerminalPrompt(
  rawLines: string[],
  cliName: string = 'Terminal',
  opts?: DetectPromptOptions,
): DetectedTerminalPrompt | null {
  if (!rawLines || rawLines.length === 0) return null;

  const tail = rawLines.map(normalizePromptLine).filter(Boolean).slice(-22);
  if (tail.length === 0) return null;

  const bottom12 = tail.slice(-12);
  const hasPermission = bottom12.some((line) => isPermissionHeaderLine(line));

  // If streaming rapidly and not an explicit permission/binary prompt, wait until output settles
  if (opts?.isStreaming && !hasPermission && !bottom12.some((l) => isBinaryPromptLine(l))) {
    return null;
  }

  const command = extractCommand(tail);
  const { question: foundQ, index: qIdx } = findQuestionNearBottom(tail);
  let question = foundQ;
  if (!question && hasPermission) {
    question = command ? `Allow running ${command.slice(0, 60)}?` : 'Run this command?';
  }

  // 1. Contiguous numbered menu (`1. ...`, `2. ...`) at the bottom of the screen
  const numberedRun = lastContiguousNumberedRun(tail);
  if (numberedRun && numberedRun.options.length >= 2) {
    // Require either a permission header OR a question right above the numbered menu (within 4 lines)
    const questionIsAdjacent = qIdx >= 0 && numberedRun.startIndex - qIdx <= 5 && numberedRun.startIndex >= qIdx;
    const anyPolarityOption = numberedRun.options.some((o) => inferOptionPolarity(o.label) !== 'neutral');
    if (hasPermission || questionIsAdjacent || anyPolarityOption) {
      return buildMenu(
        cliName,
        hasPermission ? 'permission' : 'question',
        command,
        question,
        toOptions(numberedRun.options, false),
      );
    }
  }

  // 2. Unnumbered / Arrow-key TUI choice menu (`❯ Allow` / `  Deny` or `❯ Option A` / `  Option B`)
  const choices = lastChoiceRun(tail, qIdx, hasPermission);
  if (choices && choices.length >= 2 && (hasPermission || Boolean(question) || choices.some((c) => c.selected))) {
    const hasArrowCursor = choices.some((c) => c.selected);
    const rows: ParsedOption[] = choices.map((choice, index) => ({
      key: String(index + 1),
      label: choice.label,
      selected: choice.selected,
      navigationMode: hasArrowCursor ? 'arrow' : 'key',
    }));
    return buildMenu(
      cliName,
      hasPermission ? 'permission' : 'select',
      command,
      question,
      toOptions(rows, !hasArrowCursor),
    );
  }

  // 3. Binary confirmation `[y/N]`, `(yes/no)`, `[a]llow / [d]eny`, or `sudo`/passphrase prompt
  const binary = findBinary(tail, cliName);
  if (binary) return binary;

  // 4. Settled open-ended question from an interactive CLI
  return findSettledOpenQuestion(tail, cliName, opts);
}

/**
 * Checks whether the terminal has genuinely completed a running task and settled at idle.
 */
export function detectTaskCompletion(
  rawLines: string[],
  wasWorking: boolean,
  taskStartTime: number = 0,
  lastOutputAt: number = 0,
): { isCompleted: boolean; summary?: string } {
  if (!wasWorking || !rawLines || rawLines.length === 0) {
    return { isCompleted: false };
  }

  const now = Date.now();
  // Guard 1: minimum 2.2s since task was dispatched AND output must have occurred after taskStartTime
  if (now - taskStartTime < 2200) {
    return { isCompleted: false };
  }
  if (lastOutputAt > 0) {
    // Must have produced output after task started (within 250ms tolerance) AND been quiet for >= 1.8s
    if (lastOutputAt + 250 < taskStartTime) {
      return { isCompleted: false };
    }
    if (now - lastOutputAt < 1800) {
      return { isCompleted: false };
    }
  }

  const lines = rawLines.map((l) => normalizePromptLine(l)).filter(Boolean);
  if (lines.length === 0) return { isCompleted: false };

  const recentTail = lines.slice(-10).join('\n');

  // 1. If actively spinning, asking a question, or requesting permission, NOT completed
  if (
    /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏✻✢✳✶◐◓◑◒]/u.test(recentTail) ||
    /requesting permission|run this command\?|do you want to proceed|thinking\.{0,3}|\bexecuting\b|\bgenerating\b|esc to interrupt/i.test(recentTail)
  ) {
    return { isCompleted: false };
  }
  if (detectTerminalPrompt(rawLines, 'Terminal', { isStreaming: false, outputAgoMs: 2000 })) {
    return { isCompleted: false };
  }

  const lastLine = lines[lines.length - 1] || '';
  const secondLast = lines[lines.length - 2] || '';

  // 2. Universal idle prompt check (AI CLIs + standard shells)
  const isAtIdlePrompt =
    /^(?:(?:\([^)]+\)\s*)?[a-zA-Z0-9_.-]+@[^\s:]+\s+.*[$#%➜❯]\s*|[$#%➜❯>]\s*)$/.test(lastLine) ||
    /^[>❯]\s*(?:\[\s*\]|Try\s+["']|type\s+a\s+message|ask\s+anything|Ask\s+Codex)/i.test(lastLine) ||
    (/^(?:[>❯$#%]\s*|[>❯]\s*(?:\[\s*\]|Try\s+["'].*))$/.test(secondLast) && isPromptHintLine(lastLine));

  if (isAtIdlePrompt) {
    let summary = 'Task completed.';
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 14); i--) {
      const line = lines[i];
      if (isPromptHintLine(line) || /^[>❯$#%]\s*$/.test(line)) continue;
      if (/thought for\s+[\d.]+s/i.test(line) || /✔|✓|completed|finished|passed|done|updated|created/i.test(line)) {
        summary = line.slice(0, 120);
        break;
      }
      if (line.length > 4) {
        summary = line.slice(0, 120);
        break;
      }
    }
    return { isCompleted: true, summary };
  }

  return { isCompleted: false };
}
