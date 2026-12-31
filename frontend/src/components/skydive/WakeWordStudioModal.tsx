'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Mic,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import {
  buttonBase,
  buttonSize,
  buttonVariant,
  inputBase,
  isLightTheme,
  scrollbarStyle,
  selectBase,
  type Theme,
} from '@/lib/theme';
import { ALL_ACTION_TYPES, useActionBus, type TtoActionType } from '@/lib/actionBus';
import {
  loadAiSettings,
  saveAiSettings,
  subscribeAiSettings,
  type AiOrchestratorSettings,
  type WakeChimeKind,
  type WakeWordEngine,
} from '@/lib/aiSettings';
import { isTauri } from '@/lib/api';
import { apiBaseAsync } from '@/api/base';
import { getSessionToken, sessionAuthReady } from '@/lib/sessionAuth';
import { playSkydiveChime, type SkydiveChimeKind } from '@/lib/wakeChime';

// ── Constants & types ────────────────────────────────────────────────────────

const SESSION_HEADER = 'X-Task-Orchestrator-Token';
const RECORD_AUTO_STOP_MS = 2500;
const AUDIT_LIMIT = 30;

type StudioTab = 'wake' | 'skills' | 'audit';

const QUICK_CHIME_PREVIEWS: readonly { kind: Exclude<SkydiveChimeKind, 'none'>; label: string }[] = [
  { kind: 'orbital', label: 'Orbital' },
  { kind: 'terminal', label: 'Terminal' },
  { kind: 'stealth', label: 'Stealth' },
  { kind: 'success', label: 'Success' },
  { kind: 'approval', label: 'Approval' },
  { kind: 'kill', label: 'Kill' },
];

interface WakeSampleSlot {
  slot: number;
  enrolled: boolean;
  label: string;
  timestamp: number | null;
  size_bytes: number;
  path?: string | null;
}

interface WakeCalibrationReport {
  ok?: boolean;
  calibrated: boolean;
  error?: string;
  timestamp?: number | null;
  phrase?: string;
  sample_count: number;
  recommended_threshold: number;
  keywords_file: string | null;
  consistency_cv?: number;
  avg_sample_bytes?: number;
}

interface WakeStatus {
  sherpa_onnx_available: boolean;
  openwakeword_available: boolean;
  piper_model_present: boolean;
  phrase: string;
  engine: string;
  sensitivity: number;
  speaker_lock: boolean;
  wake_chime: boolean;
  samples: WakeSampleSlot[];
  enrolled_count: number;
  max_slots: number;
  calibrated: boolean;
  calibration: WakeCalibrationReport;
  storage_dir: string;
}

interface SkydiveStatusResponse {
  ok: boolean;
  wake: WakeStatus;
  skills_count: number;
  recent_audit_count: number;
}

interface SkillStep {
  action: TtoActionType;
  args: Record<string, unknown>;
  label: string;
}

interface StoredSkill {
  id: string;
  name: string;
  trigger_phrase: string;
  description: string;
  steps: SkillStep[];
  created_at: number;
  use_count: number;
}

interface AuditEvent {
  id?: string;
  ts?: number;
  iso_ts?: string;
  type?: string;
  transcript?: string;
  cleaned_transcript?: string;
  source?: string;
  status?: string;
  phrase?: string;
  engine?: string;
  sensitivity?: number;
  speaker_lock?: boolean;
  slot?: number;
  label?: string;
  enrolled_count?: number;
  sample_count?: number;
  recommended_threshold?: number;
  skill_id?: string;
  name?: string;
  trigger_phrase?: string;
  step_count?: number;
  requires_approval?: boolean;
  details?: Record<string, unknown>;
  hash?: string;
  prev_hash?: string;
}

interface DraftStep {
  uid: string;
  action: TtoActionType;
  label: string;
  argsText: string;
  argsError: string | null;
}

// ── Authenticated sidecar fetch helpers ──────────────────────────────────────

async function skydiveSidecarOrigin(): Promise<string> {
  await sessionAuthReady();
  if (!isTauri()) return '';
  return apiBaseAsync();
}

