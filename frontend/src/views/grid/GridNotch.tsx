'use client';

import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '@/contexts/ThemeContext';
import {
  GripVertical,
  GripHorizontal,
  Maximize2,
  Minimize2,
  Zap,
  Plus,
  PanelRight,
} from 'lucide-react';
import {
  loadNotchState,
  updateNotchState,
  subscribeNotchState,
  snapNotch,
  type LayoutPreset,
  type RightRailTab,
  type NotchBounds,
  type NotchDock,
  type NotchMode,
  type NotchState,
  ISLAND_H,
  RAIL_W,
  ORB_SIZE,
  NOTCH_EDGE_PX,
  NOTCH_MARGIN,
} from './notchState';

export interface GridNotchProps {
  filledCount: number;
  maxCount?: number;
  blockerCount: number;
  layoutPreset: LayoutPreset;
  onSetLayoutPreset: (preset: LayoutPreset) => void;
  isZoomed: boolean;
  onToggleZoom: () => void;
  onJumpToBlocker?: () => void;
  onAddPane?: () => void;
  rightRailOpen: boolean;
  onToggleRightRail: () => void;
  rightRailTab?: RightRailTab;
  bounds?: NotchBounds;
}

interface PresetMeta {
  key: LayoutPreset;
  shortLabel: string;
  railCode: string;
  fullLabel: string;
  hint: string;
  shortcut: string;
}

const PRESET_OPTIONS: PresetMeta[] = [
  {
    key: '1up',
    shortLabel: '1-Up',
    railCode: '1',
    fullLabel: '1-Up Zen',
    hint: 'Focus a single agent full-stage',
    shortcut: '⌘⇧1',
  },
  {
    key: '2up',
    shortLabel: '2-Up',
    railCode: '2',
    fullLabel: '2-Up Diff',
    hint: 'Two agents side by side',
    shortcut: '⌘⇧2',
  },
  {
    key: '1plus2',
    shortLabel: '1+2',
    railCode: '1+2',
    fullLabel: '1+2 Main & Stack',
    hint: 'Primary hero pane + 2 stacked',
    shortcut: '⌘⇧3',
  },
  {
    key: '2x2',
    shortLabel: '2×2',
    railCode: '2×2',
    fullLabel: '2×2 Quad',
    hint: 'Four panes in balanced quad',
    shortcut: '⌘⇧4',
  },
];

const DRAG_THRESHOLD = 4;
const FILL = '#1a1a22';
const MENU_WIDTH = 224;
const MENU_HEIGHT_ESTIMATE = 212;

function getPresetMeta(preset: LayoutPreset): PresetMeta {
  return PRESET_OPTIONS.find((p) => p.key === preset) ?? PRESET_OPTIONS[2];
}

