// tto — unified desktop shell (LEGACY PARITY port, Next.js).
// Byte-atomic, ASCII-only build. Renders the terminal pool exactly the
// way the legacy shell did: ONE pool keyed by session id, panes wired
// by pane.tty, and a BOOT effect that auto-spawns a fresh Rust PTY
// session for every pane with tty:null (old ensureSessions logic).

'use client';

import {
  useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense,
} from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { isTauri, tauri, listenEvent } from '@/lib/tauri';
import {
  loadWorkspaces, saveWorkspaces, loadActiveWsId, saveActiveWsId,
  newWorkspace, type Workspace, type View, type Pane, type TemplateKey, type GridMode,
} from '@/lib/workspace';
import { TerminalPool } from '@/components/terminal/TerminalPool';
import { FileEditorPopup } from '@/components/editor/FileEditorPopup';
import { Sidebar } from '@/components/shell/Sidebar';
import { WindowTitleBar } from '@/components/shell/WindowTitleBar';
import { WorkspaceView } from '@/views/workspace/WorkspaceView';
import { GridView } from '@/views/grid/GridView';
import { DashboardView } from '@/views/dashboard/DashboardView';
import { DesksView, type WorktreeDesk } from '@/views/desks/DesksView';
import { IDEView } from '@/views/ide/IDEView';
import { WizardView } from '@/views/wizard/WizardView';
import { KanbanView } from '@/views/kanban/KanbanView';
import { CardsView } from '@/views/cards/CardsView';
import { PlannerView } from '@/views/planner/PlannerView';
import { AgentView } from '@/views/agent/AgentView';
import { DevicesView } from '@/views/devices/DevicesView';
import { DjangoView } from '@/views/django/DjangoView';
import { useTerminals } from '@/hooks/useTerminals';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { useWorkspaceNotifications } from '@/hooks/useWorkspaceNotifications';
import { CommandPalette } from '@/components/CommandPalette';
import {
  loadNotchState,
  subscribeNotchState,
  updateNotchState,
  type LayoutPreset,
  type RightRailTab,
  type NotchState,
} from '@/views/grid/notchState';
import {
  deriveWorkbenchTier,
  sortWorkbenchAgents,
  findNextBlocker,
  extractTailLine,
  isBlockerTier,
  presetLabel,
  type WorkbenchAgentItem,
} from '@/views/grid/stageModel';
import { isClosed, cleanModel } from '@/lib/format';
import {
  deriveTaskStatus,
  getTerminalWorkDuration,
} from '@/lib/status';
import { detectCLI } from '@/jarvis/adapters';
import {
  apiBase,
  createDir,
  createFile,
  deleteDir,
  deleteFile,
  fetchWithTimeout,
  handle as apiHandle,
  putFile,
  pushSessions,
  renameFile,
  searchProjectFiles,
  updateSessionName,
} from '@/lib/api';
import { apiBaseAsync } from '@/api/base';
import {
  getSessionToken,
  isLoopbackHost,
  isWorkbenchPreview,
  sessionAuthReady,
} from '@/lib/sessionAuth';
import {
  isNotificationSoundEnabled,
  setNotificationSoundEnabled,
} from '@/lib/notificationSound';
import type { NativeSessionEntry, UnifiedTerminal } from '@/types';
import type { DropChip } from '@/components/DroppedFileChip';
import { shellQuotePath } from '@/terminal/dropPaths';
import { TerminalManager } from '@/terminal/TerminalManager';
import { generateWholeSessionTitleNow } from '@/terminal/autoTerminalName';
import { sessionContextStore } from '@/jarvis/contextStore';
import { X, Sparkles } from 'lucide-react';
// Developer City: lazy so the R3F/three payload only loads when the view opens.
const CityView = lazy(() =>
  import('@/city/CityView').then((m) => ({ default: m.CityView })),
);
// Collab: lazy so the collab payload only loads when the view opens.
const ColabView = lazy(() =>
  import('@/components/ColabView').then((m) => ({ default: m.CollabView })),
);
void ColabView; // suppress unused warning
import type { Project } from '@/city/types';
import { CollaboratorLoginGate } from '@/components/auth/CollaboratorLoginGate';
import {
  getCollabSession,
  getCollabSettings,
  updateCollabSettings,
  type CollabUser,
  type OwnerProfile,
} from '@/lib/collab';
import { useCityStore } from '@/city/store';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { SettingsView } from '@/views/settings/SettingsView';
import { CallOverlay } from '@/opendots/components/CallOverlay';
import { SkydiveHud } from './skydive/SkydiveHud';
import { ActionTimelineDrawer } from './skydive/ActionTimelineDrawer';
import { WakeWordStudioModal } from './skydive/WakeWordStudioModal';
import { useActionBus } from '../lib/actionBus';
import {
  classifyCli,
  loadAiSettings,
  resolveCliName,
  saveAiSettings,
  subscribeAiSettings,
  type SkydiveOperatingMode,
} from '../lib/aiSettings';

const INITIAL_TERMINAL_COLS = 120;
const INITIAL_TERMINAL_ROWS = 40;
const BARE_SHELLS = ['zsh', 'zshl', '/bin/zsh', 'bash', 'sh', 'exec zsh'];
const PREVIEW_WORKSPACE_ID = 'ws-workbench-preview';

export { isLoopbackHost, isWorkbenchPreview };

function buildPreviewWorkspace(): Workspace {
  return {
    id: PREVIEW_WORKSPACE_ID,
    name: 'TTO Workbench Preview',
    color: '#38bdf8',
    template: 6,
    projectPath: '/Users/dev/tto-golden',
    autoExpandTui: true,
    layoutMode: 'auto',
    skipWelcomeBanner: true,
    panes: [
      { id: 'p-prev-1', tty: 'preview-tty-1', cliId: 'antigravity', label: 'Auth Middleware Refactor' },
      { id: 'p-prev-2', tty: 'preview-tty-2', cliId: 'claude', label: 'Migration Schema Check' },
      { id: 'p-prev-3', tty: 'preview-tty-3', cliId: 'opencode', label: 'Stage ResizeObserver & Refit Suite' },
      { id: 'p-prev-4', tty: 'preview-tty-4', cliId: 'codex', label: 'Command Palette Keyboard Bindings' },
      { id: 'p-prev-5', tty: 'preview-tty-5', cliId: 'gemini', label: 'Bundle Size Audit' },
      { id: 'p-prev-6', tty: 'preview-tty-6', cliId: 'shell', label: 'Dev Server · Vite :5173' },
    ],
    idePanes: [
      { id: 'ide-prev-0', tty: 'preview-tty-6', label: 'IDE Terminal 1' },
    ],
  };
}

function buildPreviewTerminals(): Record<string, UnifiedTerminal> {
  const nowSec = Math.floor(Date.now() / 1000);
  const nowMs = Date.now();
  const base = (
    tty: string,
    cli: string,
    model: string,
    title: string,
    cwd: string,
    liveOutput: string,
  ): UnifiedTerminal => ({
    tty,
    session_id: tty,
    agent: cli,
    cli,
    cwd,
    is_live: true,
    model,
    tokens: { tokens_input: 12400, tokens_output: 3180, cost: 0.14, model, session_title: title },
    session_name: title,
    window_name: 'main',
    pane_title: title,
    session_context: '',
    session_summary: title,
    pending_cli: false,
    live_output: liveOutput,
    suggested_task: '',
    registered_at: nowSec - 420,
    current_task: null,
    next_task: null,
    queue: [],
    history: [],
    rust_status: 'running',
  });

  const t1 = base(
    'preview-tty-1',
    'antigravity',
    'claude-sonnet-4-5',
    'Auth Middleware Refactor',
    '/Users/dev/tto-golden/backend',
    'Proposed edit to src/middleware/session.ts (+42/-18)\nAllow tool execution on workspace files? [y/N]',
  );

  const t2 = base(
    'preview-tty-2',
    'claude',
    'claude-opus-4',
    'Migration Schema Check',
    '/Users/dev/tto-golden/db',
    'Error: column "tenant_id" violates not-null constraint in 0042_tenants.sql',
  );
  t2.current_task = {
    id: 'preview-task-2',
    description: 'Migration Schema Check',
    status: 'failed' as unknown as NonNullable<UnifiedTerminal['current_task']>['status'],
    created_at: nowSec - 300,
    started_at: nowSec - 280,
    completed_at: nowSec - 15,
    summary: 'Schema migration failed on tenant_id constraint',
    context: '',
    output: '',
  };

  const t3 = base(
    'preview-tty-3',
    'opencode',
    'gpt-5.4',
    'Stage ResizeObserver & Refit Suite',
    '/Users/dev/tto-golden/frontend',
    'Running tool: bash npx tsx src/views/grid/gridLayout.test.ts\nthought for 4s',
  );
  t3.opencode_status = {
    state: 'working',
    last_update_ms: nowMs,
    last_text: 'Verifying Stage ResizeObserver refits across 1-Up, 2-Up, 1+2, and 2×2.',
    session_title: 'Stage ResizeObserver & Refit Suite',
  };

  const t4 = base(
    'preview-tty-4',
    'codex',
    'o3-pro',
    'Command Palette Keyboard Bindings',
    '/Users/dev/tto-golden/frontend',
    'Editing frontend/src/hooks/useGlobalShortcuts.ts\ngenerating test cases...',
  );
  t4.current_task = {
    id: 'preview-task-4',
    description: 'Command Palette Keyboard Bindings',
    status: 'running',
    created_at: nowSec - 190,
    started_at: nowSec - 180,
    completed_at: null,
    summary: 'Wiring capture-phase workbench shortcuts',
    context: '',
    output: '',
  };

  const t5 = base(
    'preview-tty-5',
    'gemini',
    'gemini-2.5-pro',
    'Bundle Size Audit',
    '/Users/dev/tto-golden/frontend',
    'Build completed cleanly (1.42 MB gzipped). Ready for prompt.\n>',
  );

  const t6 = base(
    'preview-tty-6',
    'shell',
    '',
    'Dev Server · Vite :5173',
    '/Users/dev/tto-golden/frontend',
    'VITE v6.3.5 ready in 280 ms\n➜  Local:   http://127.0.0.1:5173/\n$ ',
  );

  return {
    'preview-tty-1': t1,
    'preview-tty-2': t2,
    'preview-tty-3': t3,
    'preview-tty-4': t4,
    'preview-tty-5': t5,
    'preview-tty-6': t6,
  };
}

const PREVIEW_TOUCHED_FILES: Record<string, string[]> = {
  'preview-tty-1': ['/Users/dev/tto-golden/backend/src/middleware/session.ts', '/Users/dev/tto-golden/backend/src/routes/auth.ts'],
  'preview-tty-2': ['/Users/dev/tto-golden/db/migrations/0042_tenants.sql'],
  'preview-tty-3': ['/Users/dev/tto-golden/frontend/src/views/grid/GridView.tsx', '/Users/dev/tto-golden/frontend/src/views/grid/RightRail.tsx'],
  'preview-tty-4': ['/Users/dev/tto-golden/frontend/src/hooks/useGlobalShortcuts.ts', '/Users/dev/tto-golden/frontend/src/components/CommandPalette.tsx'],
  'preview-tty-5': ['/Users/dev/tto-golden/frontend/vite.config.ts'],
  'preview-tty-6': ['/Users/dev/tto-golden/frontend/package.json'],
};

const IDLE_CLI_IDS = ['', 'shell', 'zsh', 'bash', 'sh', 'fish', 'node', 'nodejs'];
function resolveAgentLogoCli(rawCli: string, agent: string): string {
  const c = (rawCli || '').toLowerCase();
  if (!IDLE_CLI_IDS.includes(c)) return c;
  return agent || c;
}

function getOrderedWorkspaceAgents(
  ws: Workspace | undefined,
  terminals: Record<string, UnifiedTerminal>,
): WorkbenchAgentItem[] {
  if (!ws) return [];
  const items: WorkbenchAgentItem[] = [];
  for (let slotIndex = 0; slotIndex < ws.panes.length; slotIndex++) {
    const pane = ws.panes[slotIndex];
    if (!pane || !pane.tty) continue;
    const tty = pane.tty;
    const entry = terminals[tty];
    const closed = entry ? isClosed(entry) : false;
    const meta = TerminalManager.getTerminalMetadata(
      tty,
      entry,
      closed,
      detectCLI,
      deriveTaskStatus,
      getTerminalWorkDuration,
      'shell',
    );
    const lines = TerminalManager.lastLines(tty, 45);
    const tier = deriveWorkbenchTier(meta.status, entry, lines);
    const agentName = entry?.agent?.trim() || '';
    const rawModel = entry?.model || entry?.tokens?.model || entry?.opencode_model || '';
    const shortModel = rawModel ? cleanModel(rawModel) : '';
    const logoCli = resolveAgentLogoCli(entry?.cli || meta.cli, agentName);
    const defaultName =
      meta.cliName && meta.cli !== 'shell'
        ? `${meta.cliName} · ${slotIndex + 1}`
        : entry?.session_name || entry?.pane_title || `Terminal ${slotIndex + 1}`;
    const displayName =
      pane.label ||
      meta.autoName ||
      entry?.current_task?.description ||
      defaultName;
    const tailLine = extractTailLine(lines, entry);
    items.push({
      pane: pane as Pane & { tty: string },
      slotIndex,
      entry,
      status: meta.status,
      tier,
      cli: meta.cli,
      cliName: meta.cliName,
      logoCli,
      displayName,
      model: shortModel || undefined,
      elapsedStr: meta.duration?.durationStr || '',
      lastTaskDurationStr: meta.duration?.lastTaskDurationStr,
      tailLine,
      isBlocker: isBlockerTier(tier),
      cwd: entry?.cwd,
    });
  }
  return sortWorkbenchAgents(items);
}

function paneLaunchCommand(ws: Workspace, pane: Pane, isIde: boolean): string | undefined {
  if (isIde) return undefined;
  const raw = (pane.launchCommand || ws.command || '').trim();
  if (!raw || BARE_SHELLS.includes(raw)) return undefined;
  return raw;
}