async function sidecarFetchJson<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    body?: Record<string, unknown>;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const { method = 'GET', body, timeoutMs = 12000 } = options;
  const origin = await skydiveSidecarOrigin();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = new Headers();
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getSessionToken();
  if (token) headers.set(SESSION_HEADER, token);

  try {
    const res = await fetch(`${origin}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { detail?: unknown; error?: unknown };
        if (typeof errBody.detail === 'string' && errBody.detail.trim()) {
          detail = errBody.detail;
        } else if (typeof errBody.error === 'string' && errBody.error.trim()) {
          detail = errBody.error;
        }
      } catch {
        // Ignore non-JSON error body.
      }
      throw new Error(detail);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

// ── Pure helpers ─────────────────────────────────────────────────────────────

let draftUidCounter = 0;
function nextDraftUid(): string {
  draftUidCounter += 1;
  return `step_${Date.now().toString(36)}_${draftUidCounter.toString(36)}`;
}

function emptyDraftStep(action: TtoActionType = 'pane.sendCommand'): DraftStep {
  return {
    uid: nextDraftUid(),
    action,
    label: '',
    argsText: action === 'pane.sendCommand' ? '{\n  "command": "echo hello"\n}' : '{}',
    argsError: null,
  };
}

function normalizeActionType(raw: unknown): TtoActionType {
  if (typeof raw === 'string' && (ALL_ACTION_TYPES as readonly string[]).includes(raw)) {
    return raw as TtoActionType;
  }
  return 'pane.sendCommand';
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUnixTime(ts: number | null | undefined): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '—';
  try {
    return new Date(ts * 1000).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

function formatAuditTime(ev: AuditEvent): string {
  if (typeof ev.iso_ts === 'string' && ev.iso_ts) {
    try {
      return new Date(ev.iso_ts).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return ev.iso_ts;
    }
  }
  if (typeof ev.ts === 'number' && Number.isFinite(ev.ts)) {
    return formatUnixTime(ev.ts);
  }
  return '—';
}

function summarizeAuditEvent(ev: AuditEvent): string {
  switch (ev.type) {
    case 'wake_config_updated':
      return `Phrase "${ev.phrase ?? ''}" · engine ${ev.engine ?? '—'} · sensitivity ${ev.sensitivity ?? '—'} · speaker lock ${ev.speaker_lock ? 'on' : 'off'}`;
    case 'wake_sample_enrolled':
      return `Slot ${ev.slot ?? '?'} (${ev.label ?? 'Sample'}) enrolled · ${ev.enrolled_count ?? '?'}/5 total`;
    case 'wake_samples_cleared':
      return 'All wake-word enrollment samples cleared';
    case 'wake_calibrated':
      return `Calibrated with ${ev.sample_count ?? 0} sample(s) · threshold ${ev.recommended_threshold ?? '—'}`;
    case 'skill_saved':
      return `Saved skill "${ev.name ?? ''}" → "${ev.trigger_phrase ?? ''}"`;
    case 'skill_deleted':
      return `Deleted skill ${ev.skill_id ?? ''}`;
    case 'voice_plan':
      return `Planned ${ev.step_count ?? 0} step(s)${ev.requires_approval ? ' (approval required)' : ''}${ev.cleaned_transcript ? ` for "${ev.cleaned_transcript}"` : ''}`;
    default: {
      if (ev.details && typeof ev.details === 'object') {
        const keys = Object.keys(ev.details);
        if (keys.length > 0) {
          try {
            return JSON.stringify(ev.details);
          } catch {
            return String(ev.type ?? 'event');
          }
        }
      }
      return ev.transcript ? `"${ev.transcript}"` : String(ev.type ?? 'event');
    }
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to encode audio sample'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

function defaultEmptySlots(maxSlots = 5): WakeSampleSlot[] {
  return Array.from({ length: maxSlots }, (_, i) => ({
    slot: i + 1,
    enrolled: false,
    label: `Sample ${i + 1}`,
    timestamp: null,
    size_bytes: 0,
  }));
}

// ── Shared inline style helpers ──────────────────────────────────────────────

function badgePillStyle(t: Theme, bg: string, fg: string): CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '2px 8px',
    borderRadius: t.borderRadius.full,
    background: bg,
    color: fg,
    fontSize: t.fontSize.xxs,
    fontWeight: t.fontWeight.semibold,
    fontFamily: t.fontFamily.mono,
    letterSpacing: '0.02em',
    lineHeight: '1.4',
    whiteSpace: 'nowrap',
  };
}

function sectionCardStyle(t: Theme): CSSProperties {
  return {
    background: t.colors.bg.tertiary,
    border: `1px solid ${t.colors.border.primary}`,
    borderRadius: t.borderRadius.lg,
    padding: t.spacing.lg,
    display: 'flex',
    flexDirection: 'column',
    gap: t.spacing.md,
  };
}

// ── Main component ───────────────────────────────────────────────────────────

export function WakeWordStudioModal() {
  const { theme: t } = useTheme();
  const isLight = isLightTheme(t);

  const studioOpen = useActionBus((s) => s.studioOpen);
  const setStudioOpen = useActionBus((s) => s.setStudioOpen);
  const setDrawerOpen = useActionBus((s) => s.setDrawerOpen);

  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<StudioTab>('wake');
  const [settings, setSettings] = useState<AiOrchestratorSettings>(() => loadAiSettings());

  // Sidecar status & wake-word state
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [wakeStatus, setWakeStatus] = useState<WakeStatus | null>(null);
  const [skillsCount, setSkillsCount] = useState<number>(0);
  const [recentAuditCount, setRecentAuditCount] = useState<number>(0);

  // Sync feedback banner
  const [configSyncMessage, setConfigSyncMessage] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);

  // Enrollment recording state
  const [recordingSlot, setRecordingSlot] = useState<number | null>(null);
  const [enrollingSlot, setEnrollingSlot] = useState<number | null>(null);
  const [enrollError, setEnrollError] = useState<string | null>(null);
  const [micUnavailable, setMicUnavailable] = useState<boolean>(false);
  const [slotLabels, setSlotLabels] = useState<Record<number, string>>({});
  const [clearingSamples, setClearingSamples] = useState(false);
  const [calibrating, setCalibrating] = useState(false);
  const [calibrationReport, setCalibrationReport] = useState<WakeCalibrationReport | null>(null);

  // Skills tab state
  const [skills, setSkills] = useState<StoredSkill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [skillName, setSkillName] = useState('');
  const [skillTrigger, setSkillTrigger] = useState('');
  const [skillDesc, setSkillDesc] = useState('');
  const [skillSteps, setSkillSteps] = useState<DraftStep[]>(() => [emptyDraftStep()]);
  const [skillSaving, setSkillSaving] = useState(false);
  const [skillFormError, setSkillFormError] = useState<string | null>(null);
  const [skillFormNotice, setSkillFormNotice] = useState<string | null>(null);
  const [deletingSkillId, setDeletingSkillId] = useState<string | null>(null);
  const [runningSkillId, setRunningSkillId] = useState<string | null>(null);

  // Audit tab state
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // MediaRecorder & timer refs for safe teardown
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const autoStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const discardOnStopRef = useRef<boolean>(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setMounted(true);
    return subscribeAiSettings((next) => setSettings(next));
  }, []);

  const stopActiveCapture = useCallback((discard: boolean) => {
    if (autoStopTimerRef.current) {
      clearTimeout(autoStopTimerRef.current);
      autoStopTimerRef.current = null;
    }
    discardOnStopRef.current = discard;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors if recorder already finalized.
      }
    } else {
      const stream = mediaStreamRef.current;
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }
      setRecordingSlot(null);
    }
  }, []);

  // Cleanup capture and timers on unmount or modal close
  useEffect(() => {
    if (!studioOpen) {
      stopActiveCapture(true);
    }
    return () => {
      stopActiveCapture(true);
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, [studioOpen, stopActiveCapture]);

  // Close on Escape key
  useEffect(() => {
    if (!studioOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setStudioOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [studioOpen, setStudioOpen]);

  // ── Data loaders ───────────────────────────────────────────────────────────

  const fetchStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const res = await sidecarFetchJson<SkydiveStatusResponse>('/api/skydive/status');
      if (res?.wake) {
        setWakeStatus(res.wake);
        setCalibrationReport(res.wake.calibration ?? null);
        setSlotLabels((prev) => {
          const next = { ...prev };
          for (const s of res.wake.samples ?? []) {
            if (!next[s.slot] && s.enrolled && s.label) {
              next[s.slot] = s.label;
            }
          }
          return next;
        });
      }
      setSkillsCount(typeof res.skills_count === 'number' ? res.skills_count : 0);
      setRecentAuditCount(typeof res.recent_audit_count === 'number' ? res.recent_audit_count : 0);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sidecar unreachable';
      setStatusError(`Could not reach Skydive sidecar (${message}). Local settings remain active.`);
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const fetchSkills = useCallback(async () => {
    setSkillsLoading(true);
    setSkillsError(null);
    try {
      const res = await sidecarFetchJson<{ ok: boolean; skills?: StoredSkill[] }>('/api/skydive/skills');
      const list = Array.isArray(res.skills) ? res.skills : [];
      setSkills(list);
      setSkillsCount(list.length);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sidecar unreachable';
      setSkillsError(`Failed to load skills (${message}).`);
    } finally {
      setSkillsLoading(false);
    }
  }, []);

  const fetchAudit = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await sidecarFetchJson<{ ok: boolean; events?: AuditEvent[]; count?: number }>(
        `/api/skydive/audit?limit=${AUDIT_LIMIT}`,
      );
      const list = Array.isArray(res.events) ? res.events : [];
      setAuditEvents(list);
      setRecentAuditCount(list.length);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sidecar unreachable';
      setAuditError(`Failed to load audit log (${message}).`);
    } finally {
      setAuditLoading(false);
    }
  }, []);

  // Load initial data when opened and whenever switching tabs
  useEffect(() => {
    if (!studioOpen) return;
    void fetchStatus();
    void fetchSkills();
    void fetchAudit();
  }, [studioOpen, fetchStatus, fetchSkills, fetchAudit]);

  useEffect(() => {
    if (!studioOpen) return;
    if (activeTab === 'skills') void fetchSkills();
    if (activeTab === 'audit') void fetchAudit();
  }, [activeTab, studioOpen, fetchSkills, fetchAudit]);

  // ── Wake config sync ───────────────────────────────────────────────────────

  const flashConfigNotice = useCallback((kind: 'ok' | 'warn', text: string) => {
    setConfigSyncMessage({ kind, text });
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      setConfigSyncMessage(null);
    }, 3000);
  }, []);

  const pushWakeConfigToSidecar = useCallback(
    async (skydive: AiOrchestratorSettings['skydive']) => {
      try {
        const res = await sidecarFetchJson<{ ok: boolean; wake: WakeStatus }>(
          '/api/skydive/wake/config',
          {
            method: 'POST',
            body: {
              phrase: skydive.wakeWordPhrase,
              engine: skydive.wakeWordEngine,
              sensitivity: skydive.wakeWordSensitivity,
              speaker_lock: skydive.speakerLock,
              // backend/routers/skydive.py expects wake_chime as Optional[bool]
              wake_chime: skydive.wakeChime !== 'none',
            },
          },
        );
        if (res?.wake) {
          setWakeStatus(res.wake);
        }
        flashConfigNotice('ok', 'Synced to sidecar');
      } catch {
        flashConfigNotice('warn', 'Saved locally (sidecar offline)');
      }
    },
    [flashConfigNotice],
  );

  const updateWakeSetting = useCallback(
    <K extends keyof AiOrchestratorSettings['skydive']>(
      key: K,
      value: AiOrchestratorSettings['skydive'][K],
      debounceMs = 0,
    ) => {
      const current = loadAiSettings();
      const updated = saveAiSettings({
        ...current,
        skydive: {
          ...current.skydive,
          [key]: value,
          ...(key === 'wakeWordEnabled' && value === true ? { voiceEnabled: true } : {}),
        },
      });
      setSettings(updated);

      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      if (debounceMs > 0) {
        syncTimerRef.current = setTimeout(() => {
          void pushWakeConfigToSidecar(updated.skydive);
        }, debounceMs);
      } else {
        void pushWakeConfigToSidecar(updated.skydive);
      }
    },
    [pushWakeConfigToSidecar],
  );

  // ── Enrollment & calibration ───────────────────────────────────────────────

  const enrollAudioPayload = useCallback(
    async (slot: number, audioB64: string, label: string) => {
      setEnrollingSlot(slot);
      setEnrollError(null);
      try {
        const res = await sidecarFetchJson<{
          ok: boolean;
          status?: WakeStatus;
          enrolled_count?: number;
        }>('/api/skydive/wake/enroll', {
          method: 'POST',
          body: { slot, audio_b64: audioB64, label },
          timeoutMs: 15000,
        });
        if (res?.status) {
          setWakeStatus(res.status);
          setCalibrationReport(res.status.calibration ?? null);
        } else {
          await fetchStatus();
        }
        playSkydiveChime('success');
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Enrollment failed';
        setEnrollError(`Slot ${slot} enrollment failed: ${message}`);
      } finally {
        setEnrollingSlot(null);
      }
    },
    [fetchStatus],
  );

  const handleStartRecording = useCallback(
    async (slot: number) => {
      setEnrollError(null);
      if (recordingSlot !== null) {
        stopActiveCapture(false);
        return;
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function' ||
        typeof MediaRecorder === 'undefined'
      ) {
        setMicUnavailable(true);
        setEnrollError(
          'Microphone capture is unavailable in this environment. You can use "Calibration Placeholder" to test enrollment and calibration.',
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        audioChunksRef.current = [];
        discardOnStopRef.current = false;
        setMicUnavailable(false);

        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';

        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);

        mediaRecorderRef.current = recorder;
        setRecordingSlot(slot);

        recorder.ondataavailable = (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = () => {
          if (autoStopTimerRef.current) {
            clearTimeout(autoStopTimerRef.current);
            autoStopTimerRef.current = null;
          }
          const activeStream = mediaStreamRef.current;
          if (activeStream) {
            activeStream.getTracks().forEach((track) => track.stop());
            mediaStreamRef.current = null;
          }
          mediaRecorderRef.current = null;
          const shouldDiscard = discardOnStopRef.current;
          const chunks = audioChunksRef.current;
          audioChunksRef.current = [];
          setRecordingSlot(null);

          if (shouldDiscard || chunks.length === 0) return;

          const blob = new Blob(chunks, { type: mimeType || 'audio/webm' });
          const label = (slotLabels[slot] ?? '').trim() || `Sample ${slot}`;
          void blobToBase64(blob)
            .then((b64) => enrollAudioPayload(slot, b64, label))
            .catch((err) => {
              const message = err instanceof Error ? err.message : 'Encoding failed';
              setEnrollError(`Slot ${slot} audio encoding failed: ${message}`);
            });
        };

        recorder.onerror = () => {
          stopActiveCapture(true);
          setEnrollError(`Slot ${slot} recording encountered an audio device error.`);
        };

        recorder.start();
        autoStopTimerRef.current = setTimeout(() => {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
            mediaRecorderRef.current.stop();
          }
        }, RECORD_AUTO_STOP_MS);
      } catch (err) {
        setMicUnavailable(true);
        const message = err instanceof Error ? err.message : 'Microphone permission denied';
        setEnrollError(
          `Microphone unavailable (${message}). Use "Calibration Placeholder" to enroll a synthetic sample for testing.`,
        );
      }
    },
    [recordingSlot, stopActiveCapture, slotLabels, enrollAudioPayload],
  );

  const handleEnrollPlaceholder = useCallback(
    (slot: number) => {
      const label = (slotLabels[slot] ?? '').trim() || `Placeholder ${slot}`;
      void enrollAudioPayload(slot, '', label);
    },
    [slotLabels, enrollAudioPayload],
  );

  const handleClearSamples = useCallback(async () => {
    setClearingSamples(true);
    setEnrollError(null);
    try {
      const res = await sidecarFetchJson<{ ok: boolean; wake: WakeStatus }>(
        '/api/skydive/wake/samples',
        { method: 'DELETE' },
      );
      if (res?.wake) {
        setWakeStatus(res.wake);
        setCalibrationReport(res.wake.calibration ?? null);
      }
      setSlotLabels({});
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sidecar unreachable';
      setEnrollError(`Failed to clear samples: ${message}`);
    } finally {
      setClearingSamples(false);
    }
  }, []);

  const handleCalibrate = useCallback(async () => {
    setCalibrating(true);
    setEnrollError(null);
    try {
      const report = await sidecarFetchJson<WakeCalibrationReport>('/api/skydive/wake/calibrate', {
        method: 'POST',
      });
      setCalibrationReport(report);
      if (report.ok) {
        playSkydiveChime('success');
        await fetchStatus();
      } else if (report.error) {
        setEnrollError(report.error);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sidecar unreachable';
      setEnrollError(`Calibration failed: ${message}`);
    } finally {
      setCalibrating(false);
    }
  }, [fetchStatus]);

  // ── Skill Trainer actions ──────────────────────────────────────────────────

  const resetSkillForm = useCallback(() => {
    setEditingSkillId(null);
    setSkillName('');
    setSkillTrigger('');
    setSkillDesc('');
    setSkillSteps([emptyDraftStep()]);
    setSkillFormError(null);
    setSkillFormNotice(null);
  }, []);

  const startEditSkill = useCallback((skill: StoredSkill) => {
    setEditingSkillId(skill.id);
    setSkillName(skill.name);
    setSkillTrigger(skill.trigger_phrase);
    setSkillDesc(skill.description ?? '');
    const steps: DraftStep[] =
      Array.isArray(skill.steps) && skill.steps.length > 0
        ? skill.steps.map((st) => ({
            uid: nextDraftUid(),
            action: normalizeActionType(st.action),
            label: st.label ?? '',
            argsText: JSON.stringify(st.args ?? {}, null, 2),
            argsError: null,
          }))
        : [emptyDraftStep()];
    setSkillSteps(steps);
    setSkillFormError(null);
    setSkillFormNotice(null);
  }, []);

  const updateDraftStep = useCallback((uid: string, patch: Partial<DraftStep>) => {
    setSkillSteps((prev) =>
      prev.map((step) => {
        if (step.uid !== uid) return step;
        const next = { ...step, ...patch };
        if (patch.argsText !== undefined) {
          try {
            const parsed: unknown = JSON.parse(patch.argsText.trim() || '{}');
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              next.argsError = 'Args must be a JSON object';
            } else {
              next.argsError = null;
            }
          } catch (err) {
            next.argsError = err instanceof Error ? err.message : 'Invalid JSON';
          }
        }
        return next;
      }),
    );
  }, []);

  const handleSaveSkill = useCallback(async () => {
    setSkillFormError(null);
    setSkillFormNotice(null);

    const trimmedName = skillName.trim();
    const trimmedTrigger = skillTrigger.trim();
    if (!trimmedName) {
      setSkillFormError('Skill name is required.');
      return;
    }
    if (!trimmedTrigger) {
      setSkillFormError('Trigger phrase is required.');
      return;
    }
    if (skillSteps.length === 0) {
      setSkillFormError('Add at least one action step.');
      return;
    }

    const parsedSteps: SkillStep[] = [];
    for (let i = 0; i < skillSteps.length; i += 1) {
      const st = skillSteps[i];
      let args: Record<string, unknown> = {};
      try {
        const raw: unknown = JSON.parse(st.argsText.trim() || '{}');
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          setSkillFormError(`Step ${i + 1}: args must be a JSON object.`);
          return;
        }
        args = raw as Record<string, unknown>;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Invalid JSON';
        setSkillFormError(`Step ${i + 1}: invalid JSON (${msg}).`);
        return;
      }
      parsedSteps.push({
        action: st.action,
        args,
        label: st.label.trim() || st.action,
      });
    }

    setSkillSaving(true);
    try {
      await sidecarFetchJson<{ ok: boolean; skill: StoredSkill }>('/api/skydive/skills', {
        method: 'POST',
        body: {
          ...(editingSkillId ? { id: editingSkillId } : {}),
          name: trimmedName,
          trigger_phrase: trimmedTrigger,
          description: skillDesc.trim(),
          steps: parsedSteps,
        },
      });
      await fetchSkills();
      setSkillFormNotice(editingSkillId ? 'Skill updated.' : 'Skill saved.');
      setEditingSkillId(null);
      setSkillName('');
      setSkillTrigger('');
      setSkillDesc('');
      setSkillSteps([emptyDraftStep()]);
      playSkydiveChime('success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sidecar unreachable';
      setSkillFormError(`Failed to save skill: ${message}`);
    } finally {
      setSkillSaving(false);
    }
  }, [editingSkillId, skillName, skillTrigger, skillDesc, skillSteps, fetchSkills]);

  const handleDeleteSkill = useCallback(
    async (skillId: string) => {
      setDeletingSkillId(skillId);
      setSkillsError(null);
      try {
        await sidecarFetchJson<{ ok: boolean; deleted: boolean }>(
          `/api/skydive/skills/${encodeURIComponent(skillId)}`,
          { method: 'DELETE' },
        );
        if (editingSkillId === skillId) resetSkillForm();
        await fetchSkills();
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Sidecar unreachable';
        setSkillsError(`Failed to delete skill: ${message}`);
      } finally {
        setDeletingSkillId(null);
      }
    },
    [editingSkillId, resetSkillForm, fetchSkills],
  );

  const handleTestRunSkill = useCallback(
    async (skill: StoredSkill) => {
      setRunningSkillId(skill.id);
      setStudioOpen(false);
      setDrawerOpen(true);
      try {
        const dispatch = useActionBus.getState().dispatchAction;
        for (const step of skill.steps ?? []) {
          const action = normalizeActionType(step.action);
          const params: Record<string, unknown> =
            step.args && typeof step.args === 'object' ? { ...step.args } : {};
          if (action === 'workspace.switch' && !params.workspaceName && !params.workspaceId && typeof params.name === 'string') {
            params.workspaceName = params.name;
          } else if (action === 'pane.add' && !params.label && typeof params.name === 'string') {
            params.label = params.name;
          } else if (action === 'desk.create' && !params.name && typeof params.branch === 'string') {
            params.name = params.branch;
          } else if (action === 'desk.openTerminal' && !params.deskName && !params.deskId) {
            if (typeof params.branch === 'string') params.deskName = params.branch;
            else if (typeof params.name === 'string') params.deskName = params.name;
          } else if (action === 'gui.action') {
            if (!params.appName && typeof params.app_name === 'string') params.appName = params.app_name;
            if (!params.targetLabel && typeof params.target_label === 'string') params.targetLabel = params.target_label;
            if (!params.actionType && typeof params.action_type === 'string') params.actionType = params.action_type;
          }
          await dispatch({
            action,
            params,
            source: 'skill',
            transcript: skill.trigger_phrase,
            summary: step.label || undefined,
          });
        }
      } finally {
        setRunningSkillId(null);
      }
    },
    [setDrawerOpen, setStudioOpen],
  );

  // ── Derived display values ─────────────────────────────────────────────────

  const slots = useMemo(
    () => (wakeStatus?.samples && wakeStatus.samples.length > 0 ? wakeStatus.samples : defaultEmptySlots(5)),
    [wakeStatus],
  );
  const enrolledCount = wakeStatus?.enrolled_count ?? slots.filter((s) => s.enrolled).length;
  const maxSlots = wakeStatus?.max_slots ?? 5;
  const sherpaOk = wakeStatus?.sherpa_onnx_available ?? false;
  const owwOk = wakeStatus?.openwakeword_available ?? false;
  const piperOk = wakeStatus?.piper_model_present ?? false;
  const nativeMissing = Boolean(wakeStatus && !sherpaOk && !owwOk);

  if (!mounted || !studioOpen) return null;

  const backdropStyle: CSSProperties = {
    position: 'fixed',
    inset: 0,
    zIndex: 9998,
    background: isLight ? 'rgba(15, 23, 42, 0.35)' : 'rgba(0, 0, 0, 0.65)',
    backdropFilter: 'blur(4px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: t.spacing.xl,
  };

  const modalStyle: CSSProperties = {
    width: 'min(920px, 100%)',
    maxHeight: 'min(86vh, 820px)',
    background: t.colors.bg.secondary,
    border: `1px solid ${t.colors.border.primary}`,
    borderRadius: t.borderRadius.xl,
    boxShadow: t.shadow.xl,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    fontFamily: t.fontFamily.sans,
    color: t.colors.text.primary,
  };

  const tabButtonStyle = (tab: StudioTab): CSSProperties => {
    const active = activeTab === tab;
    return {
      ...buttonBase(t),
      ...buttonSize(t, 'sm'),
      height: '32px',
      padding: `0 ${t.spacing.md}`,
      borderRadius: t.borderRadius.md,
      background: active ? t.colors.accent.light : 'transparent',
      color: active ? t.colors.accent.primary : t.colors.text.secondary,
      border: active ? `1px solid ${t.colors.accent.primary}` : '1px solid transparent',
      fontWeight: active ? t.fontWeight.semibold : t.fontWeight.medium,
    };
  };

  const fieldLabelStyle: CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    fontSize: t.fontSize.xs,
    color: t.colors.text.secondary,
    fontWeight: t.fontWeight.medium,
  };

  return createPortal(
    <div
      style={backdropStyle}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setStudioOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Wake-Word & Skill Training Studio"
        data-testid="skydive-studio-modal"
        style={modalStyle}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: `${t.spacing.md} ${t.spacing.xl}`,
            borderBottom: `1px solid ${t.colors.border.primary}`,
            background: t.colors.bg.primary,
            flexShrink: 0,
            gap: t.spacing.md,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.sm, minWidth: 0 }}>
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: t.borderRadius.md,
                background: t.colors.accent.light,
                color: t.colors.accent.primary,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Wand2 size={16} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: t.fontSize.md, fontWeight: t.fontWeight.semibold }}>
                Wake-Word &amp; Skill Training Studio
              </div>
              <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted }}>
                Configure wake-word enrollment, train voice skills, and inspect the audit chain
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.xs, flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => {
                void fetchStatus();
                if (activeTab === 'skills') void fetchSkills();
                if (activeTab === 'audit') void fetchAudit();
              }}
              aria-label="Refresh Studio Status"
              title="Refresh"
              style={{
                ...buttonBase(t),
                width: '30px',
                height: '30px',
                padding: 0,
                background: t.colors.bg.tertiary,
                color: t.colors.text.secondary,
                border: `1px solid ${t.colors.border.primary}`,
              }}
            >
              <RefreshCw size={14} />
            </button>
            <button
              type="button"
              onClick={() => setStudioOpen(false)}
              aria-label="Close Wake-Word & Skill Training Studio"
              style={{
                ...buttonBase(t),
                width: '30px',
                height: '30px',
                padding: 0,
                background: 'transparent',
                color: t.colors.text.secondary,
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Tab Bar */}
        <div
          role="tablist"
          aria-label="Studio Sections"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: t.spacing.sm,
            padding: `${t.spacing.sm} ${t.spacing.xl}`,
            borderBottom: `1px solid ${t.colors.border.subtle}`,
            background: t.colors.bg.secondary,
            flexShrink: 0,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'wake'}
            style={tabButtonStyle('wake')}
            onClick={() => setActiveTab('wake')}
          >
            <Mic size={14} />
            <span>Wake Word</span>
            <span
              style={{
                ...badgePillStyle(
                  t,
                  enrolledCount >= maxSlots ? t.colors.success.light : t.colors.bg.tertiary,
                  enrolledCount >= maxSlots ? t.colors.success.primary : t.colors.text.secondary,
                ),
                padding: '1px 6px',
                lineHeight: '1.2',
              }}
            >
              {enrolledCount}/{maxSlots}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'skills'}
            style={tabButtonStyle('skills')}
            onClick={() => setActiveTab('skills')}
          >
            <Sparkles size={14} />
            <span>Skill Trainer</span>
            <span
              style={{
                ...badgePillStyle(t, t.colors.bg.tertiary, t.colors.text.secondary),
                padding: '1px 6px',
                lineHeight: '1.2',
              }}
            >
              {skillsCount}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'audit'}
            style={tabButtonStyle('audit')}
            onClick={() => setActiveTab('audit')}
          >
            <ClipboardList size={14} />
            <span>Audit Log</span>
            <span
              style={{
                ...badgePillStyle(t, t.colors.bg.tertiary, t.colors.text.secondary),
                padding: '1px 6px',
                lineHeight: '1.2',
              }}
            >
              {recentAuditCount}
            </span>
          </button>

          {configSyncMessage && (
            <span
              style={{
                marginLeft: 'auto',
                flexShrink: 0,
                maxWidth: '100%',
                ...badgePillStyle(
                  t,
                  configSyncMessage.kind === 'ok' ? t.colors.success.light : t.colors.warning.light,
                  configSyncMessage.kind === 'ok' ? t.colors.success.primary : t.colors.warning.primary,
                ),
                whiteSpace: 'normal',
                lineHeight: '1.3',
              }}
            >
              {configSyncMessage.kind === 'ok' ? (
                <Check size={11} style={{ flexShrink: 0 }} />
              ) : (
                <AlertCircle size={11} style={{ flexShrink: 0 }} />
              )}
              <span>{configSyncMessage.text}</span>
            </span>
          )}
        </div>

        {/* Inline Sidecar Status Error Banner */}
        {statusError && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: t.spacing.sm,
              padding: `${t.spacing.sm} ${t.spacing.xl}`,
              background: t.colors.warning.light,
              color: t.colors.warning.primary,
              borderBottom: `1px solid ${t.colors.border.subtle}`,
              fontSize: t.fontSize.xs,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.xs, minWidth: 0 }}>
              <AlertCircle size={14} style={{ flexShrink: 0 }} />
              <span style={{ overflowWrap: 'anywhere' }}>{statusError}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                void fetchStatus();
              }}
              style={{
                ...buttonBase(t),
                ...buttonSize(t, 'sm'),
                ...buttonVariant(t, 'secondary'),
                height: '24px',
                flexShrink: 0,
              }}
            >
              Retry
            </button>
          </div>
        )}

        {/* Body */}
        <div
          style={{
            flex: 1,
            padding: `${t.spacing.lg} ${t.spacing.xl} ${t.spacing.xl}`,
            display: 'flex',
            flexDirection: 'column',
            gap: t.spacing.md,
            ...scrollbarStyle(t, true),
          }}
        >
          {/* ═══════════════ TAB 1: WAKE WORD ═══════════════ */}
          {activeTab === 'wake' && (
            <>
              {/* Engine Status Badges */}
              <div style={sectionCardStyle(t)}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: t.spacing.sm,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold }}>
                    Engine Detection
                  </span>
                  {statusLoading && (
                    <span style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted }}>
                      Checking sidecar…
                    </span>
                  )}
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: t.spacing.sm,
                    rowGap: '6px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    style={badgePillStyle(
                      t,
                      sherpaOk ? t.colors.success.light : t.colors.bg.elevated,
                      sherpaOk ? t.colors.success.primary : t.colors.text.muted,
                    )}
                  >
                    {sherpaOk ? <CheckCircle2 size={11} /> : <AlertCircle size={11} />}
                    sherpa-onnx: {sherpaOk ? 'available' : 'unavailable'}
                  </span>
                  <span
                    style={badgePillStyle(
                      t,
                      owwOk ? t.colors.success.light : t.colors.bg.elevated,
                      owwOk ? t.colors.success.primary : t.colors.text.muted,
                    )}
                  >
                    {owwOk ? <CheckCircle2 size={11} /> : <AlertCircle size={11} />}
                    openwakeword: {owwOk ? 'available' : 'unavailable'}
                  </span>
                  <span
                    style={badgePillStyle(
                      t,
                      piperOk ? t.colors.success.light : t.colors.bg.elevated,
                      piperOk ? t.colors.success.primary : t.colors.text.muted,
                    )}
                  >
                    {piperOk ? <CheckCircle2 size={11} /> : <AlertCircle size={11} />}
                    piper TTS: {piperOk ? 'model ready' : 'not installed'}
                  </span>
                  {nativeMissing && (
                    <span style={badgePillStyle(t, t.colors.info.light, t.colors.info.primary)}>
                      Browser-Hybrid Fallback Active
                    </span>
                  )}
                </div>
              </div>

              {/* Configuration Controls */}
              <div style={sectionCardStyle(t)}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: t.spacing.sm,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold }}>
                    Wake-Word Settings
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.md, flexWrap: 'wrap' }}>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: t.fontSize.xs,
                        color: t.colors.text.primary,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={settings.skydive.voiceEnabled}
                        onChange={(e) => updateWakeSetting('voiceEnabled', e.target.checked)}
                      />
                      Voice Input (Hands-Free)
                    </label>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: t.fontSize.xs,
                        color: t.colors.text.primary,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={settings.skydive.wakeWordEnabled}
                        onChange={(e) => updateWakeSetting('wakeWordEnabled', e.target.checked)}
                      />
                      Wake Word Enabled
                    </label>
                    {settings.skydive.wakeWordEnabled && !settings.skydive.voiceEnabled && (
                      <span
                        style={badgePillStyle(
                          t,
                          t.colors.warning.light,
                          t.colors.warning.primary,
                        )}
                      >
                        <AlertCircle size={11} />
                        Requires Voice Input ON
                      </span>
                    )}
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: t.fontSize.xs,
                        color: t.colors.text.primary,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={settings.skydive.speakerLock}
                        onChange={(e) => updateWakeSetting('speakerLock', e.target.checked)}
                      />
                      Speaker Lock
                    </label>
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
                    gap: t.spacing.md,
                  }}
                >
                  <label style={fieldLabelStyle}>
                    Wake Phrase
                    <input
                      type="text"
                      value={settings.skydive.wakeWordPhrase}
                      onChange={(e) => updateWakeSetting('wakeWordPhrase', e.target.value, 350)}
                      placeholder="Hey Task Orchestrator"
                      style={inputBase(t)}
                    />
                  </label>

                  <label style={fieldLabelStyle}>
                    Engine
                    <select
                      value={settings.skydive.wakeWordEngine}
                      onChange={(e) => updateWakeSetting('wakeWordEngine', e.target.value as WakeWordEngine)}
                      style={selectBase(t)}
                    >
                      <option value="sherpa-onnx">sherpa-onnx (Local KWS)</option>
                      <option value="openwakeword">openwakeword (Local)</option>
                      <option value="web-speech">web-speech (Browser Hybrid)</option>
                    </select>
                  </label>

                  <label style={fieldLabelStyle}>
                    <span>
                      Sensitivity:{' '}
                      <strong style={{ color: t.colors.text.primary, fontFamily: t.fontFamily.mono }}>
                        {settings.skydive.wakeWordSensitivity.toFixed(2)}
                      </strong>
                    </span>
                    <input
                      type="range"
                      min={0.4}
                      max={0.95}
                      step={0.01}
                      value={settings.skydive.wakeWordSensitivity}
                      onChange={(e) =>
                        updateWakeSetting('wakeWordSensitivity', Number(e.target.value), 250)
                      }
                      style={{
                        width: '100%',
                        accentColor: t.colors.accent.primary,
                        height: '32px',
                        margin: 0,
                        cursor: 'pointer',
                      }}
                    />
                  </label>

                  <label style={fieldLabelStyle}>
                    Wake Chime
                    <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.xs }}>
                      <select
                        value={settings.skydive.wakeChime}
                        onChange={(e) => updateWakeSetting('wakeChime', e.target.value as WakeChimeKind)}
                        style={{ ...selectBase(t), flex: 1 }}
                      >
                        <option value="orbital">Orbital</option>
                        <option value="terminal">Terminal</option>
                        <option value="stealth">Stealth</option>
                        <option value="none">None (Muted)</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => playSkydiveChime(settings.skydive.wakeChime)}
                        title="Preview selected wake chime"
                        aria-label="Preview wake chime"
                        style={{
                          ...buttonBase(t),
                          ...buttonSize(t, 'sm'),
                          ...buttonVariant(t, 'secondary'),
                          height: '32px',
                        }}
                      >
                        <Volume2 size={14} />
                        <span>Preview</span>
                      </button>
                    </div>
                  </label>
                </div>

                {/* Quick Chime Preview Pills */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    flexWrap: 'wrap',
                    paddingTop: t.spacing.sm,
                    borderTop: `1px solid ${t.colors.border.subtle}`,
                  }}
                >
                  <span style={{ fontSize: t.fontSize.xxs, color: t.colors.text.muted }}>
                    Preview chimes:
                  </span>
                  {QUICK_CHIME_PREVIEWS.map((item) => (
                    <button
                      key={item.kind}
                      type="button"
                      onClick={() => playSkydiveChime(item.kind)}
                      style={{
                        ...buttonBase(t),
                        height: '26px',
                        padding: '0 10px',
                        borderRadius: t.borderRadius.full,
                        fontSize: t.fontSize.xxs,
                        background: t.colors.bg.elevated,
                        color: t.colors.text.secondary,
                        border: `1px solid ${t.colors.border.primary}`,
                      }}
                    >
                      <Play size={9} />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 5-Sample Enrollment */}
              <div style={sectionCardStyle(t)}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: t.spacing.sm,
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold }}>
                      5-Sample Enrollment ({enrolledCount}/{maxSlots})
                    </div>
                    <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted }}>
                      Record 5 natural repetitions of &ldquo;{settings.skydive.wakeWordPhrase}&rdquo; (~2.5s each)
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.xs }}>
                    <button
                      type="button"
                      disabled={clearingSamples || enrolledCount === 0}
                      onClick={() => {
                        void handleClearSamples();
                      }}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'secondary'),
                        opacity: clearingSamples || enrolledCount === 0 ? 0.5 : 1,
                      }}
                    >
                      <Trash2 size={13} />
                      <span>{clearingSamples ? 'Clearing…' : 'Clear Samples'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={calibrating || enrolledCount === 0}
                      onClick={() => {
                        void handleCalibrate();
                      }}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'primary'),
                        opacity: calibrating || enrolledCount === 0 ? 0.5 : 1,
                      }}
                    >
                      <ShieldCheck size={13} />
                      <span>{calibrating ? 'Calibrating…' : 'Calibrate Wake Word'}</span>
                    </button>
                  </div>
                </div>

                {enrollError && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: t.spacing.xs,
                      padding: `${t.spacing.xs} ${t.spacing.sm}`,
                      borderRadius: t.borderRadius.md,
                      background: t.colors.danger.light,
                      color: t.colors.danger.primary,
                      fontSize: t.fontSize.xs,
                    }}
                  >
                    <AlertCircle size={14} style={{ flexShrink: 0 }} />
                    <span>{enrollError}</span>
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: t.spacing.xs }}>
                  {slots.map((slot) => {
                    const isRecording = recordingSlot === slot.slot;
                    const isEnrolling = enrollingSlot === slot.slot;
                    const labelVal = slotLabels[slot.slot] ?? slot.label ?? `Sample ${slot.slot}`;

                    return (
                      <div
                        key={slot.slot}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: t.spacing.sm,
                          padding: `${t.spacing.sm} ${t.spacing.md}`,
                          borderRadius: t.borderRadius.md,
                          background: t.colors.bg.secondary,
                          border: `1px solid ${
                            isRecording
                              ? t.colors.danger.primary
                              : slot.enrolled
                                ? t.colors.success.primary
                                : t.colors.border.primary
                          }`,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span
                          style={{
                            width: '24px',
                            height: '24px',
                            borderRadius: t.borderRadius.full,
                            background: slot.enrolled ? t.colors.success.light : t.colors.bg.tertiary,
                            color: slot.enrolled ? t.colors.success.primary : t.colors.text.muted,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: t.fontSize.xs,
                            fontWeight: t.fontWeight.bold,
                            fontFamily: t.fontFamily.mono,
                            flexShrink: 0,
                          }}
                        >
                          {slot.slot}
                        </span>

                        <input
                          type="text"
                          value={labelVal}
                          onChange={(e) =>
                            setSlotLabels((prev) => ({ ...prev, [slot.slot]: e.target.value }))
                          }
                          aria-label={`Slot ${slot.slot} label`}
                          style={{
                            ...inputBase(t),
                            flex: '0 1 150px',
                            minWidth: '110px',
                            height: '28px',
                            fontSize: t.fontSize.xs,
                          }}
                        />

                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: t.spacing.sm,
                            rowGap: '4px',
                            flexWrap: 'wrap',
                            flex: 1,
                            minWidth: '140px',
                            fontSize: t.fontSize.xxs,
                            color: t.colors.text.muted,
                            fontFamily: t.fontFamily.mono,
                          }}
                        >
                          <span
                            style={badgePillStyle(
                              t,
                              slot.enrolled ? t.colors.success.light : t.colors.bg.tertiary,
                              slot.enrolled ? t.colors.success.primary : t.colors.text.muted,
                            )}
                          >
                            {isRecording ? 'RECORDING' : isEnrolling ? 'SAVING' : slot.enrolled ? 'ENROLLED' : 'EMPTY'}
                          </span>
                          {slot.enrolled && (
                            <>
                              <span style={{ whiteSpace: 'nowrap' }}>{formatBytes(slot.size_bytes)}</span>
                              <span style={{ whiteSpace: 'nowrap' }}>{formatUnixTime(slot.timestamp)}</span>
                            </>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          {micUnavailable && (
                            <button
                              type="button"
                              disabled={isEnrolling || isRecording}
                              onClick={() => handleEnrollPlaceholder(slot.slot)}
                              style={{
                                ...buttonBase(t),
                                ...buttonSize(t, 'sm'),
                                ...buttonVariant(t, 'secondary'),
                                height: '28px',
                                fontSize: t.fontSize.xxs,
                              }}
                            >
                              Calibration Placeholder
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isEnrolling || (recordingSlot !== null && !isRecording)}
                            onClick={() => {
                              void handleStartRecording(slot.slot);
                            }}
                            style={{
                              ...buttonBase(t),
                              ...buttonSize(t, 'sm'),
                              ...buttonVariant(t, isRecording ? 'danger' : 'secondary'),
                              height: '28px',
                            }}
                          >
                            {isRecording ? <Square size={12} /> : <Mic size={12} />}
                            <span>{isRecording ? 'Stop' : slot.enrolled ? 'Re-record' : 'Record'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Calibration Report */}
                {calibrationReport && calibrationReport.calibrated && (
                  <div
                    style={{
                      padding: `${t.spacing.sm} ${t.spacing.md}`,
                      borderRadius: t.borderRadius.md,
                      background: t.colors.success.light,
                      border: `1px solid ${t.colors.success.primary}66`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                      fontSize: t.fontSize.xs,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        color: t.colors.success.primary,
                        fontWeight: t.fontWeight.semibold,
                      }}
                    >
                      <CheckCircle2 size={14} />
                      <span>Calibration Complete</span>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: t.spacing.md,
                        color: t.colors.text.primary,
                        fontFamily: t.fontFamily.mono,
                        fontSize: t.fontSize.xxs,
                      }}
                    >
                      <span>samples: {calibrationReport.sample_count}</span>
                      <span>recommended_threshold: {calibrationReport.recommended_threshold}</span>
                      {typeof calibrationReport.consistency_cv === 'number' && (
                        <span>consistency_cv: {calibrationReport.consistency_cv.toFixed(4)}</span>
                      )}
                    </div>
                    {calibrationReport.keywords_file && (
                      <div
                        style={{
                          fontFamily: t.fontFamily.mono,
                          fontSize: t.fontSize.xxs,
                          color: t.colors.text.secondary,
                          wordBreak: 'break-all',
                        }}
                      >
                        keywords_file: {calibrationReport.keywords_file}
                      </div>
                    )}
                  </div>
                )}

                {wakeStatus?.storage_dir && (
                  <div
                    style={{
                      fontSize: t.fontSize.xxs,
                      color: t.colors.text.muted,
                      fontFamily: t.fontFamily.mono,
                      wordBreak: 'break-all',
                    }}
                  >
                    Storage: {wakeStatus.storage_dir}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ═══════════════ TAB 2: SKILL TRAINER ═══════════════ */}
          {activeTab === 'skills' && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
                gap: t.spacing.lg,
                alignItems: 'start',
              }}
            >
              {/* Existing Skills List */}
              <div style={sectionCardStyle(t)}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: t.spacing.xs,
                  }}
                >
                  <span style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold }}>
                    Saved Skills ({skills.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void fetchSkills();
                    }}
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      ...buttonVariant(t, 'ghost'),
                      height: '24px',
                      flexShrink: 0,
                    }}
                  >
                    <RefreshCw size={12} />
                    <span>Refresh</span>
                  </button>
                </div>

                {skillsError && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: t.spacing.sm,
                      padding: `${t.spacing.xs} ${t.spacing.sm}`,
                      borderRadius: t.borderRadius.md,
                      background: t.colors.danger.light,
                      color: t.colors.danger.primary,
                      fontSize: t.fontSize.xs,
                    }}
                  >
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{skillsError}</span>
                    <button
                      type="button"
                      onClick={() => {
                        void fetchSkills();
                      }}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'secondary'),
                        height: '24px',
                        flexShrink: 0,
                      }}
                    >
                      Retry
                    </button>
                  </div>
                )}

                {skillsLoading && skills.length === 0 ? (
                  <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted }}>
                    Loading skills…
                  </div>
                ) : skills.length === 0 ? (
                  <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted }}>
                    No trained skills yet. Create one using the form.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: t.spacing.sm }}>
                    {skills.map((skill) => {
                      const isEditing = editingSkillId === skill.id;
                      const isRunning = runningSkillId === skill.id;
                      const isDeleting = deletingSkillId === skill.id;

                      return (
                        <div
                          key={skill.id}
                          style={{
                            padding: t.spacing.sm,
                            borderRadius: t.borderRadius.md,
                            background: t.colors.bg.secondary,
                            border: `1px solid ${isEditing ? t.colors.accent.primary : t.colors.border.primary}`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '6px',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: t.spacing.xs,
                            }}
                          >
                            <span
                              style={{
                                fontSize: t.fontSize.sm,
                                fontWeight: t.fontWeight.semibold,
                                minWidth: 0,
                                overflowWrap: 'anywhere',
                              }}
                            >
                              {skill.name}
                            </span>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px',
                                flexShrink: 0,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              <span style={badgePillStyle(t, t.colors.bg.tertiary, t.colors.text.secondary)}>
                                {skill.steps?.length ?? 0} step{(skill.steps?.length ?? 0) === 1 ? '' : 's'}
                              </span>
                              <span style={badgePillStyle(t, t.colors.bg.tertiary, t.colors.text.muted)}>
                                used {skill.use_count ?? 0}×
                              </span>
                            </div>
                          </div>

                          <div
                            style={{
                              fontFamily: t.fontFamily.mono,
                              fontSize: t.fontSize.xs,
                              color: t.colors.accent.primary,
                              minWidth: 0,
                              overflowWrap: 'anywhere',
                            }}
                          >
                            &ldquo;{skill.trigger_phrase}&rdquo;
                          </div>

                          {skill.description && (
                            <div
                              style={{
                                fontSize: t.fontSize.xs,
                                color: t.colors.text.secondary,
                                minWidth: 0,
                                overflowWrap: 'anywhere',
                              }}
                            >
                              {skill.description}
                            </div>
                          )}

                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              marginTop: '2px',
                              flexWrap: 'wrap',
                            }}
                          >
                            <button
                              type="button"
                              disabled={isRunning}
                              onClick={() => {
                                void handleTestRunSkill(skill);
                              }}
                              style={{
                                ...buttonBase(t),
                                ...buttonSize(t, 'sm'),
                                ...buttonVariant(t, 'primary'),
                                height: '28px',
                              }}
                            >
                              <Play size={11} />
                              <span>{isRunning ? 'Running…' : 'Test Run'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditSkill(skill)}
                              style={{
                                ...buttonBase(t),
                                ...buttonSize(t, 'sm'),
                                ...buttonVariant(t, 'secondary'),
                                height: '28px',
                              }}
                            >
                              <Edit3 size={11} />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => {
                                void handleDeleteSkill(skill.id);
                              }}
                              style={{
                                ...buttonBase(t),
                                ...buttonSize(t, 'sm'),
                                ...buttonVariant(t, 'danger'),
                                height: '28px',
                                marginLeft: 'auto',
                              }}
                            >
                              <Trash2 size={11} />
                              <span>{isDeleting ? '…' : 'Delete'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Create / Edit Skill Form */}
              <div style={sectionCardStyle(t)}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: t.spacing.xs,
                  }}
                >
                  <span style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold }}>
                    {editingSkillId ? 'Edit Skill' : 'Create Skill'}
                  </span>
                  {editingSkillId && (
                    <button
                      type="button"
                      onClick={resetSkillForm}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'ghost'),
                        height: '24px',
                      }}
                    >
                      New Skill
                    </button>
                  )}
                </div>

                <label style={fieldLabelStyle}>
                  Name
                  <input
                    type="text"
                    value={skillName}
                    onChange={(e) => setSkillName(e.target.value)}
                    placeholder="Deploy Preview"
                    style={inputBase(t)}
                  />
                </label>

                <label style={fieldLabelStyle}>
                  Trigger Phrase
                  <input
                    type="text"
                    value={skillTrigger}
                    onChange={(e) => setSkillTrigger(e.target.value)}
                    placeholder="create isolated desk for {branch}"
                    style={inputBase(t)}
                  />
                  <span style={{ fontSize: t.fontSize.xxs, color: t.colors.text.muted }}>
                    Tip: use {'{slot}'} placeholders like {'{branch}'} to capture spoken parameters.
                  </span>
                </label>

                <label style={fieldLabelStyle}>
                  Description
                  <input
                    type="text"
                    value={skillDesc}
                    onChange={(e) => setSkillDesc(e.target.value)}
                    placeholder="What this skill automates"
                    style={inputBase(t)}
                  />
                </label>

                {/* Dynamic Steps */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: t.spacing.xs }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span style={{ fontSize: t.fontSize.xs, color: t.colors.text.secondary, fontWeight: t.fontWeight.medium }}>
                      Steps ({skillSteps.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setSkillSteps((prev) => [...prev, emptyDraftStep()])}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'secondary'),
                        height: '24px',
                      }}
                    >
                      <Plus size={12} />
                      <span>Add Step</span>
                    </button>
                  </div>

                  {skillSteps.map((step, idx) => (
                    <div
                      key={step.uid}
                      style={{
                        padding: t.spacing.sm,
                        borderRadius: t.borderRadius.md,
                        background: t.colors.bg.secondary,
                        border: `1px solid ${step.argsError ? t.colors.danger.primary : t.colors.border.primary}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span
                          style={{
                            fontSize: t.fontSize.xxs,
                            fontFamily: t.fontFamily.mono,
                            color: t.colors.text.muted,
                          }}
                        >
                          #{idx + 1}
                        </span>
                        <select
                          value={step.action}
                          onChange={(e) =>
                            updateDraftStep(step.uid, { action: e.target.value as TtoActionType })
                          }
                          aria-label={`Step ${idx + 1} action`}
                          style={{ ...selectBase(t), flex: 1, height: '28px', fontSize: t.fontSize.xs }}
                        >
                          {ALL_ACTION_TYPES.map((actionType) => (
                            <option key={actionType} value={actionType}>
                              {actionType}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={skillSteps.length <= 1}
                          onClick={() =>
                            setSkillSteps((prev) => prev.filter((item) => item.uid !== step.uid))
                          }
                          aria-label={`Remove step ${idx + 1}`}
                          style={{
                            ...buttonBase(t),
                            width: '28px',
                            height: '28px',
                            padding: 0,
                            flexShrink: 0,
                            background: 'transparent',
                            color: t.colors.text.muted,
                            opacity: skillSteps.length <= 1 ? 0.35 : 1,
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>

                      <input
                        type="text"
                        value={step.label}
                        onChange={(e) => updateDraftStep(step.uid, { label: e.target.value })}
                        placeholder="Step label (optional)"
                        aria-label={`Step ${idx + 1} label`}
                        style={{ ...inputBase(t), height: '28px', fontSize: t.fontSize.xs }}
                      />

                      <textarea
                        value={step.argsText}
                        onChange={(e) => updateDraftStep(step.uid, { argsText: e.target.value })}
                        rows={3}
                        aria-label={`Step ${idx + 1} args JSON`}
                        spellCheck={false}
                        style={{
                          ...inputBase(t),
                          height: 'auto',
                          minHeight: '62px',
                          resize: 'vertical',
                          fontFamily: t.fontFamily.mono,
                          fontSize: t.fontSize.xs,
                          lineHeight: '1.4',
                          borderColor: step.argsError ? t.colors.danger.primary : t.colors.border.primary,
                        }}
                      />
                      {step.argsError && (
                        <span style={{ fontSize: t.fontSize.xxs, color: t.colors.danger.primary }}>
                          JSON error: {step.argsError}
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {skillFormError && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: `${t.spacing.xs} ${t.spacing.sm}`,
                      borderRadius: t.borderRadius.md,
                      background: t.colors.danger.light,
                      color: t.colors.danger.primary,
                      fontSize: t.fontSize.xs,
                    }}
                  >
                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{skillFormError}</span>
                  </div>
                )}

                {skillFormNotice && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: `${t.spacing.xs} ${t.spacing.sm}`,
                      borderRadius: t.borderRadius.md,
                      background: t.colors.success.light,
                      color: t.colors.success.primary,
                      fontSize: t.fontSize.xs,
                    }}
                  >
                    <CheckCircle2 size={13} style={{ flexShrink: 0 }} />
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{skillFormNotice}</span>
                  </div>
                )}

                <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.xs }}>
                  <button
                    type="button"
                    disabled={skillSaving}
                    onClick={() => {
                      void handleSaveSkill();
                    }}
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      ...buttonVariant(t, 'primary'),
                      flex: 1,
                    }}
                  >
                    <Save size={13} />
                    <span>{skillSaving ? 'Saving…' : editingSkillId ? 'Update Skill' : 'Save Skill'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={resetSkillForm}
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      ...buttonVariant(t, 'secondary'),
                    }}
                  >
                    Reset
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ═══════════════ TAB 3: AUDIT LOG ═══════════════ */}
          {activeTab === 'audit' && (
            <div style={sectionCardStyle(t)}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: t.spacing.sm,
                }}
              >
                <div>
                  <div style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold }}>
                    Tamper-Evident Audit Log (latest {AUDIT_LIMIT})
                  </div>
                  <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted }}>
                    Hash-chained events recorded by the Skydive sidecar
                  </div>
                </div>
                <button
                  type="button"
                  disabled={auditLoading}
                  onClick={() => {
                    void fetchAudit();
                  }}
                  style={{
                    ...buttonBase(t),
                    ...buttonSize(t, 'sm'),
                    ...buttonVariant(t, 'secondary'),
                    flexShrink: 0,
                  }}
                >
                  <RefreshCw size={13} />
                  <span>{auditLoading ? 'Loading…' : 'Refresh'}</span>
                </button>
              </div>

              {auditError && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: t.spacing.sm,
                    padding: `${t.spacing.xs} ${t.spacing.sm}`,
                    borderRadius: t.borderRadius.md,
                    background: t.colors.danger.light,
                    color: t.colors.danger.primary,
                    fontSize: t.fontSize.xs,
                  }}
                >
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{auditError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      void fetchAudit();
                    }}
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      ...buttonVariant(t, 'secondary'),
                      height: '24px',
                      flexShrink: 0,
                    }}
                  >
                    Retry
                  </button>
                </div>
              )}

              {auditLoading && auditEvents.length === 0 ? (
                <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted }}>
                  Loading audit events…
                </div>
              ) : auditEvents.length === 0 ? (
                <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted }}>
                  No audit events recorded yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: t.spacing.sm }}>
                  {auditEvents.map((ev, index) => (
                    <div
                      key={ev.id ?? `${ev.ts ?? index}_${ev.type ?? 'ev'}`}
                      style={{
                        padding: t.spacing.sm,
                        borderRadius: t.borderRadius.md,
                        background: t.colors.bg.secondary,
                        border: `1px solid ${t.colors.border.primary}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          flexWrap: 'wrap',
                        }}
                      >
                        <span style={badgePillStyle(t, t.colors.accent.light, t.colors.accent.primary)}>
                          {ev.type ?? 'event'}
                        </span>
                        {ev.source && (
                          <span style={badgePillStyle(t, t.colors.bg.tertiary, t.colors.text.secondary)}>
                            {ev.source}
                          </span>
                        )}
                        {ev.status && (
                          <span style={badgePillStyle(t, t.colors.info.light, t.colors.info.primary)}>
                            {ev.status}
                          </span>
                        )}
                        <span
                          style={{
                            marginLeft: 'auto',
                            flexShrink: 0,
                            whiteSpace: 'nowrap',
                            fontFamily: t.fontFamily.mono,
                            fontSize: t.fontSize.xxs,
                            color: t.colors.text.muted,
                          }}
                        >
                          {formatAuditTime(ev)}
                        </span>
                      </div>

                      <div
                        style={{
                          fontSize: t.fontSize.xs,
                          color: t.colors.text.primary,
                          minWidth: 0,
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {summarizeAuditEvent(ev)}
                      </div>

                      {ev.transcript && ev.type !== 'client_event' && (
                        <div
                          style={{
                            fontSize: t.fontSize.xxs,
                            fontFamily: t.fontFamily.mono,
                            color: t.colors.text.secondary,
                            minWidth: 0,
                            overflowWrap: 'anywhere',
                          }}
                        >
                          transcript: &ldquo;{ev.transcript}&rdquo;
                        </div>
                      )}

                      {ev.hash && (
                        <div
                          style={{
                            fontSize: t.fontSize.xxs,
                            fontFamily: t.fontFamily.mono,
                            color: t.colors.text.muted,
                          }}
                        >
                          sha256: {ev.hash.slice(0, 12)}…
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
