export type NotchMode = 'island' | 'rail' | 'orb';
export type NotchDock =
  | 'top'
  | 'bottom'
  | 'left'
  | 'right'
  | 'tl'
  | 'tr'
  | 'bl'
  | 'br'
  | 'float';

export type LayoutPreset = '1up' | '2up' | '1plus2' | '2x2';
export type RightRailTab = 'agents' | 'inspector';

export interface NotchBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface NotchState {
  mode: NotchMode;
  dock: NotchDock;
  x: number;
  y: number;
  lastExpanded: 'island' | 'rail';
  layoutPreset: LayoutPreset;
  rightRailOpen: boolean;
  rightRailTab: RightRailTab;
}

export const NOTCH_STORAGE_KEY = 'tto-grid-notch';
export const NOTCH_EDGE_PX = 28;
export const NOTCH_MARGIN = 8;
export const ISLAND_H = 36;
export const RAIL_W = 36;
export const ORB_SIZE = 40;

export const DEFAULT_LAYOUT_PRESET: LayoutPreset = '1plus2';
export const DEFAULT_RIGHT_RAIL_OPEN = true;
export const DEFAULT_RIGHT_RAIL_TAB: RightRailTab = 'agents';

const OLD_COLLAPSED_KEY = 'tto-grid-notch-collapsed';
const OLD_POS_KEY = 'tto-grid-notch-pos';
const NOTCH_STATE_EVENT = 'tto:notch-state-changed';

export interface SnapNotchInput {
  x: number;
  y: number;
  vw: number;
  vh: number;
  notchW: number;
  notchH: number;
  edgePx?: number;
  currentMode?: NotchMode;
  currentDock?: NotchDock;
  bounds?: NotchBounds;
}

type NotchListener = (state: NotchState) => void;
const listeners = new Set<NotchListener>();

function clamp(n: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, n));
}

function getWindow(): (Window & { localStorage: Storage }) | null {
  try {
    if (typeof window !== 'undefined' && window) return window;
    const w = (globalThis as { window?: Window }).window;
    return w ?? null;
  } catch {
    return null;
  }
}

function getStorage(): Storage | null {
  try {
    const ls = getWindow()?.localStorage ?? (globalThis as { localStorage?: Storage }).localStorage;
    return ls ?? null;
  } catch {
    return null;
  }
}

function defaultState(): NotchState {
  const w = getWindow();
  const vw = w && typeof w.innerWidth === 'number' ? w.innerWidth : 1440;
  return {
    mode: 'island',
    dock: 'top',
    x: Math.max(NOTCH_MARGIN, Math.floor((vw - 440) / 2)),
    y: 12,
    lastExpanded: 'island',
    layoutPreset: DEFAULT_LAYOUT_PRESET,
    rightRailOpen: DEFAULT_RIGHT_RAIL_OPEN,
    rightRailTab: DEFAULT_RIGHT_RAIL_TAB,
  };
}

function isNotchMode(v: unknown): v is NotchMode {
  return v === 'island' || v === 'rail' || v === 'orb';
}

function isDock(v: unknown): v is NotchDock {
  return (
    v === 'top' ||
    v === 'bottom' ||
    v === 'left' ||
    v === 'right' ||
    v === 'tl' ||
    v === 'tr' ||
    v === 'bl' ||
    v === 'br' ||
    v === 'float'
  );
}

function isLastExpanded(v: unknown): v is 'island' | 'rail' {
  return v === 'island' || v === 'rail';
}

function isLayoutPreset(v: unknown): v is LayoutPreset {
  return v === '1up' || v === '2up' || v === '1plus2' || v === '2x2';
}

function isRightRailTab(v: unknown): v is RightRailTab {
  return v === 'agents' || v === 'inspector';
}

