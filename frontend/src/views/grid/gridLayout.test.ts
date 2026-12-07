import assert from 'node:assert/strict';
import {
  snapNotch,
  migrateNotchState,
  loadNotchState,
  saveNotchState,
  updateNotchState,
  subscribeNotchState,
  NOTCH_STORAGE_KEY,
  NOTCH_MARGIN,
  ISLAND_H,
  RAIL_W,
  ORB_SIZE,
  DEFAULT_LAYOUT_PRESET,
  DEFAULT_RIGHT_RAIL_OPEN,
  DEFAULT_RIGHT_RAIL_TAB,
  type NotchBounds,
  type NotchState,
} from './notchState';

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  clear(): void {
    this.data.clear();
  }
}

const dispatchedEvents: Array<{ type: string; detail: unknown }> = [];
const storage = new MemoryStorage();
(globalThis as { window?: unknown; localStorage?: unknown }).localStorage = storage;
(globalThis as { window?: unknown }).window = Object.assign(globalThis, {
  localStorage: storage,
  innerWidth: 1440,
  innerHeight: 900,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: (ev: { type: string; detail?: unknown }) => {
    dispatchedEvents.push({ type: ev.type, detail: ev.detail });
    return true;
  },
});

const VW = 1440;
const VH = 900;
const ISLAND_W = 420;

const left = snapNotch({
  x: 8,
  y: 400,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
});
assert.equal(left.mode, 'rail', `left-edge snap was ${left.mode}`);
assert.equal(left.dock, 'left');

const top = snapNotch({
  x: 500,
  y: 10,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
});
assert.equal(top.mode, 'island', `top-edge snap was ${top.mode}`);
assert.equal(top.dock, 'top');

const corner = snapNotch({
  x: 8,
  y: 8,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
});
assert.equal(corner.mode, 'orb', `top-left corner snap was ${corner.mode}`);
assert.equal(corner.dock, 'tl');

const right = snapNotch({
  x: VW - ISLAND_W - 4,
  y: 400,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
});
assert.equal(right.mode, 'rail');
assert.equal(right.dock, 'right');

const bottom = snapNotch({
  x: 500,
  y: VH - ISLAND_H - 4,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
});
assert.equal(bottom.mode, 'island');
assert.equal(bottom.dock, 'bottom');

const interior = snapNotch({
  x: 400,
  y: 300,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
  currentMode: 'rail',
  currentDock: 'left',
});
assert.equal(interior.mode, 'rail', 'interior should keep current mode');
assert.equal(interior.dock, 'left');

// Stage bounds clamping & snapping
const stageBounds: NotchBounds = { left: 48, top: 76, right: 1140, bottom: 900 };

const boundedLeft = snapNotch({
  x: 10,
  y: 400,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
  bounds: stageBounds,
});
assert.equal(boundedLeft.mode, 'rail');
assert.equal(boundedLeft.dock, 'left');
assert.equal(boundedLeft.x, stageBounds.left + NOTCH_MARGIN);
assert.ok(boundedLeft.y >= stageBounds.top + NOTCH_MARGIN);

const boundedRight = snapNotch({
  x: stageBounds.right - ISLAND_W - 10,
  y: 400,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
  bounds: stageBounds,
});
assert.equal(boundedRight.mode, 'rail');
assert.equal(boundedRight.dock, 'right');
assert.equal(boundedRight.x, stageBounds.right - RAIL_W - NOTCH_MARGIN);

const boundedTop = snapNotch({
  x: 400,
  y: 20,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
  bounds: stageBounds,
});
assert.equal(boundedTop.mode, 'island');
assert.equal(boundedTop.dock, 'top');
assert.equal(boundedTop.y, stageBounds.top + NOTCH_MARGIN);
assert.ok(boundedTop.x >= stageBounds.left + NOTCH_MARGIN);
assert.ok(boundedTop.x + ISLAND_W <= stageBounds.right - NOTCH_MARGIN);

