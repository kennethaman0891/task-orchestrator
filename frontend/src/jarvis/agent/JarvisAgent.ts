// ═══════════════════════════════════════════════════════════════════════════
// JARVIS PER-TERMINAL AGENT (Universal CLI Autonomous Supervisor & Voice Agent)
// Works across ALL CLIs & shells: silent continuous monitoring, smart prompt/
// permission alerting, and natural interactive voice/text task orchestration.
// ═══════════════════════════════════════════════════════════════════════════

import type {
  JarvisStatus,
  JarvisPermission,
  JarvisAgentConfig,
  SessionContext,
  JarvisWorkingMemory,
} from '../types';
import { ContextReconstructor } from './ContextReconstructor';
import { TerminalManager } from '@/terminal/TerminalManager';
import { eventBus } from '../eventBus';
import {
  detectTerminalPrompt,
  detectTaskCompletion,
  type DetectedTerminalPrompt,
  type PromptOption,
} from '../terminalPromptDetector';
import { realTaskTitle, sessionContextStore } from '../contextStore';
import { decideCallDelivery, isQuestionUtterance } from '../callDelivery';
import { apiBase } from '@/lib/api';

const AI_CLI_RE = /\b(antigravity|agy|claude|codex|opencode|prime|cursor|gemini|qwen|copilot|aider)\b/i;

function buildLocalFallbackReply(opts: {
  utterance: string;
  cliName: string;
  buffer: string;
  currentActivity: string;
  errors: string[];
  pendingPrompt: DetectedTerminalPrompt | null;
}): string {
  const { utterance, cliName, buffer, currentActivity, errors, pendingPrompt } = opts;
  const lower = utterance.toLowerCase().trim();

  if (/^(hello|hi|hey|hey jarvis|hi jarvis|yo)\b/i.test(lower)) {
    return `Hello. I'm monitoring ${cliName}. Currently: ${currentActivity}.`;
  }
  if (pendingPrompt) {
    return pendingPrompt.spokenPrompt;
  }
  if (/\b(error|fail|crash|wrong|broken|issue)\b/i.test(lower)) {
    if (errors.length > 0) {
      return `${cliName} reported an error: ${errors[0].slice(0, 140)}. Say "fix this error" if you want me to instruct it.`;
    }
    return `No active error is flagged in ${cliName}. Current state: ${currentActivity}.`;
  }
  if (isQuestionUtterance(utterance)) {
    const cleanLines = buffer
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 3)
      .slice(-4);
    const tailSummary = cleanLines.length > 0 ? cleanLines[cleanLines.length - 1].slice(0, 130) : 'screen is idle';
    return `${cliName} status is ${currentActivity}. Latest line on screen: ${tailSummary}.`;
  }
  return `Monitoring ${cliName}. Current activity: ${currentActivity}.`;
}

export class JarvisAgent {
  public terminalId: string;
  public status: JarvisStatus = 'UNASSIGNED';
  public permissions: Set<JarvisPermission> = new Set(['OBSERVE', 'READ', 'EXECUTE', 'CONTROL']);
  public workingMemory: JarvisWorkingMemory;
  public assignedAt: number = 0;
  public lastAction?: string;
  public pendingApproval?: JarvisAgentConfig['pendingApproval'];
  public isCallActive: boolean = false;
  public hasGreetedInCall: boolean = false;
  public callStartedAt?: number;
  public pendingPrompt: DetectedTerminalPrompt | null = null;
  public lastSpokenPromptId: string | null = null;
  public hasTaskInFlight: boolean = false;
  public taskStartedAt: number = 0;
  /** True only after the user typed a task or a voice turn actually ran one. */
  public userGaveTask: boolean = false;
  private candidatePromptId: string | null = null;
  private candidatePromptFirstSeenAt: number = 0;
  private timelineDedup = new Map<string, number>();

  public onPromptDetected?: (prompt: DetectedTerminalPrompt) => void;
  public onTaskFinished?: (summary: string) => void;
  public onChange?: () => void;

