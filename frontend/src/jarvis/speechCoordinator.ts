// ═══════════════════════════════════════════════════════════════════════════
// JARVIS SPEECH COORDINATOR
// Centralized, serialized, echo-guarded TTS controller for Jarvis voice calls
// and proactive background alerts (permissions & CLI questions).
// ═══════════════════════════════════════════════════════════════════════════

import { apiBase } from '@/lib/api';

export interface SpeakOptions {
  terminalId?: string;
  alertKey?: string;
  cooldownMs?: number;
  volume?: number;
  muted?: boolean;
  voice?: string;
  onStart?: () => void;
  onEnd?: () => void;
}

class JarvisSpeechCoordinator {
  private speaking = false;
  private lastEndedAt = 0;
  private currentAbort: AbortController | null = null;
  private safetyTimer: ReturnType<typeof setTimeout> | null = null;
  private activeToken = 0;
  private alertHistory = new Map<string, number>();
  private listeners = new Set<(speaking: boolean) => void>();

  subscribe(fn: (speaking: boolean) => void): () => void {
    this.listeners.add(fn);
    fn(this.speaking);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private setSpeaking(val: boolean): void {
    if (this.speaking === val) return;
    this.speaking = val;
    if (!val) {
      this.lastEndedAt = Date.now();
    }
    for (const fn of this.listeners) {
      try {
        fn(val);
      } catch {}
    }
  }

  isSpeaking(): boolean {
    return this.speaking;
  }

  /**
   * True while Jarvis is speaking OR within `tailMs` after speech finishes,
   * preventing laptop microphones from picking up speaker reverb as user speech.
   */
  isInEchoGuardWindow(tailMs = 420): boolean {
    if (this.speaking) return true;
    if (this.lastEndedAt === 0) return false;
    return Date.now() - this.lastEndedAt < tailMs;
  }

  getSavedVolume(): number {
    if (typeof window === 'undefined') return 80;
    try {
      const saved = localStorage.getItem('tto_call_volume');
      return saved ? Math.min(100, Math.max(0, parseInt(saved, 10))) : 80;
    } catch {
      return 80;
    }
  }

  stopAll(): void {
    this.activeToken++;
    if (this.safetyTimer) {
      clearTimeout(this.safetyTimer);
      this.safetyTimer = null;
    }
    if (this.currentAbort) {
      try {
        this.currentAbort.abort();
      } catch {}
      this.currentAbort = null;
    }
    this.setSpeaking(false);

    if (typeof window !== 'undefined') {
      fetch(`${apiBase()}/api/voice/stop_speak`, { method: 'POST' }).catch(() => {});
      if ('speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {}
      }
    }
  }

  async speak(text: string, opts: SpeakOptions = {}): Promise<void> {
    if (typeof window === 'undefined') return;
    const cleanText = text
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[*_`#]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanText || opts.muted) {
      opts.onEnd?.();
      return;
    }

    // Deduplicate proactive alerts per terminal + alertKey within cooldown window
    if (opts.alertKey) {
      const key = `${opts.terminalId || 'global'}:${opts.alertKey}`;
      const prev = this.alertHistory.get(key) || 0;
      const cooldown = opts.cooldownMs ?? 25_000;
      if (Date.now() - prev < cooldown) {
        return;
      }
      this.alertHistory.set(key, Date.now());
      if (this.alertHistory.size > 200) {
        const oldest = this.alertHistory.keys().next().value;
        if (oldest) this.alertHistory.delete(oldest);
      }
    }

    const volume = opts.volume ?? this.getSavedVolume();
    if (volume <= 0) {
      opts.onEnd?.();
      return;
    }

    // Cancel any previous speech cleanly before starting new utterance
    if (this.speaking) {
      this.stopAll();
    }

    const token = ++this.activeToken;
    const abort = new AbortController();
    this.currentAbort = abort;
    this.setSpeaking(true);
    opts.onStart?.();

    const wordCount = cleanText.split(/\s+/).length;
    const maxSafetyMs = Math.min(22_000, Math.max(4000, wordCount * 420 + 2500));
    this.safetyTimer = setTimeout(() => {
      if (this.activeToken === token) {
        try {
          abort.abort();
        } catch {}
        this.setSpeaking(false);
        opts.onEnd?.();
      }
    }, maxSafetyMs);

    let spokenViaBackend = false;
    try {
      const res = await fetch(`${apiBase()}/api/voice/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({
          text: cleanText,
          voice: opts.voice || 'Daniel',
          volume,
          wait: true,
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({ ok: false }));
        if (data && data.ok && !data.muted) {
          spokenViaBackend = true;
          // Backwards-compat guard if an older sidecar didn't block on `wait: true`
          if (!data.waited) {
            const estMs = Math.min(16_000, Math.max(1600, wordCount * 270 + 600));
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, estMs);
              abort.signal.addEventListener('abort', () => {
                clearTimeout(t);
                resolve();
              }, { once: true });
            });
          }
        }
      }
    } catch {
      // Aborted or network error; handled below
    }

    if (!spokenViaBackend && !abort.signal.aborted && this.activeToken === token && 'speechSynthesis' in window) {
      await new Promise<void>((resolve) => {
        try {
          window.speechSynthesis.cancel();
          window.speechSynthesis.resume();
          const utterance = new SpeechSynthesisUtterance(cleanText);
          utterance.volume = Math.min(1, Math.max(0, volume / 100));
          utterance.rate = 1.04;
          utterance.pitch = 1.0;
          const finish = () => resolve();
          utterance.onend = finish;
          utterance.onerror = finish;
          abort.signal.addEventListener('abort', () => {
            try {
              window.speechSynthesis.cancel();
            } catch {}
            resolve();
          }, { once: true });
          window.speechSynthesis.speak(utterance);
        } catch {
          resolve();
        }
      });
    }

    if (this.activeToken === token) {
      if (this.safetyTimer) {
        clearTimeout(this.safetyTimer);
        this.safetyTimer = null;
      }
      this.currentAbort = null;
      this.setSpeaking(false);
      opts.onEnd?.();
    }
  }
}

export const speechCoordinator = new JarvisSpeechCoordinator();