function normalizeState(input: Partial<NotchState>): NotchState {
  const fallback = defaultState();
  return {
    mode: isNotchMode(input.mode) ? input.mode : fallback.mode,
    dock: isDock(input.dock) ? input.dock : fallback.dock,
    x: typeof input.x === 'number' && Number.isFinite(input.x) ? input.x : fallback.x,
    y: typeof input.y === 'number' && Number.isFinite(input.y) ? input.y : fallback.y,
    lastExpanded: isLastExpanded(input.lastExpanded) ? input.lastExpanded : fallback.lastExpanded,
    layoutPreset: isLayoutPreset(input.layoutPreset) ? input.layoutPreset : DEFAULT_LAYOUT_PRESET,
    rightRailOpen:
      typeof input.rightRailOpen === 'boolean' ? input.rightRailOpen : DEFAULT_RIGHT_RAIL_OPEN,
    rightRailTab: isRightRailTab(input.rightRailTab) ? input.rightRailTab : DEFAULT_RIGHT_RAIL_TAB,
  };
}

function parseStored(raw: string | null): NotchState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<NotchState>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (!isNotchMode(parsed.mode)) return null;
    if (typeof parsed.x !== 'number' || typeof parsed.y !== 'number') return null;
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
    const fallback = defaultState();
    return {
      mode: parsed.mode,
      dock: isDock(parsed.dock) ? parsed.dock : fallback.dock,
      x: parsed.x,
      y: parsed.y,
      lastExpanded: isLastExpanded(parsed.lastExpanded) ? parsed.lastExpanded : 'island',
      layoutPreset: isLayoutPreset(parsed.layoutPreset)
        ? parsed.layoutPreset
        : DEFAULT_LAYOUT_PRESET,
      rightRailOpen:
        typeof parsed.rightRailOpen === 'boolean' ? parsed.rightRailOpen : DEFAULT_RIGHT_RAIL_OPEN,
      rightRailTab: isRightRailTab(parsed.rightRailTab)
        ? parsed.rightRailTab
        : DEFAULT_RIGHT_RAIL_TAB,
    };
  } catch {
    return null;
  }
}

function cleanupOld(storage: Storage): void {
  try {
    storage.removeItem(OLD_COLLAPSED_KEY);
    storage.removeItem(OLD_POS_KEY);
  } catch {
    /* ignore quota / private-mode */
  }
}

function resolveBounds(bounds: NotchBounds | undefined, vw: number, vh: number): NotchBounds {
  if (
    bounds &&
    Number.isFinite(bounds.left) &&
    Number.isFinite(bounds.top) &&
    Number.isFinite(bounds.right) &&
    Number.isFinite(bounds.bottom) &&
    bounds.right > bounds.left &&
    bounds.bottom > bounds.top
  ) {
    return bounds;
  }
  return { left: 0, top: 0, right: vw, bottom: vh };
}

/** Snap the notch to an edge, corner, or keep the current interior mode. */
export function snapNotch({
  x,
  y,
  vw,
  vh,
  notchW,
  notchH,
  edgePx = NOTCH_EDGE_PX,
  currentMode = 'island',
  currentDock = 'float',
  bounds,
}: SnapNotchInput): { mode: NotchMode; dock: NotchDock; x: number; y: number } {
  const b = resolveBounds(bounds, vw, vh);
  const w = Math.max(1, notchW);
  const h = Math.max(1, notchH);
  const nearLeft = x <= b.left + edgePx;
  const nearRight = x + w >= b.right - edgePx;
  const nearTop = y <= b.top + edgePx;
  const nearBottom = y + h >= b.bottom - edgePx;
  const nearH = nearLeft || nearRight;
  const nearV = nearTop || nearBottom;

  if (nearH && nearV) {
    const dock: NotchDock = nearTop
      ? nearLeft
        ? 'tl'
        : 'tr'
      : nearLeft
        ? 'bl'
        : 'br';
    const orbX = nearLeft ? b.left + NOTCH_MARGIN : b.right - ORB_SIZE - NOTCH_MARGIN;
    const orbY = nearTop ? b.top + NOTCH_MARGIN : b.bottom - ORB_SIZE - NOTCH_MARGIN;
    return {
      mode: 'orb',
      dock,
      x: clamp(orbX, b.left + NOTCH_MARGIN, b.right - ORB_SIZE - NOTCH_MARGIN),
      y: clamp(orbY, b.top + NOTCH_MARGIN, b.bottom - ORB_SIZE - NOTCH_MARGIN),
    };
  }

  if (nearH) {
    const dock: NotchDock = nearLeft ? 'left' : 'right';
    const railX = nearLeft ? b.left + NOTCH_MARGIN : b.right - RAIL_W - NOTCH_MARGIN;
    return {
      mode: 'rail',
      dock,
      x: clamp(railX, b.left + NOTCH_MARGIN, b.right - RAIL_W - NOTCH_MARGIN),
      y: clamp(y, b.top + NOTCH_MARGIN, b.bottom - h - NOTCH_MARGIN),
    };
  }

  if (nearV) {
    const dock: NotchDock = nearTop ? 'top' : 'bottom';
    const islandY = nearTop ? b.top + NOTCH_MARGIN : b.bottom - ISLAND_H - NOTCH_MARGIN;
    return {
      mode: 'island',
      dock,
      x: clamp(x, b.left + NOTCH_MARGIN, b.right - w - NOTCH_MARGIN),
      y: clamp(islandY, b.top + NOTCH_MARGIN, b.bottom - ISLAND_H - NOTCH_MARGIN),
    };
  }

  return {
    mode: currentMode,
    dock: currentDock,
    x: clamp(x, b.left + NOTCH_MARGIN, b.right - w - NOTCH_MARGIN),
    y: clamp(y, b.top + NOTCH_MARGIN, b.bottom - h - NOTCH_MARGIN),
  };
}

