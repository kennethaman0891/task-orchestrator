/**
 * TTO Internal Action Bus (Skydive / Freefall Phase 1).
 *
 * Typed Zustand + Zod action dispatcher with:
 * - Runtime parameter validation per TtoActionType
 * - Safety classification via safetyClassifier.ts (SAFE / MUTATE / DANGEROUS / BLOCKED)
 * - Dry-run interception, DANGEROUS approval queue, and BLOCKED hard refusal
 * - Global kill switch that cancels pending/running work and invokes `skydive.stopAll`
 */

import { create } from 'zustand';
import { z } from 'zod';
import { loadAiSettings, type SkydiveSettings } from './aiSettings';
import {
  classifyCommand,
  classifyGuiAction,
  type RiskLevel,
  type SafetyClassification,
} from './safetyClassifier';

export type TtoActionType =
  // Existing core actions
  | 'workspace.list'
  | 'workspace.switch'
  | 'workspace.create'
  | 'view.navigate'
  | 'pane.add'
  | 'pane.focus'
  | 'pane.observe'
  | 'pane.editInput'
  | 'pane.sendCommand'
  | 'pane.close'
  | 'pane.zoom'
  | 'desk.create'
  | 'desk.openTerminal'
  | 'ide.openFile'
  | 'prime.orchestrate'
  | 'screen.capture'
  | 'gui.action'
  | 'skydive.stopAll'
  // Navigation & Chrome (Tier 1)
  | 'ui.toggleSidebar'
  | 'ui.toggleRightRail'
  | 'ui.setRightRailTab'
  | 'ui.setNotchMode'
  | 'ui.setLayoutPreset'
  | 'ui.openCommandPalette'
  | 'ui.closeModal'
  // Workspaces (Tier 1)
  | 'workspace.rename'
  | 'workspace.setTemplate'
  | 'workspace.close'
  // Panes & Terminals (Tier 2)
  | 'pane.rename'
  | 'pane.clear'
  | 'pane.restart'
  | 'pane.reorder'
  // Desks / Git Worktrees (Tier 2)
  | 'desk.list'
  | 'desk.diff'
  | 'desk.merge'
  | 'desk.remove'
  // IDE & Files (Tier 2)
  | 'ide.saveFile'
  | 'ide.closeFile'
  | 'ide.searchFiles'
  | 'ide.createFile'
  | 'ide.renameFile'
  | 'ide.deleteFile'
  | 'ide.dropFileToTerminal'
  // Triage / Notifications / Theme / Settings / City / Collab (Tier 1)
  | 'blocker.next'
  | 'blocker.respond'
  | 'notifications.list'
  | 'notifications.dismiss'
  | 'notifications.mute'
  | 'theme.set'
  | 'settings.openTab'
  | 'settings.setSkydive'
  | 'city.selectBuilding'
  | 'collab.toggleLan';

export type ActionSource = 'wake-word' | 'hotkey' | 'skill' | 'chat' | 'qwen-prime';

export type ActionTimelineStatus =
  | 'pending'
  | 'awaiting_approval'
  | 'running'
  | 'done'
  | 'rejected'
  | 'failed'
  | 'dry_run'
  | 'killed';

export type SkydiveHudState =
  | 'disarmed'
  | 'armed'
  | 'waking'
  | 'listening'
  | 'planning'
  | 'executing'
  | 'awaiting_approval'
  | 'speaking'
  | 'killed';

export interface ActionTimelineEntry {
  id: string;
  timestamp: number;
  source: ActionSource;
  transcript?: string;
  tier: 1 | 2 | 3;
  action: TtoActionType;
  params: Record<string, unknown>;
  summary: string;
  risk: RiskLevel;
  riskReason?: string;
  status: ActionTimelineStatus;
  output?: unknown;
  durationMs?: number;
}

// ── Zod parameter schemas ────────────────────────────────────────────────────

