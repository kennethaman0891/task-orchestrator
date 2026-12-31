// ═══════════════════════════════════════════════════════════════════════════
// Qwen Prime — Multi-CLI Workspace Chat Orchestrator Studio
// Select a workspace, chat a goal, and orchestrate across every open terminal
// regardless of which CLI is running (Claude Code, OpenCode, Codex, Gemini,
// Cursor, Qwen, Antigravity, Prime, bash/zsh, etc.).
// ═══════════════════════════════════════════════════════════════════════════

import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  type KeyboardEvent,
} from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import type { UnifiedTerminal } from '@/types';
import type { Workspace } from '@/lib/workspace';
import { CliLogo } from '@/lib/cliLogos';
import { TerminalManager } from '@/terminal/TerminalManager';
import {
  badgeBase,
  buttonBase,
  buttonSize,
  buttonVariant,
  inputBase,
  isLightTheme,
  scrollbarStyle,
  selectBase,
} from '@/lib/theme';
import {
  classifyCli,
  detectRiskyCommand,
  loadAiSettings,
  resolveCliName,
  subscribeAiSettings,
  summarizeCliCounts,
  type AiOrchestratorSettings,
} from '@/lib/aiSettings';
import {
  dispatchQwenPlan,
  fetchQwenProfile,
  listQwenPlans,
  orchestrateQwenTask,
  type LocalRuntime,
  type PlannedSubtask,
  type PrimeOrchestrationPlan,
  type QwenSystemProfileResponse,
} from '@/lib/qwenApi';
import { terminalsForWorkspace, type QwenWorkspaceTerminal } from './qwenWorkspaceTerminals';
import { dispatchBlockReason, qwenBadgeLabel, qwenBadgeState } from './qwenBadgeState';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  History,
  Loader2,
  PanelLeft,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';

interface Props {
  projectPath?: string;
  workspaces: Workspace[];
  terminals: Record<string, UnifiedTerminal>;
  activeId?: string;
  sidecarConnected?: boolean;
  onToast: (msg: string, error?: boolean) => void;
  onOpenSettings?: () => void;
}

type RosterFilter = 'all' | 'idle' | 'busy' | 'agents' | 'shells';

type EnrichedTerminal = QwenWorkspaceTerminal & {
  resolvedCli: string;
  category: 'agent' | 'shell' | 'blocked';
  shortTty: string;
};

interface UserMessage {
  id: string;
  role: 'user';
  text: string;
  workspaceName: string;
  paneCount: number;
  cliSummary: string;
  createdAt: number;
}

interface PlanMessage {
  id: string;
  role: 'plan';
  planId: string;
  userGoal: string;
  selectedModel: string;
  thinkingProcess: string;
  subtasks: PlannedSubtask[];
  status: PrimeOrchestrationPlan['status'];
  allowedTtys: string[] | null;
  createdAt: number;
  isHistorical?: boolean;
}

interface ResultMessage {
  id: string;
  role: 'result';
  planId: string;
  dryRun: boolean;
  sentCount: number;
  failedCount: number;
  errors: Array<{ id: string; title: string; target: string; error: string }>;
  createdAt: number;
}

interface ErrorMessage {
  id: string;
  role: 'error';
  text: string;
  createdAt: number;
}

type ChatMessage = UserMessage | PlanMessage | ResultMessage | ErrorMessage;

const STARTER_PROMPTS = [
  { label: 'Audit tests', text: 'Audit git status and run tests across the open panes' },
  { label: 'Refactor API', text: 'Refactor the API handlers and verify endpoints' },
  { label: 'Check build', text: 'Check dependencies and run the project build' },
  { label: 'Split work', text: 'Split the next tasks evenly across these open terminals' },
];

const SLASH_COMMANDS = [
  { cmd: '/test', label: 'Run tests', prompt: 'Audit git status and run the test suite across the relevant panes' },
  { cmd: '/review', label: 'Code review', prompt: 'Review recent changes for bugs, edge cases, and style issues' },
  { cmd: '/refactor', label: 'Refactor', prompt: 'Refactor the target module cleanly and verify tests still pass' },
  { cmd: '/build', label: 'Check build', prompt: 'Check dependencies, run typecheck, and execute the build' },
  { cmd: '/split', label: 'Split work', prompt: 'Split the remaining work across all selected terminals in parallel' },
];