  constructor(terminalId: string, initialContext?: SessionContext) {
    this.terminalId = terminalId;
    if (initialContext) {
      this.workingMemory = ContextReconstructor.reconstruct(initialContext);
    } else {
      this.workingMemory = {
        project: 'Workspace',
        cli: 'Shell',
        session: terminalId,
        task: 'Unassigned',
        currentState: 'Idle',
        currentActivity: 'Standing by',
        recentActions: [],
        filesChanged: [],
        errors: [],
        nextExpectedAction: 'Assign Jarvis to start silent monitoring',
        timeline: [],
      };
    }
  }

  /** Explicitly assign Jarvis to this terminal with user-selected permissions */
  assign(
    permissions: JarvisPermission[] = ['OBSERVE', 'READ', 'EXECUTE', 'CONTROL'],
    currentContext?: SessionContext,
  ): void {
    this.permissions = new Set(permissions);
    this.status = 'OBSERVING';
    this.assignedAt = Date.now();

    if (currentContext) {
      this.workingMemory = ContextReconstructor.reconstruct(currentContext);
      if (currentContext.state === 'running') {
        this.status = 'WORKING';
      }
    }

    eventBus.emit(
      'jarvis_assigned',
      this.terminalId,
      'Jarvis Assigned',
      `Monitoring silently (${Array.from(this.permissions).join(', ')})`,
      { permissions: Array.from(this.permissions) },
    );

    this.addTimelineItem('Jarvis assigned — silent monitoring active', 'system');
    sessionContextStore.recordActivity(this.terminalId, 'Jarvis assigned (silent monitor)');
    this.onChange?.();
  }

  /** Unassign Jarvis from this terminal */
  unassign(): void {
    this.status = 'UNASSIGNED';
    this.pendingPrompt = null;
    this.hasTaskInFlight = false;
    this.userGaveTask = false;
    this.addTimelineItem('Jarvis unassigned', 'system');
    this.onChange?.();
  }

  /** Set permissions dynamically */
  setPermissions(perms: JarvisPermission[]): void {
    this.permissions = new Set(perms);
    this.addTimelineItem(`Permissions updated: ${perms.join(', ')}`, 'system');
    this.onChange?.();
  }

  /** Voice Call: Start an interactive voice call with this terminal agent */
  startCall(): void {
    if (this.status === 'UNASSIGNED') {
      const ctx = sessionContextStore.get(this.terminalId);
      this.assign(['OBSERVE', 'READ', 'EXECUTE', 'CONTROL'], ctx);
    }
    if (!this.isCallActive) {
      this.isCallActive = true;
      this.hasGreetedInCall = false;
      this.callStartedAt = Date.now();
      this.addTimelineItem('Voice call connected', 'system');
      eventBus.emit(
        'jarvis_voice_received',
        this.terminalId,
        'Voice Call Connected',
        'Live voice session established',
        { mode: 'call_active' },
      );
    }
    this.onChange?.();
  }

  /** Voice Call: End active voice call session (keeps silent background monitoring if assigned) */
  endCall(): void {
    if (!this.isCallActive) return;
    const duration = this.callStartedAt
      ? Math.max(0, Math.round((Date.now() - this.callStartedAt) / 1000))
      : 0;
    this.isCallActive = false;
    this.hasGreetedInCall = false;
    this.callStartedAt = undefined;
    this.addTimelineItem(`Voice call ended (${duration}s)`, 'system');
    if (this.status === 'WORKING' && !this.hasTaskInFlight) {
      this.status = 'OBSERVING';
    }
    this.onChange?.();
  }

  private async selectPromptOptionInternal(prompt: DetectedTerminalPrompt, opt: PromptOption): Promise<void> {
    if (opt.navigationMode === 'arrow' && typeof opt.optionIndex === 'number') {
      const currentIdx = prompt.selectedIndex ?? 0;
      const delta = opt.optionIndex - currentIdx;
      await TerminalManager.sendMenuSelection(this.terminalId, opt.value, { arrowSteps: delta });
      return;
    }
    // Single-letter binary confirmation vs numbered choice
    await TerminalManager.sendMenuSelection(this.terminalId, opt.value, { enter: true });
  }