export const ACTION_PARAM_SCHEMAS = {
  'workspace.list': z.object({}).passthrough(),
  'workspace.switch': z.object({
    workspaceId: z.string().min(1).optional(),
    workspaceName: z.string().min(1).optional(),
  }).refine((v) => Boolean(v.workspaceId || v.workspaceName), {
    message: 'workspaceId or workspaceName is required',
  }),
  'workspace.create': z.object({
    name: z.string().min(1),
    path: z.string().optional(),
  }),
  'view.navigate': z.object({
    view: z.string().min(1),
  }),
  'pane.add': z.object({
    label: z.string().optional(),
    cwd: z.string().optional(),
    cli: z.string().optional(),
  }),
  'pane.focus': z.object({
    paneId: z.string().min(1).optional(),
    label: z.string().min(1).optional(),
    index: z.number().int().nonnegative().optional(),
  }),
  'pane.observe': z.object({
    paneId: z.string().optional(),
    label: z.string().optional(),
    lines: z.number().int().min(1).max(200).optional(),
  }),
  'pane.editInput': z.object({
    paneId: z.string().optional(),
    label: z.string().optional(),
    operation: z.enum([
      'clear',
      'backspace',
      'delete_word',
      'replace',
      'interrupt',
      'enter',
      'escape',
      'arrow_up',
      'arrow_down',
      'tab',
    ]),
    count: z.number().int().min(1).max(200).optional(),
    text: z.string().optional(),
    submit: z.boolean().optional(),
  }),
  'pane.sendCommand': z.object({
    paneId: z.string().optional(),
    label: z.string().optional(),
    command: z.string().min(1),
    submit: z.boolean().optional(),
  }),
  'pane.close': z.object({
    paneId: z.string().min(1).optional(),
    label: z.string().min(1).optional(),
  }),
  'pane.zoom': z.object({
    paneId: z.string().optional(),
    zoomed: z.boolean().optional(),
  }),
  'desk.create': z.object({
    name: z.string().min(1),
    role: z.string().optional(),
  }),
  'desk.openTerminal': z.object({
    deskId: z.string().min(1).optional(),
    deskName: z.string().min(1).optional(),
  }),
  'ide.openFile': z.object({
    path: z.string().min(1),
    line: z.number().int().positive().optional(),
  }),
  'prime.orchestrate': z.object({
    prompt: z.string().min(1),
    targetTtys: z.array(z.string()).optional(),
  }),
  'screen.capture': z.object({}).passthrough(),
  'gui.action': z.object({
    appName: z.string().min(1),
    targetLabel: z.string().min(1),
    actionType: z.enum(['click', 'doubleClick', 'type', 'hotkey', 'scroll', 'focus']).optional(),
    text: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
  }),
  'skydive.stopAll': z.object({
    reason: z.string().optional(),
  }),
  // Navigation & Chrome (Tier 1)
  'ui.toggleSidebar': z.object({
    open: z.boolean().optional(),
  }),
  'ui.toggleRightRail': z.object({
    open: z.boolean().optional(),
  }),
  'ui.setRightRailTab': z.object({
    tab: z.enum(['agents', 'inspector']),
  }),
  'ui.setNotchMode': z.object({
    mode: z.enum(['cycle', 'peek', 'compact', 'expanded', 'hidden']),
  }),
  'ui.setLayoutPreset': z.object({
    preset: z.enum(['1up', '2up', '3up', '4up']),
  }),
  'ui.openCommandPalette': z.object({}).passthrough(),
  'ui.closeModal': z.object({}).passthrough(),
  // Workspaces (Tier 1)
  'workspace.rename': z.object({
    workspaceId: z.string().min(1).optional(),
    workspaceName: z.string().min(1).optional(),
    newName: z.string().min(1),
  }),
  'workspace.setTemplate': z.object({
    template: z.number().int().nonnegative(),
  }),
  'workspace.close': z.object({
    workspaceId: z.string().min(1).optional(),
    workspaceName: z.string().min(1).optional(),
  }),
  // Panes & Terminals (Tier 2)
  'pane.rename': z.object({
    paneId: z.string().min(1).optional(),
    label: z.string().min(1).optional(),
    newName: z.string().min(1),
  }),
  'pane.clear': z.object({
    paneId: z.string().min(1).optional(),
    label: z.string().min(1).optional(),
  }),
  'pane.restart': z.object({
    paneId: z.string().min(1).optional(),
    label: z.string().min(1).optional(),
  }),
  'pane.reorder': z.object({
    fromIndex: z.number().int().nonnegative(),
    toIndex: z.number().int().nonnegative(),
  }),
  // Desks / Git Worktrees (Tier 2)
  'desk.list': z.object({}).passthrough(),
  'desk.diff': z.object({
    deskId: z.string().min(1).optional(),
    branch: z.string().min(1).optional(),
  }),
  'desk.merge': z.object({
    deskId: z.string().min(1).optional(),
    branch: z.string().min(1).optional(),
  }),
  'desk.remove': z.object({
    deskId: z.string().min(1).optional(),
    branch: z.string().min(1).optional(),
  }),
  // IDE & Files (Tier 2)
  'ide.saveFile': z.object({
    path: z.string().min(1).optional(),
  }),
  'ide.closeFile': z.object({
    path: z.string().min(1).optional(),
  }),
  'ide.searchFiles': z.object({
    query: z.string().min(1),
  }),
  'ide.createFile': z.object({
    path: z.string().min(1),
    isDir: z.boolean().optional(),
    content: z.string().optional(),
  }),
  'ide.renameFile': z.object({
    oldPath: z.string().min(1),
    newPath: z.string().min(1),
  }),
  'ide.deleteFile': z.object({
    path: z.string().min(1),
  }),
  'ide.dropFileToTerminal': z.object({
    path: z.string().min(1),
    paneId: z.string().min(1).optional(),
    label: z.string().min(1).optional(),
  }),
  // Triage / Notifications / Theme / Settings / City / Collab (Tier 1)
  'blocker.next': z.object({}).passthrough(),
  'blocker.respond': z.object({
    response: z.string().min(1),
    submit: z.boolean().optional(),
  }),
  'notifications.list': z.object({}).passthrough(),
  'notifications.dismiss': z.object({
    id: z.string().min(1).optional(),
    all: z.boolean().optional(),
  }),
  'notifications.mute': z.object({
    muted: z.boolean().optional(),
  }),
  'theme.set': z.object({
    theme: z.string().min(1),
  }),
  'settings.openTab': z.object({
    tab: z.string().min(1),
  }),
  'settings.setSkydive': z.object({
    enabled: z.boolean().optional(),
    operatingMode: z.string().min(1).optional(),
    dryRun: z.boolean().optional(),
    allowCloudFallback: z.boolean().optional(),
    wakeWordEnabled: z.boolean().optional(),
    wakeWordPhrase: z.string().min(1).optional(),
  }),
  'city.selectBuilding': z.object({
    projectName: z.string().min(1).optional(),
    projectPath: z.string().min(1).optional(),
  }),
  'collab.toggleLan': z.object({
    enabled: z.boolean().optional(),
  }),
} as const;