export function saveNotchState(state: NotchState): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const normalized = normalizeState(state);
    storage.setItem(NOTCH_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    /* ignore quota / private-mode */
  }
}

export function migrateNotchState(): NotchState {
  const storage = getStorage();
  if (!storage) return defaultState();

  const existing = parseStored(storage.getItem(NOTCH_STORAGE_KEY));
  if (existing) {
    cleanupOld(storage);
    return existing;
  }

  let collapsed = false;
  try {
    collapsed = storage.getItem(OLD_COLLAPSED_KEY) === 'true';
  } catch {
    collapsed = false;
  }

  let x: number | undefined;
  let y: number | undefined;
  try {
    const raw = storage.getItem(OLD_POS_KEY);
    if (raw) {
      const pos = JSON.parse(raw) as { x?: unknown; y?: unknown };
      if (
        typeof pos.x === 'number' &&
        typeof pos.y === 'number' &&
        Number.isFinite(pos.x) &&
        Number.isFinite(pos.y)
      ) {
        x = pos.x;
        y = pos.y;
      }
    }
  } catch {
    /* ignore bad pos JSON */
  }

  const fallback = defaultState();
  const state: NotchState = {
    mode: collapsed ? 'orb' : 'island',
    dock: collapsed ? 'float' : 'top',
    x: x ?? fallback.x,
    y: y ?? fallback.y,
    lastExpanded: 'island',
    layoutPreset: DEFAULT_LAYOUT_PRESET,
    rightRailOpen: DEFAULT_RIGHT_RAIL_OPEN,
    rightRailTab: DEFAULT_RIGHT_RAIL_TAB,
  };

  saveNotchState(state);
  cleanupOld(storage);
  return state;
}

export function loadNotchState(): NotchState {
  return migrateNotchState();
}

export function updateNotchState(
  updater: Partial<NotchState> | ((prev: NotchState) => NotchState),
): NotchState {
  const prev = loadNotchState();
  const rawNext = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
  const next = normalizeState(rawNext);
  saveNotchState(next);

  for (const listener of listeners) {
    try {
      listener(next);
    } catch {
      /* isolate listener errors */
    }
  }

  const w = getWindow();
  if (w && typeof w.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    try {
      w.dispatchEvent(new CustomEvent<NotchState>(NOTCH_STATE_EVENT, { detail: next }));
    } catch {
      /* ignore non-DOM test environments */
    }
  }

  return next;
}

export function subscribeNotchState(listener: NotchListener): () => void {
  listeners.add(listener);

  const w = getWindow();
  const onStorage = (e: StorageEvent) => {
    if (e.key !== NOTCH_STORAGE_KEY) return;
    listener(loadNotchState());
  };

  if (w && typeof w.addEventListener === 'function') {
    w.addEventListener('storage', onStorage);
  }

  return () => {
    listeners.delete(listener);
    if (w && typeof w.removeEventListener === 'function') {
      w.removeEventListener('storage', onStorage);
    }
  };
}
