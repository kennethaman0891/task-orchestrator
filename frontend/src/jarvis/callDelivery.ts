// One rule for a Jarvis call: a task is typed once, a question is never typed.

const QUESTION = /^(what|why|how|when|where|who|which|whose|explain|describe|status|tell me|show me|is there|are there|can you explain|can you tell|do we have|did it)\b/i;
const CONVERSATIONAL_ONLY = /^(hello|hi|hey|hey jarvis|hi jarvis|yo|good morning|good afternoon|good evening|thanks|thank you|cool|nice|got it|never mind|nevermind)\b[.!?]*$/i;
const IMPERATIVE = /\b(fix|implement|build|write|edit|refactor|create|add|remove|delete|update|change|make|rename|install|deploy|commit|continue|debug|test|check|search|inspect|clean|start|restart|lint|format|compile|push|pull|merge|upgrade|verify|solve|optimize)\b/i;
const LEAD = /^(please|tell|instruct|have|ask|run|execute|do|send|type|launch|open)\b/i;
const DIRECT_CLI_OR_SHELL_CMD = /^(npm|npx|pnpm|yarn|bun|bunx|cargo|git|python|python3|pip|uv|pytest|poetry|node|deno|go|make|cmake|docker|docker-compose|kubectl|helm|terraform|ls|cd|pwd|cat|grep|rg|find|echo|mkdir|touch|cp|mv|chmod|curl|ssh|brew|apt|claude|codex|gemini|opencode|agy|antigravity|aider|cursor|tsc|eslint|vitest|jest|playwright)\b/i;

export function isQuestionUtterance(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (QUESTION.test(t)) return true;
  if (/\?\s*$/.test(t) && !IMPERATIVE.test(t) && !LEAD.test(t)) return true;
  return false;
}

export function isInstructionUtterance(text: string): boolean {
  const t = text.trim();
  if (!t || isQuestionUtterance(t) || CONVERSATIONAL_ONLY.test(t)) return false;
  return IMPERATIVE.test(t) || LEAD.test(t) || DIRECT_CLI_OR_SHELL_CMD.test(t);
}

export interface CallDeliveryInput {
  utterance: string;
  intent: string;
  shouldExecute: boolean;
  actionCommand: string;
  spoken: string;
  modelOk: boolean;
  source?: 'voice' | 'typed';
}

export interface CallDelivery {
  deliver: boolean;
  command: string;
  speak: string;
}

const RUN_INTENTS = new Set(['orchestrate_cli', 'orchestrate', 'execute_shell', 'execute']);

/** Decide the single outcome of one call or typed turn. Never both speaks a question and types it. */
export function decideCallDelivery(input: CallDeliveryInput): CallDelivery {
  const utterance = input.utterance.trim();
  const command = input.actionCommand.trim();
  const spoken = input.spoken.trim();
  const fallbackSpoken = spoken || 'Standing by on this terminal.';
  const modelSpoke = input.modelOk && spoken ? spoken : fallbackSpoken;

  if (!utterance || isQuestionUtterance(utterance)) {
    return { deliver: false, command: '', speak: modelSpoke };
  }

  if (CONVERSATIONAL_ONLY.test(utterance) && input.source !== 'typed') {
    return { deliver: false, command: '', speak: modelSpoke };
  }

  const modelWantsRun = input.modelOk && input.shouldExecute && RUN_INTENTS.has(input.intent);
  if (modelWantsRun) {
    const line = command || utterance;
    return {
      deliver: line.length > 0,
      command: line,
      speak: spoken || 'Sending that to the terminal.',
    };
  }

  // Explicit typed input in the Jarvis task bar (that isn't a question) or clear instruction utterance
  if (input.source === 'typed' || isInstructionUtterance(utterance)) {
    const line = input.modelOk && command ? command : utterance;
    return {
      deliver: true,
      command: line,
      speak: (input.modelOk && spoken && input.shouldExecute) ? spoken : 'Sending that to the terminal.',
    };
  }

  return { deliver: false, command: '', speak: modelSpoke };
}