export const ALL_ACTION_TYPES = Object.keys(ACTION_PARAM_SCHEMAS) as TtoActionType[];

export type TtoActionParamsMap = {
  [K in TtoActionType]: z.infer<(typeof ACTION_PARAM_SCHEMAS)[K]>;
};

export type TtoActionHandlers = {
  [K in TtoActionType]: (params: TtoActionParamsMap[K]) => Promise<unknown> | unknown;
};

export interface ObservedPaneInfo {
  paneId: string;
  tty: string;
  label: string;
  cli: string;
  category: 'agent' | 'shell' | 'blocked';
  busy: boolean;
  cwd?: string;
  lastLines: string[];
}

export interface ObservedWorkspaceContext {
  activeWorkspaceId?: string;
  activeWorkspaceName?: string;
  projectPath?: string;
  activeView?: string;
  focusedTerminal?: string | null;
  panes: ObservedPaneInfo[];
}

export interface DispatchActionRequest<K extends TtoActionType = TtoActionType> {
  action: K;
  params?: Record<string, unknown>;
  source: ActionSource;
  transcript?: string;
  tier?: 1 | 2 | 3;
  summary?: string;
  /** Optional settings override (defaults to loadAiSettings().skydive). */
  skydiveSettings?: Partial<Pick<SkydiveSettings, 'operatingMode' | 'dryRun' | 'appAllowlist'>>;
}

