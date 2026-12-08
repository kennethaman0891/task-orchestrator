import assert from 'node:assert/strict';
import { detectCLI } from './adapters';
import {
  detectTerminalPrompt,
  detectTaskCompletion,
  normalizePromptLine,
} from './terminalPromptDetector';
import { analyzeUniversalTerminalState } from './universalCliAnalyzer';
import { decideCallDelivery } from './callDelivery';

// 1. Universal CLI Detection: Claude Code must NEVER be disqualified even if repo mentions "antigravity"
{
  const claudeLines = [
    'Welcome to Claude Code!',
    '⏺ Read(docs/antigravity-integration.md)',
    '⏺ Bash(npm test)',
    '  ✓ 14 passed (1.2s)',
    '❯ ',
    '  >> auto mode on (shift+tab to cycle)',
  ];
  const res = detectCLI(claudeLines, 'claude', 'claude', undefined, { lastOutputAt: Date.now() - 5000 });
  assert.equal(res.cli, 'claude', 'Claude Code must be detected accurately even when buffer mentions antigravity');
  assert.equal(res.cliName, 'Claude Code');
  assert.equal(res.state, 'waiting_for_input');
  assert.ok(res.recentAction && res.recentAction.length > 0, 'Recent milestone must be extracted');
  console.log('✔ Universal CLI Detection: Claude Code detected & milestones extracted');
}

// 2. Active TUI Streaming Must Report RUNNING (NOT "Awaiting prompt") Even With Persistent Bottom `❯` Bar
{
  const streamingCodexLines = [
    'OpenAI Codex CLI',
    '• Editing src/server.ts',
    '⠋ Thinking and applying patch...',
    '❯ Ask Codex anything...',
    '? for shortcuts',
  ];
  const res = detectCLI(streamingCodexLines, 'codex', 'codex', undefined, { lastOutputAt: Date.now() - 200 });
  assert.equal(res.cli, 'codex');
  assert.equal(res.state, 'running', 'Active streaming/spinner must NOT be misclassified as waiting_for_input');
  assert.equal(res.waitingForInput, false);
  assert.ok(!/awaiting prompt/i.test(res.currentActivity || ''), 'Current activity must show live work, not Awaiting prompt');
  console.log('✔ Active TUI Streaming: Codex reports live running activity instead of Awaiting prompt');
}

// 3. Arbitrary Shell / CLI (zsh, pytest, docker, git) Milestone & Activity Tracking
{
  const zshLines = [
    'kennethaman@MacBook-Pro tto-golden % pytest -q',
    '12 passed in 0.84s',
    'kennethaman@MacBook-Pro tto-golden % ',
  ];
  const analysis = analyzeUniversalTerminalState({
    rawLines: zshLines,
    cliId: 'shell',
    cliName: 'Shell',
    lastOutputAt: Date.now() - 4000,
  });
  assert.equal(analysis.state, 'idle');
  assert.ok(analysis.recentActions.some((a) => a.includes('pytest -q')), 'Real zsh prompt command must be captured in recentActions');
  console.log('✔ Generic Shell: Real user@host % commands & test milestones captured');
}

// 4. Streaming Markdown Numbered Lists Must NOT Trigger False Speech Prompts
{
  const markdownProseLines = [
    'Why did the build fail? Here are the 3 reasons:',
    '1. Missing import in header.tsx',
    '2. Unused variable in utils.ts',
    '3. Stale lockfile in frontend/',
    '⠋ Fixing all three issues now...',
  ];
  const falsePrompt = detectTerminalPrompt(markdownProseLines, 'Claude Code', {
    isStreaming: true,
    outputAgoMs: 100,
  });
  assert.equal(falsePrompt, null, 'Streaming prose numbered list must NOT trigger false prompt speech');
  console.log('✔ Silent Monitoring: Streaming markdown lists do NOT trigger false prompt speech');
}

// 5. Real Permission Prompts & Arrow-Key TUI Selectors MUST Trigger Crisp Spoken Alerts
{
  const claudePermLines = [
    'Bash command',
    '  npm install express',
    'Do you want to proceed?',
    '❯ 1. Yes',
    "  2. Yes, and don't ask again",
    '  3. No, and tell Claude what to do differently (esc)',
  ];
  const prompt = detectTerminalPrompt(claudePermLines, 'Claude Code', {
    isStreaming: false,
    outputAgoMs: 1200,
  });
  assert.ok(prompt, 'Claude Code permission menu must be detected');
  assert.equal(prompt.type, 'permission');
  assert.equal(prompt.options.length, 3);
  assert.equal(prompt.options[0].polarity, 'affirmative');
  assert.equal(prompt.options[1].polarity, 'always');
  assert.equal(prompt.options[2].polarity, 'negative');
  assert.equal(prompt.options[2].key, '3', 'Cancel/No is option 3 in Claude Code, not hardcoded 4');

  const arrowMenuLines = [
    'Which database adapter should we configure?',
    '  PostgreSQL',
    '❯ SQLite',
    '  MySQL',
    'Use arrow keys to navigate, Enter to select',
  ];
  const arrowPrompt = detectTerminalPrompt(arrowMenuLines, 'Gemini CLI', {
    isStreaming: false,
    outputAgoMs: 1500,
  });
  assert.ok(arrowPrompt, 'Arrow-key TUI selector must be detected');
  assert.equal(arrowPrompt.selectedIndex, 1);
  assert.equal(arrowPrompt.options[0].navigationMode, 'arrow');
  console.log('✔ Speak When Necessary: Numbered permissions & arrow-key TUI menus detected with exact polarity');
}

