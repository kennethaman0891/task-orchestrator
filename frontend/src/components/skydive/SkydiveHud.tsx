'use client';

import React, { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  ChevronDown,
  GripVertical,
  Keyboard,
  Mic,
  OctagonX,
  RotateCcw,
  Send,
  Sliders,
  Square,
  X,
} from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import { isLightTheme, buttonBase, inputBase, type Theme } from '@/lib/theme';
import {
  loadAiSettings,
  saveAiSettings,
  subscribeAiSettings,
  type AiOrchestratorSettings,
  type SkydiveOperatingMode,
} from '@/lib/aiSettings';
import { useActionBus, type SkydiveHudState } from '@/lib/actionBus';
import { useSkydiveVoice } from '@/hooks/useSkydiveVoice';
import { invoke } from '@/lib/tauri';

interface HudPosition {
  x: number;
  y: number;
}

const DRAG_THRESHOLD_PX = 4;
const VIEWPORT_MARGIN = 12;
const HUD_POS_STORAGE_KEY = 'tto_skydive_hud_pos_v1';

function loadSavedPosition(): HudPosition | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(HUD_POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HudPosition>;
    if (
      typeof parsed.x === 'number' &&
      Number.isFinite(parsed.x) &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.y)
    ) {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
    /* ignore corrupt storage */
  }
  return null;
}

function getOrbColor(state: SkydiveHudState, t: Theme): string {
  switch (state) {
    case 'killed':
      return t.colors.danger.primary;
    case 'awaiting_approval':
      return t.colors.warning.primary;
    case 'waking':
    case 'listening':
    case 'planning':
    case 'executing':
    case 'speaking':
      return t.colors.success.primary;
    case 'armed':
      return t.colors.accent.primary;
    case 'disarmed':
    default:
      return t.colors.text.muted;
  }
}

function getStatusLabel(state: SkydiveHudState): string {
  switch (state) {
    case 'armed':
      return 'Skydive Armed';
    case 'waking':
      return 'Wake Detected…';
    case 'listening':
      return 'Listening…';
    case 'planning':
      return 'Planning…';
    case 'executing':
      return 'Executing…';
    case 'awaiting_approval':
      return 'Approval Needed';
    case 'speaking':
      return 'Speaking…';
    case 'killed':
      return 'Kill Switch Active';
    case 'disarmed':
    default:
      return 'Disarmed';
  }
}

function getModeBadge(
  operatingMode: SkydiveOperatingMode,
  dryRun: boolean,
  t: Theme,
): { label: string; bg: string; fg: string } {
  if (dryRun || operatingMode === 'dry-run') {
    return { label: 'DRY-RUN', bg: t.colors.warning.light, fg: t.colors.warning.primary };
  }
  switch (operatingMode) {
    case 'drive':
      return { label: 'DRIVE', bg: t.colors.danger.light, fg: t.colors.danger.primary };
    case 'guide':
      return { label: 'GUIDE', bg: t.colors.info.light, fg: t.colors.info.primary };
    case 'background':
    default:
      return { label: 'LIVE', bg: t.colors.success.light, fg: t.colors.success.primary };
  }
}