export default function App() {
  const { theme: t, setTheme } = useTheme();
  const previewMode = isWorkbenchPreview();

  // ── Sidecar data (tasks, tokens, opencode status) ──
  const { terminals: sidecarTerminals, tokenUsage: sidecarTokenUsage, connected: sidecarConnected } = useTerminals();

  const [workspaces, setWorkspaces] = useState<Workspace[]>(() =>
    previewMode ? [buildPreviewWorkspace()] : loadWorkspaces(),
  );
  const [activeWsId, setActiveWsId] = useState<string>(() =>
    previewMode ? PREVIEW_WORKSPACE_ID : loadActiveWsId(),
  );
  const [previewTerminals, setPreviewTerminals] = useState<Record<string, UnifiedTerminal>>(() =>
    previewMode ? buildPreviewTerminals() : {},
  );
  const [view, setView] = useState<View>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const qView = params.get('view');
      if (
        qView === 'grid' ||
        qView === 'workspace' ||
        qView === 'ide' ||
        qView === 'city' ||
        qView === 'dashboard'
      ) {
        return qView;
      }
      if (previewMode) return 'grid';
    }
    return 'workspace';
  });
  const previousViewRef = useRef<View>('workspace');

  const persistWorkspaces = useCallback(
    (next: Workspace[]) => {
      if (!previewMode) saveWorkspaces(next);
    },
    [previewMode],
  );

  const persistActiveWsId = useCallback(
    (id: string) => {
      if (!previewMode) saveActiveWsId(id);
    },
    [previewMode],
  );

  const [notchState, setNotchState] = useState<NotchState>(() => loadNotchState());
  useEffect(() => subscribeNotchState(setNotchState), []);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'account' | 'plans' | 'appearance' | 'network' | 'system' | 'ai' | undefined>(undefined);

  const handleSetView = useCallback((nextView: View) => {
    setView((curr) => {
      if (curr !== 'settings') {
        previousViewRef.current = curr;
      }
      return nextView;
    });
  }, []);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [focusedTerminal, setFocusedTerminal] = useState<string | null>(null);
  const [nativeSessions, setNativeSessions] = useState<NativeSessionEntry[]>([]);
  // Collab: per-workspace active usernames (from sidecar presence)
  const [collabActivity, setCollabActivity] = useState<Record<string, string[]>>({});
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  // True ONLY once terminal_list returned a valid array. `[]` is a legitimate
  // answer ("no sessions exist"); a rejected invoke is not — we must never
  // treat a failed fetch as evidence that every session is dead.
  const [sessionsFetched, setSessionsFetched] = useState(false);
  const [toast, setToast] = useState<{ msg: string; error: boolean } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Remote Collaborator session state (for browser visitors) ──
  const [collabSession, setCollabSession] = useState<{
    user: CollabUser;
    owner: OwnerProfile | null;
  } | null>(null);
  const [checkingCollabAuth, setCheckingCollabAuth] = useState(!isTauri() && !previewMode);

  useEffect(() => {
    if (isTauri() || previewMode) return;
    const token = typeof window !== 'undefined' ? localStorage.getItem('tto_collab_token') : null;
    if (!token) {
      setCheckingCollabAuth(false);
      return;
    }
    (async () => {
      try {
        const session = await getCollabSession(token);
        setCollabSession(session);
      } catch (e) {
        console.warn('[App] Invalid remote collab token:', e);
        if (typeof window !== 'undefined') localStorage.removeItem('tto_collab_token');
      } finally {
        setCheckingCollabAuth(false);
      }
    })();
  }, [previewMode]);

  // Auto-dismissing toast handler with timer reset
  const showToast = useCallback((msg: string, error = false) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ msg, error });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4000);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const [dropChips, setDropChips] = useState<Record<string, DropChip[]>>({});

  // ── Terminal rename state ──
  const [editingTerminalId, setEditingTerminalId] = useState<string | null>(null);
  const [terminalNameDraft, setTerminalNameDraft] = useState('');

  const startRenameTerminal = useCallback((tty: string, currentLabel: string) => {
    setEditingTerminalId(tty);
    setTerminalNameDraft(currentLabel);
  }, []);

  const handleRenameTerminalDirect = useCallback((idOrTty: string, newLabel: string) => {
    const label = newLabel.trim();
    if (!label) return;
    setWorkspaces((prev) => {
      const next = prev.map((w) => ({
        ...w,
        panes: w.panes.map((p) => (p.id === idOrTty || p.tty === idOrTty ? { ...p, label } : p)),
        idePanes: w.idePanes?.map((p) => (p.id === idOrTty || p.tty === idOrTty ? { ...p, label } : p)),
      }));
      persistWorkspaces(next);
      return next;
    });
    sessionContextStore.renameTerminal(idOrTty, label);
    setNativeSessions((prev) =>
      prev.map((s) => (s.id === idOrTty || s.tty === idOrTty ? { ...s, title: label } : s))
    );
    if (isTauri()) {
      tauri.setTitle(idOrTty, label).catch(() => {});
    }
    if (!previewMode) {
      updateSessionName(idOrTty, label).catch(() => {});
    }
  }, [persistWorkspaces, previewMode]);

  // ── Ctrl+R OpenCode-style Rename Session modal state ──
  const [renameModalTty, setRenameModalTty] = useState<string | null>(null);
  const [renameModalDraft, setRenameModalDraft] = useState('');
  const [renameModalBusy, setRenameModalBusy] = useState(false);

  const handleSetPaneSizeMode = useCallback((paneId: string, sizeMode: GridMode) => {
    setWorkspaces((prev) => {
      const next = prev.map((w) => ({
        ...w,
        panes: w.panes.map((p) => (p.id === paneId ? { ...p, sizeMode } : p)),
      }));
      persistWorkspaces(next);
      return next;
    });
  }, [persistWorkspaces]);

  const handleSetWorkspaceTemplate = useCallback((wsId: string, template: TemplateKey) => {
    setWorkspaces((prev) => {
      const next = prev.map((w) => (w.id === wsId ? { ...w, template } : w));
      persistWorkspaces(next);
      return next;
    });
  }, [persistWorkspaces]);

  const handleSetWorkspaceLayoutMode = useCallback((wsId: string, layoutMode: GridMode) => {
    setWorkspaces((prev) => {
      const next = prev.map((w) => (w.id === wsId ? { ...w, layoutMode } : w));
      persistWorkspaces(next);
      return next;
    });
  }, [persistWorkspaces]);

  const commitRenameTerminal = useCallback((tty: string) => {
    const label = terminalNameDraft.trim();
    if (label) {
      handleRenameTerminalDirect(tty, label);
    }
    setEditingTerminalId(null);
    setTerminalNameDraft('');
  }, [terminalNameDraft, handleRenameTerminalDirect]);

  const cancelRenameTerminal = useCallback(() => {
    setEditingTerminalId(null);
    setTerminalNameDraft('');
  }, []);

  // ── Workspace-level UI state ──
  const [viewMode, setViewMode] = useState<'focus' | 'split' | 'grid'>('focus');
  const [expandedPane, setExpandedPane] = useState<string | null>(null);
  const [selectedPane, setSelectedPane] = useState<string | null>(null);
  const [openFiles, setOpenFiles] = useState<{ path: string; name: string; dirty?: boolean }[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [editorPopupOpen, setEditorPopupOpen] = useState(false);
  const [gotoNonce, setGotoNonce] = useState(0);
  const [connected, setConnected] = useState(false);

  // ── Remote collaborator workspace visibility filtering ──
  const visibleWorkspaces = useMemo(() => {
    if (!isTauri() && collabSession?.user?.allowed_workspaces && collabSession.user.allowed_workspaces.length > 0) {
      const allowed = new Set(collabSession.user.allowed_workspaces);
      const filtered = workspaces.filter((w) => allowed.has(w.id));
      return filtered.length > 0 ? filtered : workspaces;
    }
    return workspaces;
  }, [workspaces, collabSession]);

  // Keep activeWsId valid for remote collaborators
  useEffect(() => {
    if (!isTauri() && visibleWorkspaces.length > 0 && !visibleWorkspaces.some((w) => w.id === activeWsId)) {
      setActiveWsId(visibleWorkspaces[0].id);
    }
  }, [visibleWorkspaces, activeWsId]);

  // ── Derived: active workspace ──
  const activeWorkspace = useMemo(
    () => visibleWorkspaces.find((w) => w.id === activeWsId) || visibleWorkspaces[0],
    [visibleWorkspaces, activeWsId],
  );

  // ── Persist workspace changes ──
  useEffect(() => { persistWorkspaces(workspaces); }, [workspaces, persistWorkspaces]);
  useEffect(() => { persistActiveWsId(activeWsId); }, [activeWsId, persistActiveWsId]);

  // ── Auto-spawn Rust PTY sessions for tty:null panes on the ACTIVE workspace ─────
  // Spawns lazily on-demand: only the active workspace spawns PTYs.
  // Inactive workspaces keep their panes unspawned until switched to, preventing
  // 40+ concurrent zsh fork storms, pre-exec crashes, and main-thread freezes.
  const bootCreated = useRef(new Set<string>());
  const isSpawningRef = useRef(false);

  useEffect(() => {
    if (!isTauri() || !sessionsLoaded) {
      return;
    }
    const currentWs = workspaces.find((w) => w.id === activeWsId);
    if (!currentWs) return;

    const missing: Array<{ ws: Workspace; pane: Pane; isIde?: boolean }> = [];
    for (const p of currentWs.panes) {
      if (!p.tty && !bootCreated.current.has(p.id)) {
        missing.push({ ws: currentWs, pane: p, isIde: false });
      }
    }
    if (currentWs.idePanes) {
      for (const p of currentWs.idePanes) {
        if (!p.tty && !bootCreated.current.has(p.id)) {
          missing.push({ ws: currentWs, pane: p, isIde: true });
        }
      }
    }

    if (missing.length === 0 || isSpawningRef.current) return;
    isSpawningRef.current = true;

    const run = async () => {
      console.log(`[App] Spawning ${missing.length} missing panes for active workspace ${currentWs.id} (${currentWs.name})`);
      const newSidMap = new Map<string, string>(); // paneId -> sid

      for (const { ws, pane, isIde } of missing) {
        if (bootCreated.current.has(pane.id)) continue;
        bootCreated.current.add(pane.id);
        try {
          const cmdToRun = paneLaunchCommand(ws, pane, !!isIde);
          const created = await tauri.create(pane.worktreePath || ws.projectPath || undefined, ws.id, INITIAL_TERMINAL_COLS, INITIAL_TERMINAL_ROWS, cmdToRun);
          const result = created as { id?: string; tty?: string };
          const sid = result?.id || result?.tty;
          console.log(`[App] PTY created (isIde=${isIde}): id=${result?.id} tty=${result?.tty} → sid=${sid}`);
          if (sid) {
            newSidMap.set(pane.id, sid);
          }
          // Micro-yield between process spawns so macOS libc allocator and fork lock cleanly settle
          await new Promise((r) => setTimeout(r, 60));
        } catch (err) {
          console.error(`[App] PTY creation FAILED for pane ${pane.id}:`, err);
        }
      }

      if (newSidMap.size > 0) {
        // Single atomic state update for all newly spawned panes
        setWorkspaces((prev) =>
          prev.map((w) => {
            if (w.id !== currentWs.id) return w;
            return {
              ...w,
              panes: w.panes.map((p) => {
                const sid = newSidMap.get(p.id);
                return sid ? { ...p, tty: sid } : p;
              }),
              idePanes: (w.idePanes || []).map((p) => {
                const sid = newSidMap.get(p.id);
                return sid ? { ...p, tty: sid } : p;
              }),
            };
          })
        );

        // Auto-focus first terminal if not focused
        const firstSid = Array.from(newSidMap.values())[0];
        if (firstSid && (!focusedTerminal || !currentWs.panes.some((p) => p.tty === focusedTerminal))) {
          setFocusedTerminal(firstSid);
        }

        // Re-fetch sessions so newly created ones appear in nativeSessions
        try {
          const refreshed = await tauri.list();
          if (Array.isArray(refreshed)) {
            setNativeSessions(refreshed as unknown as NativeSessionEntry[]);
          }
        } catch (err) {
          console.error('[App] Session list refresh FAILED:', err);
        }
      }

      isSpawningRef.current = false;
    };

    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionsLoaded, isTauri(), activeWsId, workspaces]);

  // ── Keep focusedTerminal in sync with the active workspace ──────────
  // The Workspace view renders *only* `focusedTerminal`, which is global and
  // is set by the boot effect to the FIRST terminal created across ALL
  // workspaces. So after a reload — or after switching `activeWsId` — it can
  // point at a terminal belonging to a *different* workspace. This effect
  // re-syncs it: keep the current focus if it already belongs to the active
  // workspace, otherwise focus that workspace's first live terminal (or null
  // if it has none). One mechanism covers both the click-switch and reload.
  const preserveSelectionOnWsSwitchRef = useRef(false);
  const preserveSelectionOnViewSwitchRef = useRef(false);

  useEffect(() => {
    if (preserveSelectionOnWsSwitchRef.current) {
      preserveSelectionOnWsSwitchRef.current = false;
      return;
    }
    setExpandedPane(null);
    setSelectedPane(null);
  }, [activeWsId]);

  useEffect(() => {
    if (preserveSelectionOnViewSwitchRef.current) {
      preserveSelectionOnViewSwitchRef.current = false;
      return;
    }
    setExpandedPane(null);
    setSelectedPane(null);
  }, [view]);

  useEffect(() => {
    const ws = workspaces.find((w) => w.id === activeWsId);
    if (!ws) return;
    const ttySet = new Set(ws.panes.map((p) => p.tty).filter(Boolean));
    if (focusedTerminal && ttySet.has(focusedTerminal)) return;
    setFocusedTerminal(ws.panes.find((p) => p.tty)?.tty ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWsId, sessionsLoaded, workspaces]);

  // ── Listen for session lifecycle events from Rust ──
  useEffect(() => {
    if (!isTauri()) {
      setSessionsLoaded(true);
      return;
    }
    let cancelled = false;
    let lastSig = '';
    let debounce: number | null = null;
    let unlistenUpdated: (() => void) | undefined;
    let unlistenChanged: (() => void) | undefined;

    const sigOf = (list: NativeSessionEntry[]) =>
      list
        .map((s) => [s.id, s.status, s.title || '', s.cli || '', s.agent || '', s.cwd || '', s.tty || ''].join('\u001f'))
        .sort()
        .join('\u001e');

    const publish = (list: NativeSessionEntry[]) => {
      const sig = sigOf(list);
      if (sig === lastSig) return;
      lastSig = sig;
      setNativeSessions(list);
    };

    const pull = () => {
      if (debounce != null) return;
      debounce = window.setTimeout(async () => {
        debounce = null;
        if (cancelled) return;
        try {
          const refreshed = await tauri.list();
          if (!cancelled && Array.isArray(refreshed)) {
            publish(refreshed as NativeSessionEntry[]);
          }
        } catch { /* list can fail while the sidecar is restarting */ }
      }, 200);
    };

    (async () => {
      try {
        const sessions = await tauri.list();
        console.log(`[App] Initial session list: ${Array.isArray(sessions) ? sessions.length : 'N/A'} sessions`);
        if (!cancelled && Array.isArray(sessions)) {
          publish(sessions as NativeSessionEntry[]);
          setSessionsFetched(true);
        }
      } catch (err) {
        console.error('[App] Initial session list FAILED:', err);
      }
      if (cancelled) return;
      setSessionsLoaded(true);

      unlistenUpdated = await listenEvent('terminal-updated', () => {
        pull();
      });
      unlistenChanged = await listenEvent('terminal:session-changed', (payload: any) => {
        if (payload && Array.isArray(payload.sessions)) {
          console.log(`[App] Session changed event: ${payload.sessions.length} sessions`);
          publish(payload.sessions as NativeSessionEntry[]);
        }
      });
      if (cancelled) {
        unlistenUpdated();
        unlistenChanged();
      }
    })();

    return () => {
      cancelled = true;
      if (debounce != null) window.clearTimeout(debounce);
      unlistenUpdated?.();
      unlistenChanged?.();
    };
  }, []);

  // ── Connection status ──
  useEffect(() => {
    if (!isTauri()) return;
    (async () => {
      try {
        await tauri.gatewayStatus();
        setConnected(true);
      } catch {
        setConnected(false);
      }
    })();
  }, []);

  // ── Collab: fetch live presence from sidecar ──
  useEffect(() => {
    if (!isTauri() || previewMode) return;
    let cancelled = false;
    const fetchPresence = async () => {
      try {
        const base = `http://127.0.0.1:${8765}`;
        const res = await fetch(`${base}/api/collab/presence`);
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        // Build per-workspace activity map from presence
        // For now, all online users are shown in all workspaces they have access to
        // A more sophisticated version would check per-user allowed_workspaces
        const activity: Record<string, string[]> = {};
        for (const user of data.users || []) {
          if (user.username !== 'owner') {
            // Add to all workspaces for simplicity
            for (const ws of workspaces) {
              if (!activity[ws.id]) activity[ws.id] = [];
              if (!activity[ws.id].includes(user.username)) {
                activity[ws.id].push(user.username);
              }
            }
          }
        }
        setCollabActivity(activity);
      } catch {
        // Silent - presence is optional
      }
    };
    fetchPresence();
    const interval = setInterval(fetchPresence, 10000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [isTauri(), workspaces, previewMode]);

  // Keep TerminalManager's TTY index AND Python sidecar session_links in sync with all live sessions
  useEffect(() => {
    if (previewMode) return;
    const links: Array<{ id: string; tty: string; cwd?: string; agent?: string }> = [];
    for (const s of nativeSessions) {
      if (s.id && s.tty) {
        TerminalManager.setTty(s.id, s.tty);
        const cleanTty = s.tty.startsWith('/dev/') ? s.tty.slice(5) : s.tty;
        links.push({
          id: s.id,
          tty: cleanTty,
          cwd: s.cwd || '',
          agent: s.cli || s.agent || '',
        });
      }
    }
    if (links.length > 0) {
      void pushSessions(links);
    }
  }, [nativeSessions, previewMode]);

  // ── Unified terminals: merge Rust native sessions + sidecar data (+ loopback preview) ──
  const unifiedTerminals: Record<string, UnifiedTerminal> = useMemo(() => {
    const map: Record<string, UnifiedTerminal> = {};

    // Start with preview terminals when in loopback preview mode
    if (previewMode) {
      for (const [key, entry] of Object.entries(previewTerminals)) {
        map[key] = entry;
      }
    }

    // Layer sidecar data (has tasks, tokens, opencode status)
    for (const [key, entry] of Object.entries(sidecarTerminals)) {
      map[key] = entry;
      const cleanKey = key.startsWith('/dev/') ? key.slice(5) : key;
      if (cleanKey !== key) map[cleanKey] = entry;
    }

    // Layer Rust session metadata on top (status, agent, cwd, title)
    for (const s of nativeSessions) {
      const key = s.id;
      const cleanTty = s.tty ? (s.tty.startsWith('/dev/') ? s.tty.slice(5) : s.tty) : undefined;
      const existing = map[key] || (cleanTty ? map[cleanTty] : undefined) || (s.tty ? map[s.tty] : undefined);
      let unified: UnifiedTerminal;
      if (existing) {
        // Merge: keep sidecar's tasks/tokens, update Rust metadata
        existing.agent = s.agent || existing.agent;
        existing.cli = s.cli || existing.cli;
        existing.cwd = s.cwd || existing.cwd;
        existing.is_live = s.status === 'running';
        existing.rust_status = s.status;
        existing.session_name = s.title || existing.session_name;
        existing.pane_title = s.title || existing.pane_title;
        existing.session_id = key;
        if (cleanTty) existing.tty = cleanTty;
        unified = existing;
      } else {
        // Rust-only session (no sidecar data yet)
        unified = {
          tty: cleanTty || s.tty || key,
          agent: s.agent || '',
          cli: s.cli || '',
          cwd: s.cwd || '',
          is_live: s.status === 'running',
          tokens: { tokens_input: 0, tokens_output: 0, cost: 0, model: '', session_title: s.title },
          session_name: s.title,
          window_name: '',
          pane_title: s.title,
          session_context: '',
          session_summary: '',
          pending_cli: false,
          live_output: '',
          suggested_task: '',
          current_task: null,
          next_task: null,
          queue: [],
          history: [],
          session_id: key,
          rust_status: s.status,
        };
      }
      map[key] = unified;
      if (cleanTty) {
        map[cleanTty] = unified;
        map[`/dev/${cleanTty}`] = unified;
      }
      if (s.tty) {
        map[s.tty] = unified;
      }
    }

    return map;
  }, [nativeSessions, sidecarTerminals, previewMode, previewTerminals]);

  // Continuously feed Jarvis SessionContextStore across ALL views (not just when DashboardView is open)
  useEffect(() => {
    const currentActiveWs = workspaces.find((w) => w.id === activeWsId);
    sessionContextStore.syncAllFromApp(unifiedTerminals, workspaces, currentActiveWs);
    if (previewMode) {
      for (const [tty, files] of Object.entries(PREVIEW_TOUCHED_FILES)) {
        const ctx = sessionContextStore.get(tty);
        if (ctx && ctx.relevantFiles.length === 0) {
          ctx.relevantFiles.push(...files);
        }
      }
    }
  }, [unifiedTerminals, workspaces, activeWsId, previewMode]);

  const handleNotificationNavigate = useCallback((wsId: string, tty: string) => {
    setActiveWsId(wsId);
    setFocusedTerminal(tty);
    setView('workspace');
  }, []);

  const notificationsState = useWorkspaceNotifications({
    workspaces: visibleWorkspaces,
    terminals: unifiedTerminals,
    activeWorkspaceId: activeWorkspace?.id,
    onToast: showToast,
    onNavigate: handleNotificationNavigate,
  });

  const openRenameModal = useCallback((tty: string) => {
    let currentLabel = '';
    for (const w of workspaces) {
      const p = w.panes.find((x) => x.tty === tty || x.id === tty)
        || w.idePanes?.find((x) => x.tty === tty || x.id === tty);
      if (p?.label) {
        currentLabel = p.label;
        break;
      }
    }
    if (!currentLabel) {
      const entry = unifiedTerminals[tty];
      currentLabel =
        entry?.opencode_status?.session_title ||
        entry?.session_name ||
        entry?.pane_title ||
        '';
    }
    setRenameModalTty(tty);
    setRenameModalDraft(currentLabel);
  }, [workspaces, unifiedTerminals]);

  const handleAutoRenameSession = useCallback(async (tty: string) => {
    if (!tty || renameModalBusy) return;
    setRenameModalBusy(true);
    try {
      const lines = TerminalManager.lastLines(tty, 200);
      const entry = unifiedTerminals[tty];
      const cli = entry?.cli || TerminalManager.get(tty)?.detectedCli || '';
      const title = await generateWholeSessionTitleNow(tty, lines.join('\n'), cli);
      if (title) {
        handleRenameTerminalDirect(tty, title);
        setRenameModalTty(null);
        setRenameModalDraft('');
        showToast(`Renamed session: "${title}"`);
      } else {
        showToast('Not enough session context to auto-rename yet', true);
      }
    } catch {
      showToast('Failed to auto-rename session', true);
    } finally {
      setRenameModalBusy(false);
    }
  }, [renameModalBusy, unifiedTerminals, handleRenameTerminalDirect]);

  const commitRenameModal = useCallback(() => {
    if (!renameModalTty) return;
    const trimmed = renameModalDraft.trim();
    if (!trimmed) {
      void handleAutoRenameSession(renameModalTty);
      return;
    }
    handleRenameTerminalDirect(renameModalTty, trimmed);
    setRenameModalTty(null);
    setRenameModalDraft('');
    showToast(`Renamed session: "${trimmed}"`);
  }, [renameModalTty, renameModalDraft, handleAutoRenameSession, handleRenameTerminalDirect]);



  // ── All session IDs for terminal pool (canonical key = Rust session ID) ──
  const allSessionIds = useMemo(() => {
    // Gated on sessionsLoaded and filtered to ids Rust still knows about.
    // pane.tty is persisted in localStorage across launches while Rust mints a
    // fresh id on every boot, so a pre-restart id ("t-47") is a corpse — feeding
    // it to the pool creates an xterm that can only ever report
    // "no session t-47".
    if (!sessionsLoaded) return [];
    const live = new Set(nativeSessions.map((s) => s.id).filter(Boolean));
    if (live.size === 0) return Array.from(live);
    const ids = new Set<string>();
    // Workspace panes hold the Rust session ID as pane.tty (set by boot effect)
    for (const ws of workspaces) {
      for (const p of ws.panes) {
        if (p.tty && live.has(p.tty)) ids.add(p.tty);
      }
      if (ws.idePanes) {
        for (const p of ws.idePanes) {
          if (p.tty && live.has(p.tty)) ids.add(p.tty);
        }
      }
    }
    // Native sessions: prefer the Rust session id (s.id), NOT the OS tty (s.tty)
    for (const s of nativeSessions) {
      if (s.id) ids.add(s.id);
    }
    if (focusedTerminal && live.has(focusedTerminal)) ids.add(focusedTerminal);
    return Array.from(ids);
  }, [workspaces, focusedTerminal, nativeSessions, sessionsLoaded]);

  // Same id set must keep the same array. A fresh array restarts TerminalPool's
  // create effect and hitches the webview on every session-list refresh.
  const sessionKey = allSessionIds.slice().sort().join('\0');
  const stableSessionIds = useMemo(
    () => (sessionKey ? sessionKey.split('\0') : []),
    [sessionKey],
  );

  // ── One-time purge of dead pane.tty values ──
  //
  // Without this a pane whose persisted tty is from a previous run keeps
  // pointing at a session Rust has already discarded. The boot effect only
  // spawns a PTY when tty is null, so that pane stayed BLANK forever and
  // re-failed its attach on every cycle.
  const stalePurged = useRef(false);
  useEffect(() => {
    if (!isTauri() || !sessionsLoaded || stalePurged.current) return;
    // Wait for a *confirmed* list. A rejected terminal_list leaves
    // nativeSessions empty but proves nothing about which ids are dead, and
    // purging then would tear down and respawn every healthy terminal.
    if (!sessionsFetched) return;
    const live = new Set(nativeSessions.map((s) => s.id).filter(Boolean));
    let staleFound = false;
    for (const ws of workspaces) {
      for (const p of ws.panes) {
        if (p.tty && !live.has(p.tty)) { staleFound = true; break; }
      }
      if (ws.idePanes) {
        for (const p of ws.idePanes) {
          if (p.tty && !live.has(p.tty)) { staleFound = true; break; }
        }
      }
      if (staleFound) break;
    }
    if (!staleFound) { stalePurged.current = true; return; }
    stalePurged.current = true;
    console.log('[App] Purging stale pane.tty values (session ids from a previous run)');
    setWorkspaces((prev) =>
      prev.map((w) => ({
        ...w,
        panes: w.panes.map((p) => (p.tty && !live.has(p.tty) ? { ...p, tty: null } : p)),
        idePanes: w.idePanes?.map((p) => (p.tty && !live.has(p.tty) ? { ...p, tty: null } : p)),
      })),
    );
    if (focusedTerminal && !live.has(focusedTerminal)) setFocusedTerminal(null);
  }, [sessionsLoaded, sessionsFetched, nativeSessions, workspaces, focusedTerminal]);

  // ── Workspace handlers ──
  const handleNewWorkspace = useCallback(() => {
    setView('wizard');
  }, []);

  const handleCreateWorkspace = useCallback((config: { name?: string; projectPath?: string; template: TemplateKey; command?: string }) => {
    const cleanPath = config.projectPath?.trim().replace(/^["']|["']$/g, '') || undefined;
    const cleanCmd = config.command?.trim() || undefined;
    const cleanName = config.name?.trim() || undefined;
    const ws = newWorkspace(cleanName, config.template, cleanPath, cleanCmd);
    if (cleanCmd) ws.command = cleanCmd;
    if (cleanPath) ws.projectPath = cleanPath;
    setWorkspaces((prev) => [...prev, ws]);
    setActiveWsId(ws.id);
    setFocusedTerminal(null);
    setView('workspace');
    return ws;
  }, []);

  // ── Developer City hand-offs ─────────────────────────────────────────────
  const cityContinue = useCallback((proj: Project) => {
    // Prefer an existing live session inside this project's folder.
    const key = Object.keys(unifiedTerminals).find((k) => {
      const e = unifiedTerminals[k];
      const cwd = e.cwd || '';
      return cwd !== '' && (e.is_live || e.session_id) &&
        (cwd === proj.path || cwd.startsWith(proj.path + '/') || proj.path.startsWith(cwd));
    });
    if (key) {
      setFocusedTerminal(key);
      setView('workspace');
      return;
    }
    // No session yet: open a fresh workspace pinned to the project path.
    handleCreateWorkspace({ projectPath: proj.path, template: 1 });
  }, [unifiedTerminals, handleCreateWorkspace]);

  const cityNewSession = useCallback((proj: Project) => {
    handleCreateWorkspace({ projectPath: proj.path, template: 1 });
  }, [handleCreateWorkspace]);

  const cityOpenTerminal = useCallback((terminalId: string) => {
    setFocusedTerminal(terminalId);
    setView('workspace');
  }, []);

  const handleCloseWorkspace = useCallback((id: string) => {
    setWorkspaces((prev) => {
      const target = prev.find((w) => w.id === id);
      if (target && isTauri()) {
        const toClose = new Set<string>();
        for (const p of target.panes) {
          if (p.tty) toClose.add(p.tty);
        }
        if (target.idePanes) {
          for (const p of target.idePanes) {
            if (p.tty) toClose.add(p.tty);
          }
        }
        for (const sid of toClose) {
          tauri.close(sid).catch(() => {});
        }
      }
      const next = prev.filter((w) => w.id !== id);
      if (next.length === 0) next.push(newWorkspace());
      return next;
    });
  }, []);

  const handleRenameWorkspace = useCallback((id: string, name: string) => {
    setWorkspaces((prev) => prev.map((w) => w.id === id ? { ...w, name } : w));
  }, []);

  // Upload / clear a workspace's icon (data URL). Mirrored onto the city
  // building by useWorkspaceSync; persisted with the workspace list.
  const handleSetWorkspaceLogo = useCallback((id: string, logo: string | null) => {
    setWorkspaces((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w;
        const next = { ...w };
        if (logo) next.logo = logo;
        else delete next.logo;
        return next;
      }),
    );
  }, []);

  const handleSetProjectPath = useCallback((id: string, path: string) => {
    const cleanPath = path.trim().replace(/^["']|["']$/g, '');
    const basename = cleanPath.split(/[/\\]/).filter(Boolean).pop() || cleanPath;

    // 1. Activate this workspace; stay in IDE view if already in IDE
    setActiveWsId(id);
    setView((prev) => (prev === 'ide' ? 'ide' : 'workspace'));

    // 2. Update workspace metadata and persist
    setWorkspaces((prev) => {
      const next = prev.map((w) => {
        if (w.id !== id) return w;
        return { ...w, projectPath: cleanPath, name: basename };
      });
      persistWorkspaces(next);
      return next;
    });

    // 3. Persist to recent projects
    try {
      const saved = localStorage.getItem('tto-recent-paths');
      const recents: string[] = saved ? JSON.parse(saved) : [];
      const updated = [cleanPath, ...recents.filter((p) => p !== cleanPath)].slice(0, 8);
      localStorage.setItem('tto-recent-paths', JSON.stringify(updated));
    } catch {}

    // 4. Directly synchronize directory for all running terminals in this workspace
    const ws = workspaces.find((w) => w.id === id);
    if (ws) {
      const liveTtys = [
        ...ws.panes.map((p) => p.tty),
        ...(ws.idePanes || []).map((p) => p.tty),
      ].filter((t): t is string => Boolean(t));

      if (liveTtys.length > 0) {
        for (const tty of liveTtys) {
          try {
            TerminalManager.write(tty, `cd "${cleanPath}"\r`);
          } catch (e) {
            console.error('[App] Failed to auto-cd terminal:', e);
          }
        }
        // Focus the first live terminal so user is immediately in terminal
        setFocusedTerminal(liveTtys[0]);
      }
    }

    showToast(`Opened project: ${basename}`);
  }, [workspaces, showToast, persistWorkspaces]);

  const handleOpenProjectFolder = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const path = await tauri.pickFolder();
      if (!path) return;
      const cleanPath = path.trim().replace(/^["']|["']$/g, '');
      const basename = cleanPath.split(/[/\\]/).filter(Boolean).pop() || cleanPath;

      const existing = workspaces.find((w) => w.projectPath === cleanPath);
      if (existing) {
        handleSetProjectPath(existing.id, cleanPath);
      } else {
        handleCreateWorkspace({
          projectPath: cleanPath,
          template: 4,
        });
        showToast(`Opened project: ${basename}`);
      }
    } catch (err) {
      console.error('[App] pickFolder failed:', err);
    }
  }, [workspaces, handleSetProjectPath, handleCreateWorkspace, showToast]);

  // ── Close a terminal card (grid tile / pane tab) ───────────────────
  const handleRemovePane = useCallback((paneId: string) => {
    setExpandedPane((ep) => (ep === paneId ? null : ep));
    setSelectedPane((sp) => (sp === paneId ? null : sp));
    const pane = workspaces
      .flatMap((w) => w.panes)
      .find((p) => p.id === paneId);
    if (!pane) return;
    const tty = pane.tty;
    // Drop the pane from workspace layout or convert to empty slot if within template
    setWorkspaces((prev) => {
      const next = prev.map((w) => {
        if (!w.panes.some((p) => p.id === paneId)) return w;
        if (w.panes.length > (w.template || 2)) {
          return { ...w, panes: w.panes.filter((p) => p.id !== paneId) };
        }
        return {
          ...w,
          panes: w.panes.map((p) => (
            p.id === paneId ? { id: p.id, tty: null, sizeMode: p.sizeMode } : p
          )),
        };
      });
      persistWorkspaces(next);
      return next;
    });
    if (tty && isTauri()) {
      // terminal_close kills the PTY process and makes Rust drop the
      // session. Without it the session stays in the Rust registry and
      // the pool keeps the card alive.
      tauri.close(tty).catch((err) =>
        console.error(`[App] terminal_close FAILED for ${tty}:`, err));
      // Rust never emits `terminal:session-changed`, so nativeSessions
      // — the only source that feeds session ids into the pool — must be
      // pruned locally. Otherwise the id stays in allSessionIds and the
      // pool's cleanup loop never disposes the card.
      setNativeSessions((prev) => prev.filter((s) => s.id !== tty));
    }
    if (tty && focusedTerminal === tty) {
      const remainingTtys = workspaces
        .flatMap((w) => w.panes)
        .map((p) => p.tty)
        .filter((t): t is string => Boolean(t && t !== tty));
      setFocusedTerminal(remainingTtys[0] || null);
    }
  }, [workspaces, focusedTerminal, persistWorkspaces]);

  // ── Reorder / Splice panes within grid via drag-and-drop ──────────────
  const handleReorderPanes = useCallback((
    workspaceId: string,
    fromPaneOrIndex: string | number,
    toPaneOrIndex: string | number,
    position: 'before' | 'after' | 'swap' = 'after'
  ) => {
    setWorkspaces((prev) => {
      const next = prev.map((w) => {
        if (w.id !== workspaceId) return w;
        const newPanes = [...w.panes];

        const fromIdx = typeof fromPaneOrIndex === 'string'
          ? newPanes.findIndex((p) => p.id === fromPaneOrIndex || p.tty === fromPaneOrIndex)
          : fromPaneOrIndex;
        const rawToIdx = typeof toPaneOrIndex === 'string'
          ? newPanes.findIndex((p) => p.id === toPaneOrIndex || p.tty === toPaneOrIndex)
          : toPaneOrIndex;

        if (fromIdx < 0 || fromIdx >= newPanes.length) return w;
        if (typeof toPaneOrIndex === 'string' && rawToIdx < 0) return w;
        if (fromIdx === rawToIdx && position !== 'swap') return w;

        if (position === 'swap') {
          let dest = rawToIdx;
          if (typeof toPaneOrIndex === 'number') {
            while (newPanes.length <= toPaneOrIndex) {
              // Claim pad ids so the boot effect does not spawn PTYs for
              // ghost-drop padding. Empty pads stay empty; only + / ⌘T spawn.
              const id = `p-${w.id}-${newPanes.length}-${Date.now().toString(36)}`;
              bootCreated.current.add(id);
              newPanes.push({ id, tty: null });
            }
            dest = toPaneOrIndex;
          }
          if (dest < 0 || dest >= newPanes.length || dest === fromIdx) return w;
          const tmp = newPanes[fromIdx];
          newPanes[fromIdx] = newPanes[dest];
          newPanes[dest] = tmp;
          return { ...w, panes: newPanes };
        }

        const [moved] = newPanes.splice(fromIdx, 1);

        const targetIdx = typeof toPaneOrIndex === 'string'
          ? newPanes.findIndex((p) => p.id === toPaneOrIndex || p.tty === toPaneOrIndex)
          : (toPaneOrIndex > fromIdx ? toPaneOrIndex - 1 : toPaneOrIndex);

        if (targetIdx === -1) {
          // If target is no longer found, restore moved element at its original index
          newPanes.splice(fromIdx, 0, moved);
          return w;
        } else {
          const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
          newPanes.splice(Math.max(0, Math.min(newPanes.length, insertIdx)), 0, moved);
        }

        return { ...w, panes: newPanes };
      });
      persistWorkspaces(next);
      return next;
    });
  }, [persistWorkspaces]);

  // ── Close a terminal by tty (sidebar) — kills the PTY and drops its pane ──
  const handleCloseTerminal = useCallback((tty: string) => {
    const pane = workspaces
      .flatMap((w) => w.panes)
      .find((p) => p.tty === tty);
    if (pane) {
      // Reuse the full pane-close chain (pane removal, PTY kill, pool pruning).
      handleRemovePane(pane.id);
      return;
    }
    // Native session with no layout entry (shouldn't normally happen):
    // close it directly so no orphaned PTY lingers.
    if (isTauri()) {
      tauri.close(tty).catch((err) =>
        console.error(`[App] terminal_close FAILED for ${tty}:`, err));
      setNativeSessions((prev) => prev.filter((s) => s.id !== tty));
    }
    if (focusedTerminal === tty) setFocusedTerminal(null);
  }, [workspaces, handleRemovePane, focusedTerminal]);

  // ── Add a terminal card (grid tile / pane) ──────────────────────────
  // Spawns a fresh Rust PTY for the active workspace and links it to a new
  // pane. The pane is claimed in `bootCreated` up front so the boot effect
  // does not ALSO spawn a second PTY for it (which would double-create).
  const handleAddPane = useCallback(async (targetSlotIndex?: number) => {
    const ws = activeWorkspace;
    if (!ws || (!isTauri() && !previewMode)) return;

    if (view === 'grid') {
      const activeCount = ws.panes.filter((p) => p.tty).length;
      if (activeCount >= 16) {
        showToast('Maximum of 16 terminals reached in Grid view', true);
        return;
      }
    }

    let slotIdx = targetSlotIndex;
    if (typeof slotIdx !== 'number' && view === 'grid') {
      const templateCount = Math.min(16, ws.template || 4);
      const rawPanes = ws.panes || [];
      const totalSlots = Math.min(16, Math.max(templateCount, rawPanes.length));
      for (let i = 0; i < totalSlots; i++) {
        const p = rawPanes[i];
        if (!p || !p.tty) {
          slotIdx = i;
          break;
        }
      }
    }

    let paneId: string;
    if (typeof slotIdx === 'number') {
      if (ws.panes[slotIdx] && !ws.panes[slotIdx].tty) {
        paneId = ws.panes[slotIdx].id;
      } else {
        paneId = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        setWorkspaces((prev) => {
          const next = prev.map((w) => {
            if (w.id !== ws.id) return w;
            const newPanes = [...w.panes];
            while (newPanes.length < slotIdx!) {
              const padId = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
              bootCreated.current.add(padId);
              newPanes.push({ id: padId, tty: null });
            }
            if (slotIdx! < newPanes.length) {
              newPanes[slotIdx!] = { id: paneId, tty: null };
            } else {
              newPanes.push({ id: paneId, tty: null });
            }
            return { ...w, panes: newPanes };
          });
          persistWorkspaces(next);
          return next;
        });
      }
    } else {
      paneId = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      setWorkspaces((prev) => {
        const next = prev.map((w) =>
          w.id === ws.id ? { ...w, panes: [...w.panes, { id: paneId, tty: null }] } : w);
        persistWorkspaces(next);
        return next;
      });
    }
    bootCreated.current.add(paneId);

    // Loopback browser preview: synthesize an in-memory pane & UnifiedTerminal without localStorage writes
    if (!isTauri() && previewMode) {
      const sid = `preview-tty-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const nextNum = ws.panes.filter((p) => p.tty).length + 1;
      const label = `Preview Agent · ${nextNum}`;
      const synth: UnifiedTerminal = {
        tty: sid,
        session_id: sid,
        agent: 'shell',
        cli: 'shell',
        cwd: ws.projectPath || '/Users/dev/tto-golden',
        is_live: true,
        tokens: { tokens_input: 0, tokens_output: 0, cost: 0, model: '', session_title: label },
        session_name: label,
        window_name: 'main',
        pane_title: label,
        session_context: '',
        session_summary: label,
        pending_cli: false,
        live_output: 'Interactive preview terminal ready.\n$ ',
        suggested_task: '',
        registered_at: Math.floor(Date.now() / 1000),
        current_task: null,
        next_task: null,
        queue: [],
        history: [],
        rust_status: 'running',
      };
      setPreviewTerminals((prev) => ({ ...prev, [sid]: synth }));
      setWorkspaces((prev) =>
        prev.map((w) =>
          w.id === ws.id
            ? {
                ...w,
                panes: w.panes.map((pp) => (pp.id === paneId ? { ...pp, tty: sid, label } : pp)),
              }
            : w,
        ),
      );
      setFocusedTerminal(sid);
      setSelectedPane(paneId);
      setExpandedPane((ep) => (ep !== null ? paneId : ep));
      showToast(`Spawned ${label} (preview)`);
      return;
    }

    try {
      const rawCmd = ws.command?.trim() || '';
      const cleanCmd = BARE_SHELLS.includes(rawCmd) ? undefined : (rawCmd || undefined);
      const created = await tauri.create(
        ws.projectPath || undefined, ws.id, INITIAL_TERMINAL_COLS, INITIAL_TERMINAL_ROWS, cleanCmd);
      const sid = (created as { id?: string; tty?: string })?.id ||
                  (created as { tty?: string })?.tty;
      if (!sid) return;
      // Link the spawned session to the pane and focus it.
      setWorkspaces((prev) => {
        const next = prev.map((w) =>
          w.id === ws.id
            ? { ...w, panes: w.panes.map((pp) => (pp.id === paneId ? { ...pp, tty: sid } : pp)) }
            : w);
        persistWorkspaces(next);
        return next;
      });
      setFocusedTerminal(sid);
      setSelectedPane(paneId);
      setTimeout(() => {
        try {
          TerminalManager.get(sid)?.term.focus();
        } catch {}
      }, 60);
      // Re-fetch so the new session shows up in the pool.
      const refreshed = await tauri.list();
      if (Array.isArray(refreshed)) setNativeSessions(refreshed as unknown as NativeSessionEntry[]);
    } catch (err) {
      console.error('[App] handleAddPane: PTY create failed:', err);
    }
  }, [activeWorkspace, view, previewMode, persistWorkspaces, showToast]);

  // ── Dedicated IDE Terminal Handlers ─────────────────────────────────
  const handleAddIdeTerminal = useCallback(async (): Promise<string | undefined> => {
    const ws = activeWorkspace;
    if (!ws || !isTauri()) return;
    const idePaneId = `ide-${ws.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    bootCreated.current.add(idePaneId);
    const count = (ws.idePanes?.length || 0) + 1;
    const tempPane: Pane = {
      id: idePaneId,
      tty: null,
      label: `IDE Terminal ${count}`,
    };
    setWorkspaces((prev) =>
      prev.map((w) =>
        w.id === ws.id ? { ...w, idePanes: [...(w.idePanes || []), tempPane] } : w
      )
    );
    try {
      const created = await tauri.create(ws.projectPath || undefined, ws.id, INITIAL_TERMINAL_COLS, INITIAL_TERMINAL_ROWS, undefined);
      const sid = (created as { id?: string; tty?: string })?.id ||
                  (created as { tty?: string })?.tty;
      if (!sid) return;
      setWorkspaces((prev) =>
        prev.map((w) =>
          w.id === ws.id
            ? {
                ...w,
                idePanes: (w.idePanes || []).map((pp) =>
                  pp.id === idePaneId ? { ...pp, tty: sid } : pp
                ),
              }
            : w
        )
      );
      const refreshed = await tauri.list();
      if (Array.isArray(refreshed)) setNativeSessions(refreshed as unknown as NativeSessionEntry[]);
      return sid;
    } catch (err) {
      console.error('[App] handleAddIdeTerminal failed:', err);
    }
  }, [activeWorkspace]);

  const handleRemoveIdeTerminal = useCallback(async (tty: string) => {
    const ws = activeWorkspace;
    if (!ws) return;
    if (isTauri()) {
      tauri.close(tty).catch((err) =>
        console.error(`[App] tauri.close FAILED for IDE terminal ${tty}:`, err));
      setNativeSessions((prev) => prev.filter((s) => s.id !== tty));
    }
    setWorkspaces((prev) =>
      prev.map((w) =>
        w.id === ws.id
          ? {
              ...w,
              idePanes: (w.idePanes || []).filter((p) => p.tty !== tty),
            }
          : w
      )
    );
  }, [activeWorkspace]);

  const handleOpenFile = useCallback((path: string, name: string) => {
    setOpenFiles((prev) => {
      if (prev.some((f) => f.path === path)) return prev;
      return [...prev, { path, name }];
    });
    setActiveFile(path);
    setViewMode('split');
    setEditorPopupOpen(true);
  }, []);

  const handleCloseFile = useCallback((path: string) => {
    setOpenFiles((prev) => {
      const next = prev.filter((f) => f.path !== path);
      if (activeFile === path) {
        setActiveFile(next.length > 0 ? next[next.length - 1].path : null);
      }
      return next;
    });
  }, [activeFile]);

  const handleMarkFileDirty = useCallback((path: string, dirty: boolean) => {
    setOpenFiles((prev) => prev.map((f) => f.path === path ? { ...f, dirty } : f));
  }, []);

  const handleSaveFile = useCallback(async (path: string, content: string) => {
    await putFile(path, content);
    setOpenFiles((prev) => prev.map((f) => f.path === path ? { ...f, dirty: false } : f));
  }, []);

  // ── Workbench Stage / Rail / Notch / Command Palette Handlers ──
  const activeWorkspaceAgents = useMemo(
    () => getOrderedWorkspaceAgents(activeWorkspace, unifiedTerminals),
    [activeWorkspace, unifiedTerminals],
  );
  const activeBlockerCount = useMemo(
    () => activeWorkspaceAgents.filter((a) => a.isBlocker).length,
    [activeWorkspaceAgents],
  );

  const handleSetLayoutPreset = useCallback((preset: LayoutPreset) => {
    updateNotchState((prev) => ({ ...prev, layoutPreset: preset }));
    setExpandedPane((ep) => (ep !== null ? null : ep));
  }, []);

  const handleShortcutLayoutPreset = useCallback(
    (preset: LayoutPreset) => {
      handleSetLayoutPreset(preset);
      if (view !== 'grid') {
        preserveSelectionOnViewSwitchRef.current = true;
        handleSetView('grid');
      }
      showToast(`Layout: ${presetLabel(preset)}`);
    },
    [handleSetLayoutPreset, view, handleSetView, showToast],
  );

  const handleSetRightRailOpen = useCallback((open: boolean) => {
    updateNotchState((prev) => ({ ...prev, rightRailOpen: open }));
  }, []);

  const handleSetRightRailTab = useCallback((tab: RightRailTab) => {
    updateNotchState((prev) => ({ ...prev, rightRailTab: tab }));
  }, []);

  const handleToggleRightRail = useCallback(() => {
    updateNotchState((prev) => ({ ...prev, rightRailOpen: !prev.rightRailOpen }));
  }, []);

  const handleToggleRightRailTab = useCallback(() => {
    updateNotchState((prev) => ({
      ...prev,
      rightRailOpen: true,
      rightRailTab: prev.rightRailTab === 'agents' ? 'inspector' : 'agents',
    }));
  }, []);

  const handleCycleNotchMode = useCallback(() => {
    updateNotchState((prev) => {
      if (prev.mode === 'orb') {
        const nextMode = prev.lastExpanded || 'island';
        let nextDock = prev.dock;
        if (prev.dock === 'tl' || prev.dock === 'bl') {
          nextDock = nextMode === 'rail' ? 'left' : prev.dock === 'tl' ? 'top' : 'bottom';
        } else if (prev.dock === 'tr' || prev.dock === 'br') {
          nextDock = nextMode === 'rail' ? 'right' : prev.dock === 'tr' ? 'top' : 'bottom';
        }
        return {
          ...prev,
          mode: nextMode,
          dock: nextDock,
          lastExpanded: nextMode,
        };
      }
      return {
        ...prev,
        mode: 'orb',
        lastExpanded: prev.mode === 'rail' ? 'rail' : 'island',
      };
    });
  }, []);

  const handleSelectGridAgentIndex = useCallback(
    (index: number): boolean => {
      const ordered = getOrderedWorkspaceAgents(activeWorkspace, unifiedTerminals);
      const target = ordered[index];
      if (!target) return false;
      setFocusedTerminal(target.pane.tty);
      setSelectedPane(target.pane.id);
      if (expandedPane !== null) {
        setExpandedPane(target.pane.id);
      }
      if (isTauri()) {
        try {
          TerminalManager.focus(target.pane.tty);
        } catch {}
      }
      showToast(`Focused #${index + 1} · ${target.displayName} (⌘${index + 1})`);
      return true;
    },
    [activeWorkspace, unifiedTerminals, expandedPane, showToast],
  );

  const handleToggleZoom = useCallback(() => {
    const ordered = getOrderedWorkspaceAgents(activeWorkspace, unifiedTerminals);
    const resolvedTarget =
      (selectedPane ? ordered.find((a) => a.pane.id === selectedPane) : undefined) ||
      (focusedTerminal ? ordered.find((a) => a.pane.tty === focusedTerminal) : undefined) ||
      ordered[0];

    if (view !== 'grid') {
      if (!resolvedTarget) {
        showToast('No active terminals to zoom', true);
        return;
      }
      preserveSelectionOnViewSwitchRef.current = true;
      setSelectedPane(resolvedTarget.pane.id);
      setFocusedTerminal(resolvedTarget.pane.tty);
      setExpandedPane(resolvedTarget.pane.id);
      handleSetView('grid');
      if (isTauri()) {
        try {
          TerminalManager.focus(resolvedTarget.pane.tty);
        } catch {}
      }
      showToast(`Zoomed ${resolvedTarget.displayName} (⌘⇧Z)`);
      return;
    }

    if (expandedPane) {
      setExpandedPane(null);
      showToast('Restored stage layout (⌘⇧Z)');
      return;
    }

    if (resolvedTarget) {
      setSelectedPane(resolvedTarget.pane.id);
      setFocusedTerminal(resolvedTarget.pane.tty);
      setExpandedPane(resolvedTarget.pane.id);
      if (isTauri()) {
        try {
          TerminalManager.focus(resolvedTarget.pane.tty);
        } catch {}
      }
      showToast(`Zoomed ${resolvedTarget.displayName} (⌘⇧Z)`);
    }
  }, [activeWorkspace, unifiedTerminals, selectedPane, focusedTerminal, view, expandedPane, handleSetView, showToast]);

  const handleJumpToBlocker = useCallback(() => {
    const ordered = getOrderedWorkspaceAgents(activeWorkspace, unifiedTerminals);
    const next = findNextBlocker(ordered, selectedPane ?? focusedTerminal ?? null);
    if (!next) {
      showToast('No active blockers');
      return;
    }
    if (view !== 'grid') {
      preserveSelectionOnViewSwitchRef.current = true;
    }
    setSelectedPane(next.pane.id);
    setFocusedTerminal(next.pane.tty);
    if (expandedPane !== null) {
      setExpandedPane(next.pane.id);
    }
    if (view !== 'grid') {
      handleSetView('grid');
    }
    if (isTauri()) {
      try {
        TerminalManager.focus(next.pane.tty);
      } catch {}
    }
    showToast(`Blocker [${next.tier}] · ${next.displayName}`);
  }, [activeWorkspace, unifiedTerminals, selectedPane, focusedTerminal, view, expandedPane, handleSetView, showToast]);

  const handleSelectPaletteAgent = useCallback(
    (wsId: string, paneId: string, tty: string) => {
      if (wsId !== activeWsId) {
        preserveSelectionOnWsSwitchRef.current = true;
        if (view !== 'grid') {
          preserveSelectionOnViewSwitchRef.current = true;
        }
        setActiveWsId(wsId);
        setExpandedPane(null);
        setSelectedPane(paneId);
        setFocusedTerminal(tty);
        if (view !== 'grid') {
          handleSetView('grid');
        }
      } else {
        if (view !== 'grid') {
          preserveSelectionOnViewSwitchRef.current = true;
        }
        setSelectedPane(paneId);
        setFocusedTerminal(tty);
        if (expandedPane !== null) {
          setExpandedPane(paneId);
        }
        if (view !== 'grid') {
          handleSetView('grid');
        }
      }
      if (isTauri()) {
        try {
          TerminalManager.focus(tty);
        } catch {}
      }
    },
    [activeWsId, view, expandedPane, handleSetView],
  );

  const handleClearActiveTerminal = useCallback(() => {
    if (focusedTerminal) {
      TerminalManager.clear(focusedTerminal);
      showToast('Cleared active terminal');
    } else {
      showToast('No active terminal to clear', true);
    }
  }, [focusedTerminal, showToast]);

  // ── Universal Global Shortcuts ──
  useGlobalShortcuts({
    view,
    onView: handleSetView,
    activeWorkspace,
    focusedTerminal,
    selectedPane,
    expandedPane,
    onSelectTerminal: setFocusedTerminal,
    onSelectPane: setSelectedPane,
    onExpandPane: setExpandedPane,
    onAddPane: handleAddPane,
    onRemovePane: handleRemovePane,
    onAddIdeTerminal: handleAddIdeTerminal,
    onRenameTerminal: openRenameModal,
    onToast: showToast,
    commandPaletteOpen,
    onCloseCommandPalette: () => setCommandPaletteOpen(false),
    onToggleCommandPalette: () => setCommandPaletteOpen((o) => !o),
    onSetLayoutPreset: handleShortcutLayoutPreset,
    onToggleZoom: handleToggleZoom,
    onJumpToBlocker: handleJumpToBlocker,
    onToggleRightRail: handleToggleRightRail,
    onToggleRightRailTab: handleToggleRightRailTab,
    onCycleNotchMode: handleCycleNotchMode,
    onSelectGridAgentIndex: handleSelectGridAgentIndex,
  });

  // ── Drag & Drop file handler for terminals ──
  const handleDropToTerminal = useCallback(async (sessionId: string, paths: string[]) => {
    if (!sessionId || paths.length === 0) return;
    try {
      if (isTauri()) {
        await tauri.dropFiles(sessionId, paths);
      } else {
        const escaped = paths.map((p) => shellQuotePath(p)).join(' ');
        TerminalManager.write(sessionId, escaped);
      }

      const count = paths.length;
      const firstName = paths[0].split('/').filter(Boolean).pop() || paths[0];
      const msg = count === 1 ? `Dropped "${firstName}" into terminal` : `Dropped ${count} files into terminal`;
      showToast(msg, false);

      // Add attached file chips
      const chipId = Date.now();
      const newChips: DropChip[] = paths.map((p, idx) => ({
        id: chipId + idx,
        kind: 'file',
        name: p.split('/').filter(Boolean).pop() || p,
        fullPath: p,
        terminalId: sessionId,
        terminalLabel: sessionId,
      }));

      setDropChips((prev) => {
        const existing = prev[sessionId] || [];
        return {
          ...prev,
          [sessionId]: [...existing, ...newChips].slice(-8),
        };
      });

      // Auto dismiss after 90 seconds
      setTimeout(() => {
        setDropChips((prev) => {
          const cur = prev[sessionId];
          if (!cur) return prev;
          const ids = new Set(newChips.map((c) => c.id));
          return { ...prev, [sessionId]: cur.filter((c) => !ids.has(c.id)) };
        });
      }, 90000);
    } catch (err: any) {
      console.error('[App] handleDropToTerminal failed:', err);
      showToast(`Failed to drop file: ${err?.message || err}`, true);
    }
  }, []);

  const handleDismissChip = useCallback((id: number) => {
    setDropChips((prev) => {
      const next: Record<string, DropChip[]> = {};
      for (const [k, v] of Object.entries(prev)) {
        next[k] = v.filter((c) => c.id !== id);
      }
      return next;
    });
  }, []);

  const handleClearChips = useCallback((sessionId: string) => {
    setDropChips((prev) => ({ ...prev, [sessionId]: [] }));
  }, []);

  // Listen for native OS file drag & drop events from Tauri (Finder drops)
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    (async () => {
      try {
        unlisten = await listenEvent('tto://drag-drop', (payload: any) => {
          const paths = payload?.paths || [];
          if (!paths.length) return;
          const targetSession = focusedTerminal ||
            activeWorkspace?.panes?.find((p) => p.tty)?.tty ||
            workspaces.flatMap((w) => w.panes).find((p) => p.tty)?.tty;
          if (targetSession) {
            handleDropToTerminal(targetSession, paths);
          }
        });
      } catch (err) {
        console.warn('[App] Failed to listen to tto://drag-drop:', err);
      }
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, [focusedTerminal, activeWorkspace, workspaces, handleDropToTerminal]);

  // ── Skydive / TTO Internal Action Bus handlers (ref-stable, registered once) ──
  const skydiveRef = useRef({
    workspaces,
    activeWsId,
    activeWorkspace,
    view,
    unifiedTerminals,
    focusedTerminal,
    expandedPane,
    selectedPane,
    sidebarOpen,
    openFiles,
    activeFile,
    commandPaletteOpen,
    renameModalTty,
    editorPopupOpen,
    notificationsState,
    handleCreateWorkspace,
    handleCloseWorkspace,
    handleRenameWorkspace,
    handleSetWorkspaceTemplate,
    handleSetView,
    handleAddPane,
    handleCloseTerminal,
    handleRemoveIdeTerminal,
    handleReorderPanes,
    handleRenameTerminalDirect,
    handleToggleZoom,
    handleOpenFile,
    handleCloseFile,
    handleSaveFile,
    handleDropToTerminal,
    handleToggleRightRail,
    handleSetRightRailOpen,
    handleSetRightRailTab,
    handleCycleNotchMode,
    handleSetLayoutPreset,
    handleJumpToBlocker,
    handleClearActiveTerminal,
    setTheme,
    setSettingsInitialTab,
    setCommandPaletteOpen,
    setSidebarOpen,
    setRenameModalTty,
    setEditorPopupOpen,
    setActiveWsId,
    setExpandedPane,
    setSelectedPane,
    setFocusedTerminal,
    showToast,
  });

  useEffect(() => {
    skydiveRef.current = {
      workspaces,
      activeWsId,
      activeWorkspace,
      view,
      unifiedTerminals,
      focusedTerminal,
      expandedPane,
      selectedPane,
      sidebarOpen,
      openFiles,
      activeFile,
      commandPaletteOpen,
      renameModalTty,
      editorPopupOpen,
      notificationsState,
      handleCreateWorkspace,
      handleCloseWorkspace,
      handleRenameWorkspace,
      handleSetWorkspaceTemplate,
      handleSetView,
      handleAddPane,
      handleCloseTerminal,
      handleRemoveIdeTerminal,
      handleReorderPanes,
      handleRenameTerminalDirect,
      handleToggleZoom,
      handleOpenFile,
      handleCloseFile,
      handleSaveFile,
      handleDropToTerminal,
      handleToggleRightRail,
      handleSetRightRailOpen,
      handleSetRightRailTab,
      handleCycleNotchMode,
      handleSetLayoutPreset,
      handleJumpToBlocker,
      handleClearActiveTerminal,
      setTheme,
      setSettingsInitialTab,
      setCommandPaletteOpen,
      setSidebarOpen,
      setRenameModalTty,
      setEditorPopupOpen,
      setActiveWsId,
      setExpandedPane,
      setSelectedPane,
      setFocusedTerminal,
      showToast,
    };
  });

  // Authoritative Skydive settings sync to sidecar
  useEffect(() => {
    const syncToSidecar = async (skydive: ReturnType<typeof loadAiSettings>['skydive']) => {
      try {
        await sessionAuthReady();
        const origin = isTauri() ? await apiBaseAsync() : '';
        const headers = new Headers({ 'Content-Type': 'application/json' });
        const token = getSessionToken();
        if (token) headers.set('X-Task-Orchestrator-Token', token);
        await fetch(`${origin}/api/skydive/config`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            operating_mode: skydive.operatingMode,
            dry_run: skydive.dryRun,
            allow_cloud_fallback: skydive.allowCloudFallback,
            app_allowlist: skydive.appAllowlist,
            wake_phrase: skydive.wakeWordPhrase,
            enabled: skydive.enabled,
          }),
        });
      } catch {
        // Best-effort sync; sidecar may be offline.
      }
    };

    void syncToSidecar(loadAiSettings().skydive);
    return subscribeAiSettings((next) => {
      void syncToSidecar(next.skydive);
    });
  }, []);

  useEffect(() => {
    const getPaneCli = (pane: Pane, term?: UnifiedTerminal, lines: string[] = []): string =>
      resolveCliName(
        term?.cli || pane.cliId || term?.agent,
        pane.label || term?.session_name || term?.pane_title,
        lines,
      );

    const getPaneLabel = (pane: Pane, term?: UnifiedTerminal, cli?: string, idx?: number): string => {
      const explicit = pane.label?.trim() || term?.session_name?.trim() || term?.pane_title?.trim();
      if (explicit) return explicit;
      const baseCli = cli || 'shell';
      return typeof idx === 'number' ? `${baseCli} · ${idx + 1}` : baseCli;
    };

    const getAllWsPanes = (ws: Workspace): Array<{ pane: Pane; source: 'main' | 'ide' }> => [
      ...ws.panes.map((pane) => ({ pane, source: 'main' as const })),
      ...(ws.idePanes ?? []).map((pane) => ({ pane, source: 'ide' as const })),
    ];

    const resolveTargetWorkspace = (opts: { workspaceId?: string; workspaceName?: string }) => {
      const s = skydiveRef.current;
      if (opts.workspaceId) {
        const byId = s.workspaces.find((w) => w.id === opts.workspaceId);
        if (byId) return byId;
      }
      if (opts.workspaceName) {
        const needle = opts.workspaceName.trim().toLowerCase();
        const exact = s.workspaces.find((w) => w.name.toLowerCase() === needle);
        if (exact) return exact;
        const partial = s.workspaces.find((w) => w.name.toLowerCase().includes(needle));
        if (partial) return partial;
      }
      return s.activeWorkspace;
    };

    const resolveTargetPane = (opts: { paneId?: string; label?: string; index?: number }) => {
      const s = skydiveRef.current;
      const wsList = s.activeWorkspace
        ? [s.activeWorkspace, ...s.workspaces.filter((w) => w.id !== s.activeWorkspace!.id)]
        : s.workspaces;

      const describe = (ws: Workspace, pane: Pane, tty: string, source: 'main' | 'ide') => {
        const term = s.unifiedTerminals[tty];
        const cli = getPaneCli(pane, term);
        const list = source === 'ide' ? (ws.idePanes ?? []) : ws.panes;
        const liveIdx = list.filter((p) => Boolean(p.tty)).findIndex((p) => p.id === pane.id);
        const label = getPaneLabel(pane, term, cli, liveIdx >= 0 ? liveIdx : undefined);
        const category = classifyCli(cli);
        const busy = Boolean(
          term?.opencode_status?.state === 'working' || TerminalManager.recentlyActive(tty, 4000),
        );
        return { ws, pane, tty, term, cli, label, category, busy, source };
      };

      if (opts.paneId) {
        for (const ws of wsList) {
          for (const { pane, source } of getAllWsPanes(ws)) {
            if ((pane.id === opts.paneId || pane.tty === opts.paneId) && pane.tty) {
              return describe(ws, pane, pane.tty, source);
            }
          }
        }
      }
      if (opts.label) {
        const needle = opts.label.trim().toLowerCase();
        // Stay strictly inside the active workspace when matching by label/CLI name.
        const labelScope = s.activeWorkspace ? [s.activeWorkspace] : wsList;
        for (const ws of labelScope) {
          for (const { pane, source } of getAllWsPanes(ws)) {
            if (!pane.tty) continue;
            const term = s.unifiedTerminals[pane.tty];
            const resolvedCli = getPaneCli(pane, term);
            const hay = `${pane.label || ''} ${term?.session_name || ''} ${term?.pane_title || ''} ${term?.cli || ''} ${pane.cliId || ''} ${resolvedCli}`.toLowerCase();
            if (hay.includes(needle)) return describe(ws, pane, pane.tty, source);
          }
        }
      }
      if (typeof opts.index === 'number' && s.activeWorkspace) {
        const livePanes = getAllWsPanes(s.activeWorkspace).filter((item) => Boolean(item.pane.tty));
        const item = livePanes[opts.index];
        if (item && item.pane.tty) {
          return describe(s.activeWorkspace, item.pane, item.pane.tty, item.source);
        }
      }
      if (s.focusedTerminal) {
        for (const ws of wsList) {
          for (const { pane, source } of getAllWsPanes(ws)) {
            if (pane.tty === s.focusedTerminal) return describe(ws, pane, pane.tty, source);
          }
        }
      }
      if (s.activeWorkspace) {
        const all = getAllWsPanes(s.activeWorkspace);
        const firstAgent = all.find(({ pane }) => {
          if (!pane.tty) return false;
          const term = s.unifiedTerminals[pane.tty];
          return classifyCli(getPaneCli(pane, term)) === 'agent';
        });
        if (firstAgent && firstAgent.pane.tty) {
          return describe(s.activeWorkspace, firstAgent.pane, firstAgent.pane.tty, firstAgent.source);
        }

        const first = all.find(({ pane }) => Boolean(pane.tty));
        if (first && first.pane.tty) {
          return describe(s.activeWorkspace, first.pane, first.pane.tty, first.source);
        }
      }
      return null;
    };

    const focusTargetPane = (resolved: NonNullable<ReturnType<typeof resolveTargetPane>>) => {
      const s = skydiveRef.current;
      // Never switch views (e.g. away from the user's open workspace into 'grid')
      // when Skydive focuses or operates on a terminal pane.
      if (resolved.ws.id !== s.activeWsId) {
        preserveSelectionOnWsSwitchRef.current = true;
        s.setActiveWsId(resolved.ws.id);
        s.setExpandedPane(null);
      } else if (s.expandedPane !== null && s.expandedPane !== resolved.pane.id) {
        s.setExpandedPane(resolved.pane.id);
      }
      s.setSelectedPane(resolved.pane.id);
      s.setFocusedTerminal(resolved.tty);
      try {
        TerminalManager.focus(resolved.tty);
      } catch {
        // Ignore focus failures for detached terminals.
      }
    };

    const findDesk = async (
      repoPath: string,
      opts: { deskId?: string; branch?: string },
    ): Promise<WorktreeDesk | undefined> => {
      const list = await tauri.worktreeList(repoPath);
      if (opts.deskId) {
        const byId = list.find((d) => d.id === opts.deskId);
        if (byId) return byId;
      }
      if (opts.branch) {
        const needle = opts.branch.trim().toLowerCase();
        return (
          list.find((d) => d.branch.toLowerCase() === needle) ||
          list.find((d) => d.branch.toLowerCase().includes(needle) || d.task_label.toLowerCase().includes(needle))
        );
      }
      return list[0];
    };

    const VALID_TEMPLATES = new Set<TemplateKey>([1, 2, 3, 4, 6, 8, 9, 10, 12, 14, 16]);
    const VALID_SETTINGS_TABS = new Set<'account' | 'plans' | 'appearance' | 'network' | 'system' | 'ai'>([
      'account',
      'plans',
      'appearance',
      'network',
      'system',
      'ai',
    ]);

    const workspaceObserver = () => {
      const s = skydiveRef.current;
      const ws = s.activeWorkspace;
      const combined = ws ? getAllWsPanes(ws) : [];
      return {
        activeWorkspaceId: ws?.id,
        activeWorkspaceName: ws?.name,
        projectPath: ws?.projectPath,
        activeView: s.view,
        focusedTerminal: s.focusedTerminal,
        panes: combined
          .filter((item): item is { pane: Pane & { tty: string }; source: 'main' | 'ide' } => Boolean(item.pane.tty))
          .map(({ pane, source }, idx) => {
            const term = s.unifiedTerminals[pane.tty];
            const isFocused = s.focusedTerminal === pane.tty;
            const lastLines = TerminalManager.lastLines(pane.tty, isFocused ? 80 : 20);
            const cli = getPaneCli(pane, term, lastLines);
            const label = getPaneLabel(pane, term, cli, idx);
            const category = classifyCli(cli);
            const busy = Boolean(
              term?.opencode_status?.state === 'working' || TerminalManager.recentlyActive(pane.tty, 4000),
            );
            return {
              paneId: pane.id,
              tty: pane.tty,
              label,
              cli,
              category,
              busy,
              cwd: term?.cwd || pane.worktreePath || ws?.projectPath,
              lastLines,
              source,
            };
          }),
      };
    };

    useActionBus.getState().setWorkspaceObserver(workspaceObserver);

    useActionBus.getState().registerHandlers({
      'workspace.list': () =>
        skydiveRef.current.workspaces.map((w) => ({
          id: w.id,
          name: w.name,
          projectPath: w.projectPath,
          paneCount: w.panes.filter((p) => Boolean(p.tty)).length,
          idePaneCount: (w.idePanes ?? []).filter((p) => Boolean(p.tty)).length,
        })),

      'workspace.switch': (params) => {
        const s = skydiveRef.current;
        const target =
          (params.workspaceId && s.workspaces.find((w) => w.id === params.workspaceId)) ||
          (params.workspaceName &&
            s.workspaces.find(
              (w) => w.name.toLowerCase() === params.workspaceName!.trim().toLowerCase(),
            )) ||
          (params.workspaceName &&
            s.workspaces.find((w) =>
              w.name.toLowerCase().includes(params.workspaceName!.trim().toLowerCase()),
            ));
        if (!target) {
          throw new Error(
            `Workspace not found: ${params.workspaceName ?? params.workspaceId ?? ''}`,
          );
        }
        s.setActiveWsId(target.id);
        s.showToast(`Switched to workspace "${target.name}"`);
        return { workspaceId: target.id, name: target.name };
      },

      'workspace.create': (params) => {
        const s = skydiveRef.current;
        const ws = s.handleCreateWorkspace({ name: params.name, projectPath: params.path, template: 4 });
        s.showToast(`Created workspace "${ws.name}"`);
        return { workspaceId: ws.id, name: ws.name, path: ws.projectPath };
      },

      'workspace.rename': (params) => {
        const s = skydiveRef.current;
        const target = resolveTargetWorkspace(params);
        if (!target) throw new Error('No matching workspace found to rename');
        s.handleRenameWorkspace(target.id, params.newName);
        s.showToast(`Renamed workspace to "${params.newName}"`);
        return { workspaceId: target.id, oldName: target.name, newName: params.newName };
      },

      'workspace.setTemplate': (params) => {
        const s = skydiveRef.current;
        const ws = s.activeWorkspace;
        if (!ws) throw new Error('No active workspace');
        const candidate = params.template as TemplateKey;
        if (!VALID_TEMPLATES.has(candidate)) {
          throw new Error(`Invalid template "${params.template}". Valid: ${Array.from(VALID_TEMPLATES).join(', ')}`);
        }
        s.handleSetWorkspaceTemplate(ws.id, candidate);
        s.showToast(`Workspace layout template set to ${candidate}`);
        return { workspaceId: ws.id, template: candidate };
      },

      'workspace.close': (params) => {
        const s = skydiveRef.current;
        const target = resolveTargetWorkspace(params);
        if (!target) throw new Error('No matching workspace found to close');
        s.handleCloseWorkspace(target.id);
        s.showToast(`Closed workspace "${target.name}"`);
        return { workspaceId: target.id, name: target.name };
      },

      'view.navigate': (params) => {
        const s = skydiveRef.current;
        const VALID_VIEWS = new Set<View>([
          'workspace',
          'city',
          'colab',
          'grid',
          'dashboard',
          'desks',
          'ide',
          'kanban',
          'cards',
          'planner',
          'agent',
          'devices',
          'django-reviewer',
          'wizard',
          'settings',
        ]);
        const raw = params.view.trim().toLowerCase();
        const normalized =
          raw === 'prime' || raw === 'prime studio'
            ? 'agent'
            : raw === 'skydive' || raw === 'voice'
              ? 'settings'
              : raw === 'terminals'
                ? 'grid'
                : raw === 'worktrees'
                  ? 'desks'
                  : raw;
        if (!VALID_VIEWS.has(normalized as View)) {
          throw new Error(`Unknown view: ${params.view}`);
        }
        const nextView = normalized as View;
        s.handleSetView(nextView);
        return { view: nextView };
      },

      'ui.toggleSidebar': (params) => {
        const s = skydiveRef.current;
        const next = typeof params.open === 'boolean' ? params.open : !s.sidebarOpen;
        s.setSidebarOpen(next);
        return { open: next };
      },

      'ui.toggleRightRail': (params) => {
        const s = skydiveRef.current;
        if (typeof params.open === 'boolean') {
          s.handleSetRightRailOpen(params.open);
          return { open: params.open };
        }
        s.handleToggleRightRail();
        return { toggled: true };
      },

      'ui.setRightRailTab': (params) => {
        const s = skydiveRef.current;
        s.handleSetRightRailTab(params.tab);
        s.handleSetRightRailOpen(true);
        return { tab: params.tab };
      },

      'ui.setNotchMode': (params) => {
        const s = skydiveRef.current;
        if (params.mode === 'cycle') {
          s.handleCycleNotchMode();
          return { mode: 'cycle' };
        }
        if (params.mode === 'expanded') {
          updateNotchState((prev) => ({
            ...prev,
            mode: prev.lastExpanded || 'island',
          }));
          return { mode: 'expanded' };
        }
        updateNotchState((prev) => ({
          ...prev,
          mode: 'orb',
          lastExpanded: prev.mode === 'rail' ? 'rail' : 'island',
        }));
        return { mode: params.mode };
      },

      'ui.setLayoutPreset': (params) => {
        const s = skydiveRef.current;
        const mapped: LayoutPreset =
          params.preset === '3up'
            ? '1plus2'
            : params.preset === '4up'
              ? '2x2'
              : params.preset;
        s.handleSetLayoutPreset(mapped);
        return { preset: params.preset, mapped };
      },

      'ui.openCommandPalette': () => {
        skydiveRef.current.setCommandPaletteOpen(true);
        return { open: true };
      },

      'ui.closeModal': () => {
        const s = skydiveRef.current;
        const bus = useActionBus.getState();
        const closed: string[] = [];
        if (s.commandPaletteOpen) {
          s.setCommandPaletteOpen(false);
          closed.push('commandPalette');
        }
        if (s.renameModalTty) {
          s.setRenameModalTty(null);
          closed.push('renameModal');
        }
        if (s.editorPopupOpen) {
          s.setEditorPopupOpen(false);
          closed.push('editorPopup');
        }
        if (bus.studioOpen) {
          bus.setStudioOpen(false);
          closed.push('wakeWordStudio');
        }
        if (bus.drawerOpen) {
          bus.setDrawerOpen(false);
          closed.push('actionTimeline');
        }
        return { closed };
      },

      'pane.add': async () => {
        await skydiveRef.current.handleAddPane();
        return { ok: true };
      },

      'pane.focus': (params) => {
        const resolved = resolveTargetPane(params);
        if (!resolved) {
          throw new Error('No matching terminal pane found to focus');
        }
        focusTargetPane(resolved);
        return {
          workspaceId: resolved.ws.id,
          paneId: resolved.pane.id,
          tty: resolved.tty,
          label: resolved.label,
          cli: resolved.cli,
          source: resolved.source,
        };
      },

      'pane.observe': (params) => {
        const s = skydiveRef.current;
        const resolved = resolveTargetPane({ paneId: params.paneId, label: params.label });
        const targetTty = resolved?.tty || s.focusedTerminal;
        if (!targetTty) {
          throw new Error('No active terminal pane available to observe');
        }
        const term = s.unifiedTerminals[targetTty];
        const cli = resolved?.cli || resolveCliName(term?.cli || term?.agent, term?.session_name || term?.pane_title);
        const label = resolved?.label || term?.session_name || term?.pane_title || cli;
        const busy =
          resolved?.busy ??
          Boolean(term?.opencode_status?.state === 'working' || TerminalManager.recentlyActive(targetTty, 4000));
        const lines = TerminalManager.lastLines(targetTty, params.lines ?? 30);
        return {
          tty: targetTty,
          label,
          cli,
          busy,
          source: resolved?.source ?? 'main',
          lines,
          text: lines.join('\n'),
        };
      },

      'pane.editInput': async (params) => {
        const s = skydiveRef.current;
        const resolved = resolveTargetPane({ paneId: params.paneId, label: params.label });
        const targetTty = resolved?.tty || s.focusedTerminal;
        if (!targetTty) {
          throw new Error('No active terminal pane available to edit input');
        }
        if (resolved) {
          focusTargetPane(resolved);
        } else {
          try {
            TerminalManager.focus(targetTty);
          } catch {
            // Ignore focus failures for detached terminals.
          }
        }
        await new Promise((r) => setTimeout(r, 60));

        const term = s.unifiedTerminals[targetTty];
        const resolvedCli =
          resolved?.cli || resolveCliName(term?.cli || term?.agent, term?.session_name || term?.pane_title);
        const category = resolved?.category || classifyCli(resolvedCli);
        const targetName = resolved?.label || term?.session_name || term?.pane_title || resolvedCli;
        const count = params.count ?? 1;

        switch (params.operation) {
          case 'clear':
            await TerminalManager.write(targetTty, '\u0015');
            break;
          case 'backspace':
            await TerminalManager.write(targetTty, '\x7f'.repeat(count));
            break;
          case 'delete_word':
            await TerminalManager.write(targetTty, '\u0017'.repeat(count));
            break;
          case 'replace': {
            await TerminalManager.write(targetTty, '\u0015');
            await new Promise((r) => setTimeout(r, 40));
            const nextText = params.text ?? '';
            if (nextText) {
              if (params.submit === false) {
                await TerminalManager.write(targetTty, nextText);
              } else if (category === 'agent') {
                await TerminalManager.sendPrompt(targetTty, nextText);
              } else {
                await TerminalManager.sendCommand(targetTty, nextText);
              }
            } else if (params.submit === true) {
              await TerminalManager.write(targetTty, '\r');
            }
            break;
          }
          case 'interrupt':
            await TerminalManager.write(targetTty, '\u0003');
            break;
          case 'enter':
            await TerminalManager.write(targetTty, '\r');
            break;
          case 'escape':
            await TerminalManager.write(targetTty, '\u001b');
            break;
          case 'arrow_up':
            await TerminalManager.write(targetTty, '\u001b[A'.repeat(count));
            break;
          case 'arrow_down':
            await TerminalManager.write(targetTty, '\u001b[B'.repeat(count));
            break;
          case 'tab':
            await TerminalManager.write(targetTty, '\t');
            break;
        }

        const opLabel = params.operation.replace(/_/g, ' ');
        s.showToast(`Skydive → ${targetName}: ${opLabel}`);
        return {
          tty: targetTty,
          label: targetName,
          cli: resolvedCli,
          operation: params.operation,
          count,
        };
      },

      'pane.sendCommand': async (params) => {
        const s = skydiveRef.current;
        const resolved = resolveTargetPane({ paneId: params.paneId, label: params.label });
        const targetTty = resolved?.tty || s.focusedTerminal;
        if (!targetTty) {
          throw new Error('No active terminal pane available to receive command');
        }
        if (resolved) {
          focusTargetPane(resolved);
        } else {
          try {
            TerminalManager.focus(targetTty);
          } catch {
            // Ignore focus failures for detached terminals.
          }
        }
        await new Promise((r) => setTimeout(r, 60));

        const term = s.unifiedTerminals[targetTty];
        const resolvedCli =
          resolved?.cli || resolveCliName(term?.cli || term?.agent, term?.session_name || term?.pane_title);
        const category = resolved?.category || classifyCli(resolvedCli);
        const targetName = resolved?.label || term?.session_name || term?.pane_title || resolvedCli;

        if (params.submit === false) {
          await TerminalManager.write(targetTty, params.command);
        } else if (category === 'agent') {
          await TerminalManager.sendPrompt(targetTty, params.command);
        } else {
          await TerminalManager.sendCommand(targetTty, params.command);
        }

        await new Promise((r) => setTimeout(r, 120));
        const screenTail = TerminalManager.lastLines(targetTty, 6);

        const preview = params.command.length > 48 ? `${params.command.slice(0, 48)}…` : params.command;
        s.showToast(`Skydive → ${targetName}: "${preview}"`);
        return {
          tty: targetTty,
          label: targetName,
          cli: resolvedCli,
          category,
          command: params.command,
          submitted: params.submit !== false,
          screenTail,
        };
      },

      'pane.rename': (params) => {
        const s = skydiveRef.current;
        const resolved = resolveTargetPane({ paneId: params.paneId, label: params.label });
        const targetId = resolved?.tty || s.focusedTerminal;
        if (!targetId) throw new Error('No matching terminal pane found to rename');
        s.handleRenameTerminalDirect(targetId, params.newName);
        s.showToast(`Renamed pane to "${params.newName}"`);
        return { tty: targetId, newName: params.newName };
      },

      'pane.clear': (params) => {
        const s = skydiveRef.current;
        const resolved = resolveTargetPane({ paneId: params.paneId, label: params.label });
        const targetTty = resolved?.tty || s.focusedTerminal;
        if (!targetTty) {
          s.handleClearActiveTerminal();
          throw new Error('No matching terminal pane found to clear');
        }
        TerminalManager.clear(targetTty);
        s.showToast(`Cleared ${resolved?.label || 'terminal'}`);
        return { tty: targetTty };
      },

      'pane.restart': async (params) => {
        const s = skydiveRef.current;
        const resolved = resolveTargetPane({ paneId: params.paneId, label: params.label });
        const targetTty = resolved?.tty || s.focusedTerminal;
        if (!targetTty) throw new Error('No matching terminal pane found to restart');
        if (!isTauri()) {
          throw new Error('Restarting a PTY requires the native TTO macOS app');
        }
        await tauri.restart(targetTty);
        s.showToast(`Restarted ${resolved?.label || 'terminal'}`);
        return { tty: targetTty, restarted: true };
      },

      'pane.reorder': (params) => {
        const s = skydiveRef.current;
        const ws = s.activeWorkspace;
        if (!ws) throw new Error('No active workspace');
        s.handleReorderPanes(ws.id, params.fromIndex, params.toIndex, 'swap');
        s.showToast(`Reordered pane ${params.fromIndex + 1} ↔ ${params.toIndex + 1}`);
        return { workspaceId: ws.id, fromIndex: params.fromIndex, toIndex: params.toIndex };
      },

      'pane.close': async (params) => {
        const s = skydiveRef.current;
        const resolved = resolveTargetPane({ paneId: params.paneId, label: params.label });
        const targetTty = resolved?.tty || s.focusedTerminal;
        if (!targetTty) {
          throw new Error('No matching terminal pane found to close');
        }
        if (resolved?.source === 'ide') {
          await s.handleRemoveIdeTerminal(targetTty);
        } else {
          s.handleCloseTerminal(targetTty);
        }
        return { tty: targetTty, source: resolved?.source ?? 'main' };
      },

      'pane.zoom': (params) => {
        const s = skydiveRef.current;
        const currentlyZoomed = Boolean(s.expandedPane);
        if (params.zoomed === undefined || params.zoomed !== currentlyZoomed) {
          s.handleToggleZoom();
        }
        return { zoomed: params.zoomed ?? !currentlyZoomed };
      },

      'desk.create': async (params) => {
        const s = skydiveRef.current;
        const repoPath = s.activeWorkspace?.projectPath;
        if (isTauri() && repoPath) {
          try {
            const desk = await tauri.worktreeCreate(repoPath, params.role || 'claude', params.name);
            s.showToast(`Created desk "${desk.task_label}" (${desk.branch})`);
            return { desk, created: true };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            s.showToast(`Could not create worktree desk: ${msg}`, true);
            return { ok: false, error: msg, name: params.name, role: params.role };
          }
        }
        s.handleSetView('desks');
        s.showToast(`Desk "${params.name}" opened in Desks view`);
        return { name: params.name, role: params.role, created: false };
      },

      'desk.openTerminal': async (params) => {
        const s = skydiveRef.current;
        s.handleSetView('desks');
        await s.handleAddPane();
        return { deskId: params.deskId, deskName: params.deskName };
      },

      'desk.list': async () => {
        const s = skydiveRef.current;
        const repoPath = s.activeWorkspace?.projectPath;
        if (!isTauri() || !repoPath) {
          return { desks: [], note: 'Requires native desktop app and active project path' };
        }
        const desks = await tauri.worktreeList(repoPath);
        return { desks, count: desks.length };
      },

      'desk.diff': async (params) => {
        const s = skydiveRef.current;
        const repoPath = s.activeWorkspace?.projectPath;
        if (!isTauri() || !repoPath) throw new Error('Worktree diff requires native desktop app and active git repo');
        const desk = await findDesk(repoPath, params);
        if (!desk) throw new Error(`Desk not found: ${params.branch ?? params.deskId ?? ''}`);
        const diff = await tauri.worktreeDiff(desk.worktree_path, desk.base_branch);
        return diff;
      },

      'desk.merge': async (params) => {
        const s = skydiveRef.current;
        const repoPath = s.activeWorkspace?.projectPath;
        if (!isTauri() || !repoPath) throw new Error('Worktree merge requires native desktop app and active git repo');
        const desk = await findDesk(repoPath, params);
        if (!desk) throw new Error(`Desk not found: ${params.branch ?? params.deskId ?? ''}`);
        const res = await tauri.worktreeMerge(repoPath, desk.worktree_path, desk.branch);
        s.showToast(res.ok ? `Merged desk "${desk.branch}"` : `Merge failed: ${res.message}`, !res.ok);
        return res;
      },

      'desk.remove': async (params) => {
        const s = skydiveRef.current;
        const repoPath = s.activeWorkspace?.projectPath;
        if (!isTauri() || !repoPath) throw new Error('Worktree removal requires native desktop app and active git repo');
        const desk = await findDesk(repoPath, params);
        if (!desk) throw new Error(`Desk not found: ${params.branch ?? params.deskId ?? ''}`);
        await tauri.worktreeRemove(repoPath, desk.worktree_path, desk.branch);
        s.showToast(`Removed desk "${desk.branch}"`);
        return { removed: true, deskId: desk.id, branch: desk.branch };
      },

      'ide.openFile': (params) => {
        const s = skydiveRef.current;
        const parts = params.path.split(/[\\/]/);
        const fileName = parts[parts.length - 1] || params.path;
        s.handleOpenFile(params.path, fileName);
        s.handleSetView('ide');
        return { path: params.path, line: params.line };
      },

      'ide.saveFile': (params) => {
        const s = skydiveRef.current;
        const targetPath = params.path || s.activeFile;
        if (!targetPath) throw new Error('No file specified or currently active to save');
        window.dispatchEvent(new CustomEvent('tto:ide-save-file', { detail: { path: targetPath } }));
        s.showToast(`Save requested for "${targetPath.split(/[\\/]/).pop() || targetPath}"`);
        return { path: targetPath, requested: true };
      },

      'ide.closeFile': (params) => {
        const s = skydiveRef.current;
        const targetPath = params.path || s.activeFile;
        if (!targetPath) throw new Error('No file specified or currently active to close');
        s.handleCloseFile(targetPath);
        return { path: targetPath, closed: true };
      },

      'ide.searchFiles': async (params) => {
        const s = skydiveRef.current;
        const root = s.activeWorkspace?.projectPath || '';
        const res = await searchProjectFiles(root, params.query, 50);
        return res;
      },

      'ide.createFile': async (params) => {
        const s = skydiveRef.current;
        if (params.isDir) {
          await createDir(params.path);
          s.showToast(`Created folder "${params.path}"`);
          return { path: params.path, isDir: true, ok: true };
        }
        await createFile(params.path, params.content ?? '');
        s.showToast(`Created file "${params.path}"`);
        return { path: params.path, isDir: false, ok: true };
      },

      'ide.renameFile': async (params) => {
        const s = skydiveRef.current;
        if (/[\\/]/.test(params.newPath)) {
          const res = await fetchWithTimeout(`${apiBase()}/api/file/rename`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: params.oldPath, new_path: params.newPath }),
          });
          await apiHandle<{ ok: boolean }>(res);
        } else {
          await renameFile(params.oldPath, params.newPath);
        }
        s.showToast(`Renamed "${params.oldPath}" → "${params.newPath}"`);
        return { oldPath: params.oldPath, newPath: params.newPath, ok: true };
      },

      'ide.deleteFile': async (params) => {
        const s = skydiveRef.current;
        try {
          await deleteFile(params.path);
        } catch {
          await deleteDir(params.path);
        }
        s.showToast(`Deleted "${params.path}"`);
        return { path: params.path, deleted: true };
      },

      'ide.dropFileToTerminal': async (params) => {
        const s = skydiveRef.current;
        const resolved = resolveTargetPane({ paneId: params.paneId, label: params.label });
        const targetTty = resolved?.tty || s.focusedTerminal;
        if (!targetTty) throw new Error('No active terminal pane available to receive file');
        await s.handleDropToTerminal(targetTty, [params.path]);
        return { tty: targetTty, path: params.path };
      },

      'blocker.next': () => {
        skydiveRef.current.handleJumpToBlocker();
        return { ok: true };
      },

      'blocker.respond': async (params) => {
        const s = skydiveRef.current;
        s.handleJumpToBlocker();
        await new Promise((r) => setTimeout(r, 60));
        const targetTty = skydiveRef.current.focusedTerminal || s.focusedTerminal;
        if (!targetTty) throw new Error('No active blocker terminal found');
        if (params.submit === false) {
          await TerminalManager.write(targetTty, params.response);
        } else {
          await TerminalManager.sendPrompt(targetTty, params.response);
        }
        s.showToast(`Responded to blocker: "${params.response.slice(0, 48)}"`);
        return { tty: targetTty, response: params.response, submitted: params.submit !== false };
      },

      'notifications.list': () => {
        const list = skydiveRef.current.notificationsState.notifications;
        return list.map((n) => ({
          id: n.id,
          workspaceId: n.workspaceId,
          workspaceName: n.workspaceName,
          tty: n.tty,
          terminalName: n.terminalName,
          status: n.status,
          snippet: n.snippet,
        }));
      },

      'notifications.dismiss': (params) => {
        const s = skydiveRef.current;
        if (params.all) {
          s.notificationsState.clearAll();
          return { dismissed: 'all' };
        }
        if (params.id) {
          s.notificationsState.dismissNotification(params.id);
          return { dismissed: params.id };
        }
        const first = s.notificationsState.notifications[0];
        if (first) {
          s.notificationsState.dismissNotification(first.id);
          return { dismissed: first.id };
        }
        return { dismissed: null };
      },

      'notifications.mute': (params) => {
        const s = skydiveRef.current;
        const currentlyEnabled = isNotificationSoundEnabled();
        const nextMuted = typeof params.muted === 'boolean' ? params.muted : currentlyEnabled;
        setNotificationSoundEnabled(!nextMuted);
        s.showToast(nextMuted ? 'Notifications muted' : 'Notifications unmuted');
        return { muted: nextMuted };
      },

      'theme.set': (params) => {
        const s = skydiveRef.current;
        s.setTheme(params.theme);
        s.showToast(`Theme set to "${params.theme}"`);
        return { theme: params.theme };
      },

      'settings.openTab': (params) => {
        const s = skydiveRef.current;
        const raw = params.tab.trim().toLowerCase();
        const aliasMap: Record<string, 'account' | 'plans' | 'appearance' | 'network' | 'system' | 'ai'> = {
          skydive: 'ai',
          voice: 'ai',
          prime: 'ai',
          theme: 'appearance',
          themes: 'appearance',
          collab: 'network',
          lan: 'network',
          billing: 'plans',
          profile: 'account',
        };
        const resolved = aliasMap[raw] ?? raw;
        if (!VALID_SETTINGS_TABS.has(resolved as 'account' | 'plans' | 'appearance' | 'network' | 'system' | 'ai')) {
          throw new Error(`Unknown settings tab "${params.tab}"`);
        }
        const tab = resolved as 'account' | 'plans' | 'appearance' | 'network' | 'system' | 'ai';
        s.setSettingsInitialTab(tab);
        s.handleSetView('settings');
        return { tab };
      },

      'settings.setSkydive': (params) => {
        const s = skydiveRef.current;
        const current = loadAiSettings();
        const nextOpMode = params.operatingMode as SkydiveOperatingMode | undefined;
        const saved = saveAiSettings({
          ...current,
          skydive: {
            ...current.skydive,
            ...(params.enabled !== undefined ? { enabled: params.enabled } : {}),
            ...(nextOpMode !== undefined ? { operatingMode: nextOpMode } : {}),
            ...(params.dryRun !== undefined ? { dryRun: params.dryRun } : {}),
            ...(params.allowCloudFallback !== undefined
              ? { allowCloudFallback: params.allowCloudFallback }
              : {}),
            ...(params.wakeWordEnabled !== undefined
              ? { wakeWordEnabled: params.wakeWordEnabled }
              : {}),
            ...(params.wakeWordPhrase !== undefined
              ? { wakeWordPhrase: params.wakeWordPhrase }
              : {}),
          },
        });
        s.showToast('Updated Skydive settings');
        return { skydive: saved.skydive };
      },

      'city.selectBuilding': (params) => {
        const s = skydiveRef.current;
        s.handleSetView('city');
        const store = useCityStore.getState();
        const projects = Object.values(store.projects);
        const match =
          (params.projectPath &&
            projects.find((p) => p.path === params.projectPath || p.path.endsWith(params.projectPath!))) ||
          (params.projectName &&
            projects.find((p) => p.name.toLowerCase() === params.projectName!.trim().toLowerCase())) ||
          (params.projectName &&
            projects.find((p) => p.name.toLowerCase().includes(params.projectName!.trim().toLowerCase())));
        if (match) {
          store.selectProject(match.id);
          s.showToast(`Selected "${match.name}" in Developer City`);
          return { selected: true, projectId: match.id, name: match.name, path: match.path };
        }
        return { selected: false, projectName: params.projectName, projectPath: params.projectPath };
      },

      'collab.toggleLan': async (params) => {
        const s = skydiveRef.current;
        let currentLan = false;
        try {
          const current = await getCollabSettings();
          currentLan = Boolean(current.lan_access);
        } catch {
          // Proceed with explicit enabled param or toggle from false.
        }
        const nextEnabled = typeof params.enabled === 'boolean' ? params.enabled : !currentLan;
        const updated = await updateCollabSettings({ lan_access: nextEnabled });
        s.showToast(`LAN collaboration ${updated.lan_access ? 'enabled' : 'disabled'}`);
        return { lanAccess: updated.lan_access };
      },

      'prime.orchestrate': (params) => {
        const s = skydiveRef.current;
        s.handleSetView('agent');
        window.dispatchEvent(
          new CustomEvent('tto:prime-prompt', {
            detail: { prompt: params.prompt, targetTtys: params.targetTtys },
          }),
        );
        s.showToast(`Qwen Prime: ${params.prompt.slice(0, 80)}`);
        return { prompt: params.prompt, targetTtys: params.targetTtys, dispatched: true };
      },

      'screen.capture': async () => {
        if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
          throw new Error('Screen capture requires the native TTO macOS app');
        }
        const { invoke } = await import('@tauri-apps/api/core');
        const res = await invoke<{
          active_app: string;
          width: number;
          height: number;
          thumbnail_b64?: string | null;
          timestamp_ms: number;
        }>('skydive_capture_screen');
        return {
          activeApp: res.active_app,
          width: res.width,
          height: res.height,
          timestampMs: res.timestamp_ms,
          hasImage: Boolean(res.thumbnail_b64),
        };
      },

      'gui.action': async (params) => {
        if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
          throw new Error('Desktop GUI actions require the native TTO macOS app');
        }
        const { invoke } = await import('@tauri-apps/api/core');
        const allowlist = loadAiSettings().skydive.appAllowlist;
        const isUrlTarget = /^https?:\/\//i.test(params.targetLabel.trim());
        if (params.actionType === 'type') {
          return invoke<string>('skydive_gui_action', {
            action: {
              action: 'keystroke',
              app: params.appName,
              text: params.text,
              allowlist,
            },
          });
        }
        if (params.actionType === 'focus' || !params.actionType) {
          if (isUrlTarget) {
            return invoke<string>('skydive_gui_action', {
              action: {
                action: 'open_url',
                url: params.targetLabel.trim(),
                allowlist,
              },
            });
          }
          return invoke<string>('skydive_gui_action', {
            action: {
              action: 'focus_app',
              app: params.appName,
              allowlist,
            },
          });
        }
        throw new Error(
          `Native GUI action "${params.actionType}" is not yet supported on macOS (supported: focus, type)`,
        );
      },

      'skydive.stopAll': async () => {
        const s = skydiveRef.current;
        if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
          try {
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke<boolean>('skydive_set_kill_switch', { killed: true });
          } catch {
            // Best-effort native kill switch sync.
          }
        }
        const activeTtys = new Set<string>();
        if (s.focusedTerminal) activeTtys.add(s.focusedTerminal);
        for (const ws of s.workspaces) {
          for (const { pane } of getAllWsPanes(ws)) {
            if (pane.tty) activeTtys.add(pane.tty);
          }
        }
        for (const tty of activeTtys) {
          try {
            await TerminalManager.write(tty, '\u0003');
          } catch {
            // Ignore individual terminal write failures during emergency stop.
          }
        }
        s.showToast('Skydive emergency stop triggered', true);
        return { stoppedTtys: Array.from(activeTtys) };
      },
    });

    return () => {
      if (useActionBus.getState().workspaceObserver === workspaceObserver) {
        useActionBus.getState().setWorkspaceObserver(null);
      }
    };
  }, []);

  if (!isTauri() && !previewMode && checkingCollabAuth) {
    return (
      <div style={{
        height: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: t.colors.bg.primary,
        color: t.colors.text.secondary,
        fontFamily: t.fontFamily.sans,
        fontSize: 14,
      }}>
        Authenticating session…
      </div>
    );
  }

  if (!isTauri() && !previewMode && !collabSession) {
    return (
      <CollaboratorLoginGate
        onLoginSuccess={(resp) => {
          setCollabSession({
            user: {
              username: resp.username,
              email: resp.email,
              name: resp.name,
              permission: resp.permission,
              allowed_workspaces: resp.allowed_workspaces,
              created_at: Date.now(),
              revoked: false,
            },
            owner: resp.owner || null,
          });
          showToast(`Signed in as ${resp.name || resp.email}`);
        }}
      />
    );
  }

  return (
    <div style={{
      height: '100%', width: '100%', display: 'flex', flexDirection: 'column',
      background: t.colors.bg.primary, color: t.colors.text.primary,
      fontFamily: t.fontFamily.sans,
    }}>
      {!isTauri() && collabSession && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 16px',
          background: 'linear-gradient(90deg, rgba(37,99,235,0.18) 0%, rgba(139,92,246,0.18) 100%)',
          borderBottom: `1px solid ${t.colors.border.subtle}`,
          fontSize: 12,
          color: t.colors.text.secondary,
          zIndex: 100,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{
              display: 'inline-block',
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: '#10b981',
              boxShadow: '0 0 8px #10b981',
            }} />
            <span>
              Collaborating as <strong style={{ color: t.colors.text.primary }}>{collabSession.user.name || collabSession.user.email}</strong>
              <span style={{
                marginLeft: 6,
                padding: '1px 6px',
                borderRadius: 4,
                fontSize: 10,
                textTransform: 'uppercase',
                fontWeight: 700,
                background: collabSession.user.permission === 'admin' ? 'rgba(239,68,68,0.2)' : 'rgba(59,130,246,0.2)',
                color: collabSession.user.permission === 'admin' ? '#f87171' : '#60a5fa',
              }}>
                {collabSession.user.permission}
              </span>
              {collabSession.owner && (
                <span style={{ marginLeft: 8, color: t.colors.text.muted }}>
                  Host: {collabSession.owner.name || collabSession.owner.email || 'Admin'}
                </span>
              )}
            </span>
          </div>
          <button
            onClick={() => {
              if (typeof window !== 'undefined') localStorage.removeItem('tto_collab_token');
              setCollabSession(null);
            }}
            style={{
              background: 'transparent',
              border: `1px solid ${t.colors.border.subtle}`,
              borderRadius: 4,
              padding: '2px 8px',
              color: t.colors.text.muted,
              fontSize: 11,
              cursor: 'pointer',
              transition: 'color 0.15s, border-color 0.15s',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = t.colors.text.primary;
              e.currentTarget.style.borderColor = t.colors.border.primary;
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = t.colors.text.muted;
              e.currentTarget.style.borderColor = t.colors.border.subtle;
            }}
          >
            Sign Out
          </button>
        </div>
      )}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        <Sidebar
            workspaces={visibleWorkspaces}
            activeId={activeWsId}
            activeWorkspace={activeWorkspace}
            onSelectWorkspace={setActiveWsId}
            onRenameWorkspace={handleRenameWorkspace}
            onSetProjectPath={handleSetProjectPath}
            onOpenProjectFolder={handleOpenProjectFolder}
            onSetWorkspaceLogo={handleSetWorkspaceLogo}
            onCloseWorkspace={handleCloseWorkspace}
            onNewWorkspace={handleNewWorkspace}
            onAddTerminal={handleAddPane}
            onOpenFile={handleOpenFile}
            view={view}
            onView={handleSetView}
            connected={connected}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((o) => !o)}
            onDropToTerminal={handleDropToTerminal}
            onToast={showToast}
            focusedTerminal={focusedTerminal}
            terminals={unifiedTerminals}
            openFiles={openFiles}
            activeFile={activeFile}
            onSelectTerminal={setFocusedTerminal}
            onCloseFile={handleCloseFile}
            onSaveFile={handleSaveFile}
            onMarkDirty={handleMarkFileDirty}
            viewMode={viewMode}
            onSetViewMode={setViewMode}
            onRenameTerminal={startRenameTerminal}
            onCloseTerminal={handleCloseTerminal}
            editingTerminalId={editingTerminalId}
            terminalNameDraft={terminalNameDraft}
            setTerminalNameDraft={setTerminalNameDraft}
            commitRenameTerminal={commitRenameTerminal}
            collabActivity={collabActivity}
            onCancelRenameTerminal={cancelRenameTerminal}
          />
        
        <main style={{
          flex: 1, display: 'flex', flexDirection: 'column',
          overflow: 'hidden', minWidth: 0, position: 'relative',
        }}>
          <TerminalPool sessionIds={stableSessionIds} />
          {isTauri() && view !== 'workspace' && (
            <WindowTitleBar
              view={view}
              workspaceName={activeWorkspace?.name}
              sidebarOpen={sidebarOpen}
              notificationsState={notificationsState}
            />
          )}
          {view === 'city' && (
            <ErrorBoundary viewName="Developer City" onResetView={() => setView('workspace')}>
              <Suspense fallback={<div style={{ color: t.colors.text.muted, fontSize: 12, padding: 12 }}>Loading city…</div>}>
                <CityView
                  terminals={unifiedTerminals}
                  onContinue={cityContinue}
                  onNewSession={cityNewSession}
                  onOpenTerminal={cityOpenTerminal}
                  onToggleSidebar={() => setSidebarOpen((o) => !o)}
                  workspaces={visibleWorkspaces}
                  activeWorkspaceId={activeWsId}
                  onToast={showToast}
                />
              </Suspense>
            </ErrorBoundary>
          )}
          {view === 'dashboard' && (
            <DashboardView
              activeWorkspace={activeWorkspace}
              workspaces={visibleWorkspaces}
              terminals={unifiedTerminals}
              focusedTerminal={focusedTerminal}
              onSelectTerminal={setFocusedTerminal}
              onView={setView}
              onOpenFile={handleOpenFile}
              onToast={showToast}
              onRenameTerminal={handleRenameTerminalDirect}
            />
          )}
          {view === 'desks' && (
            <DesksView
              workspaces={visibleWorkspaces}
              activeWorkspace={activeWorkspace}
              onToast={showToast}
              onOpenDeskTerminal={(desk: WorktreeDesk) => {
                void (async () => {
                  const ws =
                    workspaces.find((w) => w.projectPath === desk.repo_path) || activeWorkspace;
                  if (!ws) return;
                  const paneId = `desk-${desk.id}-${Date.now().toString(36)}`;
                  bootCreated.current.add(paneId);
                  const newPane: Pane = {
                    id: paneId,
                    tty: null,
                    label: `${desk.agent} · ${desk.task_label}`,
                    cliId: desk.agent,
                    worktreePath: desk.worktree_path,
                    worktreeBranch: desk.branch,
                    isolated: true,
                  };
                  setWorkspaces((prev) => {
                    const next = prev.map((w) =>
                      w.id === ws.id ? { ...w, panes: [...w.panes, newPane] } : w,
                    );
                    persistWorkspaces(next);
                    return next;
                  });
                  if (isTauri()) {
                    try {
                      const created = await tauri.create(
                        desk.worktree_path,
                        ws.id,
                        INITIAL_TERMINAL_COLS,
                        INITIAL_TERMINAL_ROWS,
                        undefined,
                      );
                      const sid =
                        (created as { id?: string; tty?: string })?.id ||
                        (created as { tty?: string })?.tty;
                      if (sid) {
                        setWorkspaces((prev) => {
                          const next = prev.map((w) =>
                            w.id === ws.id
                              ? {
                                  ...w,
                                  panes: w.panes.map((p) =>
                                    p.id === paneId ? { ...p, tty: sid } : p,
                                  ),
                                }
                              : w,
                          );
                          persistWorkspaces(next);
                          return next;
                        });
                        setActiveWsId(ws.id);
                        setFocusedTerminal(sid);
                        setSelectedPane(paneId);
                        const refreshed = await tauri.list();
                        if (Array.isArray(refreshed)) {
                          setNativeSessions(refreshed as unknown as NativeSessionEntry[]);
                        }
                      }
                    } catch (err) {
                      showToast(
                        `Could not open terminal in desk: ${err instanceof Error ? err.message : String(err)}`,
                        true,
                      );
                    }
                  }
                  setView('grid');
                })();
              }}
            />
          )}
          {view === 'ide' && (
            <IDEView
              activeWorkspace={activeWorkspace}
              workspaces={visibleWorkspaces}
              terminals={unifiedTerminals}
              openFiles={openFiles}
              activeFile={activeFile}
              onOpenFile={handleOpenFile}
              onCloseFile={handleCloseFile}
              onToast={showToast}
              onSaveFile={handleSaveFile}
              onMarkDirty={handleMarkFileDirty}
              onAddIdeTerminal={handleAddIdeTerminal}
              onRemoveIdeTerminal={handleRemoveIdeTerminal}
              onSetProjectPath={(path) => activeWorkspace && handleSetProjectPath(activeWorkspace.id, path)}
            />
          )}
          {view === 'workspace' && (
            <WorkspaceView
              activeWorkspace={activeWorkspace}
              workspaces={visibleWorkspaces}
              terminals={unifiedTerminals}
              tokenUsage={sidecarTokenUsage}
              focusedTerminal={focusedTerminal}
              viewMode={viewMode}
              gotoNonce={gotoNonce}
              onSelectWorkspace={setActiveWsId}
              onSelectTerminal={setFocusedTerminal}
              onSetViewMode={setViewMode}
              onSetGotoNonce={setGotoNonce}
              onToast={showToast}
              onSetProjectPath={handleSetProjectPath}
              onAddPane={handleAddPane}
              onRemovePane={handleRemovePane}
              onDropToTerminal={handleDropToTerminal}
              dropChips={dropChips}
              onDismissChip={handleDismissChip}
              onClearChips={handleClearChips}
              onRenameTerminal={handleRenameTerminalDirect}
              onReorderPanes={handleReorderPanes}
              sidebarOpen={sidebarOpen}
              notificationsState={notificationsState}
            />
          )}
          {view === 'grid' && (
            <GridView
              activeWorkspace={activeWorkspace}
              workspaces={visibleWorkspaces}
              terminals={unifiedTerminals}
              expandedPane={expandedPane}
              selectedPane={selectedPane}
              focusedTerminal={focusedTerminal}
              onSelectTerminal={setFocusedTerminal}
              onExpandPane={setExpandedPane}
              onSelectPane={setSelectedPane}
              onToast={showToast}
              onOpenFile={handleOpenFile}
              onRemovePane={handleRemovePane}
              onReorderPanes={handleReorderPanes}
              onDropToTerminal={handleDropToTerminal}
              onRenameTerminal={handleRenameTerminalDirect}
              onAddPane={handleAddPane}
              onSetPaneSizeMode={handleSetPaneSizeMode}
              onSetWorkspaceTemplate={(tpl) => activeWorkspace && handleSetWorkspaceTemplate(activeWorkspace.id, tpl)}
              onSetWorkspaceLayoutMode={(mode) => activeWorkspace && handleSetWorkspaceLayoutMode(activeWorkspace.id, mode)}
              layoutPreset={notchState.layoutPreset}
              onSetLayoutPreset={handleSetLayoutPreset}
              rightRailOpen={notchState.rightRailOpen}
              onSetRightRailOpen={handleSetRightRailOpen}
              rightRailTab={notchState.rightRailTab}
              onSetRightRailTab={handleSetRightRailTab}
              onOpenCommandPalette={() => setCommandPaletteOpen(true)}
            />
          )}
          {view === 'wizard' && (
            <WizardView
              onCreate={handleCreateWorkspace}
              onClose={() => setView('workspace')}
            />
          )}
          {view === 'kanban' && (
            <KanbanView
              workspaces={visibleWorkspaces}
              activeId={activeWsId}
              terminals={unifiedTerminals}
              onToast={showToast}
            />
          )}
          {view === 'cards' && (
            <CardsView
              workspaces={visibleWorkspaces}
              terminals={unifiedTerminals}
              activeId={activeWsId}
              onToast={showToast}
            />
          )}
          {view === 'planner' && (
            <PlannerView
              workspaces={visibleWorkspaces}
              terminals={unifiedTerminals}
              activeId={activeWsId}
              onToast={showToast}
            />
          )}
          {view === 'agent' && (
            <AgentView
              projectPath={activeWorkspace?.projectPath}
              workspaces={visibleWorkspaces}
              terminals={unifiedTerminals}
              activeId={activeWsId}
              sidecarConnected={sidecarConnected}
              onToast={showToast}
              onOpenSettings={() => {
                setSettingsInitialTab('ai');
                handleSetView('settings');
              }}
            />
          )}
          {view === 'devices' && (
            <DevicesView onToast={showToast} />
          )}
          {view === 'colab' && (
            <ErrorBoundary viewName="Colab" onResetView={() => setView('workspace')}>
              <Suspense fallback={<div style={{ color: t.colors.text.muted, fontSize: 12, padding: 12 }}>Loading Colab…</div>}>
                <ColabView workspaces={workspaces} />
              </Suspense>
            </ErrorBoundary>
          )}
          {view === 'django-reviewer' && (
            <DjangoView />
          )}
          {view === 'settings' && (
            <SettingsView
              onView={handleSetView}
              onToast={showToast}
              connected={connected}
              workspaces={visibleWorkspaces}
              terminals={unifiedTerminals}
              previousView={previousViewRef.current}
              initialTab={settingsInitialTab}
            />
          )}
        </main>
      </div>
      <FileEditorPopup
        open={editorPopupOpen && view !== 'ide'}
        openFiles={openFiles}
        activeFile={activeFile}
        onSelectFile={handleOpenFile}
        onCloseFile={handleCloseFile}
        onSaveFile={handleSaveFile}
        onMarkDirty={handleMarkFileDirty}
        onClose={() => setEditorPopupOpen(false)}
        onToast={showToast}
      />

      <CallOverlay terminals={unifiedTerminals} />

      <SkydiveHud />
      <ActionTimelineDrawer />
      <WakeWordStudioModal />

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        view={view}
        layoutPreset={notchState.layoutPreset}
        isZoomed={Boolean(expandedPane)}
        rightRailOpen={notchState.rightRailOpen}
        rightRailTab={notchState.rightRailTab}
        notchMode={notchState.mode}
        activeWorkspace={activeWorkspace}
        workspaces={visibleWorkspaces}
        terminals={unifiedTerminals}
        focusedTerminal={focusedTerminal}
        blockerCount={activeBlockerCount}
        onSetLayoutPreset={handleShortcutLayoutPreset}
        onToggleZoom={handleToggleZoom}
        onToggleRightRail={handleToggleRightRail}
        onToggleRightRailTab={handleToggleRightRailTab}
        onCycleNotchMode={handleCycleNotchMode}
        onSwitchView={handleSetView}
        onJumpToBlocker={handleJumpToBlocker}
        onAddPane={handleAddPane}
        onClearActiveTerminal={handleClearActiveTerminal}
        onSelectAgent={handleSelectPaletteAgent}
      />

      {renameModalTty && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Rename Session"
          onClick={() => !renameModalBusy && setRenameModalTty(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9998,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 420,
              maxWidth: '92vw',
              background: t.colors.bg.secondary,
              border: `1px solid ${t.colors.border.primary || t.colors.border.subtle}`,
              borderRadius: 12,
              padding: 18,
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.45)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 13.5, fontWeight: 600, color: t.colors.text.primary }}>
                Rename Session
              </span>
              <span style={{ fontSize: 11, color: t.colors.text.muted, fontFamily: t.fontFamily.mono }}>
                Ctrl+R
              </span>
            </div>
            <input
              autoFocus
              value={renameModalDraft}
              disabled={renameModalBusy}
              placeholder="Enter title or leave empty to auto-name from session…"
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setRenameModalDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitRenameModal();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  if (!renameModalBusy) setRenameModalTty(null);
                }
              }}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '9px 11px',
                borderRadius: 8,
                border: `1px solid ${t.colors.border.subtle}`,
                background: t.colors.bg.primary,
                color: t.colors.text.primary,
                fontSize: 13,
                outline: 'none',
                fontFamily: t.fontFamily.sans,
              }}
            />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <button
                type="button"
                disabled={renameModalBusy}
                onClick={() => renameModalTty && void handleAutoRenameSession(renameModalTty)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '7px 11px',
                  borderRadius: 7,
                  border: `1px solid ${t.colors.border.subtle}`,
                  background: t.colors.bg.elevated || t.colors.bg.primary,
                  color: t.colors.text.primary,
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: renameModalBusy ? 'wait' : 'pointer',
                  opacity: renameModalBusy ? 0.65 : 1,
                }}
              >
                <Sparkles size={13} />
                {renameModalBusy ? 'Analyzing session…' : 'Auto-rename from session'}
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  disabled={renameModalBusy}
                  onClick={() => setRenameModalTty(null)}
                  style={{
                    padding: '7px 12px',
                    borderRadius: 7,
                    border: `1px solid ${t.colors.border.subtle}`,
                    background: 'transparent',
                    color: t.colors.text.secondary,
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={renameModalBusy}
                  onClick={commitRenameModal}
                  style={{
                    padding: '7px 14px',
                    borderRadius: 7,
                    border: 'none',
                    background: t.colors.accent.primary,
                    color: '#fff',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: renameModalBusy ? 'wait' : 'pointer',
                  }}
                >
                  {renameModalDraft.trim() ? 'Save' : 'Auto-rename'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            bottom: 20,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '8px 10px 8px 14px',
            borderRadius: 8,
            background: toast.error ? (t.colors.danger?.primary || '#e5484d') : t.colors.accent.primary,
            color: '#fff',
            fontSize: 13,
            fontWeight: 500,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            boxShadow: '0 6px 20px rgba(0, 0, 0, 0.35)',
            zIndex: 9999,
            maxWidth: '90vw',
          }}
        >
          <span style={{ userSelect: 'none', lineHeight: 1.4 }}>{toast.msg}</span>
          <button
            onClick={dismissToast}
            aria-label="Close notification"
            title="Dismiss notification"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'rgba(255, 255, 255, 0.8)',
              cursor: 'pointer',
              padding: 4,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 4,
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = '#fff';
              e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.2)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = 'rgba(255, 255, 255, 0.8)';
              e.currentTarget.style.backgroundColor = 'transparent';
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
