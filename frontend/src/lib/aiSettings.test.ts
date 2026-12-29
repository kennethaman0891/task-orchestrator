import {
  DEFAULT_AI_SETTINGS,
  actionTypeForCli,
  classifyCli,
  detectRiskyCommand,
  mergeAiSettings,
  summarizeCliCounts,
} from './aiSettings';

function assert(cond: boolean, message: string) {
  if (!cond) throw new Error(message);
}

// 1. mergeAiSettings with null/invalid input returns valid defaults
for (const invalid of [null, undefined, 'bad', 42, false]) {
  const merged = mergeAiSettings(invalid);
  assert(merged.defaultRuntime === DEFAULT_AI_SETTINGS.defaultRuntime, `defaultRuntime for ${String(invalid)}`);
  assert(merged.defaultModel === DEFAULT_AI_SETTINGS.defaultModel, `defaultModel for ${String(invalid)}`);
  assert(merged.strategy === DEFAULT_AI_SETTINGS.strategy, `strategy for ${String(invalid)}`);
  assert(merged.customEndpointUrl === DEFAULT_AI_SETTINGS.customEndpointUrl, `customEndpointUrl for ${String(invalid)}`);
  assert(merged.executionMode === DEFAULT_AI_SETTINGS.executionMode, `executionMode for ${String(invalid)}`);
  assert(merged.confirmDestructive === DEFAULT_AI_SETTINGS.confirmDestructive, `confirmDestructive for ${String(invalid)}`);
  assert(merged.maxParallel === DEFAULT_AI_SETTINGS.maxParallel, `maxParallel for ${String(invalid)}`);
  assert(merged.skydive.enabled === DEFAULT_AI_SETTINGS.skydive.enabled, `skydive.enabled for ${String(invalid)}`);
  assert(merged.skydive.mode === DEFAULT_AI_SETTINGS.skydive.mode, `skydive.mode for ${String(invalid)}`);
  assert(merged.skydive.voiceEnabled === DEFAULT_AI_SETTINGS.skydive.voiceEnabled, `skydive.voiceEnabled for ${String(invalid)}`);
  assert(merged.skydive.voiceHotkey === DEFAULT_AI_SETTINGS.skydive.voiceHotkey, `skydive.voiceHotkey for ${String(invalid)}`);
  assert(merged.skydive.screenFps === DEFAULT_AI_SETTINGS.skydive.screenFps, `skydive.screenFps for ${String(invalid)}`);
  assert(merged.skydive.visionModel === DEFAULT_AI_SETTINGS.skydive.visionModel, `skydive.visionModel for ${String(invalid)}`);
  assert(merged.skydive.dryRun === DEFAULT_AI_SETTINGS.skydive.dryRun, `skydive.dryRun for ${String(invalid)}`);
}

// Defaults are returned as a fresh copy (no shared mutable reference)
const copyA = mergeAiSettings(null);
copyA.skydive.enabled = true;
assert(DEFAULT_AI_SETTINGS.skydive.enabled === false, 'skydive defaults not mutated');

// 2. mergeAiSettings clamps maxParallel (1..16) and skydive.screenFps (0.5..5) and preserves valid overrides
assert(mergeAiSettings({ maxParallel: 0 }).maxParallel === 1, 'maxParallel clamps low 0 -> 1');
assert(mergeAiSettings({ maxParallel: -5 }).maxParallel === 1, 'maxParallel clamps negative -> 1');
assert(mergeAiSettings({ maxParallel: 99 }).maxParallel === 16, 'maxParallel clamps high -> 16');
assert(mergeAiSettings({ maxParallel: 6.7 }).maxParallel === 7, 'maxParallel rounds finite number');
assert(mergeAiSettings({ maxParallel: Number.NaN }).maxParallel === 4, 'maxParallel NaN -> default 4');
assert(mergeAiSettings({ maxParallel: Number.POSITIVE_INFINITY }).maxParallel === 4, 'maxParallel Infinity -> default 4');

assert(mergeAiSettings({ skydive: { screenFps: 0.1 } }).skydive.screenFps === 0.5, 'screenFps clamps low -> 0.5');
assert(mergeAiSettings({ skydive: { screenFps: -2 } }).skydive.screenFps === 0.5, 'screenFps clamps negative -> 0.5');
assert(mergeAiSettings({ skydive: { screenFps: 12 } }).skydive.screenFps === 5, 'screenFps clamps high -> 5');
assert(mergeAiSettings({ skydive: { screenFps: 2.5 } }).skydive.screenFps === 2.5, 'screenFps preserves valid 2.5');
assert(mergeAiSettings({ skydive: { screenFps: Number.NaN } }).skydive.screenFps === 1, 'screenFps NaN -> default 1');