const MAX_TIMELINE_ENTRIES = 200;

let entryCounter = 0;
function nextEntryId(): string {
  entryCounter += 1;
  return `act_${Date.now().toString(36)}_${entryCounter.toString(36)}`;
}

function defaultTierForAction(action: TtoActionType): 1 | 2 | 3 {
  if (action === 'gui.action') return 3;
  switch (action) {
    case 'prime.orchestrate':
    case 'pane.sendCommand':
    case 'pane.observe':
    case 'pane.editInput':
    case 'pane.rename':
    case 'pane.clear':
    case 'pane.restart':
    case 'pane.reorder':
    case 'desk.list':
    case 'desk.diff':
    case 'desk.merge':
    case 'desk.remove':
    case 'ide.saveFile':
    case 'ide.closeFile':
    case 'ide.searchFiles':
    case 'ide.createFile':
    case 'ide.renameFile':
    case 'ide.deleteFile':
    case 'ide.dropFileToTerminal':
    case 'screen.capture':
      return 2;
    default:
      return 1;
  }
}

function defaultSummaryForAction(action: TtoActionType, params: Record<string, unknown>): string {
  switch (action) {
    case 'workspace.list':
      return 'List workspaces';
    case 'workspace.switch':
      return `Switch workspace to ${String(params.workspaceName ?? params.workspaceId ?? '')}`;
    case 'workspace.create':
      return `Create workspace "${String(params.name ?? '')}"`;
    case 'workspace.rename':
      return `Rename workspace ${String(params.workspaceName ?? params.workspaceId ?? 'active')} to "${String(params.newName ?? '')}"`;
    case 'workspace.setTemplate':
      return `Set workspace template to ${String(params.template ?? '')}`;
    case 'workspace.close':
      return `Close workspace ${String(params.workspaceName ?? params.workspaceId ?? 'active')}`;
    case 'view.navigate':
      return `Navigate to ${String(params.view ?? '')}`;
    case 'ui.toggleSidebar':
      return params.open === undefined ? 'Toggle sidebar' : `${params.open ? 'Open' : 'Close'} sidebar`;
    case 'ui.toggleRightRail':
      return params.open === undefined ? 'Toggle right rail' : `${params.open ? 'Open' : 'Close'} right rail`;
    case 'ui.setRightRailTab':
      return `Switch right rail tab to ${String(params.tab ?? '')}`;
    case 'ui.setNotchMode':
      return `Set notch mode to ${String(params.mode ?? '')}`;
    case 'ui.setLayoutPreset':
      return `Set layout preset to ${String(params.preset ?? '')}`;
    case 'ui.openCommandPalette':
      return 'Open command palette';
    case 'ui.closeModal':
      return 'Close modal';
    case 'pane.add':
      return `Add terminal pane${params.label ? ` (${String(params.label)})` : ''}`;
    case 'pane.focus':
      return `Focus pane ${String(params.label ?? params.paneId ?? params.index ?? '')}`.trim();
    case 'pane.observe':
      return `Observe pane ${String(params.label ?? params.paneId ?? 'active')} (${Number(params.lines ?? 30)} lines)`;
    case 'pane.editInput':
      return `Edit input (${String(params.operation ?? 'edit')}) on ${String(params.label ?? params.paneId ?? 'active')}`;
    case 'pane.sendCommand':
      return `Run command: ${String(params.command ?? '')}`;
    case 'pane.close':
      return `Close pane ${String(params.label ?? params.paneId ?? '')}`.trim();
    case 'pane.zoom':
      return params.zoomed === false ? 'Unzoom pane' : 'Zoom pane';
    case 'pane.rename':
      return `Rename pane ${String(params.label ?? params.paneId ?? 'active')} to "${String(params.newName ?? '')}"`;
    case 'pane.clear':
      return `Clear pane ${String(params.label ?? params.paneId ?? 'active')}`;
    case 'pane.restart':
      return `Restart pane ${String(params.label ?? params.paneId ?? 'active')}`;
    case 'pane.reorder':
      return `Reorder pane from ${String(params.fromIndex ?? '')} to ${String(params.toIndex ?? '')}`;
    case 'desk.create':
      return `Create desk "${String(params.name ?? '')}"`;
    case 'desk.openTerminal':
      return `Open terminal for desk ${String(params.deskName ?? params.deskId ?? '')}`.trim();
    case 'desk.list':
      return 'List desks / worktrees';
    case 'desk.diff':
      return `Diff desk ${String(params.branch ?? params.deskId ?? 'active')}`;
    case 'desk.merge':
      return `Merge desk ${String(params.branch ?? params.deskId ?? 'active')}`;
    case 'desk.remove':
      return `Remove desk ${String(params.branch ?? params.deskId ?? 'active')}`;
    case 'ide.openFile':
      return `Open file ${String(params.path ?? '')}`;
    case 'ide.saveFile':
      return `Save file ${String(params.path ?? 'active')}`;
    case 'ide.closeFile':
      return `Close file ${String(params.path ?? 'active')}`;
    case 'ide.searchFiles':
      return `Search files for "${String(params.query ?? '')}"`;
    case 'ide.createFile':
      return `Create ${params.isDir ? 'folder' : 'file'} ${String(params.path ?? '')}`;
    case 'ide.renameFile':
      return `Rename ${String(params.oldPath ?? '')} to ${String(params.newPath ?? '')}`;
    case 'ide.deleteFile':
      return `Delete file ${String(params.path ?? '')}`;
    case 'ide.dropFileToTerminal':
      return `Drop file ${String(params.path ?? '')} to terminal ${String(params.label ?? params.paneId ?? 'active')}`;
    case 'blocker.next':
      return 'Focus next blocker';
    case 'blocker.respond':
      return `Respond to blocker: ${String(params.response ?? '')}`;
    case 'notifications.list':
      return 'List notifications';
    case 'notifications.dismiss':
      return params.all ? 'Dismiss all notifications' : `Dismiss notification ${String(params.id ?? '')}`.trim();
    case 'notifications.mute':
      return params.muted === undefined ? 'Toggle notification mute' : `${params.muted ? 'Mute' : 'Unmute'} notifications`;
    case 'theme.set':
      return `Set theme to ${String(params.theme ?? '')}`;
    case 'settings.openTab':
      return `Open settings tab ${String(params.tab ?? '')}`;
    case 'settings.setSkydive':
      return 'Update Skydive settings';
    case 'city.selectBuilding':
      return `Select city building ${String(params.projectName ?? params.projectPath ?? '')}`.trim();
    case 'collab.toggleLan':
      return params.enabled === undefined ? 'Toggle LAN collaboration' : `${params.enabled ? 'Enable' : 'Disable'} LAN collaboration`;
    case 'prime.orchestrate':
      return `Orchestrate: ${String(params.prompt ?? '')}`;
    case 'screen.capture':
      return 'Capture active screen';
    case 'gui.action':
      return `GUI ${String(params.actionType ?? 'action')} in ${String(params.appName ?? '')}: ${String(params.targetLabel ?? '')}`;
    case 'skydive.stopAll':
      return 'Stop all Skydive actions';
  }
}