const boundedBottom = snapNotch({
  x: 400,
  y: stageBounds.bottom - ISLAND_H - 10,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
  bounds: stageBounds,
});
assert.equal(boundedBottom.mode, 'island');
assert.equal(boundedBottom.dock, 'bottom');
assert.equal(boundedBottom.y, stageBounds.bottom - ISLAND_H - NOTCH_MARGIN);

const boundedTL = snapNotch({
  x: 52,
  y: 80,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
  bounds: stageBounds,
});
assert.equal(boundedTL.mode, 'orb');
assert.equal(boundedTL.dock, 'tl');
assert.equal(boundedTL.x, stageBounds.left + NOTCH_MARGIN);
assert.equal(boundedTL.y, stageBounds.top + NOTCH_MARGIN);

const boundedBR = snapNotch({
  x: stageBounds.right - ISLAND_W - 4,
  y: stageBounds.bottom - ISLAND_H - 4,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
  bounds: stageBounds,
});
assert.equal(boundedBR.mode, 'orb');
assert.equal(boundedBR.dock, 'br');
assert.equal(boundedBR.x, stageBounds.right - ORB_SIZE - NOTCH_MARGIN);
assert.equal(boundedBR.y, stageBounds.bottom - ORB_SIZE - NOTCH_MARGIN);

const boundedInterior = snapNotch({
  x: 400,
  y: 300,
  vw: VW,
  vh: VH,
  notchW: ISLAND_W,
  notchH: ISLAND_H,
  currentMode: 'island',
  currentDock: 'float',
  bounds: stageBounds,
});
assert.equal(boundedInterior.mode, 'island');
assert.equal(boundedInterior.dock, 'float');
assert.equal(boundedInterior.x, 400);
assert.equal(boundedInterior.y, 300);

// Legacy v0 keys migration
storage.clear();
storage.setItem('tto-grid-notch-collapsed', 'true');
storage.setItem('tto-grid-notch-pos', JSON.stringify({ x: 120, y: 80 }));
const migrated = migrateNotchState();
assert.equal(migrated.mode, 'orb', `collapsed migrate was ${migrated.mode}`);
assert.equal(migrated.x, 120);
assert.equal(migrated.y, 80);
assert.equal(migrated.layoutPreset, DEFAULT_LAYOUT_PRESET);
assert.equal(migrated.rightRailOpen, DEFAULT_RIGHT_RAIL_OPEN);
assert.equal(migrated.rightRailTab, DEFAULT_RIGHT_RAIL_TAB);
assert.equal(storage.getItem('tto-grid-notch-collapsed'), null, 'old collapsed key should be removed');
assert.equal(storage.getItem('tto-grid-notch-pos'), null, 'old pos key should be removed');
const persisted = storage.getItem(NOTCH_STORAGE_KEY);
assert.ok(persisted, 'migrated state should be written to tto-grid-notch');
assert.equal(JSON.parse(persisted!).mode, 'orb');

storage.clear();
storage.setItem('tto-grid-notch-collapsed', 'true');
const collapsedOnly = migrateNotchState();
assert.equal(collapsedOnly.mode, 'orb');
assert.equal(collapsedOnly.layoutPreset, '1plus2');
assert.equal(collapsedOnly.rightRailOpen, true);
assert.equal(collapsedOnly.rightRailTab, 'agents');

// Legacy tto-grid-notch JSON migration (missing new fields)
storage.clear();
storage.setItem(
  NOTCH_STORAGE_KEY,
  JSON.stringify({ mode: 'island', dock: 'top', x: 200, y: 12 }),
);
const legacyJsonMigrated = loadNotchState();
assert.equal(legacyJsonMigrated.mode, 'island');
assert.equal(legacyJsonMigrated.dock, 'top');
assert.equal(legacyJsonMigrated.x, 200);
assert.equal(legacyJsonMigrated.y, 12);
assert.equal(legacyJsonMigrated.lastExpanded, 'island');
assert.equal(legacyJsonMigrated.layoutPreset, '1plus2');
assert.equal(legacyJsonMigrated.rightRailOpen, true);
assert.equal(legacyJsonMigrated.rightRailTab, 'agents');