// 6. Settled Open-Ended CLI Question Detection
{
  const openQuestionLines = [
    'I found two config files: config.dev.json and config.prod.json.',
    'Which configuration file would you like me to update?',
    '❯ ',
    '? for shortcuts',
  ];
  const openQ = detectTerminalPrompt(openQuestionLines, 'OpenCode', {
    isStreaming: false,
    outputAgoMs: 1500,
  });
  assert.ok(openQ, 'Settled open-ended CLI question must be detected');
  assert.equal(openQ.type, 'question');
  assert.equal(openQ.options.length, 0);
  assert.ok(openQ.spokenPrompt.includes('OpenCode is asking:'));
  console.log('✔ Speak When Necessary: Open-ended CLI questions detected after output settles');
}

// 7. Task Completion Must NOT False-Positive 1.5s After Dispatch While Streaming
{
  const now = Date.now();
  const premature = detectTaskCompletion(['❯ ', '? for shortcuts'], true, now - 1600, now - 200);
  assert.equal(premature.isCompleted, false, 'Must not declare completion while output is still fresh/unsettled');

  const genuine = detectTaskCompletion(
    ['✔ Applied changes to 3 files', 'Thought for 4.2s', '❯ ', '? for shortcuts'],
    true,
    now - 6000,
    now - 2200,
  );
  assert.equal(genuine.isCompleted, true, 'Genuine settled completion must be detected');
  console.log('✔ Task Completion: Eliminated premature false-positive completion');
}

// 8. Call & Typed Delivery Rules (Shell commands + Typed tasks vs Questions)
{
  const pytestVoice = decideCallDelivery({
    utterance: 'pytest -q',
    intent: 'advice',
    shouldExecute: false,
    actionCommand: '',
    spoken: '',
    modelOk: false,
    source: 'voice',
  });
  assert.equal(pytestVoice.deliver, true);
  assert.equal(pytestVoice.command, 'pytest -q');

  const typedCustom = decideCallDelivery({
    utterance: './scripts/deploy-staging.sh',
    intent: 'advice',
    shouldExecute: false,
    actionCommand: '',
    spoken: '',
    modelOk: false,
    source: 'typed',
  });
  assert.equal(typedCustom.deliver, true);
  assert.equal(typedCustom.command, './scripts/deploy-staging.sh');

  const typedQuestion = decideCallDelivery({
    utterance: 'what error is on the screen?',
    intent: 'advice',
    shouldExecute: false,
    actionCommand: '',
    spoken: 'There is a TypeError in main.ts.',
    modelOk: true,
    source: 'typed',
  });
  assert.equal(typedQuestion.deliver, false, 'Questions must never be typed into the terminal');
  console.log('✔ Delivery Gate: Direct CLI commands & typed tasks execute, questions stay conversational');
}

// 9. ReDoS Regression: Antigravity /usage Progress Bars (40-60 consecutive █ / ░) Must Complete in < 50ms
{
  const bar40Full = `[${'█'.repeat(40)}] 100.00%`;
  const bar40Partial = `[${'█'.repeat(24)}${'░'.repeat(16)}] 60.00%`;
  const bar60Full = `[${'█'.repeat(60)}] 100.00%`;
  const bar60Mixed = `[${'█'.repeat(36)}${'░'.repeat(24)}] 60.00%`;

  const usageScreenLines = [
    '╭────────────────────────────────────────────────────────────────────────╮',
    '│ Models & Quota                                                         │',
    '├────────────────────────────────────────────────────────────────────────┤',
    `│ Gemini 2.5 Pro         ${bar40Full} │`,
    `│ Gemini 2.5 Flash       ${bar40Partial} │`,
    `│ Claude Sonnet 4        ${bar60Full} │`,
    `│ Claude Opus 4          ${bar60Mixed} │`,
    '│                                                                        │',
    '│ Press Esc to return                                                    │',
    '╰────────────────────────────────────────────────────────────────────────╯',
  ];

  const startMs = performance.now();
  for (const line of usageScreenLines) {
    const normalized = normalizePromptLine(line);
    assert.equal(typeof normalized, 'string');
  }
  const normalizedFull = normalizePromptLine(`│ Gemini 2.5 Pro ${bar40Full} │`);
  assert.equal(normalizedFull, `Gemini 2.5 Pro ${bar40Full}`);

  const prompt = detectTerminalPrompt(usageScreenLines, 'Antigravity', {
    isStreaming: false,
    outputAgoMs: 1200,
  });
  assert.equal(prompt, null, 'Usage quota screen must not false-positive as an interactive prompt');

  const analysis = analyzeUniversalTerminalState({
    rawLines: usageScreenLines,
    cliId: 'antigravity',
    cliName: 'Antigravity',
    lastOutputAt: Date.now() - 1200,
  });
  assert.ok(analysis, 'Universal analyzer must return a valid state for /usage screen');

  const elapsedMs = performance.now() - startMs;
  assert.ok(
    elapsedMs < 50,
    `Expected /usage progress bar analysis to finish in < 50ms (no ReDoS), took ${elapsedMs.toFixed(2)}ms`,
  );
  console.log(`✔ ReDoS Regression: Antigravity /usage progress bars processed in ${elapsedMs.toFixed(2)}ms (< 50ms)`);
}

console.log('All Jarvis Universal Monitor & Speech Policy tests passed!');