const ROSTER_FILTERS: Array<{ key: RosterFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'idle', label: 'Idle' },
  { key: 'busy', label: 'Busy' },
  { key: 'agents', label: 'Agents' },
  { key: 'shells', label: 'Shells' },
];

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function shortTtyBadge(tty: string, sessionId: string): string {
  const raw = (tty || sessionId || '').trim();
  if (!raw) return 'tty';
  const stripped = raw.replace(/^\/dev\/tty/, '').replace(/^\/dev\//, '');
  if (stripped.startsWith('s') && stripped.length <= 6) return stripped;
  const ttysMatch = stripped.match(/ttys?(\d+)/i);
  if (ttysMatch) return `s${ttysMatch[1]}`;
  return stripped.length > 10 ? stripped.slice(-8) : stripped;
}

function formatCliMix(clis: string[]): string {
  const counts = summarizeCliCounts(clis);
  if (counts.length === 0) return '';
  return counts.map((item) => `${item.count} ${item.cli}`).join(' · ');
}

function formatRelativeTime(tsSec: number): string {
  if (!tsSec || !Number.isFinite(tsSec)) return '';
  const nowSec = tsSec > 1e12 ? Date.now() : Date.now() / 1000;
  const diffSec = Math.max(0, Math.floor((tsSec > 1e12 ? nowSec - tsSec : nowSec - tsSec) / (tsSec > 1e12 ? 1000 : 1)));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function pickLiveRuntimeAndModel(
  liveRuntimes: LocalRuntime[],
  settings: AiOrchestratorSettings,
  profile: QwenSystemProfileResponse | null,
): { runtime: LocalRuntime; model: string } | null {
  if (liveRuntimes.length === 0) return null;

  // 1. Respect explicit user preference from Settings -> AI & Skydive
  if (settings.defaultRuntime && settings.defaultModel) {
    const match = liveRuntimes.find(
      (rt) => rt.runtime === settings.defaultRuntime && rt.models.includes(settings.defaultModel),
    );
    if (match) return { runtime: match, model: settings.defaultModel };
  }
  if (settings.defaultRuntime) {
    const rt = liveRuntimes.find((item) => item.runtime === settings.defaultRuntime && item.models.length > 0);
    if (rt) return { runtime: rt, model: rt.models[0] };
  }
  if (settings.defaultModel) {
    const rt = liveRuntimes.find((item) => item.models.includes(settings.defaultModel));
    if (rt) return { runtime: rt, model: settings.defaultModel };
  }

  // 2. Sidecar saved preference
  const pref = profile?.prefs;
  if (pref?.runtime && pref?.model) {
    const match = liveRuntimes.find(
      (rt) => rt.runtime === pref.runtime && rt.models.includes(pref.model),
    );
    if (match) return { runtime: match, model: pref.model };
  }

  // 3. Strategy recommendation on Ollama
  const ollama = liveRuntimes.find((rt) => rt.runtime === 'ollama' && rt.models.length > 0);
  if (ollama && profile?.recommendations) {
    const rec = settings.strategy === 'reasoning'
      ? profile.recommendations.reasoning
      : profile.recommendations.fastest;
    if (rec && ollama.models.includes(rec)) {
      return { runtime: ollama, model: rec };
    }
  }

  // 4. First live runtime with at least one model
  const firstWithModel = liveRuntimes.find((rt) => rt.models.length > 0);
  if (firstWithModel) return { runtime: firstWithModel, model: firstWithModel.models[0] };
  return null;
}

function subtaskStatusTone(status: PlannedSubtask['status']): 'pending' | 'sent' | 'failed' {
  if (status === 'sent' || status === 'done') return 'sent';
  if (status === 'failed') return 'failed';
  return 'pending';
}

function isAgentAction(actionType: string, cli: string): boolean {
  const act = (actionType || '').toLowerCase();
  if (act.includes('prompt')) return true;
  if (act.includes('shell') || act.includes('command')) return false;
  return classifyCli(cli) !== 'shell';
}

export function QwenPrimeStudio({
  workspaces,
  terminals,
  activeId,
  sidecarConnected = false,
  onToast,
  onOpenSettings,
}: Props) {
  const { theme: t } = useTheme();
  const colorScheme = isLightTheme(t) ? 'light' : 'dark';

  // ── Shared AI & Skydive settings (synced with SettingsView) ──
  const [aiSettings, setAiSettings] = useState<AiOrchestratorSettings>(() => loadAiSettings());
  useEffect(() => subscribeAiSettings(setAiSettings), []);

  // ── Local runtime probe state ──
  const [profile, setProfile] = useState<QwenSystemProfileResponse | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const probeGen = useRef(0);

  // ── Layout & History Rail state ──
  const [historyOpen, setHistoryOpen] = useState(true);
  const [recentPlans, setRecentPlans] = useState<PrimeOrchestrationPlan[]>([]);
  const [plansLoading, setPlansLoading] = useState(false);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [activePlanId, setActivePlanId] = useState<string | null>(null);

  // ── Workspace & Roster state ──
  const [selectedWsId, setSelectedWsId] = useState<string>(activeId || (workspaces[0]?.id ?? ''));
  const [selectedTtys, setSelectedTtys] = useState<Set<string>>(new Set());
  const [rosterOpen, setRosterOpen] = useState(false);
  const [rosterQuery, setRosterQuery] = useState('');
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>('all');
  const rosterRef = useRef<HTMLDivElement | null>(null);

  // ── Chat Thread & Composer state ──
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [prompt, setPrompt] = useState('');
  const [isOrchestrating, setIsOrchestrating] = useState(false);
  const [dispatchingMsgId, setDispatchingMsgId] = useState<string | null>(null);
  const [expandedThinking, setExpandedThinking] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [composerFocused, setComposerFocused] = useState(false);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef(false);
  const activeDispatchTtysRef = useRef<string[]>([]);

  // Active workspace & enriched terminal roster
  const activeWs = useMemo(() => {
    return workspaces.find((w) => w.id === selectedWsId) || workspaces[0];
  }, [workspaces, selectedWsId]);

  const workspaceTerminals = useMemo<EnrichedTerminal[]>(() => {
    const raw = terminalsForWorkspace(activeWs, terminals);
    return raw.map((term) => {
      const resolvedCli = resolveCliName(term.cli, term.label);
      return {
        ...term,
        resolvedCli,
        category: classifyCli(resolvedCli),
        shortTty: shortTtyBadge(term.tty, term.sessionId),
      };
    });
  }, [activeWs, terminals]);

  const workspacePaneKey = useMemo(() => {
    if (!activeWs) return '';
    const ids = (activeWs.panes || []).map((pane) => pane.tty || '').join(',');
    return `${activeWs.id}|${ids}`;
  }, [activeWs]);

  const activeWsRef = useRef(activeWs);
  activeWsRef.current = activeWs;
  useEffect(() => {
    const ids = (activeWsRef.current?.panes || [])
      .map((pane) => pane.tty)
      .filter((tty): tty is string => Boolean(tty));
    setSelectedTtys(new Set(ids));
    setRosterQuery('');
    setRosterFilter('all');
  }, [workspacePaneKey]);

  // Close roster popover on outside click / Escape
  useEffect(() => {
    if (!rosterOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rosterRef.current && !rosterRef.current.contains(e.target as Node)) {
        setRosterOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setRosterOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [rosterOpen]);

  // Auto-scroll chat thread on new messages / planning state
  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isOrchestrating]);

  // ── Runtime discovery ──
  const liveRuntimes = useMemo((): LocalRuntime[] => {
    const rows = (profile?.runtimes || []).filter((row) => !row.error);
    if (rows.length > 0 || !profile?.ollama.available) return rows;
    const installed = profile.local_models?.length ? profile.local_models : profile.qwen_models;
    return [
      {
        runtime: 'ollama',
        base_url: profile.ollama.url,
        models: installed.map((m) => m.model_name),
        latency_ms: 0,
        error: null,
      },
    ];
  }, [profile]);

  const activePick = useMemo(
    () => pickLiveRuntimeAndModel(liveRuntimes, aiSettings, profile),
    [liveRuntimes, aiSettings, profile],
  );

  const loadProfile = useCallback(async () => {
    const generation = ++probeGen.current;
    setProfileLoading(true);
    try {
      const data = await fetchQwenProfile();
      if (generation !== probeGen.current) return;
      setProfile(data);
      setProfileError(null);
    } catch (err) {
      if (generation !== probeGen.current) return;
      const msg = err instanceof Error ? err.message : 'Profile request failed';
      setProfileError(msg);
    } finally {
      if (generation === probeGen.current) setProfileLoading(false);
    }
  }, []);

  const loadRecentPlans = useCallback(async () => {
    setPlansLoading(true);
    try {
      const data = await listQwenPlans();
      setRecentPlans(Array.isArray(data.plans) ? data.plans : []);
      setPlansError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'History unavailable';
      setPlansError(msg);
    } finally {
      setPlansLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
    void loadRecentPlans();
  }, [loadProfile, loadRecentPlans]);

  const sawConnected = useRef(false);
  useEffect(() => {
    if (!sawConnected.current) {
      sawConnected.current = true;
      return;
    }
    if (sidecarConnected && profileRef.current == null) {
      void loadProfile();
      void loadRecentPlans();
    }
  }, [sidecarConnected, loadProfile, loadRecentPlans]);

  // ── Header status pill (checks ALL live runtimes, not just Ollama) ──
  const hasAnyLiveRuntimeWithModel = Boolean(activePick);
  const baseBadgeState = qwenBadgeState({
    loading: profileLoading,
    profile,
    error: profileError,
  });
  const effectiveBadgeState = hasAnyLiveRuntimeWithModel ? 'online' : baseBadgeState;
  const effectiveBadgeLabel = hasAnyLiveRuntimeWithModel && activePick
    ? `${activePick.runtime} · ${activePick.model.split(':')[0]}`
    : qwenBadgeLabel(effectiveBadgeState);
  const effectiveBadgeTitle = hasAnyLiveRuntimeWithModel && activePick
    ? `${activePick.runtime} online (${activePick.runtime}: ${activePick.model}). Click to re-check runtimes.`
    : profileError || profile?.ollama.error || 'Click to re-check local model runtimes';

  // ── Roster counts & filtering ──
  const selectedTerminals = useMemo(
    () => workspaceTerminals.filter((term) => selectedTtys.has(term.sessionId)),
    [workspaceTerminals, selectedTtys],
  );
  const selectedCount = selectedTerminals.length;

  const rosterCounts = useMemo(
    () => summarizeCliCounts(workspaceTerminals.map((term) => term.resolvedCli)),
    [workspaceTerminals],
  );
  const rosterPillText = useMemo(() => {
    const total = workspaceTerminals.length;
    if (total === 0) return '0 panes';
    const parts = [`${total} pane${total === 1 ? '' : 's'}`];
    for (const item of rosterCounts.slice(0, 3)) {
      parts.push(`${item.count} ${item.cli}`);
    }
    if (rosterCounts.length > 3) {
      parts.push(`+${rosterCounts.length - 3}`);
    }
    return parts.join(' · ');
  }, [workspaceTerminals.length, rosterCounts]);

  const filteredRosterTerminals = useMemo(() => {
    const query = rosterQuery.trim().toLowerCase();
    return workspaceTerminals.filter((term) => {
      if (rosterFilter === 'idle' && term.busy) return false;
      if (rosterFilter === 'busy' && !term.busy) return false;
      if (rosterFilter === 'agents' && term.category !== 'agent') return false;
      if (rosterFilter === 'shells' && term.category !== 'shell') return false;
      if (!query) return true;
      return `${term.label} ${term.resolvedCli} ${term.cli} ${term.tty} ${term.shortTty} ${term.sessionId}`
        .toLowerCase()
        .includes(query);
    });
  }, [workspaceTerminals, rosterQuery, rosterFilter]);

  const toggleTerminalSelection = (sessionId: string) => {
    setSelectedTtys((prev) => {
      const next = new Set(prev);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  };

  // ── Slash command suggestions ──
  const slashMatches = useMemo(() => {
    if (slashDismissed || !prompt.startsWith('/')) return [];
    const firstToken = prompt.split(/\s/)[0].toLowerCase();
    if (prompt.includes(' ')) return [];
    return SLASH_COMMANDS.filter((item) => item.cmd.startsWith(firstToken));
  }, [prompt, slashDismissed]);

  const showSlashMenu = slashMatches.length > 0;

  useEffect(() => {
    if (slashIndex >= slashMatches.length) setSlashIndex(0);
  }, [slashMatches.length, slashIndex]);

  // ── Copy helper ──
  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
  };

  // ── Thread actions ──
  const handleNewChat = () => {
    setMessages([]);
    setActivePlanId(null);
    setPrompt('');
    setExpandedThinking(new Set());
    textareaRef.current?.focus();
  };

  const handleLoadHistoryPlan = (plan: PrimeOrchestrationPlan) => {
    setActivePlanId(plan.plan_id);
    const userMsg: UserMessage = {
      id: makeId('user'),
      role: 'user',
      text: plan.user_goal,
      workspaceName: plan.subtasks[0]?.target_workspace || activeWs?.name || 'Workspace',
      paneCount: plan.subtasks.length,
      cliSummary: formatCliMix(plan.subtasks.map((s) => resolveCliName(s.cli, s.target_label))),
      createdAt: plan.created_at || Date.now() / 1000,
    };
    const planMsg: PlanMessage = {
      id: makeId('plan'),
      role: 'plan',
      planId: plan.plan_id,
      userGoal: plan.user_goal,
      selectedModel: plan.selected_model || '',
      thinkingProcess: plan.thinking_process || '',
      subtasks: (plan.subtasks || []).map((s) => ({ ...s })),
      status: plan.status,
      allowedTtys: plan.allowed_ttys ?? null,
      createdAt: plan.created_at || Date.now() / 1000,
      isHistorical: true,
    };
    setMessages([userMsg, planMsg]);
  };

  const updateSubtask = (
    msgId: string,
    subtaskId: string,
    patch: Partial<PlannedSubtask>,
  ) => {
    setMessages((prev) =>
      prev.map((msg) => {
        if (msg.id !== msgId || msg.role !== 'plan') return msg;
        return {
          ...msg,
          subtasks: msg.subtasks.map((sub) =>
            sub.id === subtaskId ? { ...sub, ...patch } : sub,
          ),
        };
      }),
    );
  };

  const removeSubtask = (msgId: string, subtaskId: string) => {
    setMessages((prev) =>
      prev.map((msg) => {
        if (msg.id !== msgId || msg.role !== 'plan') return msg;
        return {
          ...msg,
          subtasks: msg.subtasks.filter((sub) => sub.id !== subtaskId),
        };
      }),
    );
  };

  const toggleThinking = (msgId: string) => {
    setExpandedThinking((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  };

  // ── Dispatch / Run Step / Stop ──
  const handleStopDispatch = useCallback(async () => {
    abortRef.current = true;
    const targets = Array.from(new Set(activeDispatchTtysRef.current));
    for (const tty of targets) {
      if (TerminalManager.has(tty)) {
        try {
          await TerminalManager.write(tty, '\u0003');
        } catch {
          // Best-effort interrupt
        }
      }
    }
    onToast(targets.length > 0 ? `Sent Ctrl+C to ${targets.length} active pane${targets.length === 1 ? '' : 's'}` : 'Stopped dispatch');
  }, [onToast]);

  const dispatchPlanMessage = useCallback(
    async (planMsg: PlanMessage, onlySubtaskIds?: string[]) => {
      const targets = onlySubtaskIds
        ? planMsg.subtasks.filter((s) => onlySubtaskIds.includes(s.id))
        : planMsg.subtasks;

      if (targets.length === 0) {
        onToast('No steps to run', true);
        return;
      }

      const isDryRun = aiSettings.executionMode === 'dry-run';

      // Destructive command guard
      if (!isDryRun && aiSettings.confirmDestructive) {
        const risky = targets
          .map((sub) => ({ sub, reason: detectRiskyCommand(sub.command) }))
          .filter((item): item is { sub: PlannedSubtask; reason: string } => Boolean(item.reason));
        if (risky.length > 0) {
          const detail = risky
            .map((item) => `• ${item.sub.title || item.sub.target_label}: ${item.reason}`)
            .join('\n');
          const confirmed = window.confirm(
            `Confirm potentially destructive command${risky.length === 1 ? '' : 's'}:\n\n${detail}\n\nProceed with sending to terminal?`,
          );
          if (!confirmed) return;
        }
      }

      if (isDryRun) {
        const resultMsg: ResultMessage = {
          id: makeId('result'),
          role: 'result',
          planId: planMsg.planId,
          dryRun: true,
          sentCount: targets.length,
          failedCount: 0,
          errors: [],
          createdAt: Date.now() / 1000,
        };
        setMessages((prev) => [...prev, resultMsg]);
        onToast(`Dry run simulated ${targets.length} step${targets.length === 1 ? '' : 's'} — nothing typed`);
        return;
      }

      abortRef.current = false;
      activeDispatchTtysRef.current = [];
      setDispatchingMsgId(planMsg.id);

      const results: Array<{ id: string; status: 'sent' | 'failed'; error?: string }> = [];
      const errorRows: ResultMessage['errors'] = [];
      const targetIdSet = new Set(targets.map((s) => s.id));
      const updatedMap = new Map<string, PlannedSubtask>();

      try {
        for (const originalSub of targets) {
          if (abortRef.current) {
            const sub: PlannedSubtask = { ...originalSub, status: 'failed', error: 'Stopped by user' };
            updatedMap.set(sub.id, sub);
            results.push({ id: sub.id, status: 'failed', error: sub.error });
            errorRows.push({
              id: sub.id,
              title: sub.title,
              target: sub.target_label || sub.target_tty,
              error: 'Stopped by user',
            });
            continue;
          }

          const tty = originalSub.target_tty;
          const term = workspaceTerminals.find(
            (item) => item.sessionId === tty || item.tty === tty,
          );
          const targetId = term?.sessionId || tty;
          const resolvedCli = originalSub.cli || term?.resolvedCli || '';
          const isOpen = Boolean(
            term && (TerminalManager.has(term.sessionId) || TerminalManager.has(term.tty)),
          );
          const block = dispatchBlockReason(
            resolvedCli,
            Boolean(term?.busy),
            isOpen,
          );

          if (!tty || !term || block) {
            const errText = !tty ? 'No target pane selected' : !term ? 'Pane is outside this workspace' : block;
            const sub: PlannedSubtask = { ...originalSub, status: 'failed', error: errText };
            updatedMap.set(sub.id, sub);
            results.push({ id: sub.id, status: 'failed', error: errText });
            errorRows.push({
              id: sub.id,
              title: sub.title,
              target: sub.target_label || tty || 'unknown',
              error: errText,
            });
            continue;
          }

          activeDispatchTtysRef.current.push(targetId);
          try {
            const isAgentCli = classifyCli(resolvedCli) === 'agent';
            if (isAgentCli) {
              // Agent TUIs (OpenCode, Claude Code, Codex, Gemini, etc.) need a short gap
              // before Enter so their input buffer reliably submits the prompt.
              await TerminalManager.sendPrompt(targetId, originalSub.command);
            } else {
              await TerminalManager.sendCommand(targetId, originalSub.command);
            }
            const sub: PlannedSubtask = {
              ...originalSub,
              target_tty: targetId,
              status: 'sent',
              error: undefined,
            };
            updatedMap.set(sub.id, sub);
            results.push({ id: sub.id, status: 'sent' });
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Send failed';
            const sub: PlannedSubtask = { ...originalSub, status: 'failed', error: message };
            updatedMap.set(sub.id, sub);
            results.push({ id: sub.id, status: 'failed', error: message });
            errorRows.push({
              id: sub.id,
              title: sub.title,
              target: sub.target_label || tty,
              error: message,
            });
          }
        }

        const sentCount = results.filter((r) => r.status === 'sent').length;
        const failedCount = results.length - sentCount;

        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== planMsg.id || msg.role !== 'plan') return msg;
            const nextSubtasks = msg.subtasks.map((sub) =>
              targetIdSet.has(sub.id) ? (updatedMap.get(sub.id) || sub) : sub,
            );
            const totalSent = nextSubtasks.filter((s) => subtaskStatusTone(s.status) === 'sent').length;
            const nextStatus: PrimeOrchestrationPlan['status'] =
              totalSent === 0 ? 'failed' : totalSent === nextSubtasks.length ? 'sent' : 'partial';
            return { ...msg, subtasks: nextSubtasks, status: nextStatus };
          }),
        );

        const resultMsg: ResultMessage = {
          id: makeId('result'),
          role: 'result',
          planId: planMsg.planId,
          dryRun: false,
          sentCount,
          failedCount,
          errors: errorRows,
          createdAt: Date.now() / 1000,
        };
        setMessages((prev) => [...prev, resultMsg]);

        try {
          await dispatchQwenPlan({
            planId: planMsg.planId,
            subtaskIds: onlySubtaskIds,
            results,
          });
          void loadRecentPlans();
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to record dispatch';
          if (sentCount > 0) {
            onToast(`Sent ${sentCount}, but outcome was not saved: ${msg}`, true);
          } else {
            onToast(`Dispatch record failed: ${msg}`, true);
          }
          return;
        }

        if (failedCount === 0) {
          onToast(`Sent ${sentCount} step${sentCount === 1 ? '' : 's'} to workspace panes`);
        } else if (sentCount > 0) {
          onToast(`Sent ${sentCount}, ${failedCount} failed`, true);
        } else {
          onToast('Nothing was sent to the panes', true);
        }
      } finally {
        setDispatchingMsgId(null);
        activeDispatchTtysRef.current = [];
      }
    },
    [aiSettings.executionMode, aiSettings.confirmDestructive, workspaceTerminals, onToast, loadRecentPlans],
  );

  // ── Send Goal / Orchestrate ──
  const handleSend = useCallback(
    async (overridePrompt?: string) => {
      const trimmed = (overridePrompt ?? prompt).trim();
      if (!trimmed || isOrchestrating) return;

      if (selectedTerminals.length === 0) {
        onToast('Select at least one pane from the roster pill in the header', true);
        setRosterOpen(true);
        return;
      }

      if (!activePick) {
        onToast('No local model runtime is online. Check AI & Skydive Settings.', true);
        return;
      }

      const cliSummary = formatCliMix(selectedTerminals.map((term) => term.resolvedCli));
      const userMsg: UserMessage = {
        id: makeId('user'),
        role: 'user',
        text: trimmed,
        workspaceName: activeWs?.name || 'Workspace',
        paneCount: selectedTerminals.length,
        cliSummary,
        createdAt: Date.now() / 1000,
      };
      setMessages((prev) => [...prev, userMsg]);
      if (overridePrompt === undefined) setPrompt('');
      setSlashDismissed(false);
      setIsOrchestrating(true);

      try {
        const result = await orchestrateQwenTask({
          prompt: trimmed,
          workspaceId: activeWs?.id,
          workspaceName: activeWs?.name,
          projectPath: activeWs?.projectPath,
          targetTtys: selectedTerminals.map((term) => term.sessionId),
          targets: selectedTerminals.map((term) => ({
            sessionId: term.sessionId,
            label: term.label,
            cli: term.resolvedCli,
          })),
          model: activePick.model,
          runtime: activePick.runtime.runtime,
          runtimeUrl: activePick.runtime.base_url,
          strategy: aiSettings.strategy,
        });

        if (result.ok && result.plan) {
          const plan = result.plan;
          const planMsg: PlanMessage = {
            id: makeId('plan'),
            role: 'plan',
            planId: plan.plan_id,
            userGoal: plan.user_goal,
            selectedModel: plan.selected_model || activePick.model,
            thinkingProcess: plan.thinking_process || '',
            subtasks: (plan.subtasks || []).map((s) => ({ ...s })),
            status: plan.status,
            allowedTtys: plan.allowed_ttys ?? null,
            createdAt: plan.created_at || Date.now() / 1000,
          };
          setActivePlanId(plan.plan_id);
          setMessages((prev) => [...prev, planMsg]);
          if (plan.status === 'failed' && plan.thinking_process) {
            setExpandedThinking((prev) => new Set(prev).add(planMsg.id));
          }
          void loadRecentPlans();

          const count = planMsg.subtasks.length;
          if (count === 0) {
            onToast('Model returned no runnable steps for these panes', true);
          } else if (aiSettings.executionMode === 'auto') {
            void dispatchPlanMessage(planMsg);
          } else {
            onToast(`Plan ready (${count} step${count === 1 ? '' : 's'})`);
          }
        } else {
          setMessages((prev) => [
            ...prev,
            {
              id: makeId('err'),
              role: 'error',
              text: 'The orchestrator did not return a valid plan.',
              createdAt: Date.now() / 1000,
            },
          ]);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Orchestration failed';
        setMessages((prev) => [
          ...prev,
          {
            id: makeId('err'),
            role: 'error',
            text: message,
            createdAt: Date.now() / 1000,
          },
        ]);
        onToast(`Orchestration error: ${message}`, true);
      } finally {
        setIsOrchestrating(false);
      }
    },
    [
      prompt,
      isOrchestrating,
      selectedTerminals,
      activePick,
      activeWs,
      aiSettings.strategy,
      aiSettings.executionMode,
      onToast,
      loadRecentPlans,
      dispatchPlanMessage,
    ],
  );

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (showSlashMenu) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashIndex((i) => (i + 1) % slashMatches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashDismissed(true);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        const chosen = slashMatches[slashIndex];
        if (chosen) {
          setPrompt(chosen.prompt);
          setSlashDismissed(true);
        }
        return;
      }
    }

    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleSend();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const workspaceName = activeWs?.name || 'Workspace';
  const isAnyDispatching = dispatchingMsgId !== null;
  const routingLine = activePick
    ? `Routing to ${selectedCount} pane${selectedCount === 1 ? '' : 's'} in ${workspaceName} · ${activePick.model}`
    : `${selectedCount} pane${selectedCount === 1 ? '' : 's'} in ${workspaceName} · No local model online`;

  return (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: t.colors.bg.primary,
        color: t.colors.text.primary,
        fontFamily: t.fontFamily.sans,
      }}
    >
      {/* ── Clean Header Bar ── */}
      <header
        style={{
          flexShrink: 0,
          height: 48,
          padding: '0 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          background: t.colors.bg.secondary,
          borderBottom: `1px solid ${t.colors.border.primary}`,
          position: 'relative',
          zIndex: 20,
        }}
      >
        {/* Left: sidebar toggle + title + workspace selector */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            title={historyOpen ? 'Hide run history' : 'Show run history'}
            aria-label={historyOpen ? 'Hide run history' : 'Show run history'}
            style={{
              ...buttonBase(t),
              ...buttonVariant(t, 'ghost'),
              width: 28,
              height: 28,
              padding: 0,
              flexShrink: 0,
              color: historyOpen ? t.colors.text.primary : t.colors.text.muted,
            }}
          >
            <PanelLeft size={15} />
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <Sparkles size={14} style={{ color: t.colors.accent.primary }} />
            <span style={{ fontSize: 13, fontWeight: 600, letterSpacing: '-0.2px' }}>
              Qwen Prime
            </span>
          </div>

          <select
            aria-label="Workspace"
            value={activeWs?.id || ''}
            onChange={(e) => setSelectedWsId(e.target.value)}
            style={{
              ...selectBase(t),
              colorScheme,
              height: 28,
              fontSize: 12,
              minWidth: 140,
              maxWidth: 210,
              backgroundColor: t.colors.bg.primary,
            }}
          >
            {workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name}
              </option>
            ))}
          </select>
        </div>

        {/* Center-Right: Interactive Terminal Roster Pill */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <div ref={rosterRef} style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => setRosterOpen((v) => !v)}
              aria-expanded={rosterOpen}
              aria-label="Toggle workspace terminal roster"
              style={{
                ...buttonBase(t),
                height: 28,
                padding: '0 10px',
                gap: 6,
                fontSize: 11,
                fontWeight: 500,
                background: rosterOpen ? t.colors.accent.light : t.colors.bg.primary,
                border: `1px solid ${rosterOpen ? t.colors.accent.primary : t.colors.border.primary}`,
                color: rosterOpen ? t.colors.accent.primary : t.colors.text.secondary,
                maxWidth: 320,
              }}
            >
              <Terminal size={12} style={{ flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {rosterPillText}
              </span>
              <span
                style={{
                  ...badgeBase(t),
                  fontSize: 10,
                  padding: '1px 5px',
                  background: selectedCount > 0 ? t.colors.accent.light : t.colors.bg.tertiary,
                  color: selectedCount > 0 ? t.colors.accent.primary : t.colors.text.muted,
                }}
              >
                {selectedCount}
              </span>
              <ChevronDown size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
            </button>

            {rosterOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 34,
                  right: 0,
                  width: 340,
                  maxHeight: 420,
                  display: 'flex',
                  flexDirection: 'column',
                  background: t.colors.bg.elevated,
                  border: `1px solid ${t.colors.border.primary}`,
                  borderRadius: t.borderRadius.lg,
                  boxShadow: t.shadow.lg,
                  zIndex: 50,
                  overflow: 'hidden',
                }}
              >
                <div style={{ padding: 10, borderBottom: `1px solid ${t.colors.border.subtle}` }}>
                  <div style={{ position: 'relative' }}>
                    <Search
                      size={12}
                      style={{
                        position: 'absolute',
                        left: 8,
                        top: 8,
                        color: t.colors.text.muted,
                        pointerEvents: 'none',
                      }}
                    />
                    <input
                      value={rosterQuery}
                      onChange={(e) => setRosterQuery(e.target.value)}
                      placeholder="Search by name, CLI, or TTY..."
                      aria-label="Filter panes"
                      style={{
                        ...inputBase(t),
                        height: 28,
                        fontSize: 11,
                        paddingLeft: 26,
                        background: t.colors.bg.primary,
                      }}
                    />
                  </div>

                  {/* Filter chips */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 8 }}>
                    {ROSTER_FILTERS.map((chip) => {
                      const active = rosterFilter === chip.key;
                      return (
                        <button
                          key={chip.key}
                          type="button"
                          onClick={() => setRosterFilter(chip.key)}
                          style={{
                            ...buttonBase(t),
                            height: 22,
                            padding: '0 8px',
                            fontSize: 11,
                            fontWeight: active ? 600 : 500,
                            borderRadius: t.borderRadius.full,
                            background: active ? t.colors.accent.light : t.colors.bg.primary,
                            border: `1px solid ${active ? t.colors.accent.primary : t.colors.border.subtle}`,
                            color: active ? t.colors.accent.primary : t.colors.text.secondary,
                          }}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginTop: 8,
                      fontSize: 11,
                      color: t.colors.text.muted,
                    }}
                  >
                    <span>
                      {selectedCount} of {workspaceTerminals.length} selected
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => setSelectedTtys(new Set(workspaceTerminals.map((term) => term.sessionId)))}
                        disabled={workspaceTerminals.length === 0}
                        style={{
                          ...buttonBase(t),
                          ...buttonVariant(t, 'ghost'),
                          height: 22,
                          padding: '0 6px',
                          fontSize: 11,
                        }}
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedTtys(new Set())}
                        disabled={selectedCount === 0}
                        style={{
                          ...buttonBase(t),
                          ...buttonVariant(t, 'ghost'),
                          height: 22,
                          padding: '0 6px',
                          fontSize: 11,
                        }}
                      >
                        Deselect all
                      </button>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    maxHeight: 280,
                    padding: 6,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    ...scrollbarStyle(t),
                  }}
                >
                  {filteredRosterTerminals.length === 0 ? (
                    <div
                      style={{
                        padding: '14px 10px',
                        textAlign: 'center',
                        fontSize: 11,
                        color: t.colors.text.muted,
                      }}
                    >
                      {workspaceTerminals.length === 0
                        ? `No open terminals in ${workspaceName}.`
                        : 'No panes match this filter.'}
                    </div>
                  ) : (
                    filteredRosterTerminals.map((term) => {
                      const checked = selectedTtys.has(term.sessionId);
                      return (
                        <button
                          key={term.sessionId}
                          type="button"
                          onClick={() => toggleTerminalSelection(term.sessionId)}
                          style={{
                            ...buttonBase(t),
                            width: '100%',
                            justifyContent: 'flex-start',
                            padding: '6px 8px',
                            height: 'auto',
                            gap: 8,
                            borderRadius: t.borderRadius.md,
                            background: checked ? t.colors.accent.light : 'transparent',
                            border: `1px solid ${checked ? t.colors.border.focus : 'transparent'}`,
                            color: t.colors.text.primary,
                            textAlign: 'left',
                          }}
                        >
                          <span
                            style={{
                              width: 14,
                              height: 14,
                              borderRadius: 4,
                              border: `1px solid ${checked ? t.colors.accent.primary : t.colors.border.primary}`,
                              background: checked ? t.colors.accent.primary : t.colors.bg.primary,
                              color: t.colors.text.inverse,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            {checked && <Check size={10} strokeWidth={3} />}
                          </span>

                          <CliLogo cli={term.resolvedCli} size={14} />

                          <span
                            style={{
                              flex: 1,
                              minWidth: 0,
                              fontSize: 12,
                              fontWeight: 500,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {term.label}
                          </span>

                          <span
                            style={{
                              ...badgeBase(t),
                              fontFamily: t.fontFamily.mono,
                              fontSize: 10,
                              padding: '1px 5px',
                              background: t.colors.bg.tertiary,
                              color: t.colors.text.muted,
                              flexShrink: 0,
                            }}
                          >
                            {term.shortTty}
                          </span>

                          <span
                            title={term.busy ? 'Busy' : 'Idle'}
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: t.borderRadius.full,
                              flexShrink: 0,
                              background: term.busy ? t.colors.warning.primary : t.colors.success.primary,
                            }}
                          />
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right: compact mode badge + runtime status pill + settings gear */}
          {aiSettings.executionMode !== 'ask' && (
            <span
              style={{
                ...badgeBase(t),
                fontSize: 10,
                fontWeight: 600,
                padding: '3px 7px',
                background: aiSettings.executionMode === 'dry-run' ? t.colors.warning.light : t.colors.accent.light,
                color: aiSettings.executionMode === 'dry-run' ? t.colors.warning.primary : t.colors.accent.primary,
                border: `1px solid ${aiSettings.executionMode === 'dry-run' ? t.colors.warning.primary : t.colors.accent.primary}`,
                flexShrink: 0,
              }}
            >
              {aiSettings.executionMode === 'dry-run' ? 'Dry Run' : 'Auto'}
            </span>
          )}

          <button
            type="button"
            onClick={() => void loadProfile()}
            disabled={profileLoading}
            title={effectiveBadgeTitle}
            aria-label={`${effectiveBadgeLabel}. ${effectiveBadgeTitle}`}
            style={{
              ...buttonBase(t),
              height: 28,
              padding: '0 9px',
              gap: 6,
              fontSize: 11,
              fontWeight: 500,
              background: t.colors.bg.primary,
              border: `1px solid ${t.colors.border.primary}`,
              color: t.colors.text.secondary,
              maxWidth: 200,
              flexShrink: 0,
            }}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: t.borderRadius.full,
                flexShrink: 0,
                background:
                  effectiveBadgeState === 'online'
                    ? t.colors.success.primary
                    : effectiveBadgeState === 'checking'
                      ? t.colors.text.muted
                      : effectiveBadgeState === 'unreachable'
                        ? t.colors.warning.primary
                        : t.colors.danger.primary,
              }}
            />
            {profileLoading && <Loader2 size={11} style={{ animation: 'spin 1s linear infinite', flexShrink: 0 }} />}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {effectiveBadgeLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSettings?.()}
            title="AI & Skydive Settings"
            aria-label="AI & Skydive Settings"
            style={{
              ...buttonBase(t),
              ...buttonVariant(t, 'ghost'),
              width: 28,
              height: 28,
              padding: 0,
              flexShrink: 0,
              color: t.colors.text.secondary,
            }}
          >
            <Settings size={15} />
          </button>
        </div>
      </header>

      {/* ── Body: Collapsible History Rail + Main Chat Area ── */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
        {historyOpen && (
          <aside
            style={{
              width: 248,
              flexShrink: 0,
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
              borderRight: `1px solid ${t.colors.border.primary}`,
              background: t.colors.bg.secondary,
              padding: 10,
              gap: 8,
            }}
          >
            <button
              type="button"
              onClick={handleNewChat}
              style={{
                ...buttonBase(t),
                ...buttonSize(t, 'sm'),
                ...buttonVariant(t, 'primary'),
                width: '100%',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <Plus size={13} />
              New Chat
            </button>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '2px 4px',
                fontSize: 11,
                fontWeight: 600,
                color: t.colors.text.muted,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <History size={12} />
                Run History
              </span>
              <button
                type="button"
                onClick={() => void loadRecentPlans()}
                disabled={plansLoading}
                title="Refresh run history"
                aria-label="Refresh run history"
                style={{
                  ...buttonBase(t),
                  ...buttonVariant(t, 'ghost'),
                  width: 22,
                  height: 22,
                  padding: 0,
                  color: t.colors.text.muted,
                }}
              >
                <RefreshCw
                  size={11}
                  style={plansLoading ? { animation: 'spin 1s linear infinite' } : undefined}
                />
              </button>
            </div>

            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                ...scrollbarStyle(t),
              }}
            >
              {plansError && recentPlans.length === 0 ? (
                <div
                  style={{
                    padding: '10px 8px',
                    fontSize: 11,
                    color: t.colors.text.muted,
                    lineHeight: 1.4,
                  }}
                >
                  History unavailable offline.
                </div>
              ) : recentPlans.length === 0 ? (
                <div
                  style={{
                    padding: '10px 8px',
                    fontSize: 11,
                    color: t.colors.text.muted,
                    fontStyle: 'italic',
                  }}
                >
                  No runs yet.
                </div>
              ) : (
                recentPlans.map((plan) => {
                  const isActive = activePlanId === plan.plan_id;
                  const dotColor =
                    plan.status === 'sent' || plan.status === 'completed'
                      ? t.colors.success.primary
                      : plan.status === 'partial'
                        ? t.colors.warning.primary
                        : plan.status === 'failed'
                          ? t.colors.danger.primary
                          : t.colors.accent.primary;
                  const wsMeta = plan.subtasks?.[0]?.target_workspace || '';
                  return (
                    <button
                      key={plan.plan_id}
                      type="button"
                      onClick={() => handleLoadHistoryPlan(plan)}
                      style={{
                        ...buttonBase(t),
                        width: '100%',
                        height: 'auto',
                        padding: '8px 8px',
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        gap: 4,
                        textAlign: 'left',
                        borderRadius: t.borderRadius.md,
                        background: isActive ? t.colors.bg.active : 'transparent',
                        border: `1px solid ${isActive ? t.colors.border.primary : 'transparent'}`,
                        color: t.colors.text.primary,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
                        <span
                          title={plan.status}
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: t.borderRadius.full,
                            background: dotColor,
                            flexShrink: 0,
                          }}
                        />
                        <span
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontSize: 12,
                            fontWeight: 500,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {plan.user_goal || 'Untitled run'}
                        </span>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          width: '100%',
                          paddingLeft: 13,
                          fontSize: 10,
                          color: t.colors.text.muted,
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {[wsMeta, plan.selected_model?.split(':')[0]].filter(Boolean).join(' · ') || 'plan'}
                        </span>
                        <span style={{ flexShrink: 0 }}>{formatRelativeTime(plan.created_at)}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        )}

        {/* Main Chat Column */}
        <main
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            background: t.colors.bg.primary,
          }}
        >
          {/* Scrollable Thread */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              padding: '24px 20px 16px',
              ...scrollbarStyle(t),
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: 880,
                margin: '0 auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 16,
              }}
            >
              {messages.length === 0 ? (
                /* ── Empty State ── */
                <div
                  style={{
                    minHeight: 360,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    gap: 14,
                    padding: '24px 12px',
                  }}
                >
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: t.borderRadius.xl,
                      background: t.colors.accent.light,
                      color: t.colors.accent.primary,
                      border: `1px solid ${t.colors.border.primary}`,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Sparkles size={20} />
                  </div>

                  <div style={{ maxWidth: 520 }}>
                    <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600, letterSpacing: '-0.3px' }}>
                      Orchestrate any workspace terminal
                    </h2>
                    <p
                      style={{
                        margin: '8px 0 0',
                        fontSize: 13,
                        lineHeight: 1.55,
                        color: t.colors.text.secondary,
                      }}
                    >
                      Describe your goal once. Qwen Prime automatically routes prompts and shell commands across every open CLI in <strong>{workspaceName}</strong> — Claude Code, OpenCode, Codex, Gemini, Cursor, Qwen, Antigravity, and shells.
                    </p>
                  </div>

                  {!profileLoading && !hasAnyLiveRuntimeWithModel && (
                    <div
                      style={{
                        maxWidth: 520,
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '10px 14px',
                        borderRadius: t.borderRadius.lg,
                        background: t.colors.warning.light,
                        border: `1px solid ${t.colors.warning.primary}`,
                        color: t.colors.text.primary,
                        fontSize: 12,
                        textAlign: 'left',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <AlertTriangle size={15} style={{ color: t.colors.warning.primary, flexShrink: 0 }} />
                        <span>
                          No local model runtime is online right now. Start Ollama / LM Studio or configure an endpoint.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenSettings?.()}
                        style={{
                          ...buttonBase(t),
                          ...buttonSize(t, 'sm'),
                          ...buttonVariant(t, 'secondary'),
                          flexShrink: 0,
                        }}
                      >
                        AI & Skydive Settings
                      </button>
                    </div>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'center',
                      gap: 8,
                      marginTop: 4,
                    }}
                  >
                    {STARTER_PROMPTS.map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          setPrompt(chip.text);
                          textareaRef.current?.focus();
                        }}
                        style={{
                          ...buttonBase(t),
                          height: 32,
                          padding: '0 12px',
                          fontSize: 12,
                          fontWeight: 500,
                          borderRadius: t.borderRadius.full,
                          background: t.colors.bg.secondary,
                          border: `1px solid ${t.colors.border.primary}`,
                          color: t.colors.text.primary,
                        }}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  if (msg.role === 'user') {
                    return (
                      <div
                        key={msg.id}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'flex-end',
                          gap: 5,
                        }}
                      >
                        <div
                          style={{
                            maxWidth: '82%',
                            padding: '10px 14px',
                            borderRadius: `${t.borderRadius.lg} ${t.borderRadius.lg} 4px ${t.borderRadius.lg}`,
                            background: t.colors.accent.primary,
                            color: t.colors.text.inverse,
                            fontSize: 13,
                            lineHeight: 1.5,
                            whiteSpace: 'pre-wrap',
                          }}
                        >
                          {msg.text}
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: 10,
                            color: t.colors.text.muted,
                          }}
                        >
                          <span>{msg.workspaceName}</span>
                          <span>·</span>
                          <span>{msg.paneCount} pane{msg.paneCount === 1 ? '' : 's'}</span>
                          {msg.cliSummary && (
                            <>
                              <span>·</span>
                              <span>{msg.cliSummary}</span>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  }

                  if (msg.role === 'error') {
                    return (
                      <div
                        key={msg.id}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 8,
                          padding: '10px 14px',
                          borderRadius: t.borderRadius.lg,
                          background: t.colors.danger.light,
                          border: `1px solid ${t.colors.danger.primary}`,
                          color: t.colors.text.primary,
                          fontSize: 12,
                        }}
                      >
                        <AlertTriangle size={14} style={{ color: t.colors.danger.primary, flexShrink: 0, marginTop: 1 }} />
                        <span>{msg.text}</span>
                      </div>
                    );
                  }

                  if (msg.role === 'result') {
                    const failedIds = msg.errors.map((e) => e.id);
                    const sourcePlanMsg = messages.find(
                      (m): m is PlanMessage => m.role === 'plan' && m.planId === msg.planId,
                    );
                    return (
                      <div
                        key={msg.id}
                        style={{
                          alignSelf: 'flex-start',
                          maxWidth: '90%',
                          padding: '10px 14px',
                          borderRadius: t.borderRadius.lg,
                          background: msg.dryRun
                            ? t.colors.warning.light
                            : msg.failedCount > 0
                              ? t.colors.danger.light
                              : t.colors.success.light,
                          border: `1px solid ${
                            msg.dryRun
                              ? t.colors.warning.primary
                              : msg.failedCount > 0
                                ? t.colors.danger.primary
                                : t.colors.success.primary
                          }`,
                          fontSize: 12,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div style={{ fontWeight: 600 }}>
                          {msg.dryRun
                            ? `Dry run simulated ${msg.sentCount} step${msg.sentCount === 1 ? '' : 's'} · nothing typed into terminals`
                            : `${msg.sentCount} sent · ${msg.failedCount} failed`}
                        </div>

                        {msg.errors.length > 0 && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {msg.errors.map((err) => (
                              <div key={err.id} style={{ fontSize: 11, color: t.colors.text.secondary }}>
                                <strong>{err.title || err.target}:</strong> {err.error}
                              </div>
                            ))}
                          </div>
                        )}

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => void handleSend('Verify the build and report any errors')}
                            style={{
                              ...buttonBase(t),
                              height: 24,
                              padding: '0 9px',
                              fontSize: 11,
                              borderRadius: t.borderRadius.full,
                              background: t.colors.bg.primary,
                              border: `1px solid ${t.colors.border.primary}`,
                              color: t.colors.text.primary,
                            }}
                          >
                            Verify build
                          </button>
                          {failedIds.length > 0 && sourcePlanMsg && (
                            <button
                              type="button"
                              onClick={() => void dispatchPlanMessage(sourcePlanMsg, failedIds)}
                              disabled={isAnyDispatching}
                              style={{
                                ...buttonBase(t),
                                height: 24,
                                padding: '0 9px',
                                fontSize: 11,
                                borderRadius: t.borderRadius.full,
                                background: t.colors.bg.primary,
                                border: `1px solid ${t.colors.border.primary}`,
                                color: t.colors.text.primary,
                              }}
                            >
                              <RotateCcw size={11} />
                              Retry failed
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  }

                  // ── Plan / Action Card ──
                  const thinkingOpen = expandedThinking.has(msg.id);
                  const sentCount = msg.subtasks.filter((s) => subtaskStatusTone(s.status) === 'sent').length;
                  const failedCount = msg.subtasks.filter((s) => subtaskStatusTone(s.status) === 'failed').length;
                  const thisDispatching = dispatchingMsgId === msg.id;

                  return (
                    <div
                      key={msg.id}
                      style={{
                        background: t.colors.bg.secondary,
                        border: `1px solid ${t.colors.border.primary}`,
                        borderRadius: t.borderRadius.lg,
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                      }}
                    >
                      {/* Plan header */}
                      <div
                        style={{
                          padding: '10px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          borderBottom: `1px solid ${t.colors.border.subtle}`,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <Sparkles size={13} style={{ color: t.colors.accent.primary, flexShrink: 0 }} />
                          <span style={{ fontSize: 12, fontWeight: 600 }}>Orchestration Plan</span>
                          {msg.selectedModel && (
                            <span
                              style={{
                                ...badgeBase(t),
                                fontSize: 10,
                                padding: '1px 6px',
                                background: t.colors.bg.tertiary,
                                color: t.colors.text.secondary,
                              }}
                            >
                              {msg.selectedModel}
                            </span>
                          )}
                          {msg.isHistorical && (
                            <span
                              style={{
                                ...badgeBase(t),
                                fontSize: 10,
                                padding: '1px 6px',
                                background: t.colors.bg.primary,
                                color: t.colors.text.muted,
                              }}
                            >
                              History
                            </span>
                          )}
                        </div>

                        {msg.thinkingProcess && (
                          <button
                            type="button"
                            onClick={() => toggleThinking(msg.id)}
                            style={{
                              ...buttonBase(t),
                              ...buttonVariant(t, 'ghost'),
                              height: 24,
                              padding: '0 8px',
                              fontSize: 11,
                              gap: 4,
                              color: t.colors.text.secondary,
                            }}
                          >
                            {thinkingOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                            Reasoning
                          </button>
                        )}
                      </div>

                      {thinkingOpen && msg.thinkingProcess && (
                        <div
                          style={{
                            padding: '10px 14px',
                            fontSize: 11,
                            lineHeight: 1.5,
                            color: t.colors.text.secondary,
                            background: t.colors.bg.primary,
                            borderBottom: `1px solid ${t.colors.border.subtle}`,
                            whiteSpace: 'pre-wrap',
                            fontFamily: t.fontFamily.mono,
                          }}
                        >
                          {msg.thinkingProcess}
                        </div>
                      )}

                      {/* Subtask rows */}
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        {msg.subtasks.length === 0 ? (
                          <div style={{ padding: 14, fontSize: 12, color: t.colors.text.muted }}>
                            No subtasks returned for this prompt.
                          </div>
                        ) : (
                          msg.subtasks.map((sub, idx) => {
                            const matchedTerm = workspaceTerminals.find(
                              (term) => term.sessionId === sub.target_tty,
                            );
                            const stepCli = resolveCliName(
                              sub.cli || matchedTerm?.resolvedCli,
                              sub.target_label || matchedTerm?.label,
                            );
                            const tone = subtaskStatusTone(sub.status);
                            const riskyReason = detectRiskyCommand(sub.command);
                            const agentPrompt = isAgentAction(sub.action_type, stepCli);

                            return (
                              <div
                                key={sub.id}
                                style={{
                                  padding: '12px 14px',
                                  borderBottom:
                                    idx === msg.subtasks.length - 1
                                      ? 'none'
                                      : `1px solid ${t.colors.border.subtle}`,
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 8,
                                }}
                              >
                                {/* Row top: step index, editable title, badges, status */}
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 8,
                                    flexWrap: 'wrap',
                                  }}
                                >
                                  <span
                                    style={{
                                      width: 20,
                                      height: 20,
                                      borderRadius: t.borderRadius.full,
                                      background: t.colors.accent.light,
                                      color: t.colors.accent.primary,
                                      fontSize: 10,
                                      fontWeight: 700,
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      flexShrink: 0,
                                    }}
                                  >
                                    {idx + 1}
                                  </span>

                                  <input
                                    value={sub.title}
                                    onChange={(e) =>
                                      updateSubtask(msg.id, sub.id, { title: e.target.value })
                                    }
                                    aria-label={`Step ${idx + 1} title`}
                                    style={{
                                      ...inputBase(t),
                                      flex: '1 1 180px',
                                      height: 26,
                                      fontSize: 12,
                                      fontWeight: 600,
                                      background: t.colors.bg.primary,
                                      padding: '0 8px',
                                    }}
                                  />

                                  <span
                                    style={{
                                      ...badgeBase(t),
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 4,
                                      fontSize: 10,
                                      padding: '2px 6px',
                                      background: t.colors.bg.tertiary,
                                      color: t.colors.text.primary,
                                    }}
                                  >
                                    <CliLogo cli={stepCli} size={11} />
                                    {stepCli}
                                  </span>

                                  <span
                                    style={{
                                      ...badgeBase(t),
                                      fontSize: 10,
                                      padding: '2px 6px',
                                      background: t.colors.bg.primary,
                                      color: t.colors.text.muted,
                                      border: `1px solid ${t.colors.border.subtle}`,
                                    }}
                                  >
                                    {agentPrompt ? 'prompt' : 'shell'}
                                  </span>

                                  <span
                                    style={{
                                      ...badgeBase(t),
                                      fontSize: 10,
                                      fontWeight: 600,
                                      padding: '2px 6px',
                                      background:
                                        tone === 'sent'
                                          ? t.colors.success.light
                                          : tone === 'failed'
                                            ? t.colors.danger.light
                                            : t.colors.bg.tertiary,
                                      color:
                                        tone === 'sent'
                                          ? t.colors.success.primary
                                          : tone === 'failed'
                                            ? t.colors.danger.primary
                                            : t.colors.text.secondary,
                                    }}
                                  >
                                    {tone}
                                  </span>
                                </div>

                                {/* Target pane dropdown + risky warning */}
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                  <select
                                    aria-label={`Target pane for step ${idx + 1}`}
                                    value={sub.target_tty}
                                    onChange={(e) => {
                                      const nextTty = e.target.value;
                                      const target = workspaceTerminals.find(
                                        (item) => item.sessionId === nextTty,
                                      );
                                      updateSubtask(msg.id, sub.id, {
                                        target_tty: nextTty,
                                        target_label: target?.label || nextTty,
                                        cli: target?.resolvedCli || sub.cli,
                                      });
                                    }}
                                    style={{
                                      ...selectBase(t),
                                      colorScheme,
                                      height: 26,
                                      fontSize: 11,
                                      maxWidth: 320,
                                      backgroundColor: t.colors.bg.primary,
                                    }}
                                  >
                                    {!workspaceTerminals.some((item) => item.sessionId === sub.target_tty) &&
                                      sub.target_tty && (
                                        <option value={sub.target_tty}>
                                          {sub.target_label || sub.target_tty} (not open)
                                        </option>
                                      )}
                                    {workspaceTerminals.map((term) => (
                                      <option key={term.sessionId} value={term.sessionId}>
                                        {term.label} · {term.resolvedCli} ({term.shortTty})
                                      </option>
                                    ))}
                                  </select>

                                  {riskyReason && (
                                    <span
                                      style={{
                                        ...badgeBase(t),
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 4,
                                        fontSize: 10,
                                        fontWeight: 600,
                                        padding: '2px 7px',
                                        background: t.colors.warning.light,
                                        color: t.colors.warning.primary,
                                        border: `1px solid ${t.colors.warning.primary}`,
                                      }}
                                    >
                                      <AlertTriangle size={11} />
                                      {riskyReason}
                                    </span>
                                  )}
                                </div>

                                {/* Editable command / prompt */}
                                <textarea
                                  value={sub.command}
                                  onChange={(e) =>
                                    updateSubtask(msg.id, sub.id, { command: e.target.value })
                                  }
                                  rows={Math.min(6, Math.max(2, sub.command.split('\n').length))}
                                  aria-label={`Command for step ${idx + 1}`}
                                  style={{
                                    ...inputBase(t),
                                    width: '100%',
                                    height: 'auto',
                                    minHeight: 46,
                                    padding: '7px 9px',
                                    fontFamily: t.fontFamily.mono,
                                    fontSize: 11.5,
                                    lineHeight: 1.45,
                                    resize: 'vertical',
                                    background: t.colors.bg.primary,
                                  }}
                                />

                                {sub.error && (
                                  <div style={{ fontSize: 11, color: t.colors.danger.primary }}>
                                    {sub.error}
                                  </div>
                                )}

                                {/* Step actions */}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6 }}>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(sub.id, sub.command)}
                                    style={{
                                      ...buttonBase(t),
                                      ...buttonVariant(t, 'ghost'),
                                      height: 24,
                                      padding: '0 8px',
                                      fontSize: 11,
                                      gap: 4,
                                    }}
                                  >
                                    {copiedId === sub.id ? <Check size={11} /> : <Copy size={11} />}
                                    {copiedId === sub.id ? 'Copied' : 'Copy'}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => removeSubtask(msg.id, sub.id)}
                                    disabled={isAnyDispatching}
                                    style={{
                                      ...buttonBase(t),
                                      ...buttonVariant(t, 'ghost'),
                                      height: 24,
                                      padding: '0 8px',
                                      fontSize: 11,
                                      gap: 4,
                                      color: t.colors.text.muted,
                                    }}
                                  >
                                    <Trash2 size={11} />
                                    Remove
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => void dispatchPlanMessage(msg, [sub.id])}
                                    disabled={isAnyDispatching}
                                    style={{
                                      ...buttonBase(t),
                                      ...buttonVariant(t, 'secondary'),
                                      height: 24,
                                      padding: '0 9px',
                                      fontSize: 11,
                                      gap: 4,
                                    }}
                                  >
                                    {tone === 'failed' ? <RotateCcw size={11} /> : <Play size={11} />}
                                    {tone === 'failed' ? 'Retry' : 'Run step'}
                                  </button>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>

                      {/* Card footer */}
                      <div
                        style={{
                          padding: '10px 14px',
                          borderTop: `1px solid ${t.colors.border.subtle}`,
                          background: t.colors.bg.tertiary,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span style={{ fontSize: 11, color: t.colors.text.secondary }}>
                          {msg.subtasks.length} step{msg.subtasks.length === 1 ? '' : 's'}
                          {sentCount + failedCount > 0 ? ` · ${sentCount} sent · ${failedCount} failed` : ''}
                        </span>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {thisDispatching && (
                            <button
                              type="button"
                              onClick={() => void handleStopDispatch()}
                              style={{
                                ...buttonBase(t),
                                ...buttonSize(t, 'sm'),
                                background: t.colors.danger.light,
                                color: t.colors.danger.primary,
                                border: `1px solid ${t.colors.danger.primary}`,
                                gap: 5,
                              }}
                            >
                              <Square size={11} fill="currentColor" />
                              Stop (Ctrl+C)
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void dispatchPlanMessage(msg)}
                            disabled={isAnyDispatching || msg.subtasks.length === 0}
                            style={{
                              ...buttonBase(t),
                              ...buttonSize(t, 'sm'),
                              ...buttonVariant(t, 'primary'),
                              gap: 5,
                              opacity: isAnyDispatching || msg.subtasks.length === 0 ? 0.5 : 1,
                            }}
                          >
                            {thisDispatching ? (
                              <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />
                            ) : (
                              <Play size={12} />
                            )}
                            {aiSettings.executionMode === 'dry-run' ? 'Simulate Dry Run' : 'Run All'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}

              {isOrchestrating && (
                <div
                  style={{
                    alignSelf: 'flex-start',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '10px 14px',
                    borderRadius: t.borderRadius.lg,
                    background: t.colors.bg.secondary,
                    border: `1px solid ${t.colors.border.primary}`,
                    fontSize: 12,
                    color: t.colors.text.secondary,
                  }}
                >
                  <Loader2 size={13} style={{ animation: 'spin 1s linear infinite', color: t.colors.accent.primary }} />
                  Planning across {selectedCount} pane{selectedCount === 1 ? '' : 's'} with {activePick?.model || 'local model'}…
                </div>
              )}

              <div ref={threadEndRef} />
            </div>
          </div>

          {/* ── Bottom Chat Composer ── */}
          <div
            style={{
              flexShrink: 0,
              padding: '8px 20px 16px',
              background: t.colors.bg.primary,
            }}
          >
            <div style={{ width: '100%', maxWidth: 880, margin: '0 auto', position: 'relative' }}>
              {showSlashMenu && (
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 'calc(100% + 6px)',
                    background: t.colors.bg.elevated,
                    border: `1px solid ${t.colors.border.primary}`,
                    borderRadius: t.borderRadius.lg,
                    boxShadow: t.shadow.lg,
                    padding: 6,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    zIndex: 30,
                  }}
                >
                  {slashMatches.map((item, idx) => (
                    <button
                      key={item.cmd}
                      type="button"
                      onClick={() => {
                        setPrompt(item.prompt);
                        setSlashDismissed(true);
                        textareaRef.current?.focus();
                      }}
                      style={{
                        ...buttonBase(t),
                        width: '100%',
                        justifyContent: 'flex-start',
                        padding: '6px 10px',
                        height: 'auto',
                        gap: 10,
                        borderRadius: t.borderRadius.md,
                        background: idx === slashIndex ? t.colors.accent.light : 'transparent',
                        color: t.colors.text.primary,
                        textAlign: 'left',
                      }}
                    >
                      <span
                        style={{
                          fontFamily: t.fontFamily.mono,
                          fontSize: 12,
                          fontWeight: 600,
                          color: t.colors.accent.primary,
                          minWidth: 74,
                        }}
                      >
                        {item.cmd}
                      </span>
                      <span style={{ fontSize: 12, fontWeight: 500 }}>{item.label}</span>
                      <span
                        style={{
                          flex: 1,
                          fontSize: 11,
                          color: t.colors.text.muted,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.prompt}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div
                style={{
                  borderRadius: t.borderRadius.xl,
                  background: t.colors.bg.secondary,
                  border: `1px solid ${composerFocused ? t.colors.border.focus : t.colors.border.primary}`,
                  boxShadow: composerFocused ? t.shadow.sm : 'none',
                  padding: '10px 12px 8px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  transition: t.transition.fast,
                }}
              >
                <textarea
                  ref={textareaRef}
                  value={prompt}
                  onChange={(e) => {
                    setPrompt(e.target.value);
                    if (slashDismissed) setSlashDismissed(false);
                  }}
                  onKeyDown={handleComposerKeyDown}
                  onFocus={() => setComposerFocused(true)}
                  onBlur={() => setComposerFocused(false)}
                  placeholder={`Ask Qwen Prime to orchestrate ${workspaceName}… (type / for commands, ⌘↵ or Enter to send)`}
                  rows={2}
                  style={{
                    width: '100%',
                    border: 'none',
                    outline: 'none',
                    resize: 'none',
                    background: 'transparent',
                    color: t.colors.text.primary,
                    fontFamily: t.fontFamily.sans,
                    fontSize: 13,
                    lineHeight: 1.5,
                    maxHeight: 160,
                  }}
                />

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <span
                    style={{
                      fontSize: 11,
                      color: activePick ? t.colors.text.muted : t.colors.warning.primary,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {routingLine}
                  </span>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {prompt.trim() && !isAnyDispatching && (
                      <button
                        type="button"
                        onClick={() => setPrompt('')}
                        title="Clear prompt"
                        aria-label="Clear prompt"
                        style={{
                          ...buttonBase(t),
                          ...buttonVariant(t, 'ghost'),
                          width: 28,
                          height: 28,
                          padding: 0,
                          color: t.colors.text.muted,
                        }}
                      >
                        <X size={13} />
                      </button>
                    )}

                    {isAnyDispatching ? (
                      <button
                        type="button"
                        onClick={() => void handleStopDispatch()}
                        style={{
                          ...buttonBase(t),
                          ...buttonSize(t, 'sm'),
                          background: t.colors.danger.light,
                          color: t.colors.danger.primary,
                          border: `1px solid ${t.colors.danger.primary}`,
                          gap: 5,
                        }}
                      >
                        <Square size={11} fill="currentColor" />
                        Stop
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleSend()}
                        disabled={!prompt.trim() || isOrchestrating || !activePick}
                        style={{
                          ...buttonBase(t),
                          ...buttonSize(t, 'sm'),
                          ...buttonVariant(t, 'primary'),
                          gap: 5,
                          opacity: !prompt.trim() || isOrchestrating || !activePick ? 0.5 : 1,
                        }}
                      >
                        {isOrchestrating ? (
                          <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />
                        ) : (
                          <Send size={12} />
                        )}
                        Send
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