// Invalid new fields fallback to defaults
storage.clear();
storage.setItem(
  NOTCH_STORAGE_KEY,
  JSON.stringify({
    mode: 'rail',
    dock: 'invalid-dock',
    x: 56,
    y: 120,
    lastExpanded: 'bad',
    layoutPreset: 'invalid-preset',
    rightRailOpen: 'nope',
    rightRailTab: 'unknown-tab',
  }),
);
const fallbackLoaded = loadNotchState();
assert.equal(fallbackLoaded.mode, 'rail');
assert.equal(fallbackLoaded.dock, 'top');
assert.equal(fallbackLoaded.lastExpanded, 'island');
assert.equal(fallbackLoaded.layoutPreset, '1plus2');
assert.equal(fallbackLoaded.rightRailOpen, true);
assert.equal(fallbackLoaded.rightRailTab, 'agents');

// Round-trip persistence
storage.clear();
saveNotchState({
  mode: 'rail',
  dock: 'right',
  x: 10,
  y: 20,
  lastExpanded: 'rail',
  layoutPreset: '2x2',
  rightRailOpen: false,
  rightRailTab: 'inspector',
});
const loaded = loadNotchState();
assert.equal(loaded.mode, 'rail');
assert.equal(loaded.dock, 'right');
assert.equal(loaded.lastExpanded, 'rail');
assert.equal(loaded.layoutPreset, '2x2');
assert.equal(loaded.rightRailOpen, false);
assert.equal(loaded.rightRailTab, 'inspector');

// updateNotchState + subscribeNotchState field preservation & event dispatch
dispatchedEvents.length = 0;
const observed: NotchState[] = [];
const unsubscribe = subscribeNotchState((state) => {
  observed.push(state);
});

// Mutating notch position/mode preserves workbench fields
const afterPosUpdate = updateNotchState((prev) => ({
  ...prev,
  mode: 'orb',
  dock: 'float',
  x: 88,
  y: 104,
  lastExpanded: 'rail',
}));
assert.equal(afterPosUpdate.mode, 'orb');
assert.equal(afterPosUpdate.layoutPreset, '2x2');
assert.equal(afterPosUpdate.rightRailOpen, false);
assert.equal(afterPosUpdate.rightRailTab, 'inspector');

// Mutating workbench fields preserves notch mode/dock/x/y/lastExpanded
const afterPresetUpdate = updateNotchState((prev) => ({
  ...prev,
  layoutPreset: '1up',
  rightRailOpen: true,
  rightRailTab: 'agents',
}));
assert.equal(afterPresetUpdate.mode, 'orb');
assert.equal(afterPresetUpdate.dock, 'float');
assert.equal(afterPresetUpdate.x, 88);
assert.equal(afterPresetUpdate.y, 104);
assert.equal(afterPresetUpdate.lastExpanded, 'rail');
assert.equal(afterPresetUpdate.layoutPreset, '1up');
assert.equal(afterPresetUpdate.rightRailOpen, true);
assert.equal(afterPresetUpdate.rightRailTab, 'agents');

assert.equal(observed.length, 2);
assert.equal(observed[1].layoutPreset, '1up');

if (typeof CustomEvent === 'function') {
  assert.equal(dispatchedEvents.length, 2);
  assert.equal(dispatchedEvents[1].type, 'tto:notch-state-changed');
}

unsubscribe();
updateNotchState({ layoutPreset: '2up' });
assert.equal(observed.length, 2, 'unsubscribed listener must not receive further updates');
assert.equal(loadNotchState().layoutPreset, '2up');

console.log('grid notch layout checks passed');