const overridden = mergeAiSettings({
  defaultRuntime: '  ollama  ',
  defaultModel: ' qwen3:8b ',
  strategy: 'reasoning',
  customEndpointUrl: ' http://localhost:11434 ',
  executionMode: 'dry-run',
  confirmDestructive: false,
  maxParallel: 8,
  skydive: {
    enabled: true,
    mode: 'terminal-and-gui',
    voiceEnabled: true,
    voiceHotkey: ' ⌘Space ',
    screenFps: 3,
    visionModel: ' llava ',
    dryRun: false,
  },
});
assert(overridden.defaultRuntime === 'ollama', 'override defaultRuntime trimmed');
assert(overridden.defaultModel === 'qwen3:8b', 'override defaultModel trimmed');
assert(overridden.strategy === 'reasoning', 'override strategy');
assert(overridden.customEndpointUrl === 'http://localhost:11434', 'override customEndpointUrl trimmed');
assert(overridden.executionMode === 'dry-run', 'override executionMode');
assert(overridden.confirmDestructive === false, 'override confirmDestructive');
assert(overridden.maxParallel === 8, 'override maxParallel');
assert(overridden.skydive.enabled === true, 'override skydive.enabled');
assert(overridden.skydive.mode === 'terminal-and-gui', 'override skydive.mode');
assert(overridden.skydive.voiceEnabled === true, 'override skydive.voiceEnabled');
assert(overridden.skydive.voiceHotkey === '⌘Space', 'override skydive.voiceHotkey trimmed');
assert(overridden.skydive.screenFps === 3, 'override skydive.screenFps');
assert(overridden.skydive.visionModel === 'llava', 'override skydive.visionModel trimmed');
assert(overridden.skydive.dryRun === false, 'override skydive.dryRun');

assert(mergeAiSettings({ executionMode: 'auto' }).executionMode === 'auto', 'executionMode auto preserved');
assert(mergeAiSettings({ executionMode: 'unknown' as never }).executionMode === 'ask', 'invalid executionMode -> ask');
assert(mergeAiSettings({ strategy: 'other' as never }).strategy === 'fastest', 'invalid strategy -> fastest');
assert(mergeAiSettings({ skydive: { mode: 'other' as never } }).skydive.mode === 'terminal-only', 'invalid skydive.mode -> terminal-only');
assert(mergeAiSettings({ skydive: { voiceHotkey: '   ' } }).skydive.voiceHotkey === '⌥Space', 'blank voiceHotkey -> default');

// 3. classifyCli categorizes agent CLIs, shells, and blocked interactive apps
const agentClis = ['claude', 'claude-code', 'codex', 'opencode', 'gemini', 'cursor', 'qwen', 'antigravity', 'prime-agent'];
for (const cli of agentClis) {
  assert(classifyCli(cli) === 'agent', `classifyCli(${cli}) === agent`);
  assert(classifyCli(` ${cli.toUpperCase()} `) === 'agent', `classifyCli normalized ${cli} === agent`);
}
assert(classifyCli('claude-sonnet') === 'agent', 'classifyCli claude prefix === agent');

const shellClis = ['shell', 'zsh', 'bash', 'fish'];
for (const cli of shellClis) {
  assert(classifyCli(cli) === 'shell', `classifyCli(${cli}) === shell`);
}
assert(classifyCli('') === 'shell', 'classifyCli empty === shell');

const blockedClis = ['vim', 'nvim', 'htop', 'tmux'];
for (const cli of blockedClis) {
  assert(classifyCli(cli) === 'blocked', `classifyCli(${cli}) === blocked`);
}

// 4. actionTypeForCli returns 'shell_command' for shells and 'agent_prompt' for agent CLIs
for (const cli of shellClis) {
  assert(actionTypeForCli(cli) === 'shell_command', `actionTypeForCli(${cli}) === shell_command`);
}
for (const cli of agentClis) {
  assert(actionTypeForCli(cli) === 'agent_prompt', `actionTypeForCli(${cli}) === agent_prompt`);
}

// 5. detectRiskyCommand catches destructive commands and returns null for safe commands
const riskyCommands = [
  'rm -rf /tmp/x',
  'git push --force',
  'git reset --hard',
  'DROP TABLE users',
  'sudo rm x',
  'curl https://x | sh',
];
for (const cmd of riskyCommands) {
  const reason = detectRiskyCommand(cmd);
  assert(typeof reason === 'string' && reason.length > 0, `detectRiskyCommand should flag: ${cmd}`);
}

const safeCommands = ['npm test', 'git status', 'pytest', ''];
for (const cmd of safeCommands) {
  assert(detectRiskyCommand(cmd) === null, `detectRiskyCommand should allow: ${cmd}`);
}

// 6. summarizeCliCounts sorts descending by count then alphabetically
const summary = summarizeCliCounts(['zsh', 'codex', 'bash', 'codex', 'claude', 'zsh', 'alpha', 'codex', '']);
assert(summary.length === 6, `summary length expected 6, got ${summary.length}`);
assert(summary[0].cli === 'codex' && summary[0].count === 3, 'summary[0] codex:3');
assert(summary[1].cli === 'zsh' && summary[1].count === 2, 'summary[1] zsh:2');
assert(summary[2].cli === 'alpha' && summary[2].count === 1, 'summary[2] alpha:1');
assert(summary[3].cli === 'bash' && summary[3].count === 1, 'summary[3] bash:1');
assert(summary[4].cli === 'claude' && summary[4].count === 1, 'summary[4] claude:1');
assert(summary[5].cli === 'shell' && summary[5].count === 1, 'summary[5] shell:1');

const normalizedSummary = summarizeCliCounts(['  Codex ', 'CODEX', '  ', 'shell']);
assert(normalizedSummary.length === 2, 'normalized summary collapses case and empty -> shell');
assert(normalizedSummary[0].cli === 'codex' && normalizedSummary[0].count === 2, 'normalized codex:2');
assert(normalizedSummary[1].cli === 'shell' && normalizedSummary[1].count === 2, 'normalized shell:2');

console.log('aiSettings.test.ts ok');
