// ═══════════════════════════════════════════════════════════════════════════
// JARVIS CONTEXT RECONSTRUCTOR (Phase 3)
// 9-point session context reconstruction for ANY CLI or shell terminal.
// ═══════════════════════════════════════════════════════════════════════════

import type { SessionContext, JarvisWorkingMemory } from '../types';
import { sessionContextStore } from '../contextStore';

export class ContextReconstructor {
  /** Reconstructs structured memory from live terminal buffer and session context */
  static reconstruct(ctx: SessionContext): JarvisWorkingMemory {
    const lines = sessionContextStore.getScreenLines(ctx.terminalId, 50);
    const text = lines.join('\n');

    // 1. Project
    const project = ctx.cwd
      ? ctx.cwd.split('/').filter(Boolean).pop() || ctx.workspaceName || 'Workspace'
      : ctx.workspaceName || 'Workspace';

    // 2. CLI (CLI-agnostic — never hardcode Antigravity!)
    const cli =
      ctx.cliName ||
      (ctx.detectedCli && ctx.detectedCli !== 'unknown'
        ? ctx.detectedCli.charAt(0).toUpperCase() + ctx.detectedCli.slice(1)
        : 'Shell');

    // 3. Task
    const task =
      ctx.currentTaskTitle ||
      lines.find((l) => /^(?:task|goal|objective|fixing|implementing):\s*\S+/i.test(l.trim()))?.trim() ||
      `${cli} Session`;

    // 4. Recent actions (merge live context milestones + screen actions)
    const recentActions: string[] = [...ctx.recentActivity];
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^(?:✓|✔|⏺|●|•)\s*(?:Done|Created|Updated|Installed|Compiled|Built|Edited|Wrote|Ran)\b/i.test(trimmed)) {
        const cleaned = trimmed.replace(/^[✓✔⏺●•]\s*/, '').slice(0, 120);
        if (cleaned && !recentActions.includes(cleaned)) recentActions.push(cleaned);
      }
    }

    // 5. Files Changed
    const filesChanged: string[] = [];
    const fileMatches = text.matchAll(
      /(?:modified|created|editing|writing|wrote|updated|patched|file:|Edit\(|Write\(|Update\()\s*["'`]?([a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]{1,8})["'`)]?/gi,
    );
    for (const match of fileMatches) {
      const f = match[1];
      if (f && !filesChanged.includes(f)) filesChanged.push(f);
    }

    // 7. Errors
    const errors: string[] = ctx.errors.map((e) => e.message);
    for (const line of lines.slice(-20)) {
      if (/(?:error|failed|fatal|exception|traceback|SyntaxError|TypeError):\s+\S+/i.test(line)) {
        const err = line.trim().slice(0, 160);
        if (!errors.includes(err)) errors.push(err);
      }
    }

    // 8. What is happening now
    const currentState =
      ctx.state === 'running'
        ? 'Process is actively working'
        : ctx.state === 'waiting_for_input'
          ? 'Waiting for prompt or confirmation'
          : ctx.state === 'error'
            ? 'Halted with error'
            : 'Idle at prompt';

    const currentActivity = ctx.currentActivity || 'Monitoring terminal silently';

    // 9. Likely next step
    let nextExpectedAction = 'Monitoring silently — ready when needed';
    if (errors.length > 0) {
      nextExpectedAction = `Investigate error: ${errors[0].slice(0, 70)}`;
    } else if (ctx.currentActivity?.startsWith('Permission needed:') || ctx.currentActivity?.startsWith('Asking:')) {
      nextExpectedAction = ctx.currentActivity;
    } else if (ctx.state === 'waiting_for_input' || ctx.state === 'idle') {
      nextExpectedAction = 'Ready for next command or prompt';
    } else if (ctx.state === 'running') {
      nextExpectedAction = 'Monitoring active execution silently';
    }

    const timeline: JarvisWorkingMemory['timeline'] = recentActions.slice(0, 8).map((action, i) => ({
      timestamp: Date.now() - i * 15_000,
      title: action,
      type: 'action',
      status: 'done' as const,
    }));

    if (errors.length > 0) {
      timeline.unshift({
        timestamp: Date.now(),
        title: `Error: ${errors[0].slice(0, 60)}`,
        type: 'error',
        status: 'failed' as const,
      });
    }

    return {
      project,
      cli,
      session: ctx.terminalName,
      task,
      currentState,
      currentActivity,
      recentActions: recentActions.slice(0, 6),
      filesChanged: filesChanged.slice(-8),
      errors: errors.slice(0, 4),
      nextExpectedAction,
      timeline,
    };
  }

  /** Generates a human-readable session summary without hallucination */
  static formatSummary(memory: JarvisWorkingMemory): string {
    const parts: string[] = [];
    parts.push(`${memory.cli} is active in ${memory.project}.`);
    parts.push(`Current activity: ${memory.currentActivity}.`);
    if (memory.filesChanged.length > 0) {
      parts.push(`Files involved: ${memory.filesChanged.join(', ')}.`);
    }
    if (memory.errors.length > 0) {
      parts.push(`Detected error: ${memory.errors[0]}.`);
    }
    return parts.join(' ');
  }
}