  /**
   * Continuously observes the terminal buffer (both silently in background when assigned
   * AND during active voice calls) to detect permissions, interactive CLI questions,
   * and genuine completion of user-initiated work.
   */
  checkTerminalObservation(): {
    prompt?: DetectedTerminalPrompt;
    isNewPrompt?: boolean;
    isCompleted?: boolean;
    completedSummary?: string;
  } {
    if (this.status === 'UNASSIGNED') return {};

    const lines = sessionContextStore.getScreenLines(this.terminalId, 45);
    const ctx = sessionContextStore.get(this.terminalId);
    const cliName = ctx?.cliName || this.workingMemory.cli || 'Terminal';
    const lastOutputAt = TerminalManager.outputAt(this.terminalId);
    const now = Date.now();
    const outputAgo = lastOutputAt > 0 ? now - lastOutputAt : Number.POSITIVE_INFINITY;
    const isStreaming = outputAgo < 700;

    // 1. Detect interactive permission, choice menu, or CLI question
    const detected = detectTerminalPrompt(lines, cliName, {
      isStreaming,
      outputAgoMs: outputAgo,
    });

    if (detected) {
      // Settle debounce (450ms) so transient partial frames never trigger false speech alerts
      if (this.candidatePromptId !== detected.id) {
        this.candidatePromptId = detected.id;
        this.candidatePromptFirstSeenAt = now;
      }
      const stableMs = now - this.candidatePromptFirstSeenAt;
      if (stableMs < 450 && outputAgo < 900) {
        return {};
      }

      this.pendingPrompt = detected;
      const isNewPrompt = detected.id !== this.lastSpokenPromptId;
      if (isNewPrompt) {
        this.lastSpokenPromptId = detected.id;
        this.status = 'WAITING';
        const label =
          detected.type === 'permission'
            ? `Permission requested: ${(detected.command || detected.question).slice(0, 80)}`
            : `Question asked: ${detected.question.slice(0, 80)}`;
        this.addTimelineItem(label, 'system');
        sessionContextStore.recordActivity(this.terminalId, label, label);
        this.onPromptDetected?.(detected);
        this.onChange?.();
        return { prompt: detected, isNewPrompt: true };
      }
      return { prompt: detected, isNewPrompt: false };
    } else {
      this.candidatePromptId = null;
      if (this.pendingPrompt) {
        this.pendingPrompt = null;
        if (this.status === 'WAITING') {
          this.status = ctx?.state === 'running' ? 'WORKING' : 'OBSERVING';
        }
        this.onChange?.();
      }
    }

    // 2. Detect genuine completion of active task
    const completion = detectTaskCompletion(lines, this.hasTaskInFlight, this.taskStartedAt, lastOutputAt);
    if (completion.isCompleted) {
      this.hasTaskInFlight = false;
      this.status = 'COMPLETED';
      const summary = completion.summary || 'Task completed.';
      this.addTimelineItem(`Completed: ${summary}`, 'action');
      sessionContextStore.recordActivity(this.terminalId, `Completed: ${summary}`, `Ready · ${summary}`);
      this.onTaskFinished?.(summary);
      this.onChange?.();
      return { isCompleted: true, completedSummary: summary };
    }

    return {};
  }

