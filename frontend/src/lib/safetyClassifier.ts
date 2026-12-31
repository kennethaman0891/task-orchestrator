/**
 * Skydive / Freefall Safety Classifier.
 *
 * Ported from backend/remote/safety.py with 4-tier RiskLevel classification:
 * - SAFE: read-only / inspection / test commands — execute immediately.
 * - MUTATE: non-destructive state changes — execute in background/drive modes.
 * - DANGEROUS: confirmable destructive / arbitrary-code / out-of-allowlist actions — require approval.
 * - BLOCKED: refused outright (never executed, never confirmed).
 */

export type RiskLevel = 'SAFE' | 'MUTATE' | 'DANGEROUS' | 'BLOCKED';

export interface SafetyClassification {
  risk: RiskLevel;
  reason: string | null;
}

const RISK_ORDER: Record<RiskLevel, number> = {
  SAFE: 0,
  MUTATE: 1,
  DANGEROUS: 2,
  BLOCKED: 3,
};

// Shell control operators & command substitutions that chain/compose commands.
// Splitting ensures a benign prefix (`echo ok && rm -rf ~`) cannot smuggle a destructive tail.
const SPLIT_RE = /\|\||&&|;|\||`|\$\(|\n|&/;

// Piping anything into a shell is an RCE pattern — refuse outright.
const PIPE_TO_SHELL_RE = /\|\s*(?:sudo\s+)?(?:ba|z|k|tc|c|da)?sh\b/i;

// Wrappers that execute arbitrary code from a string argument.
const CODE_EXEC_RE =
  /\b(?:python[0-9.]*|node|deno|bun|ruby|perl|php|osascript)\b[^\n]*\s-(?:c|e|r|eval)\b|\b(?:ba|z|k|c|tc|da)?sh\b[^\n]*\s-c\b|\beval\b/i;

// Print-only commands whose arguments are data, never executed (when not chained).
const PRINT_ONLY_TOKENS = new Set([
  'echo',
  'printf',
  'cat',
  'head',
  'tail',
  'grep',
  'rg',
  'ls',
  'pwd',
  'which',
  'env',
  'printenv',
  'tree',
  'file',
]);

interface RiskRule {
  pattern: RegExp;
  reason: string;
}

const BLOCKED_RULES: readonly RiskRule[] = [
  {
    pattern: /\brm\s+(?:-[a-z]*[rf][a-z]*\s+)*-[a-z]*(?:r[a-z]*f|f[a-z]*r)\b|\brm\s+-[a-z]*r\b[^\n]*\s+-[a-z]*f\b|\brm\s+-[a-z]*f\b[^\n]*\s+-[a-z]*r\b/i,
    reason: 'Recursive force delete (rm -rf) is blocked',
  },
  {
    pattern: /\brm\s+-[a-z]*r\b|\brm\s+-[a-z]*f\b/i,
    reason: 'Recursive or forced rm is blocked',
  },
  {
    pattern: /\bgit\s+push\b[^\n]*(?:--force(?:-with-lease)?|\s-f\b)/i,
    reason: 'Force push overwrites remote history',
  },
  {
    pattern: /\bsudo\b/i,
    reason: 'Elevated privileges (sudo) are blocked',
  },
  {
    pattern: /\bchmod\s+(?:-[a-z]*\s+)*777\b/i,
    reason: 'Overly permissive chmod 777 is blocked',
  },
  {
    pattern: /\b(?:chmod|chown)\s+-[a-z]*r\b/i,
    reason: 'Recursive permission/ownership change is blocked',
  },
  {
    pattern: /\b(?:mkfs(?:\.[a-z0-9]+)?|fdisk|pvcreate|vgremove)\b/i,
    reason: 'Low-level disk/partition operation is blocked',
  },
  {
    pattern: /\bdd\s+if=/i,
    reason: 'Raw disk copy (dd if=) is blocked',
  },
  {
    pattern: /\bdiskutil\s+erase\w*\b/i,
    reason: 'Disk erase (diskutil erase) is blocked',
  },
  {
    pattern: /\b(?:shutdown|reboot|poweroff)\b/i,
    reason: 'System power control command is blocked',
  },
  {
    pattern: />\s*\/dev\/(?:sd|nvme|disk)/i,
    reason: 'Direct write to block device is blocked',
  },
  {
    pattern: /\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z|k|tc|c|da)?sh\b/i,
    reason: 'Piping remote download directly into a shell is blocked',
  },
];

const DANGEROUS_RULES: readonly RiskRule[] = [
  {
    pattern: /\bgit\s+reset\s+--hard\b/i,
    reason: 'git reset --hard discards uncommitted changes',
  },
  {
    pattern: /\bgit\s+clean\b[^\n]*-[a-z]*f|\bgit\s+clean\b/i,
    reason: 'git clean deletes untracked files',
  },
  {
    pattern: /\b(?:kill\s+-9|killall|pkill)\b/i,
    reason: 'Force-terminates running processes',
  },
  {
    pattern: /\bkill\s+/i,
    reason: 'Terminates a running process',
  },
  {
    pattern: /\b(?:drop\s+table|drop\s+database|truncate\s+table|truncate\s+)/i,
    reason: 'Destructive database or file truncation command',
  },
  {
    pattern: /\b(?:rm|rmdir|mv)\s+/i,
    reason: 'Deletes or moves files',
  },
];

const MUTATE_PREFIXES = [
  'git add',
  'git commit',
  'git checkout',
  'git switch',
  'git merge',
  'git rebase',
  'git pull',
  'git push',
  'git stash',
  'npm install',
  'npm i ',
  'npm ci',
  'pnpm add',
  'pnpm install',
  'yarn add',
  'yarn install',
  'pip install',
  'uv add',
  'uv pip install',
  'mkdir ',
  'touch ',
  'cp ',
  'chmod ',
  'chown ',
];

function tokenizeFirst(segment: string): string {
  const trimmed = segment.trim();
  if (!trimmed) return '';
  // Strip leading env assignments like FOO=bar cmd
  const parts = trimmed.split(/\s+/);
  for (const part of parts) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(part)) continue;
    return part.replace(/^['"]|['"]$/g, '').toLowerCase();
  }
  return parts[0].toLowerCase();
}

function classifySegment(seg: string): SafetyClassification {
  const cmd = (seg || '').trim();
  if (!cmd) return { risk: 'SAFE', reason: null };

  // Strip trailing closing paren from $(...) subshell fragments for clean matching
  const cleaned = cmd.replace(/\)+$/, '').trim();
  if (!cleaned) return { risk: 'SAFE', reason: null };

  const lowered = cleaned.toLowerCase();
  const first = tokenizeFirst(cleaned);
  const hasCodeExec = CODE_EXEC_RE.test(cleaned);

  // Print-only commands never execute their arguments (when not chaining or invoking code exec).
  if (!hasCodeExec && PRINT_ONLY_TOKENS.has(first)) {
    return { risk: 'SAFE', reason: null };
  }

  for (const rule of BLOCKED_RULES) {
    if (rule.pattern.test(cleaned)) {
      return { risk: 'BLOCKED', reason: rule.reason };
    }
  }

  if (hasCodeExec) {
    return { risk: 'DANGEROUS', reason: 'Executes arbitrary inline code' };
  }

  for (const rule of DANGEROUS_RULES) {
    if (rule.pattern.test(cleaned)) {
      return { risk: 'DANGEROUS', reason: rule.reason };
    }
  }

  if (first === 'kill' || first === 'pkill' || first === 'killall' || first === 'rm' || first === 'rmdir' || first === 'mv') {
    return { risk: 'DANGEROUS', reason: `Potentially destructive command (${first})` };
  }

  for (const prefix of MUTATE_PREFIXES) {
    if (lowered.startsWith(prefix)) {
      return { risk: 'MUTATE', reason: null };
    }
  }

  return { risk: 'SAFE', reason: null };
}

/**
 * Classify a shell command string using chain-splitting safety rules.
 * The most severe segment across `&&`, `||`, `;`, `|`, backticks, `$(...)`, `\n`, and `&` wins.
 */
export function classifyCommand(command: string): SafetyClassification {
  const cmd = (command || '').trim();
  if (!cmd) return { risk: 'SAFE', reason: null };

  // Piping anything into a shell is an RCE pattern — refuse outright before splitting.
  if (PIPE_TO_SHELL_RE.test(cmd)) {
    return { risk: 'BLOCKED', reason: 'Piping output directly into a shell is blocked' };
  }

  if (SPLIT_RE.test(cmd)) {
    let worst: SafetyClassification = { risk: 'SAFE', reason: null };
    for (const seg of cmd.split(SPLIT_RE)) {
      const result = classifySegment(seg);
      if (RISK_ORDER[result.risk] > RISK_ORDER[worst.risk]) {
        worst = result;
      }
    }
    // A chained command hiding a code-exec wrapper is at least DANGEROUS.
    if (RISK_ORDER[worst.risk] < RISK_ORDER.DANGEROUS && CODE_EXEC_RE.test(cmd)) {
      return { risk: 'DANGEROUS', reason: 'Chained command invokes inline code execution' };
    }
    return worst;
  }

  return classifySegment(cmd);
}

// ── GUI action classification ────────────────────────────────────────────────

const BLOCKED_GUI_APP_RE =
  /\b(?:keychain(?:\s+access)?|1password|bitwarden|lastpass|dashlane|keepass\w*|passwords)\b/i;

const BLOCKED_GUI_TARGET_RE =
  /\b(?:axsecuretextfield|password|passcode|pin\s*code|secret\s*key|api\s*key|credential|master\s*key|recovery\s*key|private\s*key|seed\s*phrase)\b/i;

const SYSTEM_SETTINGS_APP_RE = /\b(?:system\s+settings|system\s+preferences)\b/i;
const SECURITY_PRIVACY_TARGET_RE =
  /\b(?:security|privacy|filevault|firewall|touch\s*id|accessibility|screen\s+recording|full\s+disk\s+access|profiles|passwords)\b/i;

const DANGEROUS_GUI_TARGET_RE =
  /\b(?:delete|empty\s+trash|purchase|buy\s+now|checkout|submit\s+payment|pay\s+now|send(?:\s+(?:email|message|money|payment|wire))?|erase|format\s+disk|remove\s+account|sign\s+out|transfer\s+funds)\b/i;

/**
 * Classify a macOS / desktop GUI action by target application, accessibility target label, and allowlist.
 */
export function classifyGuiAction(
  appName: string,
  targetLabel: string,
  allowlist: string[],
): SafetyClassification {
  const app = (appName || '').trim();
  const target = (targetLabel || '').trim();

  // Hard blocks: secure text fields, credential managers, password fields, System Settings Security/Privacy
  if (BLOCKED_GUI_TARGET_RE.test(target) || /axsecuretextfield/i.test(app)) {
    return { risk: 'BLOCKED', reason: 'Interaction with password or secure text fields is blocked' };
  }

  if (BLOCKED_GUI_APP_RE.test(app) || BLOCKED_GUI_APP_RE.test(target)) {
    return { risk: 'BLOCKED', reason: `Credential manager (${app || target}) is blocked` };
  }

  if (
    (SYSTEM_SETTINGS_APP_RE.test(app) && SECURITY_PRIVACY_TARGET_RE.test(target)) ||
    (/\b(?:security\s*&\s*privacy|privacy\s*&\s*security)\b/i.test(target))
  ) {
    return { risk: 'BLOCKED', reason: 'System Settings Security & Privacy controls are blocked' };
  }

  // Confirmable dangerous actions: destructive/irreversible UI buttons
  if (DANGEROUS_GUI_TARGET_RE.test(target)) {
    return { risk: 'DANGEROUS', reason: `Irreversible GUI action (${target}) requires approval` };
  }

  // Confirmable dangerous: app outside allowlist
  const normalizedAllowlist = new Set(
    (allowlist || []).map((a) => a.trim().toLowerCase()).filter(Boolean),
  );
  if (app && !normalizedAllowlist.has(app.toLowerCase())) {
    return { risk: 'DANGEROUS', reason: `App "${app}" is outside the Skydive allowlist` };
  }

  return { risk: 'MUTATE', reason: null };
}