function classifyActionRisk(
  action: TtoActionType,
  params: Record<string, unknown>,
  allowlist: string[],
): SafetyClassification {
  if (action === 'pane.sendCommand') {
    return classifyCommand(String(params.command ?? ''));
  }
  if (action === 'pane.editInput') {
    const op = String(params.operation ?? '');
    if (op === 'arrow_up' || op === 'arrow_down' || op === 'tab' || op === 'escape') {
      return { risk: 'SAFE', reason: null };
    }
    if (op === 'replace' && typeof params.text === 'string' && params.text.trim()) {
      const textClass = classifyCommand(params.text);
      if (textClass.risk === 'BLOCKED' || textClass.risk === 'DANGEROUS') {
        return textClass;
      }
    }
    return { risk: 'MUTATE', reason: null };
  }
  if (action === 'gui.action') {
    return classifyGuiAction(
      String(params.appName ?? ''),
      String(params.targetLabel ?? ''),
      allowlist,
    );
  }
  switch (action) {
    case 'workspace.close':
      return {
        risk: 'DANGEROUS',
        reason: `Closing workspace ${String(params.workspaceName ?? params.workspaceId ?? 'active')} requires approval`,
      };
    case 'desk.merge':
      return {
        risk: 'DANGEROUS',
        reason: `Merging desk/worktree ${String(params.branch ?? params.deskId ?? 'active')} modifies branch history and requires approval`,
      };
    case 'desk.remove':
      return {
        risk: 'DANGEROUS',
        reason: `Removing desk/worktree ${String(params.branch ?? params.deskId ?? 'active')} deletes worktree state and requires approval`,
      };
    case 'ide.deleteFile':
      return {
        risk: 'DANGEROUS',
        reason: `Deleting file "${String(params.path ?? '')}" requires approval`,
      };
    case 'workspace.list':
    case 'view.navigate':
    case 'ui.toggleSidebar':
    case 'ui.toggleRightRail':
    case 'ui.setRightRailTab':
    case 'ui.setNotchMode':
    case 'ui.setLayoutPreset':
    case 'ui.openCommandPalette':
    case 'ui.closeModal':
    case 'pane.focus':
    case 'pane.observe':
    case 'pane.zoom':
    case 'desk.list':
    case 'desk.diff':
    case 'ide.openFile':
    case 'ide.closeFile':
    case 'ide.searchFiles':
    case 'blocker.next':
    case 'notifications.list':
    case 'notifications.dismiss':
    case 'notifications.mute':
    case 'theme.set':
    case 'settings.openTab':
    case 'city.selectBuilding':
    case 'screen.capture':
    case 'skydive.stopAll':
      return { risk: 'SAFE', reason: null };
    default:
      return { risk: 'MUTATE', reason: null };
  }
}

