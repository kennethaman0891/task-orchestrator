/**
 * Skydive / Freefall audio chimes.
 * Uses native Tauri audio on desktop (immune to WKWebView autoplay/suspension)
 * and Web Audio API synthesis in browsers / fallback.
 * Safe in SSR, Node/tsx test runners, and headless WebViews (graceful no-op).
 */

import { isTauri } from '@/lib/api';
import { invoke } from '@/lib/tauri';

export type SkydiveChimeKind =
  | 'orbital'
  | 'terminal'
  | 'stealth'
  | 'approval'
  | 'success'
  | 'kill'
  | 'none';

interface ToneStep {
  freq: number;
  startSec: number;
  durationSec: number;
  gain: number;
  type: OscillatorType;
}

const CHIME_SEQUENCES: Record<Exclude<SkydiveChimeKind, 'none'>, readonly ToneStep[]> = {
  orbital: [
    { freq: 523.25, startSec: 0, durationSec: 0.14, gain: 0.18, type: 'sine' },
    { freq: 783.99, startSec: 0.08, durationSec: 0.22, gain: 0.22, type: 'sine' },
    { freq: 1046.5, startSec: 0.12, durationSec: 0.24, gain: 0.12, type: 'triangle' },
  ],
  terminal: [
    { freq: 880, startSec: 0, durationSec: 0.06, gain: 0.16, type: 'triangle' },
    { freq: 1318.51, startSec: 0.065, durationSec: 0.08, gain: 0.16, type: 'triangle' },
  ],
  stealth: [
    { freq: 440, startSec: 0, durationSec: 0.09, gain: 0.1, type: 'sine' },
  ],
  approval: [
    { freq: 659.25, startSec: 0, durationSec: 0.1, gain: 0.2, type: 'sine' },
    { freq: 587.33, startSec: 0.11, durationSec: 0.14, gain: 0.2, type: 'sine' },
  ],
  success: [
    { freq: 523.25, startSec: 0, durationSec: 0.09, gain: 0.18, type: 'sine' },
    { freq: 659.25, startSec: 0.08, durationSec: 0.09, gain: 0.19, type: 'sine' },
    { freq: 783.99, startSec: 0.16, durationSec: 0.18, gain: 0.22, type: 'sine' },
  ],
  kill: [
    { freq: 440, startSec: 0, durationSec: 0.09, gain: 0.22, type: 'sawtooth' },
    { freq: 220, startSec: 0.09, durationSec: 0.16, gain: 0.2, type: 'sawtooth' },
  ],
};

type ExtendedAudioContextState = AudioContextState | 'interrupted';

let sharedCtx: AudioContext | null = null;
let unlockListenerInstalled = false;

function isContextRunning(ctx: AudioContext): boolean {
  return (ctx.state as ExtendedAudioContextState) === 'running';
}

function isContextNonRunning(ctx: AudioContext): boolean {
  const s = ctx.state as ExtendedAudioContextState;
  return s === 'suspended' || s === 'interrupted';
}

function installUnlockListeners(): void {
  if (unlockListenerInstalled || typeof window === 'undefined') return;
  if (typeof window.addEventListener !== 'function') return;
  unlockListenerInstalled = true;

  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && isContextNonRunning(ctx)) {
      void ctx.resume().catch((err) => {
        console.warn('[wakeChime] Web Audio unlock resume failed:', err);
      });
    }
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
  };

  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  installUnlockListeners();
  try {
    if (!sharedCtx || sharedCtx.state === 'closed') {
      sharedCtx = new AudioCtx();
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

function scheduleChime(ctx: AudioContext, steps: readonly ToneStep[]): void {
  const now = ctx.currentTime;
  for (const step of steps) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = step.type;
    osc.frequency.setValueAtTime(step.freq, now + step.startSec);

    const start = now + step.startSec;
    const attackEnd = start + Math.min(0.015, step.durationSec * 0.25);
    const end = start + step.durationSec;

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(step.gain, attackEnd);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(start);
    osc.stop(end + 0.01);
  }
}

function playWebAudioChime(steps: readonly ToneStep[]): boolean {
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (isContextRunning(ctx)) {
      scheduleChime(ctx, steps);
      return true;
    }

    if (isContextNonRunning(ctx)) {
      void ctx
        .resume()
        .then(() => {
          if (isContextRunning(ctx)) {
            scheduleChime(ctx, steps);
          }
        })
        .catch((err) => {
          console.warn('[wakeChime] Web Audio resume failed:', err);
        });
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Play a Skydive audio chime.
 * Returns true when dispatched to native Tauri audio or scheduled/resuming on Web Audio,
 * false when muted ('none') or unavailable.
 */
export function playSkydiveChime(kind: SkydiveChimeKind): boolean {
  if (kind === 'none') return false;
  const steps = CHIME_SEQUENCES[kind];
  if (!steps) return false;

  // Eagerly install one-time gesture unlock listeners so the Web Audio fallback
  // is pre-unlocked even if native afplay fails during a background wake-word event.
  installUnlockListeners();

  if (isTauri()) {
    void invoke<boolean>('skydive_play_chime', { kind })
      .then((played) => {
        if (!played) {
          playWebAudioChime(steps);
        }
      })
      .catch((err) => {
        console.warn('[wakeChime] native chime failed, falling back to Web Audio:', err);
        playWebAudioChime(steps);
      });
    return true;
  }

  return playWebAudioChime(steps);
}