  /**
   * Processes spoken or typed instructions for this terminal.
   * Understands ANY active CLI, answers pending permissions/questions naturally,
   * answers developer questions without polluting the terminal, and dispatches tasks cleanly.
   */
  async processVoiceTurn(
    speechText: string,
    opts?: { source?: 'voice' | 'typed' },
  ): Promise<{ response: string; executedCommand?: string }> {
    const text = speechText.trim();
    const source = opts?.source || 'voice';
    if (!text) {
      return { response: "I'm listening. Ask a question or give an instruction for this terminal." };
    }

    if (this.status === 'UNASSIGNED') {
      const ctx = sessionContextStore.get(this.terminalId);
      this.assign(['OBSERVE', 'READ', 'EXECUTE', 'CONTROL'], ctx);
    }

    const lower = text.toLowerCase().replace(/[.!?,]+$/g, '').trim();

    // ── 0. Priority: Answering Active Permission, Menu, or Open CLI Question ──
    if (this.pendingPrompt) {
      const prompt = this.pendingPrompt;

      // 0a. Explicit numeric / ordinal selection ("1", "option 2", "second", etc.)
      const numMatch = lower.match(
        /^(?:select\s+|choose\s+|pick\s+)?(?:option\s+)?(1|2|3|4|5|6|one|two|three|four|five|six|first|second|third|fourth)(?:\s+one|\s+option)?$/i,
      );
      if (numMatch && prompt.options.length > 0) {
        const map: Record<string, string> = {
          one: '1', first: '1', '1': '1',
          two: '2', second: '2', '2': '2',
          three: '3', third: '3', '3': '3',
          four: '4', fourth: '4', '4': '4',
          five: '5', '5': '5',
          six: '6', '6': '6',
        };
        const digit = map[numMatch[1].toLowerCase()] || '1';
        const opt = prompt.options.find((o) => o.key === digit) || prompt.options[parseInt(digit, 10) - 1];
        if (opt) {
          await this.selectPromptOptionInternal(prompt, opt);
          this.pendingPrompt = null;
          this.hasTaskInFlight = true;
          this.taskStartedAt = Date.now();
          this.status = 'WORKING';
          this.addTimelineItem(`Selected option ${digit}: ${opt.label}`, 'action');
          sessionContextStore.recordActivity(this.terminalId, `Selected: ${opt.label}`, `Running after selecting ${opt.label}`);
          this.onChange?.();
          return {
            response: `Selected ${opt.label}. Continuing.`,
            executedCommand: `selected ${digit}`,
          };
        }
      }

      // 0b. Always Allow / Trust for Session
      if (
        prompt.options.length > 0 &&
        /^(?:always|always allow|allow always|yes always|trust|don't ask again|dont ask again)$/i.test(lower)
      ) {
        const opt =
          prompt.options.find((o) => o.polarity === 'always' || /always|don't ask|trust/i.test(o.label)) ||
          prompt.options.find((o) => o.polarity === 'affirmative') ||
          prompt.options[0];
        if (opt) {
          await this.selectPromptOptionInternal(prompt, opt);
          this.pendingPrompt = null;
          this.hasTaskInFlight = true;
          this.taskStartedAt = Date.now();
          this.status = 'WORKING';
          this.addTimelineItem(`Permission granted: ${opt.label}`, 'action');
          sessionContextStore.recordActivity(this.terminalId, `Approved: ${opt.label}`, 'Continuing execution...');
          this.onChange?.();
          return {
            response: `Approved with ${opt.label}. Continuing.`,
            executedCommand: `selected ${opt.key}`,
          };
        }
      }

      // 0c. Affirmative ("yes", "yes go ahead", "allow it", "sure", "approve", "proceed")
      if (
        prompt.options.length > 0 &&
        /^(?:yes|yep|yeah|sure|ok|okay|allow|approve|proceed|confirm|go ahead|do it|accept)(?:\s+(?:please|go ahead|allow|allow it|run it|do it|proceed|that))?$/i.test(
          lower,
        )
      ) {
        const opt =
          prompt.options.find((o) => o.polarity === 'affirmative') ||
          prompt.options.find((o) => /^(?:yes|allow|approve|proceed)/i.test(o.label)) ||
          prompt.options[0];
        if (opt) {
          await this.selectPromptOptionInternal(prompt, opt);
          this.pendingPrompt = null;
          this.hasTaskInFlight = true;
          this.taskStartedAt = Date.now();
          this.status = 'WORKING';
          this.addTimelineItem(`Approved: ${opt.label}`, 'action');
          sessionContextStore.recordActivity(this.terminalId, `Approved: ${opt.label}`, 'Running approved action...');
          this.onChange?.();
          return {
            response: `Approved. Continuing now.`,
            executedCommand: `selected ${opt.key}`,
          };
        }
      }

      // 0d. Negative / Deny / Cancel (dynamically finds negative option or Escape — never hardcodes '4'!)
      if (
        prompt.options.length > 0 &&
        /^(?:no|nope|nah|cancel|deny|reject|abort|decline|don't|dont|do not)(?:\s+(?:cancel|deny|reject|run|do that|allow|it|that|please))?$/i.test(
          lower,
        )
      ) {
        const negOpt =
          prompt.options.find((o) => o.polarity === 'negative') ||
          prompt.options.find((o) => /no|cancel|deny|reject|abort|skip/i.test(o.label));
        if (negOpt) {
          await this.selectPromptOptionInternal(prompt, negOpt);
        } else {
          await TerminalManager.sendMenuSelection(this.terminalId, 'escape', { enter: false });
        }
        this.pendingPrompt = null;
        this.hasTaskInFlight = false;
        this.status = 'OBSERVING';
        this.addTimelineItem('Denied / cancelled prompt', 'action');
        sessionContextStore.recordActivity(this.terminalId, 'Cancelled prompt', 'Ready at prompt');
        this.onChange?.();
        return {
          response: `Cancelled that request.`,
          executedCommand: 'cancel',
        };
      }

      // 0e. Match by spoken option label substring (e.g., user says "PostgreSQL" or "SQLite" on a TUI picker)
      if (prompt.options.length > 0 && !isQuestionUtterance(text)) {
        const byLabel = prompt.options.find(
          (o) =>
            o.label.toLowerCase() === lower ||
            (lower.length >= 3 && o.label.toLowerCase().includes(lower)),
        );
        if (byLabel) {
          await this.selectPromptOptionInternal(prompt, byLabel);
          this.pendingPrompt = null;
          this.hasTaskInFlight = true;
          this.taskStartedAt = Date.now();
          this.status = 'WORKING';
          this.addTimelineItem(`Selected: ${byLabel.label}`, 'action');
          sessionContextStore.recordActivity(this.terminalId, `Selected: ${byLabel.label}`, 'Continuing...');
          this.onChange?.();
          return {
            response: `Selected ${byLabel.label}.`,
            executedCommand: `selected ${byLabel.key}`,
          };
        }
      }

      // 0f. Open-ended CLI question (no menu options) & user answered with a non-question statement
      if (prompt.options.length === 0 && !isQuestionUtterance(text)) {
        this.pendingPrompt = null;
        this.hasTaskInFlight = true;
        this.taskStartedAt = Date.now();
        this.status = 'WORKING';
        this.addTimelineItem(`Answered CLI: "${text.slice(0, 60)}"`, 'action');
        sessionContextStore.recordActivity(this.terminalId, `Replied: ${text.slice(0, 60)}`, 'Processing reply...');
        this.onChange?.();
        await TerminalManager.sendPrompt(this.terminalId, text);
        return {
          response: `Sent your answer to the terminal.`,
          executedCommand: text,
        };
      }
    }

    // ── 1. Direct Terminal Process Control (stop / interrupt) ──
    if (/^(?:stop|pause|halt|interrupt|kill process|ctrl\s*c)$/i.test(lower)) {
      if (!this.can('CONTROL')) {
        return { response: 'Control permission is disabled for this terminal.' };
      }
      this.hasTaskInFlight = false;
      await this.stop();
      return { response: 'Interrupted the running process.', executedCommand: 'stop' };
    }

    // ── 2. Gather Universal CLI Context & Query Backend Reasoner ──
    const ctx = sessionContextStore.get(this.terminalId);
    const cliName = ctx?.cliName || this.workingMemory.cli || 'Terminal';
    const detectedCli = ctx?.detectedCli || 'shell';
    const cwd = ctx?.cwd || '';
    const rawScreen = TerminalManager.getBufferText(this.terminalId, 80).join('\n').trim() ||
      sessionContextStore.getScreenLines(this.terminalId, 60).join('\n').trim();
    const buffer = rawScreen.length > 4000 ? rawScreen.slice(-4000) : rawScreen;
    const currentTask = realTaskTitle(ctx?.currentTaskTitle) || '';

    let modelOk = false;
    let intent = 'advice';
    let shouldExecute = false;
    let actionCommand = '';
    let spoken = '';

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 14_000);
      const reasonRes = await fetch(`${apiBase()}/api/jarvis/reason`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          terminal_id: this.terminalId,
          user_message: text,
          source,
          cli_id: detectedCli,
          cli_name: cliName,
          project: this.workingMemory.project,
          cwd,
          buffer,
          current_task: currentTask,
          working_memory: {
            current_state: this.workingMemory.currentState,
            current_activity: ctx?.currentActivity || this.workingMemory.currentActivity,
            errors: ctx?.errors?.map((e) => e.message) || this.workingMemory.errors,
            recent_actions: ctx?.recentActivity || this.workingMemory.recentActions,
            files_changed: this.workingMemory.filesChanged,
          },
          pending_prompt: this.pendingPrompt,
        }),
      }).finally(() => clearTimeout(timeoutId));

      if (reasonRes.ok) {
        const reasoning = await reasonRes.json();
        modelOk = reasoning.model_ok !== false;
        intent = reasoning.intent || 'advice';
        shouldExecute = Boolean(reasoning.should_execute);
        actionCommand = (reasoning.action_command || '').trim();
        spoken = (reasoning.spoken_response || '').trim();
      }
    } catch (e) {
      console.warn('[JarvisAgent] Backend reasoning error:', e);
    }

    if (!spoken) {
      spoken = buildLocalFallbackReply({
        utterance: text,
        cliName,
        buffer,
        currentActivity: ctx?.currentActivity || this.workingMemory.currentActivity || 'Idle',
        errors: ctx?.errors?.map((e) => e.message) || this.workingMemory.errors,
        pendingPrompt: this.pendingPrompt,
      });
    }

    const decision = decideCallDelivery({
      utterance: text,
      intent,
      shouldExecute,
      actionCommand,
      spoken,
      modelOk,
      source,
    });

    if (!decision.deliver) {
      this.addTimelineItem(`Jarvis: "${decision.speak.slice(0, 90)}"`, 'action');
      this.onChange?.();
      return { response: decision.speak };
    }

    if (!this.can('EXECUTE') && !this.can('CONTROL')) {
      return {
        response: 'Execute permission is turned off in Jarvis settings for this terminal.',
      };
    }

    const promptToSend = decision.command;
    this.userGaveTask = true;
    this.workingMemory.task = promptToSend;
    this.status = 'WORKING';
    this.hasTaskInFlight = true;
    this.taskStartedAt = Date.now();
    this.addTimelineItem(`Dispatched: "${promptToSend.slice(0, 80)}"`, 'task');
    sessionContextStore.recordActivity(
      this.terminalId,
      `Sent: ${promptToSend.slice(0, 80)}`,
      `Executing: ${promptToSend.slice(0, 80)}`,
    );
    this.onChange?.();
    await TerminalManager.sendPrompt(this.terminalId, promptToSend);
    return { response: decision.speak, executedCommand: promptToSend };
  }

  /** Assign a specific developer task or prompt directly to this agent */
  async assignTask(taskDescription: string): Promise<boolean> {
    const desc = taskDescription.trim();
    if (!desc) return false;
    if (this.status === 'UNASSIGNED') {
      const ctx = sessionContextStore.get(this.terminalId);
      this.assign(['OBSERVE', 'READ', 'EXECUTE', 'CONTROL'], ctx);
    }
    if (!this.can('EXECUTE') && !this.can('CONTROL')) {
      return false;
    }

    this.userGaveTask = true;
    this.workingMemory.task = desc;
    this.status = 'WORKING';
    this.hasTaskInFlight = true;
    this.taskStartedAt = Date.now();
    this.addTimelineItem(`Assigned task: ${desc.slice(0, 80)}`, 'task');
    sessionContextStore.recordActivity(
      this.terminalId,
      `Task: ${desc.slice(0, 80)}`,
      `Executing: ${desc.slice(0, 80)}`,
    );
    this.onChange?.();

    try {
      await TerminalManager.sendPrompt(this.terminalId, desc);
      return true;
    } catch {
      return this.executeCommand(desc);
    }
  }

  can(permission: JarvisPermission): boolean {
    return this.permissions.has(permission);
  }

  /** Sync working memory with live context silently */
  syncContext(ctx: SessionContext): void {
    if (this.status === 'UNASSIGNED') return;

    if (this.pendingPrompt) {
      this.status = 'WAITING';
    } else if (ctx.state === 'error' && this.status !== 'ERROR') {
      this.status = 'ERROR';
    } else if (ctx.state === 'running') {
      if (this.status === 'OBSERVING' || this.status === 'WAITING' || this.status === 'COMPLETED') {
        this.status = 'WORKING';
      }
    } else if (ctx.state === 'waiting_for_input' || ctx.state === 'idle') {
      if (this.status === 'WORKING' && !this.hasTaskInFlight) {
        this.status = 'OBSERVING';
      }
    }

    const prevTask = this.workingMemory?.task;
    const prevTimeline = this.workingMemory?.timeline || [];
    const reconstructed = ContextReconstructor.reconstruct(ctx);

    // Preserve live timeline entries recorded by Jarvis
    const mergedTimeline = [...prevTimeline];
    for (const item of reconstructed.timeline) {
      if (!mergedTimeline.some((m) => m.title === item.title)) {
        mergedTimeline.push(item);
      }
    }
    mergedTimeline.sort((a, b) => b.timestamp - a.timestamp);
    reconstructed.timeline = mergedTimeline.slice(0, 25);

    this.workingMemory = reconstructed;
    if (this.userGaveTask && prevTask && prevTask !== 'Unassigned') {
      this.workingMemory.task = prevTask;
    }
  }

  /** Send prompt/input cleanly to real PTY */
  async sendInput(input: string): Promise<boolean> {
    if (!this.can('EXECUTE') && !this.can('CONTROL')) {
      console.warn(`[Jarvis ${this.terminalId}] Blocked sendInput: Missing EXECUTE or CONTROL permission`);
      return false;
    }

    const clean = input.replace(/[\r\n]+$/, '');
    await TerminalManager.sendPrompt(this.terminalId, clean);
    this.lastAction = `Sent input: ${clean.slice(0, 30)}`;
    this.addTimelineItem(`Sent to terminal: ${clean.slice(0, 70)}`, 'action');
    sessionContextStore.recordActivity(this.terminalId, `Sent: ${clean.slice(0, 70)}`);
    eventBus.emit('jarvis_action_taken', this.terminalId, 'PTY Input Sent', clean);
    this.onChange?.();
    return true;
  }

  /** Execute a full command followed by Enter in real PTY */
  async executeCommand(cmd: string): Promise<boolean> {
    if (!this.can('EXECUTE') && !this.can('CONTROL')) {
      this.requestApproval('execute_command', cmd, `Execute shell command: ${cmd}`);
      return false;
    }

    this.status = 'WORKING';
    this.hasTaskInFlight = true;
    this.taskStartedAt = Date.now();
    try {
      await TerminalManager.sendPrompt(this.terminalId, cmd);
    } catch {
      try {
        await TerminalManager.write(this.terminalId, `${cmd}\r`);
      } catch {
        return false;
      }
    }
    this.lastAction = `Executed: ${cmd}`;
    this.addTimelineItem(`Ran command: ${cmd}`, 'action');
    sessionContextStore.recordActivity(this.terminalId, `Ran: ${cmd}`, `Executing: ${cmd}`);
    eventBus.emit('command_started', this.terminalId, `Command started: ${cmd}`, cmd);
    this.onChange?.();
    return true;
  }

  /** Request explicit user approval for a high-impact action */
  requestApproval(action: string, command: string | undefined, description: string): void {
    this.status = 'NEEDS_APPROVAL';
    this.pendingApproval = {
      id: `appr-${Date.now()}`,
      action,
      command,
      description,
      timestamp: Date.now(),
    };
    this.addTimelineItem(`Requested approval: ${description}`, 'approval');
    eventBus.emit('waiting_for_input', this.terminalId, 'Approval Required', description);
    this.onChange?.();
  }

  /** Approve pending action */
  async approvePending(): Promise<void> {
    if (!this.pendingApproval) return;
    const { command } = this.pendingApproval;
    this.pendingApproval = undefined;
    this.status = 'WORKING';
    if (command) {
      await TerminalManager.sendPrompt(this.terminalId, command);
      this.addTimelineItem(`Approved & executed: ${command}`, 'action');
      sessionContextStore.recordActivity(this.terminalId, `Approved: ${command}`);
    }
    this.onChange?.();
  }

  /** Reject pending action */
  rejectPending(): void {
    this.pendingApproval = undefined;
    this.status = 'OBSERVING';
    this.addTimelineItem('Action rejected by user', 'approval');
    this.onChange?.();
  }

  /** Interrupt/stop the active process safely */
  async stop(): Promise<void> {
    if (!this.can('CONTROL')) {
      console.warn(`[Jarvis ${this.terminalId}] Blocked stop: Missing CONTROL permission`);
      return;
    }
    await TerminalManager.write(this.terminalId, '\x03');
    this.hasTaskInFlight = false;
    this.status = 'STOPPED';
    this.addTimelineItem('Interrupted process (Ctrl+C)', 'action');
    sessionContextStore.recordActivity(this.terminalId, 'Interrupted process (Ctrl+C)', 'Stopped');
    this.onChange?.();
  }

  /** Task Continuity: Continue active task across ANY AI CLI or shell */
  async continueTask(): Promise<boolean> {
    const ctx = sessionContextStore.get(this.terminalId);
    const cliLabel = `${ctx?.detectedCli || ''} ${ctx?.cliName || ''} ${this.workingMemory.cli || ''}`;
    this.status = 'WORKING';
    this.hasTaskInFlight = true;
    this.taskStartedAt = Date.now();
    this.addTimelineItem('Continuing current task...', 'continuity');

    let res: boolean;
    if (AI_CLI_RE.test(cliLabel)) {
      res = await this.sendInput('continue');
    } else {
      res = await this.sendInput('');
    }
    this.onChange?.();
    return res;
  }

  /** Task Continuity: Run project tests (auto-detects AI CLI vs shell & project stack) */
  async runTests(cwd?: string): Promise<boolean> {
    const ctx = sessionContextStore.get(this.terminalId);
    const cliLabel = `${ctx?.detectedCli || ''} ${ctx?.cliName || ''} ${this.workingMemory.cli || ''}`;
    this.status = 'WORKING';
    this.hasTaskInFlight = true;
    this.taskStartedAt = Date.now();
    this.addTimelineItem('Starting test suite...', 'continuity');

    if (AI_CLI_RE.test(cliLabel)) {
      return this.sendInput('Run the project test suite and report any failures.');
    }

    const dir = (cwd || ctx?.cwd || '').toLowerCase();
    const cmd = dir.includes('tauri') ? 'cargo test' : dir.includes('backend') ? 'pytest' : 'npm test';
    return this.executeCommand(cmd);
  }

  /** Task Continuity: Investigate recent errors across ANY AI CLI or shell */
  async investigateError(): Promise<string> {
    const ctx = sessionContextStore.get(this.terminalId);
    const cliLabel = `${ctx?.detectedCli || ''} ${ctx?.cliName || ''} ${this.workingMemory.cli || ''}`;
    const error = ctx?.errors[0]?.message || this.workingMemory.errors[0] || 'recent error on screen';
    const explanation = `Investigating error: "${error.slice(0, 100)}"`;
    this.status = 'WORKING';
    this.hasTaskInFlight = true;
    this.taskStartedAt = Date.now();
    this.addTimelineItem(`Investigating error: ${error.slice(0, 50)}`, 'continuity');

    if (AI_CLI_RE.test(cliLabel)) {
      await this.sendInput(`Investigate and fix this error: ${error.slice(0, 140)}`);
    }
    this.onChange?.();
    return explanation;
  }

  private addTimelineItem(title: string, type: string): void {
    const now = Date.now();
    const lastTs = this.timelineDedup.get(title) || 0;
    if (now - lastTs < 2000) return;
    this.timelineDedup.set(title, now);

    this.workingMemory.timeline.unshift({
      timestamp: now,
      title,
      type,
      status: 'done',
    });
    if (this.workingMemory.timeline.length > 25) {
      this.workingMemory.timeline.pop();
    }
  }

  getConfig(): JarvisAgentConfig {
    return {
      terminalId: this.terminalId,
      assignedAt: this.assignedAt,
      status: this.status,
      permissions: Array.from(this.permissions),
      workingMemory: this.workingMemory,
      lastAction: this.lastAction,
      pendingApproval: this.pendingApproval,
    };
  }
}