function resolveEffectiveSkydiveSettings(
  override?: Partial<Pick<SkydiveSettings, 'operatingMode' | 'dryRun' | 'appAllowlist'>>,
): Pick<SkydiveSettings, 'operatingMode' | 'dryRun' | 'appAllowlist'> {
  const persisted = loadAiSettings().skydive;
  return {
    operatingMode: override?.operatingMode ?? persisted.operatingMode,
    dryRun: override?.dryRun ?? persisted.dryRun,
    appAllowlist: override?.appAllowlist ?? persisted.appAllowlist,
  };
}

export interface ActionBusState {
  handlers: Partial<TtoActionHandlers>;
  registerHandlers: (h: Partial<TtoActionHandlers>) => void;

  workspaceObserver: (() => ObservedWorkspaceContext) | null;
  setWorkspaceObserver: (fn: (() => ObservedWorkspaceContext) | null) => void;
  getWorkspaceContext: () => ObservedWorkspaceContext;

  timeline: ActionTimelineEntry[];
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  clearTimeline: () => void;

  studioOpen: boolean;
  setStudioOpen: (open: boolean) => void;

  hudState: SkydiveHudState;
  hudTranscript: string;
  setHudState: (state: SkydiveHudState, transcript?: string) => void;

  isKilled: boolean;
  triggerKillSwitch: () => void;

  dispatchAction: <K extends TtoActionType>(req: DispatchActionRequest<K>) => Promise<ActionTimelineEntry>;
  approveEntry: (id: string) => Promise<ActionTimelineEntry | null>;
  rejectEntry: (id: string) => void;
  approveAllPending: () => Promise<ActionTimelineEntry[]>;
}