function getEffectiveBounds(bounds?: NotchBounds): NotchBounds {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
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

export function menuPlacement(
  visualMode: NotchMode,
  dock: NotchDock,
): 'down' | 'up' | 'right' | 'left' {
  if (visualMode === 'rail') {
    return dock === 'right' || dock === 'tr' || dock === 'br' ? 'left' : 'right';
  }
  return dock === 'bottom' || dock === 'bl' || dock === 'br' ? 'up' : 'down';
}

function clampMenuCoords(
  preferred: 'down' | 'up' | 'right' | 'left',
  anchorRect: { left: number; top: number; right: number; bottom: number },
  menuW: number,
  menuH: number,
  b: NotchBounds,
): { left: number; top: number } {
  const gap = 8;
  const minX = b.left + NOTCH_MARGIN;
  const maxX = Math.max(minX, b.right - menuW - NOTCH_MARGIN);
  const minY = b.top + NOTCH_MARGIN;
  const maxY = Math.max(minY, b.bottom - menuH - NOTCH_MARGIN);

  let left = anchorRect.left;
  let top = anchorRect.top;

  if (preferred === 'right' || preferred === 'left') {
    const rightSpace = b.right - NOTCH_MARGIN - (anchorRect.right + gap);
    const leftSpace = anchorRect.left - gap - (b.left + NOTCH_MARGIN);
    const useLeft =
      preferred === 'left'
        ? leftSpace >= menuW || leftSpace >= rightSpace
        : rightSpace < menuW && leftSpace > rightSpace;
    left = useLeft ? anchorRect.left - menuW - gap : anchorRect.right + gap;
    top = anchorRect.top;
  } else {
    const downSpace = b.bottom - NOTCH_MARGIN - (anchorRect.bottom + gap);
    const upSpace = anchorRect.top - gap - (b.top + NOTCH_MARGIN);
    const useUp =
      preferred === 'up'
        ? upSpace >= menuH || upSpace >= downSpace
        : downSpace < menuH && upSpace > downSpace;
    top = useUp ? anchorRect.top - menuH - gap : anchorRect.bottom + gap;
    left = anchorRect.left;
  }

  return {
    left: Math.max(minX, Math.min(left, maxX)),
    top: Math.max(minY, Math.min(top, maxY)),
  };
}

export function GridNotch({
  filledCount,
  maxCount = 4,
  blockerCount,
  layoutPreset,
  onSetLayoutPreset,
  isZoomed,
  onToggleZoom,
  onJumpToBlocker,
  onAddPane,
  rightRailOpen,
  onToggleRightRail,
  rightRailTab = 'agents',
  bounds,
}: GridNotchProps) {
  const { theme: t } = useTheme();
  const notchRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuPopoverRef = useRef<HTMLDivElement>(null);
  const [notch, setNotch] = useState<NotchState>(() => loadNotchState());
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuCoords, setMenuCoords] = useState<{ left: number; top: number } | null>(null);
  const dragStartRef = useRef<{
    startX: number;
    startY: number;
    initialX: number;
    initialY: number;
    pointerId: number;
  } | null>(null);
  const lastDeltaRef = useRef(0);

  const visualMode: NotchMode = notch.mode;
  const isRail = visualMode === 'rail';
  const isOrb = visualMode === 'orb';
  const isIsland = visualMode === 'island';

  const hasValidBounds = Boolean(
    bounds &&
      Number.isFinite(bounds.left) &&
      Number.isFinite(bounds.top) &&
      Number.isFinite(bounds.right) &&
      Number.isFinite(bounds.bottom) &&
      bounds.right > bounds.left &&
      bounds.bottom > bounds.top,
  );
  const [boundsEverArrived, setBoundsEverArrived] = useState(hasValidBounds);
  const [mountVisible, setMountVisible] = useState(hasValidBounds);
  const [positionTransitionReady, setPositionTransitionReady] = useState(false);

  const effectiveBounds = getEffectiveBounds(bounds);
  const stageWidth = Math.max(240, effectiveBounds.right - effectiveBounds.left);
  const islandMaxWidth = bounds ? Math.max(240, stageWidth - 2 * NOTCH_MARGIN) : undefined;
  const isCompactIsland = isIsland && stageWidth < 560;

  useEffect(() => {
    return subscribeNotchState((next) => {
      setNotch(next);
    });
  }, []);

  const measure = useCallback(
    (modeOverride?: NotchMode) => {
      const targetMode = modeOverride ?? visualMode;
      const el = notchRef.current;
      const maxIslandW = Math.max(240, effectiveBounds.right - effectiveBounds.left - 2 * NOTCH_MARGIN);
      if (targetMode === 'orb') {
        return { notchW: ORB_SIZE, notchH: ORB_SIZE };
      }
      if (targetMode === 'rail') {
        return {
          notchW: RAIL_W,
          notchH: el && isRail ? el.offsetHeight : 230,
        };
      }
      const rawW = el && isIsland ? el.offsetWidth : Math.min(480, maxIslandW);
      return {
        notchW: Math.min(rawW, maxIslandW),
        notchH: ISLAND_H,
      };
    },
    [visualMode, isRail, isIsland, effectiveBounds.left, effectiveBounds.right],
  );

  const clampPos = useCallback(
    (x: number, y: number, dock?: NotchState['dock']) => {
      const b = getEffectiveBounds(bounds);
      const { notchW, notchH } = measure();
      const minX = b.left + NOTCH_MARGIN;
      const maxX = Math.max(minX, b.right - notchW - NOTCH_MARGIN);
      const minY = b.top + NOTCH_MARGIN;
      const maxY = Math.max(minY, b.bottom - notchH - NOTCH_MARGIN);
      let nextX = x;
      let nextY = y;
      if (dock === 'right' || dock === 'tr' || dock === 'br') nextX = maxX;
      else if (dock === 'left' || dock === 'tl' || dock === 'bl') nextX = minX;
      if (dock === 'bottom' || dock === 'bl' || dock === 'br') nextY = maxY;
      else if (dock === 'top' || dock === 'tl' || dock === 'tr') nextY = minY;
      return {
        x: Math.max(minX, Math.min(nextX, maxX)),
        y: Math.max(minY, Math.min(nextY, maxY)),
      };
    },
    [bounds, measure],
  );

  useEffect(() => {
    const handleResize = () => {
      if (isDragging) return;
      updateNotchState((prev) => {
        const next = clampPos(prev.x, prev.y, prev.dock);
        if (next.x === prev.x && next.y === prev.y) return prev;
        return { ...prev, x: next.x, y: next.y };
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [clampPos, isDragging]);

  useEffect(() => {
    if (hasValidBounds) {
      setMountVisible(true);
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      setMountVisible(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [hasValidBounds]);

  useEffect(() => {
    if (!hasValidBounds && !mountVisible) return;
    if (positionTransitionReady) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setPositionTransitionReady(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [hasValidBounds, mountVisible, positionTransitionReady]);

  useLayoutEffect(() => {
    if (isDragging) return;
    if (hasValidBounds && !boundsEverArrived) {
      setBoundsEverArrived(true);
      setPositionTransitionReady(false);
    }
    const next = clampPos(notch.x, notch.y, notch.dock);
    if (next.x === notch.x && next.y === notch.y) return;
    updateNotchState((prev) => {
      const clamped = clampPos(prev.x, prev.y, prev.dock);
      if (clamped.x === prev.x && clamped.y === prev.y) return prev;
      return { ...prev, x: clamped.x, y: clamped.y };
    });
  }, [visualMode, bounds, hasValidBounds, boundsEverArrived, notch.x, notch.y, notch.dock, clampPos, isDragging]);

  useLayoutEffect(() => {
    if (!menuOpen || !isRail) {
      setMenuCoords(null);
      return;
    }
    const b = getEffectiveBounds(bounds);
    const preferred = menuPlacement(visualMode, notch.dock);
    const triggerEl = menuRef.current;
    const popEl = menuPopoverRef.current;
    const anchorRect = triggerEl
      ? triggerEl.getBoundingClientRect()
      : {
          left: notch.x,
          top: notch.y,
          right: notch.x + RAIL_W,
          bottom: notch.y + 32,
        };
    const menuW = popEl?.offsetWidth || MENU_WIDTH;
    const menuH = popEl?.offsetHeight || MENU_HEIGHT_ESTIMATE;
    setMenuCoords(clampMenuCoords(preferred, anchorRect, menuW, menuH, b));
  }, [menuOpen, isRail, visualMode, notch.dock, notch.x, notch.y, bounds]);

  useEffect(() => {
    if (!isRail && menuOpen) {
      setMenuOpen(false);
    }
  }, [isRail, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || menuPopoverRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const applySnap = useCallback(
    (x: number, y: number, current: NotchState): NotchState => {
      const b = getEffectiveBounds(bounds);
      const { notchW, notchH } = measure();
      const snapped = snapNotch({
        x,
        y,
        vw: b.right,
        vh: b.bottom,
        notchW,
        notchH,
        currentMode: current.mode,
        currentDock: current.dock,
        bounds: b,
      });
      return {
        ...current,
        mode: snapped.mode,
        dock: snapped.dock,
        x: snapped.x,
        y: snapped.y,
        lastExpanded:
          snapped.mode === 'island' || snapped.mode === 'rail'
            ? snapped.mode
            : current.lastExpanded,
      };
    },
    [bounds, measure],
  );

  const handlePointerDown = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, select, input, option, a, [data-notch-menu]')) return;

    e.preventDefault();
    e.stopPropagation();
    setMenuOpen(false);

    const el = notchRef.current;
    if (el) {
      try {
        el.setPointerCapture(e.pointerId);
      } catch {}
    }

    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialX: notch.x,
      initialY: notch.y,
      pointerId: e.pointerId,
    };
    lastDeltaRef.current = 0;
    setDragPos({ x: notch.x, y: notch.y });
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging || !dragStartRef.current) return;
    e.preventDefault();
    const dx = e.clientX - dragStartRef.current.startX;
    const dy = e.clientY - dragStartRef.current.startY;
    lastDeltaRef.current = Math.hypot(dx, dy);
    const rawX = dragStartRef.current.initialX + dx;
    const rawY = dragStartRef.current.initialY + dy;
    const clamped = clampPos(rawX, rawY);
    setDragPos(clamped);
  };

  const expandFromOrb = useCallback(() => {
    const b = getEffectiveBounds(bounds);
    const bw = Math.max(240, b.right - b.left);
    const bh = Math.max(120, b.bottom - b.top);
    const away = NOTCH_EDGE_PX + 8;

    updateNotchState((prev) => {
      const prefer = prev.lastExpanded || 'island';
      const targetW =
        prefer === 'rail'
          ? RAIL_W
          : Math.min(480, Math.max(240, bw - 2 * NOTCH_MARGIN));
      const targetH = prefer === 'island' ? ISLAND_H : 230;
      let x = prev.x;
      let y = prev.y;

      if (prefer === 'rail') {
        x = prev.x + ORB_SIZE / 2 < b.left + bw / 2 ? b.left : b.right;
        y = Math.max(b.top + away, Math.min(prev.y, b.bottom - targetH - away));
      } else {
        y = prev.y + ORB_SIZE / 2 < b.top + bh / 2 ? b.top : b.bottom;
        x = Math.max(b.left + away, Math.min(prev.x, b.right - targetW - away));
      }

      const snapped = snapNotch({
        x,
        y,
        vw: b.right,
        vh: b.bottom,
        notchW: targetW,
        notchH: targetH,
        currentMode: prefer,
        bounds: b,
      });

      return {
        ...prev,
        mode: snapped.mode === 'orb' ? prefer : snapped.mode,
        dock: snapped.dock,
        x: snapped.x,
        y: snapped.y,
        lastExpanded: prefer,
      };
    });
  }, [bounds]);

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!isDragging) return;
    const finalPos = dragPos ?? { x: notch.x, y: notch.y };
    setIsDragging(false);
    setDragPos(null);
    dragStartRef.current = null;
    const el = notchRef.current;
    if (el) {
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {}
    }

    const dragged = lastDeltaRef.current > DRAG_THRESHOLD;
    if (dragged) {
      updateNotchState((prev) => applySnap(finalPos.x, finalPos.y, prev));
      return;
    }

    if (visualMode === 'orb') {
      expandFromOrb();
    }
  };

  const collapseToOrb = () => {
    setMenuOpen(false);
    updateNotchState((prev) => {
      const b = getEffectiveBounds(bounds);
      const minX = b.left + NOTCH_MARGIN;
      const maxX = Math.max(minX, b.right - ORB_SIZE - NOTCH_MARGIN);
      const minY = b.top + NOTCH_MARGIN;
      const maxY = Math.max(minY, b.bottom - ORB_SIZE - NOTCH_MARGIN);
      return {
        ...prev,
        mode: 'orb',
        dock: 'float',
        x: Math.max(minX, Math.min(prev.x, maxX)),
        y: Math.max(minY, Math.min(prev.y, maxY)),
        lastExpanded: prev.mode === 'rail' ? 'rail' : 'island',
      };
    });
  };

  const snapTopCenter = () => {
    const b = getEffectiveBounds(bounds);
    const { notchW } = measure('island');
    const minX = b.left + NOTCH_MARGIN;
    const maxX = Math.max(minX, b.right - notchW - NOTCH_MARGIN);
    const minY = b.top + NOTCH_MARGIN;
    const maxY = Math.max(minY, b.bottom - ISLAND_H - NOTCH_MARGIN);
    const centeredX = Math.floor(b.left + (b.right - b.left - notchW) / 2);

    updateNotchState((prev) => ({
      ...prev,
      mode: 'island',
      dock: 'top',
      lastExpanded: 'island',
      x: Math.max(minX, Math.min(centeredX, maxX)),
      y: Math.max(minY, Math.min(b.top + 12, maxY)),
    }));
  };

  const pickPreset = (preset: LayoutPreset) => {
    onSetLayoutPreset(preset);
    setMenuOpen(false);
  };

  const isVisible = hasValidBounds || mountVisible;
  const clampedDisplay = clampPos(notch.x, notch.y, notch.dock);
  const displayX = isDragging && dragPos ? dragPos.x : clampedDisplay.x;
  const displayY = isDragging && dragPos ? dragPos.y : clampedDisplay.y;
  const hasBlockers = blockerCount > 0;
  const statusColor = hasBlockers ? '#f59e0b' : '#22c55e';
  const activePresetMeta = getPresetMeta(layoutPreset);
  const railLabel = rightRailOpen
    ? `Hide Right Rail (${rightRailTab === 'inspector' ? 'Inspector' : 'Agents'}) · ⌘\\`
    : `Show Right Rail (${rightRailTab === 'inspector' ? 'Inspector' : 'Agents'}) · ⌘\\`;

  const chrome: React.CSSProperties = {
    position: 'fixed',
    left: `${displayX}px`,
    top: `${displayY}px`,
    zIndex: 9999,
    visibility: isVisible ? 'visible' : 'hidden',
    display: 'flex',
    alignItems: 'center',
    justifyContent: isIsland && isCompactIsland ? 'flex-start' : 'center',
    background: FILL,
    border: `1px solid ${
      isDragging
        ? t.colors.accent.primary
        : isOrb
          ? statusColor
          : 'rgba(255, 255, 255, 0.16)'
    }`,
    boxShadow: isDragging
      ? '0 16px 48px rgba(0, 0, 0, 0.9), 0 0 24px rgba(56, 189, 248, 0.35)'
      : isOrb
        ? hasBlockers
          ? '0 8px 28px rgba(0, 0, 0, 0.8), 0 0 0 2px rgba(245, 158, 11, 0.35)'
          : '0 8px 28px rgba(0, 0, 0, 0.8), 0 0 0 2px rgba(34, 197, 94, 0.25)'
        : '0 8px 32px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(255, 255, 255, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
    userSelect: 'none',
    touchAction: 'none',
    cursor: isDragging ? 'grabbing' : isOrb ? 'pointer' : 'grab',
    transition:
      isDragging || !positionTransitionReady || (hasValidBounds && !boundsEverArrived)
        ? 'none'
        : 'left 0.16s ease, top 0.16s ease, background 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease',
    color: '#fff',
    boxSizing: 'border-box',
  };

  if (isOrb) {
    chrome.width = ORB_SIZE;
    chrome.height = ORB_SIZE;
    chrome.minWidth = ORB_SIZE;
    chrome.minHeight = ORB_SIZE;
    chrome.overflow = 'hidden';
    chrome.flexShrink = 0;
    chrome.borderRadius = '50%';
    chrome.padding = 0;
    chrome.flexDirection = 'row';
  } else if (isRail) {
    chrome.width = RAIL_W;
    chrome.height = 'auto';
    chrome.borderRadius = 18;
    chrome.flexDirection = 'column';
    chrome.padding = '8px 0';
    chrome.gap = 6;
  } else {
    chrome.height = ISLAND_H;
    chrome.maxWidth = islandMaxWidth;
    chrome.overflowX = 'auto';
    chrome.overflowY = 'hidden';
    chrome.scrollbarWidth = 'none';
    chrome.borderRadius = 9999;
    chrome.flexDirection = 'row';
    chrome.padding = isCompactIsland ? '0 8px 0 6px' : '0 10px 0 8px';
    chrome.gap = isCompactIsland ? 4 : 6;
  }

  const dividerStyle: React.CSSProperties = isRail
    ? { width: 14, height: 1, background: 'rgba(255, 255, 255, 0.15)', flexShrink: 0 }
    : {
        width: 1,
        height: 14,
        background: 'rgba(255, 255, 255, 0.15)',
        margin: isCompactIsland ? '0 1px' : '0 2px',
        flexShrink: 0,
      };

  const pillBtn = (active: boolean): React.CSSProperties => ({
    padding: isRail ? 5 : isCompactIsland ? '2px 6px' : '2px 8px',
    borderRadius: 9999,
    border: 'none',
    background: active ? t.colors.accent.primary : 'transparent',
    color: active ? '#000000' : t.colors.text.secondary,
    fontSize: '10.5px',
    fontWeight: 600,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    whiteSpace: 'nowrap',
    flexShrink: 0,
    transition: 'all 0.12s ease',
  });

  const actionBtn = (active: boolean, warn = false): React.CSSProperties => ({
    padding: isRail ? 5 : isCompactIsland ? '3px 6px' : '3px 8px',
    borderRadius: 9999,
    border: `1px solid ${
      warn
        ? 'rgba(245, 158, 11, 0.55)'
        : active
          ? `${t.colors.accent.primary}88`
          : 'rgba(255, 255, 255, 0.12)'
    }`,
    background: warn
      ? 'rgba(245, 158, 11, 0.2)'
      : active
        ? t.colors.accent.primary
        : 'rgba(255, 255, 255, 0.06)',
    color: warn ? '#fbbf24' : active ? '#000000' : t.colors.text.secondary,
    fontSize: '10.5px',
    fontWeight: 700,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    whiteSpace: 'nowrap',
    flexShrink: 0,
    transition: 'all 0.12s ease',
  });

  const title = isOrb
    ? hasBlockers
      ? `Floating Workbench Orb · ${blockerCount} blocker${blockerCount === 1 ? '' : 's'} · ${filledCount} active · Click to expand`
      : `Floating Workbench Orb · ${filledCount}/${maxCount} staged · Click to expand`
    : `Workbench Notch (${activePresetMeta.fullLabel}) · ${filledCount} active · Drag to edge or corner`;

  const notchElement = (
    <div
      ref={notchRef}
      data-notch-mode={visualMode}
      data-notch-dock={notch.dock}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={chrome}
      title={title}
    >
      {isOrb ? (
        <div
          style={{
            position: 'relative',
            width: ORB_SIZE,
            height: ORB_SIZE,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <img
            src="/desktop-icon.png"
            alt="TTO Logo"
            draggable={false}
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              objectFit: 'cover',
              boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
              pointerEvents: 'none',
            }}
          />
          <span
            style={{
              position: 'absolute',
              top: 5,
              right: 5,
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: statusColor,
              boxShadow: `0 0 6px ${statusColor}`,
            }}
          />
          <span
            style={{
              position: 'absolute',
              bottom: 3,
              right: 4,
              minWidth: 13,
              height: 12,
              padding: '0 3px',
              borderRadius: 9999,
              background: hasBlockers ? '#f59e0b' : 'rgba(0,0,0,0.78)',
              color: hasBlockers ? '#000000' : '#ffffff',
              fontSize: 8.5,
              fontWeight: 800,
              fontFamily: t.fontFamily.mono,
              lineHeight: '12px',
              textAlign: 'center',
            }}
          >
            {hasBlockers ? blockerCount : filledCount}
          </span>
        </div>
      ) : (
        <>
          <div
            onDoubleClick={(e) => {
              e.stopPropagation();
              snapTopCenter();
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: isDragging ? t.colors.accent.primary : t.colors.text.muted,
              opacity: 0.8,
              cursor: isDragging ? 'grabbing' : 'grab',
              flexShrink: 0,
              padding: isRail ? '2px 0' : 0,
            }}
            title="Drag to dock · Double-click for top-center island"
          >
            {isRail ? <GripHorizontal size={13} /> : <GripVertical size={13} />}
          </div>

          <img
            src="/desktop-icon.png"
            alt="TTO Logo"
            draggable={false}
            style={{
              width: 18,
              height: 18,
              borderRadius: 5,
              objectFit: 'cover',
              boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
              flexShrink: 0,
            }}
          />

          {isIsland ? (
            <div
              title={`${filledCount} active session${filledCount === 1 ? '' : 's'} (Stage max ${maxCount})`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                fontWeight: 700,
                color: '#ffffff',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: statusColor,
                  boxShadow: `0 0 6px ${statusColor}`,
                }}
              />
              <span>{filledCount}</span>
            </div>
          ) : (
            <div
              title={`${filledCount} active session${filledCount === 1 ? '' : 's'} (Stage max ${maxCount})`}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                lineHeight: 1.05,
                fontSize: 9,
                fontWeight: 700,
                fontFamily: t.fontFamily.mono,
                flexShrink: 0,
              }}
            >
              <span
                style={{
                  width: 5,
                  height: 5,
                  borderRadius: '50%',
                  background: statusColor,
                  marginBottom: 2,
                }}
              />
              <span>{filledCount}</span>
            </div>
          )}

          <div style={dividerStyle} />

          {isIsland ? (
            <div
              role="group"
              aria-label="Stage layout presets"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                background: 'rgba(0, 0, 0, 0.45)',
                padding: 2,
                borderRadius: 9999,
                border: '1px solid rgba(255, 255, 255, 0.08)',
                gap: 2,
                flexShrink: 0,
              }}
            >
              {PRESET_OPTIONS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    pickPreset(preset.key);
                  }}
                  title={`${preset.fullLabel} (${preset.shortcut})`}
                  style={pillBtn(layoutPreset === preset.key)}
                >
                  {preset.shortLabel}
                </button>
              ))}
            </div>
          ) : (
            <div ref={menuRef} style={{ position: 'relative', flexShrink: 0 }}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen((open) => !open);
                }}
                title={`${activePresetMeta.fullLabel} (${activePresetMeta.shortcut}) — Click to switch preset`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '4px 0',
                  minWidth: 26,
                  borderRadius: 9999,
                  background: menuOpen ? t.colors.accent.primary : 'rgba(255, 255, 255, 0.1)',
                  border: '1px solid rgba(255, 255, 255, 0.16)',
                  color: menuOpen ? '#000000' : '#ffffff',
                  fontSize: 9.5,
                  fontWeight: 800,
                  fontFamily: t.fontFamily.mono,
                  cursor: 'pointer',
                  outline: 'none',
                }}
              >
                {activePresetMeta.railCode}
              </button>
              {menuOpen && (
                <div
                  ref={menuPopoverRef}
                  data-notch-menu
                  style={{
                    position: 'fixed',
                    zIndex: 1020,
                    left: `${menuCoords?.left ?? Math.max(effectiveBounds.left + NOTCH_MARGIN, notch.x + RAIL_W + 8)}px`,
                    top: `${menuCoords?.top ?? Math.max(effectiveBounds.top + NOTCH_MARGIN, notch.y)}px`,
                    width: MENU_WIDTH,
                    padding: 6,
                    borderRadius: 12,
                    background: FILL,
                    border: '1px solid rgba(255, 255, 255, 0.16)',
                    boxShadow: '0 12px 32px rgba(0,0,0,0.65)',
                  }}
                >
                  {PRESET_OPTIONS.map((preset) => {
                    const selected = layoutPreset === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          pickPreset(preset.key);
                        }}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'flex-start',
                          gap: 1,
                          width: '100%',
                          padding: '7px 8px',
                          border: 'none',
                          borderRadius: 8,
                          background: selected ? 'rgba(56, 189, 248, 0.18)' : 'transparent',
                          color: '#fff',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <div
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                          }}
                        >
                          <span style={{ fontSize: 12, fontWeight: 700 }}>{preset.fullLabel}</span>
                          <span
                            style={{
                              fontSize: 10,
                              fontFamily: t.fontFamily.mono,
                              color: selected ? t.colors.accent.primary : t.colors.text.muted,
                            }}
                          >
                            {preset.shortcut}
                          </span>
                        </div>
                        <span style={{ fontSize: 10, color: t.colors.text.secondary, lineHeight: 1.3 }}>
                          {preset.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div style={dividerStyle} />

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleZoom();
            }}
            title={isZoomed ? 'Exit Pane Zoom (⌘⇧Z)' : 'Zoom Focused Pane (⌘⇧Z)'}
            style={actionBtn(isZoomed)}
          >
            {isZoomed ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
            {isIsland && !isCompactIsland && <span>Zoom</span>}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (hasBlockers) onJumpToBlocker?.();
            }}
            disabled={!hasBlockers}
            title={
              hasBlockers
                ? `Jump to next blocker (${blockerCount}) · ⌘⇧B`
                : 'No active blockers'
            }
            style={{
              ...actionBtn(false, hasBlockers),
              position: 'relative',
              opacity: hasBlockers ? 1 : 0.45,
              cursor: hasBlockers ? 'pointer' : 'default',
            }}
          >
            <Zap size={11} />
            {isIsland && (
              <span>{isCompactIsland ? blockerCount : `Blocker (${blockerCount})`}</span>
            )}
            {isRail && hasBlockers && (
              <span
                style={{
                  position: 'absolute',
                  top: -3,
                  right: -3,
                  minWidth: 12,
                  height: 12,
                  padding: '0 3px',
                  borderRadius: 9999,
                  background: '#f59e0b',
                  color: '#000000',
                  fontSize: 8,
                  fontWeight: 800,
                  lineHeight: '12px',
                  textAlign: 'center',
                }}
              >
                {blockerCount}
              </span>
            )}
          </button>

          {onAddPane && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAddPane();
              }}
              title="Spawn a new terminal (⌘T)"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                padding: isRail ? 5 : isCompactIsland ? '3px 6px' : '3px 8px',
                borderRadius: 9999,
                background: 'rgba(56, 189, 248, 0.18)',
                border: '1px solid rgba(56, 189, 248, 0.45)',
                color: t.colors.accent.primary,
                fontSize: 10.5,
                fontWeight: 700,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              <Plus size={11} />
              {isIsland && !isCompactIsland && (
                <>
                  <span>Add</span>
                  <span
                    style={{
                      fontSize: 8.5,
                      opacity: 0.85,
                      padding: '0 3px',
                      borderRadius: 3,
                      background: 'rgba(0,0,0,0.3)',
                    }}
                  >
                    ⌘T
                  </span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleRightRail();
            }}
            title={railLabel}
            style={actionBtn(rightRailOpen)}
          >
            <PanelRight size={11} />
            {isIsland && !isCompactIsland && <span>Rail</span>}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              collapseToOrb();
            }}
            title="Minimize to Floating Orb (⌘.)"
            style={{
              width: 20,
              height: 20,
              borderRadius: '50%',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              background: 'rgba(255, 255, 255, 0.06)',
              color: t.colors.text.secondary,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              padding: 0,
              flexShrink: 0,
            }}
          >
            <Minimize2 size={10} />
          </button>
        </>
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(notchElement, document.body) : notchElement;
}