export function SkydiveHud() {
  const { theme: t } = useTheme();
  const isLight = isLightTheme(t);

  const [mounted, setMounted] = useState(false);
  const [settings, setSettings] = useState<AiOrchestratorSettings>(() => loadAiSettings());
  const [collapsed, setCollapsed] = useState(false);
  const [inputOpen, setInputOpen] = useState(false);
  const [commandText, setCommandText] = useState('');
  const [pos, setPos] = useState<HudPosition | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [pulsePhase, setPulsePhase] = useState(false);
  const [replyDismissedFor, setReplyDismissedFor] = useState('');
  const [replyExpandedFor, setReplyExpandedFor] = useState('');

  const hudRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastDragPosRef = useRef<HudPosition | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const {
    isListening,
    listeningSeconds,
    micLevel,
    wakeListening,
    startPushToTalk,
    stopListening,
    submitTranscript,
    triggerKill,
    lastError,
  } = useSkydiveVoice();

  const hudState = useActionBus((s) => s.hudState);
  const hudTranscript = useActionBus((s) => s.hudTranscript);
  const isKilled = useActionBus((s) => s.isKilled);
  const drawerOpen = useActionBus((s) => s.drawerOpen);
  const setDrawerOpen = useActionBus((s) => s.setDrawerOpen);
  const setStudioOpen = useActionBus((s) => s.setStudioOpen);
  const setHudState = useActionBus((s) => s.setHudState);
  const pendingApprovalCount = useActionBus(
    (s) => s.timeline.filter((e) => e.status === 'awaiting_approval').length,
  );

  const clampPosition = useCallback((candidate: HudPosition): HudPosition => {
    const rect = hudRef.current?.getBoundingClientRect();
    const width = rect?.width ?? 420;
    const height = rect?.height ?? 46;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    return {
      x: Math.max(VIEWPORT_MARGIN, Math.min(vw - width - VIEWPORT_MARGIN, candidate.x)),
      y: Math.max(VIEWPORT_MARGIN, Math.min(vh - height - VIEWPORT_MARGIN, candidate.y)),
    };
  }, []);

  useEffect(() => {
    setMounted(true);
    setSettings(loadAiSettings());
    const saved = loadSavedPosition();
    if (saved) {
      setPos(saved);
    }
    return subscribeAiSettings((next) => setSettings(next));
  }, []);

  const hasCustomPos = pos !== null;

  useEffect(() => {
    if (!mounted || !hasCustomPos) return;
    const handleResize = () => {
      setPos((current) => (current ? clampPosition(current) : null));
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [mounted, hasCustomPos, clampPosition]);

  // Gentle pulse animation for active HUD states without relying on external CSS keyframes
  const isAnimatedState =
    hudState === 'listening' ||
    hudState === 'waking' ||
    hudState === 'planning' ||
    hudState === 'executing' ||
    hudState === 'awaiting_approval';

  useEffect(() => {
    if (!isAnimatedState) {
      setPulsePhase(false);
      return;
    }
    const id = setInterval(() => setPulsePhase((p) => !p), 700);
    return () => clearInterval(id);
  }, [isAnimatedState]);

  useEffect(() => {
    if (inputOpen) {
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [inputOpen]);

  const trimmedError = lastError?.trim() ?? '';
  const trimmedTranscript = hudTranscript?.trim() ?? '';
  const activeMessageKey = trimmedError
    ? `error:${trimmedError}`
    : trimmedTranscript
      ? `transcript:${trimmedTranscript}`
      : '';

  useEffect(() => {
    if (!activeMessageKey) {
      setReplyDismissedFor('');
      setReplyExpandedFor('');
    }
  }, [activeMessageKey]);

  const handleRearm = useCallback(() => {
    setHudState('armed', '');
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      invoke('skydive_set_kill_switch', { killed: false }).catch(() => {});
    }
  }, [setHudState]);

  const handleToggleDryRun = useCallback(() => {
    const current = loadAiSettings();
    const currentlyDryRun = current.skydive.dryRun || current.skydive.operatingMode === 'dry-run';
    const nextSkydive = currentlyDryRun
      ? {
          ...current.skydive,
          dryRun: false,
          operatingMode:
            current.skydive.operatingMode === 'dry-run'
              ? ('background' as SkydiveOperatingMode)
              : current.skydive.operatingMode,
        }
      : {
          ...current.skydive,
          dryRun: true,
          operatingMode: 'dry-run' as SkydiveOperatingMode,
        };
    const updated = saveAiSettings({
      ...current,
      skydive: nextSkydive,
    });
    setSettings(updated);
  }, []);

  const handleSubmitInput = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const text = commandText.trim();
      if (!text) return;
      setCommandText('');
      setInputOpen(false);
      void submitTranscript(text, 'chat');
    },
    [commandText, submitTranscript],
  );

  const onDragPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const rect = hudRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, []);

  const onDragPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    drag.moved = true;
    setIsDragging(true);

    const nextPos = clampPosition({ x: drag.origX + dx, y: drag.origY + dy });
    lastDragPosRef.current = nextPos;
    setPos(nextPos);
  }, [clampPosition]);

  const onDragPointerUp = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const moved = drag.moved;
    const finalPos = lastDragPosRef.current;
    dragStateRef.current = null;
    lastDragPosRef.current = null;
    setIsDragging(false);
    if (moved && finalPos) {
      try {
        window.localStorage.setItem(HUD_POS_STORAGE_KEY, JSON.stringify(finalPos));
      } catch {
        /* ignore storage quota errors */
      }
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }, []);

  const handleResetPosition = useCallback(() => {
    setPos(null);
    lastDragPosRef.current = null;
    try {
      window.localStorage.removeItem(HUD_POS_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  if (!mounted || !settings.skydive.enabled) return null;

  const orbColor = getOrbColor(hudState, t);
  const modeBadge = getModeBadge(settings.skydive.operatingMode, settings.skydive.dryRun, t);
  const hotkeyLabel = settings.skydive.voiceHotkey || '⌥Space';
  const wakePhraseLabel = settings.skydive.wakeWordPhrase || 'Hey Task Orchestrator';
  const wakeStandbyActive = !isListening && wakeListening && !isKilled;
  const elapsedSeconds = Math.max(0, Math.floor(listeningSeconds || 0));
  const formattedElapsed = `${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, '0')}`;
  const clampedMicLevel = Math.max(0, Math.min(1, micLevel || 0));
  const orbTooltip = wakeStandbyActive
    ? `Wake word active — say '${wakePhraseLabel}'`
    : `Status: ${getStatusLabel(hudState)}`;

  const hasExpandableMessage = Boolean(trimmedError || trimmedTranscript);
  const autoShowMessage =
    Boolean(trimmedError) ||
    (Boolean(trimmedTranscript) &&
      (trimmedTranscript.length > 24 || trimmedTranscript.split(/\s+/).length > 1));
  const showReplyCard =
    hasExpandableMessage &&
    activeMessageKey !== replyDismissedFor &&
    (autoShowMessage || replyExpandedFor === activeMessageKey);

  const compactStatusLabel = (() => {
    if (trimmedError) return 'Error';
    if (isKilled || hudState === 'killed') return 'Stopped';
    if (isListening || hudState === 'listening') return `Listening ${formattedElapsed}`;
    if (hudState === 'waking') return 'Waking…';
    if (hudState === 'planning') return 'Thinking…';
    if (hudState === 'executing') return 'Acting…';
    if (hudState === 'awaiting_approval') return 'Approval';
    if (trimmedTranscript) return 'Reply';
    if (hudState === 'speaking') return 'Speaking…';
    if (hudState === 'armed') return 'Ready';
    return 'Off';
  })();

  const replyCardTitle = trimmedError ? 'Error' : isListening ? 'Listening' : 'Skydive';
  const replyCardBody = trimmedError || trimmedTranscript;
  const replyCardAccent = trimmedError ? t.colors.danger.primary : orbColor;

  const handleToggleReplyCard = () => {
    if (!hasExpandableMessage) return;
    if (showReplyCard) {
      setReplyDismissedFor(activeMessageKey);
      setReplyExpandedFor('');
    } else {
      setInputOpen(false);
      setReplyDismissedFor('');
      setReplyExpandedFor(activeMessageKey);
    }
  };

  const handleDismissReplyCard = () => {
    setReplyDismissedFor(activeMessageKey);
    setReplyExpandedFor('');
  };

  const glassBg = isLight ? 'rgba(255, 255, 255, 0.9)' : 'rgba(18, 18, 24, 0.88)';
  const glassBorder = isLight ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 255, 255, 0.12)';
  const dividerColor = isLight ? 'rgba(0, 0, 0, 0.1)' : 'rgba(255, 255, 255, 0.12)';

  const containerStyle: CSSProperties = {
    position: 'fixed',
    ...(pos
      ? { left: `${pos.x}px`, top: `${pos.y}px` }
      : { bottom: '44px', right: '20px' }),
    zIndex: 9995,
    fontFamily: t.fontFamily.sans,
    userSelect: 'none',
  };

  const dividerStyle: CSSProperties = {
    width: '1px',
    height: '20px',
    background: dividerColor,
    flexShrink: 0,
  };

  const iconBtnStyle = (active = false, danger = false): CSSProperties => ({
    ...buttonBase(t),
    width: '30px',
    height: '30px',
    padding: 0,
    borderRadius: '8px',
    background: danger
      ? t.colors.danger.light
      : active
        ? t.colors.accent.light
        : 'transparent',
    color: danger
      ? t.colors.danger.primary
      : active
        ? t.colors.accent.primary
        : t.colors.text.secondary,
    border: `1px solid ${
      danger
        ? `${t.colors.danger.primary}44`
        : active
          ? `${t.colors.accent.primary}66`
          : 'transparent'
    }`,
    position: 'relative',
    flexShrink: 0,
  });

  return createPortal(
    <div ref={hudRef} style={containerStyle} data-testid="skydive-hud">
      {/* Custom floating Reply / Error Card */}
      {!collapsed && !inputOpen && showReplyCard && (
        <div
          role={trimmedError ? 'alert' : 'status'}
          aria-live="polite"
          style={{
            position: 'absolute',
            bottom: 'calc(100% + 12px)',
            right: 0,
            width: '380px',
            maxWidth: 'calc(100vw - 40px)',
            background: glassBg,
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            border: `1px solid ${trimmedError ? `${t.colors.danger.primary}44` : glassBorder}`,
            borderLeft: `3px solid ${replyCardAccent}`,
            borderRadius: '14px',
            boxShadow: t.shadow.xl,
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
              <span
                aria-hidden="true"
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: t.borderRadius.full,
                  background: replyCardAccent,
                  boxShadow: `0 0 6px ${replyCardAccent}88`,
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: t.fontWeight.semibold,
                  letterSpacing: '0.02em',
                  color: trimmedError ? t.colors.danger.primary : t.colors.text.secondary,
                }}
              >
                {replyCardTitle}
              </span>
            </div>
            <button
              type="button"
              onClick={handleDismissReplyCard}
              aria-label="Dismiss message"
              style={{
                ...buttonBase(t),
                width: '24px',
                height: '24px',
                padding: 0,
                borderRadius: '6px',
                background: 'transparent',
                color: t.colors.text.muted,
                border: '1px solid transparent',
                flexShrink: 0,
              }}
            >
              <X size={13} />
            </button>
          </div>
          <div
            style={{
              fontSize: '13px',
              lineHeight: 1.5,
              color: trimmedError ? t.colors.danger.primary : t.colors.text.primary,
              overflowWrap: 'anywhere',
              maxHeight: '180px',
              overflowY: 'auto',
              userSelect: 'text',
              whiteSpace: 'pre-wrap',
            }}
          >
            {replyCardBody}
          </div>
        </div>
      )}

      {/* Inline command input popover */}
      {inputOpen && !collapsed && (
        <form
          onSubmit={handleSubmitInput}
          style={{
            position: 'absolute',
            bottom: 'calc(100% + 12px)',
            right: 0,
            width: '400px',
            maxWidth: 'calc(100vw - 40px)',
            background: glassBg,
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            border: `1px solid ${glassBorder}`,
            borderRadius: '14px',
            boxShadow: t.shadow.xl,
            padding: t.spacing.sm,
            display: 'flex',
            alignItems: 'center',
            gap: t.spacing.xs,
          }}
        >
          <input
            ref={inputRef}
            type="text"
            value={commandText}
            onChange={(e) => setCommandText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setInputOpen(false);
              }
            }}
            placeholder='Try: "Hey Task Orchestrator, open a terminal"'
            aria-label="Skydive command input"
            style={{
              ...inputBase(t),
              flex: 1,
              height: '30px',
              fontSize: t.fontSize.xs,
              borderRadius: t.borderRadius.md,
            }}
          />
          <button
            type="submit"
            title="Run Skydive Command"
            style={{
              ...buttonBase(t),
              height: '30px',
              padding: `0 ${t.spacing.md}`,
              background: t.colors.accent.primary,
              color: t.colors.text.inverse,
              fontSize: t.fontSize.xs,
            }}
          >
            <Send size={13} />
          </button>
          <button
            type="button"
            title="Close input"
            onClick={() => setInputOpen(false)}
            style={iconBtnStyle()}
          >
            <X size={13} />
          </button>
        </form>
      )}

      {/* Collapsed floating Orb */}
      {collapsed ? (
        <div
          onPointerDown={onDragPointerDown}
          onPointerMove={onDragPointerMove}
          onPointerUp={onDragPointerUp}
          onClick={() => {
            if (!isDragging) setCollapsed(false);
          }}
          title={
            wakeStandbyActive
              ? `Skydive: Wake word active — say '${wakePhraseLabel}' — Click to expand`
              : `Skydive: ${getStatusLabel(hudState)} — Click to expand`
          }
          style={{
            width: '44px',
            height: '44px',
            borderRadius: t.borderRadius.full,
            background: glassBg,
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            border: `1px solid ${orbColor}`,
            boxShadow: `0 6px 20px rgba(0,0,0,0.4), 0 0 ${pulsePhase ? '18px' : '8px'} ${orbColor}55`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: isDragging ? 'grabbing' : 'pointer',
            position: 'relative',
            transition: 'box-shadow 0.35s ease',
          }}
        >
          <span
            style={{
              width: '14px',
              height: '14px',
              borderRadius: t.borderRadius.full,
              background: orbColor,
              boxShadow: `0 0 ${pulsePhase ? '14px' : '6px'} ${orbColor}`,
              transform: pulsePhase ? 'scale(1.18)' : 'scale(1)',
              transition: 'transform 0.35s ease, box-shadow 0.35s ease',
            }}
          />
          {pendingApprovalCount > 0 && (
            <span
              style={{
                position: 'absolute',
                top: '-3px',
                right: '-3px',
                minWidth: '16px',
                height: '16px',
                padding: '0 4px',
                borderRadius: t.borderRadius.full,
                background: t.colors.warning.primary,
                color: '#000000',
                fontSize: '10px',
                fontWeight: t.fontWeight.bold,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {pendingApprovalCount}
            </span>
          )}
        </div>
      ) : (
        /* Floating Glass Control Dock */
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            height: '46px',
            padding: '0 10px',
            borderRadius: '14px',
            background: glassBg,
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            border: `1px solid ${isKilled ? `${t.colors.danger.primary}88` : glassBorder}`,
            boxShadow: isKilled
              ? `0 8px 28px rgba(0,0,0,0.45), 0 0 16px ${t.colors.danger.primary}33`
              : t.shadow.lg,
            maxWidth: 'calc(100vw - 24px)',
          }}
        >
          {/* Status Group */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            {/* Drag Grip (double-click to reset to default anchor) */}
            <div
              onPointerDown={onDragPointerDown}
              onPointerMove={onDragPointerMove}
              onPointerUp={onDragPointerUp}
              onDoubleClick={handleResetPosition}
              title="Drag Skydive HUD (double-click to reset position)"
              style={{
                display: 'flex',
                alignItems: 'center',
                color: t.colors.text.muted,
                cursor: isDragging ? 'grabbing' : 'grab',
                padding: '4px 0',
                flexShrink: 0,
              }}
            >
              <GripVertical size={14} />
            </div>

            {/* Animated Status Orb */}
            <div
              title={orbTooltip}
              aria-label={orbTooltip}
              style={{
                position: 'relative',
                width: '10px',
                height: '10px',
                borderRadius: t.borderRadius.full,
                background: orbColor,
                boxShadow: isListening
                  ? `0 0 ${Math.round(8 + clampedMicLevel * 12)}px ${orbColor}`
                  : wakeStandbyActive
                    ? `0 0 0 3px ${orbColor}2e, 0 0 8px ${orbColor}88`
                    : `0 0 ${pulsePhase ? '11px' : '5px'} ${orbColor}`,
                transform: isListening
                  ? `scale(${(1 + clampedMicLevel * 0.28).toFixed(2)})`
                  : pulsePhase
                    ? 'scale(1.18)'
                    : 'scale(1)',
                transition: isListening
                  ? 'transform 90ms ease-out, box-shadow 90ms ease-out, background 0.2s ease'
                  : 'transform 0.35s ease, box-shadow 0.35s ease, background 0.2s ease',
                flexShrink: 0,
              }}
            >
              {wakeStandbyActive && (
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: '-2px',
                    right: '-2px',
                    width: '5px',
                    height: '5px',
                    borderRadius: t.borderRadius.full,
                    background: t.colors.success.primary,
                    border: `1px solid ${glassBg}`,
                  }}
                />
              )}
            </div>

            {/* Live Mic Level Meter while listening */}
            {isListening && (
              <div
                aria-hidden="true"
                title="Live microphone input level"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '2px',
                  height: '14px',
                  flexShrink: 0,
                }}
              >
                {[0.6, 1, 0.75].map((weight, idx) => {
                  const barH = Math.max(3, Math.round(3 + clampedMicLevel * weight * 11));
                  return (
                    <span
                      key={idx}
                      style={{
                        width: '2.5px',
                        height: `${barH}px`,
                        borderRadius: '2px',
                        background: t.colors.success.primary,
                        opacity: clampedMicLevel > 0.04 ? 0.95 : 0.45,
                        transition: 'height 80ms ease-out, opacity 120ms ease',
                      }}
                    />
                  );
                })}
              </div>
            )}

            {/* Compact Status Label (click to toggle Reply Card when message exists) */}
            {hasExpandableMessage ? (
              <button
                type="button"
                onClick={handleToggleReplyCard}
                aria-expanded={showReplyCard}
                aria-label={`${compactStatusLabel}. Click to ${showReplyCard ? 'hide' : 'view'} message`}
                style={{
                  ...buttonBase(t),
                  height: '26px',
                  padding: '0 6px',
                  borderRadius: '6px',
                  background: showReplyCard
                    ? trimmedError
                      ? t.colors.danger.light
                      : isLight
                        ? 'rgba(0,0,0,0.06)'
                        : 'rgba(255,255,255,0.08)'
                    : 'transparent',
                  border: '1px solid transparent',
                  fontSize: t.fontSize.xs,
                  fontWeight: t.fontWeight.medium,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                  color: trimmedError ? t.colors.danger.primary : t.colors.text.primary,
                }}
              >
                {compactStatusLabel}
              </button>
            ) : (
              <div
                style={{
                  padding: '0 2px',
                  whiteSpace: 'nowrap',
                  fontSize: t.fontSize.xs,
                  fontWeight: t.fontWeight.medium,
                  fontVariantNumeric: 'tabular-nums',
                  color: isKilled ? t.colors.danger.primary : t.colors.text.primary,
                }}
              >
                {compactStatusLabel}
              </div>
            )}
          </div>

          <div style={dividerStyle} aria-hidden="true" />

          {/* Operating Mode Badge (click to toggle Live vs Dry-Run) */}
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              handleToggleDryRun();
            }}
            title="Click to toggle Live Execution vs Dry-Run"
            aria-label={`Operating mode: ${modeBadge.label}. Click to toggle Live Execution vs Dry-Run`}
            style={{
              height: '24px',
              padding: '0 8px',
              borderRadius: '7px',
              background: modeBadge.bg,
              color: modeBadge.fg,
              border: `1px solid ${modeBadge.fg}33`,
              fontSize: '10px',
              fontWeight: t.fontWeight.bold,
              fontFamily: t.fontFamily.mono,
              letterSpacing: '0.05em',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              lineHeight: 1,
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            {modeBadge.label}
          </button>

          <div style={dividerStyle} aria-hidden="true" />

          {/* Actions Group */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            {/* Inline Text Command Input Toggle */}
            <button
              type="button"
              onClick={() => setInputOpen((v) => !v)}
              title="Type a Skydive command"
              aria-label="Type a Skydive command"
              style={iconBtnStyle(inputOpen)}
            >
              <Keyboard size={14} />
            </button>

            {/* Action Timeline Drawer Toggle */}
            <button
              type="button"
              onClick={() => setDrawerOpen(!drawerOpen)}
              title={
                pendingApprovalCount > 0
                  ? `Action Timeline (${pendingApprovalCount} awaiting approval)`
                  : 'Action Timeline'
              }
              aria-label="Toggle Action Timeline"
              style={iconBtnStyle(drawerOpen)}
            >
              <Activity size={14} />
              {pendingApprovalCount > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: '-3px',
                    right: '-3px',
                    minWidth: '15px',
                    height: '15px',
                    padding: '0 3px',
                    borderRadius: t.borderRadius.full,
                    background: t.colors.warning.primary,
                    color: '#000000',
                    fontSize: '9px',
                    fontWeight: t.fontWeight.bold,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {pendingApprovalCount}
                </span>
              )}
            </button>

            {/* Training Studio Button */}
            <button
              type="button"
              onClick={() => setStudioOpen(true)}
              title="Wake-Word & Skills Studio"
              aria-label="Open Wake-Word Studio"
              style={iconBtnStyle(false)}
            >
              <Sliders size={14} />
            </button>

            {/* Collapse to Compact Orb */}
            <button
              type="button"
              onClick={() => {
                setInputOpen(false);
                setCollapsed(true);
              }}
              title="Collapse to Orb"
              aria-label="Collapse Skydive HUD"
              style={iconBtnStyle(false)}
            >
              <ChevronDown size={14} />
            </button>
          </div>

          <div style={dividerStyle} aria-hidden="true" />

          {/* Voice / Kill Group */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            {/* Push-to-Talk Mic / Stop Button (⌥Space) */}
            <button
              type="button"
              onClick={() => (isListening ? stopListening() : startPushToTalk())}
              title={
                isListening
                  ? `Stop recording and send (${hotkeyLabel})`
                  : `Push-to-Talk (${hotkeyLabel})`
              }
              aria-label={isListening ? 'Stop listening and send' : 'Push-to-Talk'}
              style={{
                ...buttonBase(t),
                height: '30px',
                padding: '0 10px',
                borderRadius: '8px',
                background: isListening ? t.colors.danger.light : t.colors.bg.tertiary,
                color: isListening ? t.colors.danger.primary : t.colors.text.primary,
                border: `1px solid ${
                  isListening ? `${t.colors.danger.primary}55` : t.colors.border.primary
                }`,
                fontSize: '11px',
                gap: '5px',
                flexShrink: 0,
              }}
            >
              {isListening ? (
                <>
                  <Square size={10} fill="currentColor" />
                  <span style={{ fontWeight: t.fontWeight.semibold, fontVariantNumeric: 'tabular-nums' }}>
                    {`Stop ${formattedElapsed}`}
                  </span>
                </>
              ) : (
                <>
                  <Mic size={13} />
                  <span style={{ fontFamily: t.fontFamily.mono }}>{hotkeyLabel}</span>
                </>
              )}
            </button>

            {/* Emergency Kill Switch (Esc ×2) or Re-arm */}
            {isKilled ? (
              <button
                type="button"
                onClick={handleRearm}
                title="Re-arm Skydive"
                aria-label="Re-arm Skydive"
                style={{
                  ...buttonBase(t),
                  height: '30px',
                  padding: '0 10px',
                  borderRadius: '8px',
                  background: t.colors.accent.primary,
                  color: t.colors.text.inverse,
                  fontSize: '11px',
                  gap: '5px',
                  flexShrink: 0,
                }}
              >
                <RotateCcw size={12} />
                <span>Re-arm</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={triggerKill}
                title="Emergency Kill Switch (Esc ×2)"
                aria-label="Emergency Kill Switch"
                style={{
                  ...buttonBase(t),
                  height: '30px',
                  padding: '0 9px',
                  borderRadius: '8px',
                  background: t.colors.danger.light,
                  color: t.colors.danger.primary,
                  border: `1px solid ${t.colors.danger.primary}44`,
                  fontSize: '11px',
                  gap: '5px',
                  flexShrink: 0,
                }}
              >
                <OctagonX size={13} />
                <span style={{ fontFamily: t.fontFamily.mono }}>Esc×2</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