export const useActionBus = create<ActionBusState>((set, get) => {
  const appendEntry = (entry: ActionTimelineEntry) => {
    set((state) => ({
      timeline: [entry, ...state.timeline].slice(0, MAX_TIMELINE_ENTRIES),
    }));
  };

  const updateEntry = (id: string, patch: Partial<ActionTimelineEntry>): ActionTimelineEntry | null => {
    let updated: ActionTimelineEntry | null = null;
    set((state) => ({
      timeline: state.timeline.map((item) => {
        if (item.id !== id) return item;
        updated = { ...item, ...patch };
        return updated;
      }),
    }));
    return updated;
  };

  const executeEntry = async (entry: ActionTimelineEntry): Promise<ActionTimelineEntry> => {
    const handler = get().handlers[entry.action] as
      | ((params: Record<string, unknown>) => Promise<unknown> | unknown)
      | undefined;

    if (!handler) {
      const failed = updateEntry(entry.id, {
        status: 'failed',
        output: `No handler registered for action "${entry.action}"`,
        durationMs: 0,
      });
      return failed ?? { ...entry, status: 'failed', output: `No handler registered for action "${entry.action}"`, durationMs: 0 };
    }

    updateEntry(entry.id, { status: 'running' });
    set({ hudState: 'executing' });

    const startedAt = Date.now();
    try {
      const output = await handler(entry.params);
      const durationMs = Math.max(0, Date.now() - startedAt);
      const current = get().timeline.find((e) => e.id === entry.id);
      if (get().isKilled || current?.status === 'killed') {
        const killed = updateEntry(entry.id, { status: 'killed', durationMs });
        return killed ?? { ...entry, status: 'killed', durationMs };
      }
      const done = updateEntry(entry.id, { status: 'done', output, durationMs });
      if (get().hudState === 'executing') {
        const hasMorePending = get().timeline.some((e) => e.status === 'awaiting_approval');
        set({ hudState: hasMorePending ? 'awaiting_approval' : 'armed' });
      }
      return done ?? { ...entry, status: 'done', output, durationMs };
    } catch (err) {
      const durationMs = Math.max(0, Date.now() - startedAt);
      const message = err instanceof Error ? err.message : String(err);
      const failed = updateEntry(entry.id, { status: 'failed', output: message, durationMs });
      if (get().hudState === 'executing') {
        set({ hudState: 'armed' });
      }
      return failed ?? { ...entry, status: 'failed', output: message, durationMs };
    }
  };

  return {
    handlers: {},
    registerHandlers: (h) =>
      set((state) => ({
        handlers: { ...state.handlers, ...h },
      })),

    workspaceObserver: null,
    setWorkspaceObserver: (fn) => set({ workspaceObserver: fn }),
    getWorkspaceContext: () => {
      const obs = get().workspaceObserver;
      return obs ? obs() : { panes: [] };
    },

    timeline: [],
    drawerOpen: false,
    setDrawerOpen: (open) => set({ drawerOpen: open }),
    clearTimeline: () => set({ timeline: [] }),

    studioOpen: false,
    setStudioOpen: (open) => set({ studioOpen: open }),

    hudState: 'disarmed',
    hudTranscript: '',
    setHudState: (hudState, transcript) =>
      set((state) => ({
        hudState,
        hudTranscript: transcript !== undefined ? transcript : state.hudTranscript,
        isKilled:
          hudState === 'armed' || hudState === 'waking' || hudState === 'listening'
            ? false
            : hudState === 'killed'
              ? true
              : state.isKilled,
      })),

    isKilled: false,
    triggerKillSwitch: () => {
      set((state) => ({
        isKilled: true,
        hudState: 'killed',
        timeline: state.timeline.map((entry) =>
          entry.status === 'pending' || entry.status === 'running' || entry.status === 'awaiting_approval'
            ? { ...entry, status: 'killed' as const }
            : entry,
        ),
      }));
      const stopAll = get().handlers['skydive.stopAll'];
      if (stopAll) {
        Promise.resolve(stopAll({ reason: 'kill_switch' })).catch(() => {
          // Kill switch must never throw even if stopAll fails.
        });
      }
    },

    dispatchAction: async (req) => {
      const rawParams = req.params ?? {};
      const schema = ACTION_PARAM_SCHEMAS[req.action];
      const parsed = schema.safeParse(rawParams);
      const settings = resolveEffectiveSkydiveSettings(req.skydiveSettings);

      const baseEntry: ActionTimelineEntry = {
        id: nextEntryId(),
        timestamp: Date.now(),
        source: req.source,
        transcript: req.transcript,
        tier: req.tier ?? defaultTierForAction(req.action),
        action: req.action,
        params: parsed.success ? (parsed.data as Record<string, unknown>) : rawParams,
        summary: req.summary ?? defaultSummaryForAction(req.action, rawParams),
        risk: 'SAFE',
        status: 'pending',
      };

      if (!parsed.success) {
        const message = parsed.error.issues.map((i) => i.message).join('; ') || 'Invalid action parameters';
        const failedEntry: ActionTimelineEntry = {
          ...baseEntry,
          status: 'failed',
          output: message,
          durationMs: 0,
        };
        appendEntry(failedEntry);
        return failedEntry;
      }

      if (req.action === 'skydive.stopAll') {
        const entry: ActionTimelineEntry = { ...baseEntry, status: 'done', durationMs: 0 };
        appendEntry(entry);
        get().triggerKillSwitch();
        return entry;
      }

      if (get().isKilled) {
        const killedEntry: ActionTimelineEntry = {
          ...baseEntry,
          status: 'killed',
          output: 'Action aborted: kill switch is active',
          durationMs: 0,
        };
        appendEntry(killedEntry);
        return killedEntry;
      }

      const classification = classifyActionRisk(
        req.action,
        baseEntry.params,
        settings.appAllowlist,
      );
      baseEntry.risk = classification.risk;
      if (classification.reason) {
        baseEntry.riskReason = classification.reason;
      }

      // Hard refuse BLOCKED actions immediately
      if (classification.risk === 'BLOCKED') {
        const blockedEntry: ActionTimelineEntry = {
          ...baseEntry,
          status: 'rejected',
          output: classification.reason ?? 'Action blocked by safety policy',
          durationMs: 0,
        };
        appendEntry(blockedEntry);
        return blockedEntry;
      }

      // Dry-run mode intercepts execution without running handlers
      const isDryRun = settings.operatingMode === 'dry-run' || settings.dryRun;
      if (isDryRun) {
        const dryRunEntry: ActionTimelineEntry = {
          ...baseEntry,
          status: 'dry_run',
          output: 'Dry-run mode: action logged without execution',
          durationMs: 0,
        };
        appendEntry(dryRunEntry);
        return dryRunEntry;
      }

      // DANGEROUS actions queue for explicit user approval
      if (classification.risk === 'DANGEROUS') {
        const pendingEntry: ActionTimelineEntry = {
          ...baseEntry,
          status: 'awaiting_approval',
        };
        appendEntry(pendingEntry);
        set({ hudState: 'awaiting_approval' });
        return pendingEntry;
      }

      appendEntry(baseEntry);
      return executeEntry(baseEntry);
    },

    approveEntry: async (id) => {
      const entry = get().timeline.find((e) => e.id === id);
      if (!entry || entry.status !== 'awaiting_approval' || entry.risk === 'BLOCKED' || get().isKilled) {
        return null;
      }
      return executeEntry(entry);
    },

    rejectEntry: (id) => {
      updateEntry(id, { status: 'rejected' });
      const stillPending = get().timeline.some((e) => e.status === 'awaiting_approval');
      if (!stillPending && get().hudState === 'awaiting_approval') {
        set({ hudState: 'armed' });
      }
    },

    approveAllPending: async () => {
      const pendingIds = get()
        .timeline.filter((e) => e.status === 'awaiting_approval')
        .map((e) => e.id)
        .reverse(); // execute oldest-first
      const results: ActionTimelineEntry[] = [];
      for (const id of pendingIds) {
        if (get().isKilled) break;
        const res = await get().approveEntry(id);
        if (res) results.push(res);
      }
      return results;
    },
  };
});
