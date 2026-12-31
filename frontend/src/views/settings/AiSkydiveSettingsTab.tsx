'use client';

import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import {
  buttonBase,
  buttonSize,
  buttonVariant,
  inputBase,
  selectBase,
  badgeBase,
  type Theme,
} from '@/lib/theme';
import {
  loadAiSettings,
  saveAiSettings,
  subscribeAiSettings,
  type AiOrchestratorSettings,
  type ExecutionMode,
  type SkydiveMode,
  type SkydiveOperatingMode,
  type WakeChimeKind,
} from '@/lib/aiSettings';
import { playSkydiveChime } from '@/lib/wakeChime';
import { useActionBus } from '@/lib/actionBus';
import { isTauri } from '@/lib/api';
import { apiBaseAsync } from '@/api/base';
import { getSessionToken, sessionAuthReady } from '@/lib/sessionAuth';
import {
  fetchQwenProfile,
  runQwenBenchmark,
  saveQwenPref,
  listQwenPlans,
  type QwenSystemProfileResponse,
  type QwenModelBenchmark,
  type LocalRuntime,
} from '@/lib/qwenApi';
import { updateSkydiveConfig } from '@/lib/skydiveApi';
import {
  Bot,
  Cpu,
  RefreshCw,
  Gauge,
  Copy,
  Check,
  Terminal,
  Sparkles,
  Mic,
  Eye,
  ShieldAlert,
  ShieldCheck,
  Database,
  AlertTriangle,
  Monitor,
  Sliders,
  Zap,
  Brain,
  Link2,
  Volume2,
  Activity,
  Plus,
  X,
  Lock,
  Compass,
  Layers,
  Radio,
  Cloud,
} from 'lucide-react';

interface AiSkydiveSettingsTabProps {
  onToast?: (msg: string, error?: boolean) => void;
  sidecarConnected?: boolean;
}

const KNOWN_RUNTIMES: Array<{ id: string; label: string; defaultUrl: string }> = [
  { id: 'ollama', label: 'Ollama', defaultUrl: 'http://127.0.0.1:11434' },
  { id: 'lmstudio', label: 'LM Studio', defaultUrl: 'http://127.0.0.1:1234' },
  { id: 'llamacpp', label: 'llama.cpp', defaultUrl: 'http://127.0.0.1:8080' },
  { id: 'vllm', label: 'vLLM', defaultUrl: 'http://127.0.0.1:8000' },
];

const FPS_OPTIONS = [0.5, 1, 2, 3, 5];

interface LiveTccPermissions {
  microphone: string;
  accessibility: boolean;
  screen_recording: boolean;
  platform: string;
}

interface LocalBrainStatus {
  ollama_running: boolean;
  ollama_models: string[];
  selected_text_model: string | null;
  selected_vision_model: string | null;
  lmstudio_running: boolean;
  lmstudio_models: string[];
  selected_lmstudio_model: string | null;
  allow_cloud_default: boolean;
  cloud_providers_configured: string[];
}

interface SkydiveStatusResponse {
  ok?: boolean;
  brain?: LocalBrainStatus | null;
}

const SESSION_HEADER = 'X-Task-Orchestrator-Token';

async function fetchSkydiveBrainStatus(): Promise<LocalBrainStatus | null> {
  await sessionAuthReady();
  const origin = isTauri() ? await apiBaseAsync() : '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const headers = new Headers();
  const token = getSessionToken();
  if (token) headers.set(SESSION_HEADER, token);

  try {
    const res = await fetch(`${origin}/api/skydive/status`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as SkydiveStatusResponse;
    return data.brain ?? null;
  } finally {
    clearTimeout(timer);
  }
}

const OPERATING_MODE_CARDS: Array<{
  id: SkydiveOperatingMode;
  label: string;
  subtitle: string;
  icon: typeof Eye;
}> = [
  {
    id: 'dry-run',
    label: 'Dry-Run',
    subtitle: 'Log & preview every action without executing',
    icon: Eye,
  },
  {
    id: 'background',
    label: 'Background',
    subtitle: 'Run inside TTO panes without stealing focus',
    icon: Layers,
  },
  {
    id: 'drive',
    label: 'Drive',
    subtitle: 'Autonomous terminal + allowlisted GUI control',
    icon: Zap,
  },
  {
    id: 'guide',
    label: 'Guide',
    subtitle: 'Narrate & highlight steps for confirmation',
    icon: Compass,
  },
];

const WAKE_CHIME_OPTIONS: Array<{ value: WakeChimeKind; label: string }> = [
  { value: 'orbital', label: 'Orbital (Soft harmonic)' },
  { value: 'terminal', label: 'Terminal (Crisp double-beep)' },
  { value: 'stealth', label: 'Stealth (Subtle pulse)' },
  { value: 'none', label: 'None (Silent)' },
];

const HARD_BLOCKED_SURFACES = [
  'AXSecureTextField',
  'Keychain Access',
  '1Password',
  'Bitwarden',
  'System Settings',
];

function formatBytesToGb(bytes: number | undefined | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—';
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function runtimeDisplayLabel(id: string): string {
  const found = KNOWN_RUNTIMES.find((r) => r.id === id);
  if (found) return found.label;
  if (id === 'custom') return 'Custom OpenAI Endpoint';
  return id;
}

function ToggleSwitch({
  checked,
  onChange,
  label,
  theme: t,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  theme: Theme;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        position: 'relative',
        width: '38px',
        height: '22px',
        borderRadius: '999px',
        border: `1px solid ${checked ? t.colors.accent.primary : t.colors.border.primary}`,
        background: checked ? t.colors.accent.primary : t.colors.bg.tertiary,
        padding: 0,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.55 : 1,
        transition: `background ${t.transition.fast}, border-color ${t.transition.fast}`,
        flexShrink: 0,
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: '2px',
          left: checked ? '18px' : '2px',
          width: '16px',
          height: '16px',
          borderRadius: '50%',
          background: '#ffffff',
          boxShadow: '0 1px 2px rgba(0,0,0,0.28)',
          transition: `left ${t.transition.fast}`,
        }}
      />
    </button>
  );
}

export function AiSkydiveSettingsTab({ onToast, sidecarConnected }: AiSkydiveSettingsTabProps) {
  const { theme: t } = useTheme();

  const [settings, setSettings] = useState<AiOrchestratorSettings>(() => loadAiSettings());
  const [profile, setProfile] = useState<QwenSystemProfileResponse | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [benchmarking, setBenchmarking] = useState(false);

  const [planCount, setPlanCount] = useState<number | null>(null);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [plansError, setPlansError] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tccPermissions, setTccPermissions] = useState<LiveTccPermissions | null>(null);
  const [checkingPermissions, setCheckingPermissions] = useState(false);
  const [requestingPerm, setRequestingPerm] = useState<string | null>(null);
  const [brainStatus, setBrainStatus] = useState<LocalBrainStatus | null>(null);
  const [loadingBrain, setLoadingBrain] = useState(false);
  const [brainOffline, setBrainOffline] = useState(false);
  const [allowlistDraft, setAllowlistDraft] = useState('');
  const isTauriRuntime =
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

  // Sync external settings changes (e.g. from Qwen Prime chat tab)
  useEffect(() => {
    return subscribeAiSettings((next) => setSettings(next));
  }, []);

  const persistSettings = useCallback((next: AiOrchestratorSettings) => {
    const saved = saveAiSettings(next);
    setSettings(saved);
    return saved;
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<AiOrchestratorSettings>) => {
      return persistSettings({ ...settings, ...patch });
    },
    [persistSettings, settings]
  );

  const updateSkydive = useCallback(
    (patch: Partial<AiOrchestratorSettings['skydive']>) => {
      return persistSettings({
        ...settings,
        skydive: { ...settings.skydive, ...patch },
      });
    },
    [persistSettings, settings]
  );

  const loadProfile = useCallback(
    async (silent = false) => {
      setLoadingProfile(true);
      setProfileError(null);
      try {
        const data = await fetchQwenProfile();
        setProfile(data);
        if (!silent) onToast?.('Refreshed local runtimes & hardware profile');
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to probe local runtimes';
        setProfileError(message);
        if (!silent) onToast?.(message, true);
      } finally {
        setLoadingProfile(false);
      }
    },
    [onToast]
  );

  const loadPlanHistory = useCallback(
    async (silent = false) => {
      setLoadingPlans(true);
      setPlansError(null);
      try {
        const res = await listQwenPlans();
        setPlanCount(Array.isArray(res.plans) ? res.plans.length : 0);
        if (!silent) onToast?.('Plan history refreshed');
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to load saved plans';
        setPlansError(message);
        if (!silent) onToast?.(message, true);
      } finally {
        setLoadingPlans(false);
      }
    },
    [onToast]
  );

  const checkTccPermissions = useCallback(
    async (silent = false) => {
      if (!isTauriRuntime) {
        setTccPermissions(null);
        return;
      }
      setCheckingPermissions(true);
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const res = await invoke<LiveTccPermissions>('skydive_check_permissions');
        setTccPermissions(res);
        if (!silent) onToast?.('Refreshed macOS TCC permissions');
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to check macOS permissions';
        if (!silent) onToast?.(message, true);
      } finally {
        setCheckingPermissions(false);
      }
    },
    [isTauriRuntime, onToast]
  );

  const handleRequestPermission = useCallback(
    async (kind: 'screen_recording' | 'accessibility' | 'microphone', label: string) => {
      if (!isTauriRuntime) {
        onToast?.('Permission requests require the native TTO macOS app', true);
        return;
      }
      setRequestingPerm(kind);
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke<boolean>('skydive_request_permission', { kind });
        onToast?.(`Opened macOS ${label} permission settings`);
        await checkTccPermissions(true);
      } catch (err) {
        const message = err instanceof Error ? err.message : `Failed to request ${label} access`;
        onToast?.(message, true);
      } finally {
        setRequestingPerm(null);
      }
    },
    [isTauriRuntime, checkTccPermissions, onToast]
  );

  const handleAddAllowlistApp = useCallback(() => {
    const trimmed = allowlistDraft.trim();
    if (!trimmed) return;
    const exists = settings.skydive.appAllowlist.some(
      (app) => app.toLowerCase() === trimmed.toLowerCase()
    );
    if (exists) {
      setAllowlistDraft('');
      return;
    }
    updateSkydive({ appAllowlist: [...settings.skydive.appAllowlist, trimmed] });
    setAllowlistDraft('');
  }, [allowlistDraft, settings.skydive.appAllowlist, updateSkydive]);

  const handleRemoveAllowlistApp = useCallback(
    (target: string) => {
      updateSkydive({
        appAllowlist: settings.skydive.appAllowlist.filter(
          (app) => app.toLowerCase() !== target.toLowerCase()
        ),
      });
    },
    [settings.skydive.appAllowlist, updateSkydive]
  );

  const loadBrainStatus = useCallback(
    async (silent = false) => {
      setLoadingBrain(true);
      try {
        const brain = await fetchSkydiveBrainStatus();
        if (brain) {
          setBrainStatus(brain);
          setBrainOffline(false);
          if (!silent) onToast?.('Refreshed local brain status');
        } else {
          setBrainStatus(null);
          setBrainOffline(true);
          if (!silent) onToast?.('Local brain status unavailable');
        }
      } catch {
        setBrainStatus(null);
        setBrainOffline(true);
        if (!silent) onToast?.('Sidecar offline — could not reach local brain status');
      } finally {
        setLoadingBrain(false);
      }
    },
    [onToast]
  );

  useEffect(() => {
    void loadProfile(true);
    void loadPlanHistory(true);
    void checkTccPermissions(true);
    void loadBrainStatus(true);
  }, [loadProfile, loadPlanHistory, checkTccPermissions, loadBrainStatus]);

  const handleCopy = useCallback(
    async (key: string, text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopiedKey(key);
        onToast?.(`Copied "${text}"`);
        setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
      } catch {
        onToast?.('Failed to copy to clipboard', true);
      }
    },
    [onToast]
  );

  const handleRunBenchmark = async () => {
    setBenchmarking(true);
    try {
      const targetModel = settings.defaultModel || undefined;
      const res = await runQwenBenchmark(targetModel);
      if (res.ok) {
        onToast?.(
          res.fastest
            ? `Benchmark complete — fastest model: ${res.fastest}`
            : 'Benchmark complete'
        );
        await loadProfile(true);
      } else {
        onToast?.('Benchmark finished with no results', true);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Benchmark failed';
      onToast?.(message, true);
    } finally {
      setBenchmarking(false);
    }
  };

  const syncQwenPref = async (runtime: string, model: string) => {
    if (!runtime || !model) return;
    try {
      await saveQwenPref({ runtime, model });
    } catch (err) {
      console.warn('[AiSkydiveSettingsTab] saveQwenPref failed:', err);
    }
  };

  const syncSkydiveBrainConfig = useCallback(
    async (next: {
      allowCloudFallback: boolean;
      brainModel: string;
      brainRuntime: string;
    }) => {
      try {
        await updateSkydiveConfig({
          allow_cloud_fallback: next.allowCloudFallback,
          brain_model: next.brainModel,
          brain_runtime: next.brainRuntime,
        });
      } catch (err) {
        console.warn('[AiSkydiveSettingsTab] updateSkydiveConfig failed:', err);
      }
    },
    []
  );

  const handleSkydiveBrainModelChange = useCallback(
    (encoded: string) => {
      let brainRuntime = '';
      let brainModel = '';
      if (encoded === 'cloud:') {
        brainRuntime = 'cloud';
      } else if (encoded.includes(':')) {
        const idx = encoded.indexOf(':');
        brainRuntime = encoded.slice(0, idx);
        brainModel = encoded.slice(idx + 1);
      }
      const saved = updateSkydive({ brainRuntime, brainModel });
      void syncSkydiveBrainConfig({
        allowCloudFallback: Boolean(saved.skydive.allowCloudFallback),
        brainModel: saved.skydive.brainModel,
        brainRuntime: saved.skydive.brainRuntime,
      });
    },
    [syncSkydiveBrainConfig, updateSkydive]
  );

  const handleAllowCloudFallbackChange = useCallback(
    (allowCloudFallback: boolean) => {
      const resetCloudSelection =
        !allowCloudFallback && settings.skydive.brainRuntime === 'cloud';
      const saved = updateSkydive(
        resetCloudSelection
          ? { allowCloudFallback, brainRuntime: '', brainModel: '' }
          : { allowCloudFallback }
      );
      void syncSkydiveBrainConfig({
        allowCloudFallback: Boolean(saved.skydive.allowCloudFallback),
        brainModel: saved.skydive.brainModel,
        brainRuntime: saved.skydive.brainRuntime,
      });
    },
    [settings.skydive.brainRuntime, syncSkydiveBrainConfig, updateSkydive]
  );

  const handleRuntimeChange = (nextRuntime: string) => {
    const probed = runtimeRows.find((r) => r.runtime === nextRuntime);
    const availableModels = probed?.models ?? [];
    const nextModel =
      availableModels.length > 0 && !availableModels.includes(settings.defaultModel)
        ? availableModels[0]
        : settings.defaultModel;
    updateSettings({ defaultRuntime: nextRuntime, defaultModel: nextModel });
    if (nextRuntime && nextModel) {
      void syncQwenPref(nextRuntime, nextModel);
    }
  };

  const handleModelChange = (nextModel: string) => {
    const runtime = settings.defaultRuntime || 'ollama';
    updateSettings({ defaultRuntime: runtime, defaultModel: nextModel });
    if (runtime && nextModel) {
      void syncQwenPref(runtime, nextModel);
    }
  };

  // Build normalized runtime list always covering all 4 probed runtimes
  const runtimeRows: LocalRuntime[] = useMemo(() => {
    const probedById = new Map<string, LocalRuntime>();
    for (const r of profile?.runtimes ?? []) {
      probedById.set(r.runtime.toLowerCase(), r);
    }
    return KNOWN_RUNTIMES.map((def) => {
      const found = probedById.get(def.id);
      if (found) return found;
      if (def.id === 'ollama' && profile?.ollama) {
        return {
          runtime: 'ollama',
          base_url: profile.ollama.url || def.defaultUrl,
          models: (profile.local_models ?? profile.qwen_models ?? []).map((m) => m.model_name),
          latency_ms: 0,
          error: profile.ollama.available ? null : profile.ollama.error || 'Offline',
        };
      }
      return {
        runtime: def.id,
        base_url: def.defaultUrl,
        models: [],
        latency_ms: 0,
        error: profileError ? 'Sidecar unreachable' : 'Offline',
      };
    });
  }, [profile, profileError]);

  const allRuntimesOffline = useMemo(
    () => runtimeRows.every((r) => Boolean(r.error) && r.models.length === 0),
    [runtimeRows]
  );

  // Map benchmarks by model name for rich dropdown metadata
  const benchmarkMap = useMemo(() => {
    const map = new Map<string, QwenModelBenchmark>();
    for (const m of profile?.local_models ?? []) map.set(m.model_name, m);
    for (const m of profile?.qwen_models ?? []) {
      if (!map.has(m.model_name)) map.set(m.model_name, m);
    }
    return map;
  }, [profile]);

  const selectedRuntimeRow = useMemo(
    () => runtimeRows.find((r) => r.runtime === (settings.defaultRuntime || 'ollama')),
    [runtimeRows, settings.defaultRuntime]
  );

  const modelOptions = useMemo(() => {
    const names = new Set<string>();
    for (const m of selectedRuntimeRow?.models ?? []) names.add(m);
    if (!settings.defaultRuntime || settings.defaultRuntime === 'ollama') {
      for (const m of benchmarkMap.keys()) names.add(m);
    }
    if (settings.defaultModel) names.add(settings.defaultModel);
    return Array.from(names);
  }, [selectedRuntimeRow, benchmarkMap, settings.defaultRuntime, settings.defaultModel]);

  const safeMaxBytes = profile?.hardware?.safe_max_model_bytes ?? 0;

  const cardStyle: React.CSSProperties = {
    borderRadius: '12px',
    background: t.colors.bg.secondary,
    border: `1px solid ${t.colors.border.primary}`,
    padding: '20px',
  };

  const sectionTitleStyle: React.CSSProperties = {
    margin: '0 0 4px',
    fontSize: '14px',
    fontWeight: 600,
    color: t.colors.text.primary,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  };

  const sectionDescStyle: React.CSSProperties = {
    margin: 0,
    fontSize: '12px',
    color: t.colors.text.muted,
    lineHeight: 1.45,
  };

  const fieldLabelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '11px',
    fontWeight: 600,
    color: t.colors.text.secondary,
    marginBottom: '6px',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* ══════════════════════════════════════════════════════════════════
          CARD 1: LOCAL MODEL RUNTIMES & HARDWARE HUB
      ══════════════════════════════════════════════════════════════════ */}
      <div style={cardStyle}>
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            marginBottom: '16px',
          }}
        >
          <div>
            <h3 style={sectionTitleStyle}>
              <Cpu size={16} style={{ color: t.colors.accent.primary }} />
              Local Model Runtimes &amp; Hardware Hub
            </h3>
            <p style={sectionDescStyle}>
              Live local inference discovery, Apple Silicon / RAM capacity budgeting, and tok/s benchmarking.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => void loadProfile(false)}
              disabled={loadingProfile}
              style={{
                ...buttonBase(t),
                ...buttonSize(t, 'sm'),
                ...buttonVariant(t, 'secondary'),
                gap: '6px',
                fontSize: '11px',
              }}
            >
              <RefreshCw size={12} className={loadingProfile ? 'animate-spin' : ''} />
              {loadingProfile ? 'Probing...' : 'Refresh Runtimes'}
            </button>
            <button
              type="button"
              onClick={() => void handleRunBenchmark()}
              disabled={benchmarking || allRuntimesOffline}
              style={{
                ...buttonBase(t),
                ...buttonSize(t, 'sm'),
                ...buttonVariant(t, 'primary'),
                gap: '6px',
                fontSize: '11px',
                opacity: benchmarking || allRuntimesOffline ? 0.6 : 1,
                cursor: benchmarking || allRuntimesOffline ? 'not-allowed' : 'pointer',
              }}
            >
              <Gauge size={12} />
              {benchmarking ? 'Benchmarking...' : 'Run Benchmark'}
            </button>
          </div>
        </div>

        {/* Hardware Summary Chips */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: '10px',
            marginBottom: '16px',
          }}
        >
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              background: t.colors.bg.elevated,
              border: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <div style={{ fontSize: '10px', color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Processor
            </div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary, marginTop: '3px' }}>
              {profile?.hardware?.chip_brand || 'Detecting...'}
            </div>
          </div>

          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              background: t.colors.bg.elevated,
              border: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <div style={{ fontSize: '10px', color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Unified / System RAM
            </div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary, marginTop: '3px' }}>
              {profile?.hardware?.total_ram_gb ? `${profile.hardware.total_ram_gb.toFixed(1)} GB` : '—'}
            </div>
          </div>

          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              background: t.colors.bg.elevated,
              border: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <div style={{ fontSize: '10px', color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              GPU Acceleration
            </div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary, marginTop: '3px' }}>
              {profile?.hardware
                ? profile.hardware.has_metal
                  ? `Metal${profile.hardware.metal_version ? ` (${profile.hardware.metal_version})` : ' Enabled'}`
                  : 'CPU / Standard'
                : '—'}
            </div>
          </div>

          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              background: t.colors.bg.elevated,
              border: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <div style={{ fontSize: '10px', color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Safe Max Model Size
            </div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary, marginTop: '3px' }}>
              {formatBytesToGb(profile?.hardware?.safe_max_model_bytes)}
            </div>
          </div>
        </div>

        {/* Probed Runtimes List */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
            gap: '10px',
            marginBottom: '16px',
          }}
        >
          {runtimeRows.map((rt) => {
            const online = !rt.error || rt.models.length > 0;
            return (
              <div
                key={rt.runtime}
                style={{
                  padding: '12px',
                  borderRadius: '8px',
                  background: t.colors.bg.tertiary,
                  border: `1px solid ${online ? t.colors.success.primary : t.colors.border.subtle}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                    <span
                      style={{
                        width: '8px',
                        height: '8px',
                        borderRadius: '50%',
                        background: online ? t.colors.success.primary : t.colors.text.muted,
                        boxShadow: online ? `0 0 6px ${t.colors.success.primary}` : 'none',
                        flexShrink: 0,
                      }}
                    />
                    <span style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary }}>
                      {runtimeDisplayLabel(rt.runtime)}
                    </span>
                  </div>
                  <span style={badgeBase(t, online ? 'success' : 'default')}>
                    {online ? 'Online' : 'Offline'}
                  </span>
                </div>

                <code
                  style={{
                    fontSize: '10.5px',
                    fontFamily: t.fontFamily.mono,
                    color: t.colors.text.secondary,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {rt.base_url}
                </code>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '11px',
                    color: t.colors.text.muted,
                  }}
                >
                  <span>
                    {rt.models.length} {rt.models.length === 1 ? 'model' : 'models'}
                  </span>
                  <span>{online && rt.latency_ms > 0 ? `${Math.round(rt.latency_ms)} ms` : online ? '<1 ms' : '—'}</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* All Runtimes Offline Smart Hint */}
        {allRuntimesOffline && (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              background: t.colors.warning.light,
              border: `1px solid ${t.colors.warning.primary}`,
              marginBottom: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, color: t.colors.warning.primary }}>
              <AlertTriangle size={14} />
              {sidecarConnected === false
                ? 'Sidecar disconnected — start the TTO backend to probe local runtimes.'
                : 'No local model runtimes detected online'}
            </div>
            <p style={{ margin: 0, fontSize: '11.5px', color: t.colors.text.secondary, lineHeight: 1.45 }}>
              Start Ollama and pull a fast coding model to enable local orchestration:
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {[
                { key: 'serve', cmd: 'ollama serve' },
                { key: 'pull', cmd: 'ollama pull qwen2.5-coder:7b' },
              ].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => void handleCopy(item.key, item.cmd)}
                  style={{
                    ...buttonBase(t),
                    ...buttonSize(t, 'sm'),
                    ...buttonVariant(t, 'secondary'),
                    fontFamily: t.fontFamily.mono,
                    fontSize: '11px',
                    gap: '6px',
                  }}
                >
                  <code>{item.cmd}</code>
                  {copiedKey === item.key ? <Check size={12} style={{ color: t.colors.success.primary }} /> : <Copy size={12} />}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Custom OpenAI-compatible Endpoint URL */}
        <div>
          <label htmlFor="ai-custom-endpoint" style={fieldLabelStyle}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <Link2 size={12} />
              Custom OpenAI-Compatible Endpoint URL (Optional)
            </span>
          </label>
          <input
            id="ai-custom-endpoint"
            type="url"
            value={settings.customEndpointUrl}
            onChange={(e) => updateSettings({ customEndpointUrl: e.target.value })}
            placeholder="e.g. http://127.0.0.1:8080/v1 or https://your-gateway/v1"
            style={{
              ...inputBase(t),
              fontFamily: t.fontFamily.mono,
              fontSize: '12px',
            }}
          />
          <div style={{ marginTop: '4px', fontSize: '11px', color: t.colors.text.muted }}>
            Leave blank to use auto-detected local runtimes. Saved automatically.
          </div>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          CARD 2: DEFAULT ORCHESTRATOR MODEL & STRATEGY
      ══════════════════════════════════════════════════════════════════ */}
      <div style={cardStyle}>
        <div style={{ marginBottom: '16px' }}>
          <h3 style={sectionTitleStyle}>
            <Bot size={16} style={{ color: t.colors.accent.primary }} />
            Default Orchestrator Model &amp; Strategy
          </h3>
          <p style={sectionDescStyle}>
            Choose the default runtime, model, and planning strategy used by Qwen Prime. Changes sync immediately to the chat tab and backend preferences.
          </p>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '14px',
            marginBottom: '16px',
          }}
        >
          <div>
            <label htmlFor="ai-default-runtime" style={fieldLabelStyle}>
              Default Runtime
            </label>
            <select
              id="ai-default-runtime"
              value={settings.defaultRuntime || 'ollama'}
              onChange={(e) => handleRuntimeChange(e.target.value)}
              style={selectBase(t)}
            >
              {runtimeRows.map((rt) => (
                <option key={rt.runtime} value={rt.runtime}>
                  {runtimeDisplayLabel(rt.runtime)} ({!rt.error || rt.models.length > 0 ? `${rt.models.length} models` : 'offline'})
                </option>
              ))}
              {settings.customEndpointUrl && (
                <option value="custom">Custom OpenAI Endpoint</option>
              )}
            </select>
          </div>

          <div>
            <label htmlFor="ai-default-model" style={fieldLabelStyle}>
              Default Model
            </label>
            <select
              id="ai-default-model"
              value={settings.defaultModel}
              onChange={(e) => handleModelChange(e.target.value)}
              style={selectBase(t)}
            >
              <option value="">Auto-select best available</option>
              {modelOptions.map((name) => {
                const bm = benchmarkMap.get(name);
                const overRam = Boolean(bm && safeMaxBytes > 0 && bm.size_bytes > safeMaxBytes);
                const metaParts: string[] = [];
                if (bm?.size_formatted) metaParts.push(bm.size_formatted);
                if (bm && bm.eval_tok_per_sec > 0) metaParts.push(`${bm.eval_tok_per_sec.toFixed(1)} tok/s`);
                if (overRam) metaParts.push('over RAM');
                return (
                  <option key={name} value={name}>
                    {name}
                    {metaParts.length > 0 ? ` — ${metaParts.join(' · ')}` : ''}
                  </option>
                );
              })}
            </select>
            {(() => {
              const bm = settings.defaultModel ? benchmarkMap.get(settings.defaultModel) : undefined;
              if (bm && safeMaxBytes > 0 && bm.size_bytes > safeMaxBytes) {
                return (
                  <div
                    style={{
                      marginTop: '6px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '11px',
                      color: t.colors.warning.primary,
                    }}
                  >
                    <AlertTriangle size={12} />
                    This model ({bm.size_formatted}) exceeds your safe RAM budget ({formatBytesToGb(safeMaxBytes)}).
                  </div>
                );
              }
              return null;
            })()}
          </div>
        </div>

        {/* Strategy Segmented Toggle */}
        <div>
          <div style={fieldLabelStyle}>Planning Strategy</div>
          <div
            style={{
              display: 'inline-flex',
              padding: '3px',
              borderRadius: '8px',
              background: t.colors.bg.tertiary,
              border: `1px solid ${t.colors.border.primary}`,
              gap: '4px',
            }}
          >
            {([
              { id: 'fastest', label: 'Fastest', icon: Zap, desc: 'Low latency dispatch' },
              { id: 'reasoning', label: 'Reasoning', icon: Brain, desc: 'Deeper multi-step plans' },
            ] as const).map((opt) => {
              const active = settings.strategy === opt.id;
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateSettings({ strategy: opt.id })}
                  style={{
                    ...buttonBase(t),
                    height: '30px',
                    padding: '0 14px',
                    fontSize: '12px',
                    borderRadius: '6px',
                    background: active ? t.colors.bg.elevated : 'transparent',
                    color: active ? t.colors.text.primary : t.colors.text.muted,
                    boxShadow: active ? '0 1px 2px rgba(0,0,0,0.18)' : 'none',
                    border: active ? `1px solid ${t.colors.border.subtle}` : '1px solid transparent',
                    gap: '6px',
                  }}
                >
                  <Icon size={13} style={{ color: active ? t.colors.accent.primary : t.colors.text.muted }} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          CARD 3: SKYDIVE / FREEFALL ENGINE (VOICE & SCREEN AUTOMATION)
      ══════════════════════════════════════════════════════════════════ */}
      <div style={cardStyle}>
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '12px',
            marginBottom: '16px',
          }}
        >
          <div>
            <h3 style={sectionTitleStyle}>
              <Sparkles size={16} style={{ color: t.colors.accent.primary }} />
              Skydive / Freefall Engine (Voice &amp; Screen Automation)
            </h3>
            <p style={sectionDescStyle}>
              Hands-free voice dispatch and optional screen-aware desktop automation layered on top of TTO terminal orchestration.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: settings.skydive.enabled ? t.colors.success.primary : t.colors.text.muted }}>
              {settings.skydive.enabled ? 'Enabled' : 'Disabled'}
            </span>
            <ToggleSwitch
              checked={settings.skydive.enabled}
              onChange={(enabled) => updateSkydive({ enabled })}
              label="Enable Skydive / Freefall Engine"
              theme={t}
            />
          </div>
        </div>

        {/* 4 Interactive Operating Mode Cards */}
        <div style={{ marginBottom: '16px' }}>
          <div style={fieldLabelStyle}>Autonomy Operating Mode</div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
              gap: '10px',
            }}
          >
            {OPERATING_MODE_CARDS.map((card) => {
              const Icon = card.icon;
              const active = settings.skydive.operatingMode === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() =>
                    updateSkydive({
                      operatingMode: card.id,
                      dryRun: card.id === 'dry-run',
                    })
                  }
                  aria-pressed={active}
                  style={{
                    textAlign: 'left',
                    padding: '11px 12px',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    background: active ? t.colors.bg.elevated : t.colors.bg.tertiary,
                    border: active
                      ? `1.5px solid ${t.colors.accent.primary}`
                      : `1px solid ${t.colors.border.subtle}`,
                    boxShadow: active ? `0 0 0 1px ${t.colors.accent.primary}22` : 'none',
                    transition: 'border-color 0.15s ease, background 0.15s ease',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: active ? t.colors.text.primary : t.colors.text.secondary,
                      }}
                    >
                      <Icon
                        size={13}
                        style={{ color: active ? t.colors.accent.primary : t.colors.text.muted }}
                      />
                      {card.label}
                    </span>
                    {active && (
                      <span
                        style={{
                          ...badgeBase(t),
                          fontSize: '9.5px',
                          padding: '1px 6px',
                          color: t.colors.accent.primary,
                          background: `${t.colors.accent.primary}18`,
                          border: `1px solid ${t.colors.accent.primary}44`,
                        }}
                      >
                        Active
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '10.5px', color: t.colors.text.muted, lineHeight: 1.35 }}>
                    {card.subtitle}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '14px',
            marginBottom: '16px',
          }}
        >
          {/* Automation Surface */}
          <div>
            <label htmlFor="skydive-mode" style={fieldLabelStyle}>
              Automation Surface
            </label>
            <select
              id="skydive-mode"
              value={settings.skydive.mode}
              onChange={(e) => updateSkydive({ mode: e.target.value as SkydiveMode })}
              style={selectBase(t)}
            >
              <option value="terminal-only">Terminals Only (TTO Panes)</option>
              <option value="terminal-and-gui">Terminals + Desktop GUI</option>
            </select>
          </div>

          {/* Screen Capture FPS */}
          <div>
            <label htmlFor="skydive-fps" style={fieldLabelStyle}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <Monitor size={12} />
                Screen Capture FPS
              </span>
            </label>
            <select
              id="skydive-fps"
              value={settings.skydive.screenFps}
              onChange={(e) => updateSkydive({ screenFps: Number(e.target.value) })}
              style={selectBase(t)}
            >
              {FPS_OPTIONS.map((fps) => (
                <option key={fps} value={fps}>
                  {fps} fps {fps === 1 ? '(recommended)' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Push-to-talk Hotkey */}
          <div>
            <label htmlFor="skydive-hotkey" style={fieldLabelStyle}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <Mic size={12} />
                Push-to-Talk Hotkey
              </span>
            </label>
            <input
              id="skydive-hotkey"
              type="text"
              value={settings.skydive.voiceHotkey}
              onChange={(e) => updateSkydive({ voiceHotkey: e.target.value })}
              placeholder="⌥Space"
              style={{
                ...inputBase(t),
                fontFamily: t.fontFamily.mono,
                fontSize: '12px',
              }}
            />
          </div>

          {/* Optional Vision Model */}
          <div>
            <label htmlFor="skydive-vision-model" style={fieldLabelStyle}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <Eye size={12} />
                Vision Model (Optional)
              </span>
            </label>
            <input
              id="skydive-vision-model"
              type="text"
              value={settings.skydive.visionModel}
              onChange={(e) => updateSkydive({ visionModel: e.target.value })}
              placeholder="e.g. qwen2.5vl:7b or llama3.2-vision"
              style={{
                ...inputBase(t),
                fontFamily: t.fontFamily.mono,
                fontSize: '12px',
              }}
            />
          </div>
        </div>

        {/* Voice & Dry-Run Toggles */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: '10px',
            marginBottom: '16px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '12px 14px',
              borderRadius: '8px',
              background: t.colors.bg.tertiary,
              border: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <div>
              <div style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary }}>Voice Input</div>
              <div style={{ fontSize: '11px', color: t.colors.text.muted }}>
                Dictate orchestration goals with {settings.skydive.voiceHotkey || '⌥Space'}
              </div>
            </div>
            <ToggleSwitch
              checked={settings.skydive.voiceEnabled}
              onChange={(voiceEnabled) => updateSkydive({ voiceEnabled })}
              label="Toggle voice input"
              theme={t}
            />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '12px 14px',
              borderRadius: '8px',
              background: t.colors.bg.tertiary,
              border: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <div>
              <div style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary }}>Dry-Run Preview</div>
              <div style={{ fontSize: '11px', color: t.colors.text.muted }}>
                Preview GUI actions &amp; clicks before executing them
              </div>
            </div>
            <ToggleSwitch
              checked={settings.skydive.dryRun}
              onChange={(dryRun) =>
                updateSkydive({
                  dryRun,
                  operatingMode: dryRun
                    ? 'dry-run'
                    : settings.skydive.operatingMode === 'dry-run'
                      ? 'background'
                      : settings.skydive.operatingMode,
                })
              }
              label="Toggle dry-run preview"
              theme={t}
            />
          </div>
        </div>

        {/* Wake-Word & Chime Section */}
        <div
          style={{
            padding: '14px',
            borderRadius: '8px',
            background: t.colors.bg.tertiary,
            border: `1px solid ${t.colors.border.subtle}`,
            marginBottom: '16px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              marginBottom: '12px',
            }}
          >
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '7px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: t.colors.text.primary,
                }}
              >
                <Radio size={14} style={{ color: t.colors.accent.primary }} />
                Wake-Word &amp; Audio Chime
                {settings.skydive.wakeWordEnabled && !settings.skydive.voiceEnabled && (
                  <span
                    style={{
                      ...badgeBase(t, 'warning'),
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '10px',
                    }}
                  >
                    <AlertTriangle size={11} />
                    Requires Voice Input ON
                  </span>
                )}
              </div>
              <div style={{ fontSize: '11px', color: t.colors.text.muted, marginTop: '2px' }}>
                Hands-free wake detection with synthesized audio confirmation and custom skill training.
              </div>
            </div>
            <ToggleSwitch
              checked={settings.skydive.wakeWordEnabled}
              onChange={(wakeWordEnabled) =>
                updateSkydive(
                  wakeWordEnabled
                    ? { wakeWordEnabled: true, voiceEnabled: true }
                    : { wakeWordEnabled: false }
                )
              }
              label="Toggle wake-word detection"
              theme={t}
            />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '12px',
              marginBottom: '12px',
            }}
          >
            <div>
              <label htmlFor="skydive-wake-phrase" style={fieldLabelStyle}>
                Wake Phrase
              </label>
              <input
                id="skydive-wake-phrase"
                type="text"
                value={settings.skydive.wakeWordPhrase}
                onChange={(e) => updateSkydive({ wakeWordPhrase: e.target.value })}
                placeholder="Hey Task Orchestrator"
                style={{
                  ...inputBase(t),
                  fontSize: '12px',
                }}
              />
            </div>

            <div>
              <label htmlFor="skydive-wake-chime" style={fieldLabelStyle}>
                Wake Chime
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <select
                  id="skydive-wake-chime"
                  value={settings.skydive.wakeChime}
                  onChange={(e) => updateSkydive({ wakeChime: e.target.value as WakeChimeKind })}
                  style={{ ...selectBase(t), flex: 1 }}
                >
                  {WAKE_CHIME_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const played = playSkydiveChime(settings.skydive.wakeChime);
                    if (!played && settings.skydive.wakeChime === 'none') {
                      onToast?.('Wake chime is set to silent (none)');
                    }
                  }}
                  style={{
                    ...buttonBase(t),
                    ...buttonVariant(t, 'secondary'),
                    ...buttonSize(t, 'sm'),
                    flexShrink: 0,
                    gap: '5px',
                  }}
                >
                  <Volume2 size={12} />
                  Preview
                </button>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <button
              type="button"
              onClick={() => useActionBus.getState().setStudioOpen(true)}
              style={{
                ...buttonBase(t),
                ...buttonVariant(t, 'primary'),
                ...buttonSize(t, 'sm'),
                gap: '6px',
              }}
            >
              <Mic size={12} />
              Open Wake-Word &amp; Skill Studio
            </button>
            <button
              type="button"
              onClick={() => useActionBus.getState().setDrawerOpen(true)}
              style={{
                ...buttonBase(t),
                ...buttonVariant(t, 'secondary'),
                ...buttonSize(t, 'sm'),
                gap: '6px',
              }}
            >
              <Activity size={12} />
              Open Action Timeline
            </button>
          </div>
        </div>

        {/* Local Brain & Optional Cloud Fallback */}
        <div
          style={{
            padding: '14px',
            borderRadius: '8px',
            background: t.colors.bg.tertiary,
            border: `1px solid ${t.colors.border.subtle}`,
            marginBottom: '16px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              marginBottom: '12px',
            }}
          >
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '7px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: t.colors.text.primary,
                }}
              >
                <Brain size={14} style={{ color: t.colors.accent.primary }} />
                Local Brain (Primary)
              </div>
              <div style={{ fontSize: '11px', color: t.colors.text.muted, marginTop: '2px' }}>
                Auto-selected local inference for Skydive planning and screen reasoning.
              </div>
            </div>
            <button
              type="button"
              disabled={loadingBrain}
              onClick={() => void loadBrainStatus(false)}
              style={{
                ...buttonBase(t),
                ...buttonSize(t, 'sm'),
                ...buttonVariant(t, 'secondary'),
                gap: '5px',
                fontSize: '11px',
                flexShrink: 0,
              }}
            >
              <RefreshCw size={12} className={loadingBrain ? 'animate-spin' : undefined} />
              {loadingBrain ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>

          {brainOffline && !brainStatus ? (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '6px',
                background: t.colors.bg.secondary,
                border: `1px solid ${t.colors.border.subtle}`,
                fontSize: '11.5px',
                color: t.colors.text.muted,
                marginBottom: '12px',
              }}
            >
              Sidecar offline
            </div>
          ) : (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                marginBottom: '12px',
              }}
            >
              {/* Ollama status row */}
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '6px',
                  background: t.colors.bg.secondary,
                  border: `1px solid ${t.colors.border.subtle}`,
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
                    gap: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary }}>
                      Ollama
                    </span>
                    <code
                      style={{
                        fontSize: '10.5px',
                        fontFamily: t.fontFamily.mono,
                        color: t.colors.text.secondary,
                      }}
                    >
                      127.0.0.1:11434
                    </code>
                  </div>
                  <span style={badgeBase(t, brainStatus?.ollama_running ? 'success' : 'default')}>
                    {brainStatus ? (brainStatus.ollama_running ? 'Running' : 'Stopped') : loadingBrain ? 'Checking…' : 'Stopped'}
                  </span>
                </div>

                {brainStatus?.ollama_running ? (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: '14px',
                      fontSize: '11px',
                      color: t.colors.text.secondary,
                    }}
                  >
                    <span>
                      Text model:{' '}
                      <code style={{ fontFamily: t.fontFamily.mono, color: t.colors.text.primary }}>
                        {brainStatus.selected_text_model || 'None detected'}
                      </code>
                    </span>
                    <span>
                      Vision model:{' '}
                      <code style={{ fontFamily: t.fontFamily.mono, color: t.colors.text.primary }}>
                        {brainStatus.selected_vision_model || 'None detected'}
                      </code>
                    </span>
                  </div>
                ) : brainStatus ? (
                  <div style={{ fontSize: '11px', color: t.colors.text.muted }}>
                    Run <code style={{ fontFamily: t.fontFamily.mono, color: t.colors.text.secondary }}>ollama serve</code> to enable local brain
                  </div>
                ) : null}
              </div>

              {/* LM Studio status row */}
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '6px',
                  background: t.colors.bg.secondary,
                  border: `1px solid ${t.colors.border.subtle}`,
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
                    gap: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary }}>
                      LM Studio
                    </span>
                    <code
                      style={{
                        fontSize: '10.5px',
                        fontFamily: t.fontFamily.mono,
                        color: t.colors.text.secondary,
                      }}
                    >
                      127.0.0.1:1234
                    </code>
                  </div>
                  <span style={badgeBase(t, brainStatus?.lmstudio_running ? 'success' : 'default')}>
                    {brainStatus ? (brainStatus.lmstudio_running ? 'Loaded' : 'Stopped') : loadingBrain ? 'Checking…' : 'Stopped'}
                  </span>
                </div>

                {brainStatus?.lmstudio_running && (
                  <div style={{ fontSize: '11px', color: t.colors.text.secondary }}>
                    Model:{' '}
                    <code style={{ fontFamily: t.fontFamily.mono, color: t.colors.text.primary }}>
                      {brainStatus.selected_lmstudio_model || 'None loaded'}
                    </code>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Skydive Brain Model Selector */}
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '6px',
              background: t.colors.bg.secondary,
              border: `1px solid ${t.colors.border.subtle}`,
              marginBottom: '12px',
            }}
          >
            <label htmlFor="skydive-brain-model" style={fieldLabelStyle}>
              Skydive Brain Model
            </label>
            {(() => {
              const ollamaModels =
                brainStatus?.ollama_models && brainStatus.ollama_models.length > 0
                  ? brainStatus.ollama_models
                  : runtimeRows.find((r) => r.runtime === 'ollama')?.models ?? [];
              const lmstudioModels =
                brainStatus?.lmstudio_models && brainStatus.lmstudio_models.length > 0
                  ? brainStatus.lmstudio_models
                  : runtimeRows.find((r) => r.runtime === 'lmstudio')?.models ?? [];
              const currentRuntime = settings.skydive.brainRuntime.trim();
              const currentModel = settings.skydive.brainModel.trim();
              const selectValue =
                currentRuntime === 'cloud'
                  ? settings.skydive.allowCloudFallback
                    ? 'cloud:'
                    : ''
                  : currentModel
                    ? `${currentRuntime || 'ollama'}:${currentModel}`
                    : '';
              const knownValues = new Set<string>([
                '',
                ...ollamaModels.map((m) => `ollama:${m}`),
                ...lmstudioModels.map((m) => `lmstudio:${m}`),
                ...(settings.skydive.allowCloudFallback ? ['cloud:'] : []),
              ]);
              const hasCustomSaved = Boolean(selectValue && !knownValues.has(selectValue));

              return (
                <select
                  id="skydive-brain-model"
                  value={selectValue}
                  onChange={(e) => handleSkydiveBrainModelChange(e.target.value)}
                  style={selectBase(t)}
                >
                  <option value="">Auto (Best Available)</option>
                  {hasCustomSaved && (
                    <option value={selectValue}>
                      {currentModel} ({runtimeDisplayLabel(currentRuntime || 'ollama')})
                    </option>
                  )}
                  {ollamaModels.length > 0 && (
                    <optgroup label="Ollama">
                      {ollamaModels.map((m) => (
                        <option key={`ollama:${m}`} value={`ollama:${m}`}>
                          {m}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {lmstudioModels.length > 0 && (
                    <optgroup label="LM Studio">
                      {lmstudioModels.map((m) => (
                        <option key={`lmstudio:${m}`} value={`lmstudio:${m}`}>
                          {m}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {settings.skydive.allowCloudFallback && (
                    <optgroup label="Cloud">
                      <option value="cloud:">Cloud Best</option>
                    </optgroup>
                  )}
                </select>
              );
            })()}
          </div>

          {/* Optional Cloud Fallback Toggle */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '10px 12px',
              borderRadius: '6px',
              background: t.colors.bg.secondary,
              border: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
              <Cloud size={14} style={{ color: t.colors.text.secondary, marginTop: '2px', flexShrink: 0 }} />
              <div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary }}>
                  Allow Cloud Fallback (Optional)
                </div>
                <div style={{ fontSize: '11px', color: t.colors.text.muted, marginTop: '2px', lineHeight: 1.4 }}>
                  Off by default — Skydive stays 100% local on Ollama / LM Studio. Turn on to allow Gemini / OpenAI / Anthropic when no local model is running.
                </div>
                {brainStatus && brainStatus.cloud_providers_configured.length > 0 && (
                  <div style={{ fontSize: '10.5px', color: t.colors.text.secondary, marginTop: '4px' }}>
                    Configured providers:{' '}
                    <code style={{ fontFamily: t.fontFamily.mono }}>
                      {brainStatus.cloud_providers_configured.join(', ')}
                    </code>
                  </div>
                )}
              </div>
            </div>
            <ToggleSwitch
              checked={Boolean(settings.skydive.allowCloudFallback)}
              onChange={handleAllowCloudFallbackChange}
              label="Allow Cloud Fallback (Optional)"
              theme={t}
            />
          </div>
        </div>

        {/* Live macOS TCC Permissions Checklist */}
        <div
          style={{
            padding: '14px',
            borderRadius: '8px',
            background: t.colors.bg.elevated,
            border: `1px solid ${t.colors.border.subtle}`,
            marginBottom: '16px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              marginBottom: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 600, color: t.colors.text.primary }}>
              <ShieldCheck size={14} style={{ color: t.colors.info.primary }} />
              macOS Permissions Checklist
              {!isTauriRuntime && (
                <span
                  style={{
                    ...badgeBase(t),
                    fontSize: '10px',
                    color: t.colors.text.muted,
                    background: t.colors.bg.tertiary,
                  }}
                >
                  Browser Mode
                </span>
              )}
            </div>
            {isTauriRuntime && (
              <button
                type="button"
                disabled={checkingPermissions}
                onClick={() => void checkTccPermissions(false)}
                style={{
                  ...buttonBase(t),
                  ...buttonVariant(t, 'ghost'),
                  ...buttonSize(t, 'sm'),
                  gap: '5px',
                  fontSize: '11px',
                }}
              >
                <RefreshCw size={12} className={checkingPermissions ? 'animate-spin' : undefined} />
                Refresh
              </button>
            )}
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: '8px',
              marginBottom: '8px',
            }}
          >
            {(
              [
                {
                  kind: 'screen_recording' as const,
                  name: 'Screen Recording',
                  desc: 'Required for screen-aware GUI capture',
                  granted: tccPermissions ? tccPermissions.screen_recording : null,
                },
                {
                  kind: 'accessibility' as const,
                  name: 'Accessibility',
                  desc: 'Required for mouse/keyboard automation',
                  granted: tccPermissions ? tccPermissions.accessibility : null,
                },
                {
                  kind: 'microphone' as const,
                  name: 'Microphone',
                  desc: 'Required for wake-word & push-to-talk voice input',
                  state: tccPermissions ? tccPermissions.microphone : null,
                },
              ]
            ).map((perm) => {
              const rawState = 'state' in perm ? perm.state : perm.granted;
              const isGranted = rawState === true || rawState === 'granted';
              const isUnknown = rawState === 'unknown';
              const isMissing = rawState === false || rawState === 'denied' || rawState === 'not_determined';
              const showBadge = isTauriRuntime && rawState !== null;
              const badgeColor = isGranted
                ? t.colors.success.primary
                : isUnknown
                  ? t.colors.text.muted
                  : t.colors.warning.primary;
              const badgeLabel = isGranted ? 'Granted' : isUnknown ? 'Unknown' : 'Missing';
              return (
                <div
                  key={perm.kind}
                  style={{
                    padding: '10px',
                    borderRadius: '6px',
                    background: t.colors.bg.secondary,
                    border: `1px solid ${t.colors.border.subtle}`,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '8px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                      <span style={{ fontSize: '11.5px', fontWeight: 600, color: t.colors.text.primary }}>
                        {perm.name}
                      </span>
                      {showBadge && (
                        <span
                          style={{
                            ...badgeBase(t),
                            fontSize: '9.5px',
                            padding: '1px 6px',
                            color: badgeColor,
                            background: `${badgeColor}18`,
                            border: `1px solid ${badgeColor}44`,
                          }}
                        >
                          {badgeLabel}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '10.5px', color: t.colors.text.muted, marginTop: '3px' }}>
                      {perm.desc}
                    </div>
                  </div>
                  {isTauriRuntime && (isMissing || isUnknown) && (
                    <button
                      type="button"
                      disabled={requestingPerm === perm.kind}
                      onClick={() => void handleRequestPermission(perm.kind, perm.name)}
                      style={{
                        ...buttonBase(t),
                        ...buttonVariant(t, 'secondary'),
                        ...buttonSize(t, 'sm'),
                        width: '100%',
                        justifyContent: 'center',
                        fontSize: '11px',
                      }}
                    >
                      {requestingPerm === perm.kind
                        ? 'Opening Settings…'
                        : isUnknown
                          ? 'Open Settings'
                          : 'Request Access'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ fontSize: '11px', color: t.colors.text.muted, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Terminal size={12} />
            {isTauriRuntime
              ? 'Desktop GUI control requires macOS TCC permissions, while terminal orchestration works immediately inside TTO.'
              : 'Live TCC checks are available in the native TTO macOS desktop app. Terminal orchestration works immediately.'}
          </div>
        </div>

        {/* App Allowlist & Hard-Blocked Surfaces */}
        <div
          style={{
            padding: '14px',
            borderRadius: '8px',
            background: t.colors.bg.tertiary,
            border: `1px solid ${t.colors.border.subtle}`,
          }}
        >
          <div style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary, marginBottom: '4px' }}>
            Desktop GUI App Allowlist
          </div>
          <div style={{ fontSize: '11px', color: t.colors.text.muted, marginBottom: '10px' }}>
            Only apps listed below may receive Tier-3 GUI actions in Drive mode.
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
            {settings.skydive.appAllowlist.length === 0 ? (
              <span style={{ fontSize: '11px', color: t.colors.text.muted, fontStyle: 'italic' }}>
                No apps allowlisted (GUI automation restricted).
              </span>
            ) : (
              settings.skydive.appAllowlist.map((app) => (
                <span
                  key={app}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '3px 8px',
                    borderRadius: '9999px',
                    fontSize: '11px',
                    fontWeight: 500,
                    color: t.colors.text.primary,
                    background: t.colors.bg.elevated,
                    border: `1px solid ${t.colors.border.subtle}`,
                  }}
                >
                  {app}
                  <button
                    type="button"
                    aria-label={`Remove ${app} from allowlist`}
                    onClick={() => handleRemoveAllowlistApp(app)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: 0,
                      border: 'none',
                      background: 'transparent',
                      color: t.colors.text.muted,
                      cursor: 'pointer',
                    }}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))
            )}
          </div>

          <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
            <input
              type="text"
              value={allowlistDraft}
              onChange={(e) => setAllowlistDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddAllowlistApp();
                }
              }}
              placeholder="Add macOS app name (e.g. Safari, Linear, Slack)…"
              aria-label="Add app to Skydive allowlist"
              style={{
                ...inputBase(t),
                flex: 1,
                fontSize: '12px',
              }}
            />
            <button
              type="button"
              onClick={handleAddAllowlistApp}
              disabled={!allowlistDraft.trim()}
              style={{
                ...buttonBase(t),
                ...buttonVariant(t, 'secondary'),
                ...buttonSize(t, 'sm'),
                gap: '5px',
                flexShrink: 0,
              }}
            >
              <Plus size={12} />
              Add App
            </button>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '7px',
              padding: '8px 10px',
              borderRadius: '6px',
              background: `${t.colors.danger.primary}10`,
              border: `1px solid ${t.colors.danger.primary}30`,
              fontSize: '11px',
              color: t.colors.text.secondary,
              lineHeight: 1.4,
            }}
          >
            <Lock size={13} style={{ color: t.colors.danger.primary, flexShrink: 0, marginTop: '1px' }} />
            <span>
              <strong style={{ color: t.colors.text.primary }}>Hard-Blocked Surfaces:</strong>{' '}
              Skydive permanently refuses to read or automate{' '}
              <code style={{ fontFamily: t.fontFamily.mono, fontSize: '10.5px' }}>
                {HARD_BLOCKED_SURFACES.join(', ')}
              </code>{' '}
              regardless of allowlist configuration.
            </span>
          </div>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          CARD 4: SAFETY & EXECUTION DEFAULTS
      ══════════════════════════════════════════════════════════════════ */}
      <div style={cardStyle}>
        <div style={{ marginBottom: '16px' }}>
          <h3 style={sectionTitleStyle}>
            <Sliders size={16} style={{ color: t.colors.accent.primary }} />
            Safety &amp; Execution Defaults
          </h3>
          <p style={sectionDescStyle}>
            Guardrails governing how generated shell commands and agent prompts are dispatched across your terminal panes.
          </p>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '14px',
            marginBottom: '14px',
          }}
        >
          {/* Default Execution Mode */}
          <div>
            <label htmlFor="ai-exec-mode" style={fieldLabelStyle}>
              Default Execution Mode
            </label>
            <select
              id="ai-exec-mode"
              value={settings.executionMode}
              onChange={(e) => updateSettings({ executionMode: e.target.value as ExecutionMode })}
              style={selectBase(t)}
            >
              <option value="ask">Ask before dispatch</option>
              <option value="auto">Auto-dispatch</option>
              <option value="dry-run">Dry run</option>
            </select>
          </div>

          {/* Max Parallel Panes */}
          <div>
            <label htmlFor="ai-max-parallel" style={fieldLabelStyle}>
              Max Parallel Panes: <strong style={{ color: t.colors.text.primary }}>{settings.maxParallel}</strong>
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', height: '32px' }}>
              <input
                id="ai-max-parallel"
                type="range"
                min={1}
                max={16}
                step={1}
                value={settings.maxParallel}
                onChange={(e) => updateSettings({ maxParallel: Number(e.target.value) })}
                style={{ flex: 1, accentColor: t.colors.accent.primary, cursor: 'pointer' }}
              />
              <input
                type="number"
                aria-label="Max parallel panes number"
                min={1}
                max={16}
                value={settings.maxParallel}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) updateSettings({ maxParallel: val });
                }}
                style={{
                  ...inputBase(t),
                  width: '60px',
                  textAlign: 'center',
                  fontFamily: t.fontFamily.mono,
                }}
              />
            </div>
          </div>
        </div>

        {/* Confirm Destructive Commands */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            padding: '12px 14px',
            borderRadius: '8px',
            background: t.colors.bg.tertiary,
            border: `1px solid ${t.colors.border.subtle}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
            <ShieldAlert size={16} style={{ color: t.colors.warning.primary, marginTop: '2px', flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary }}>
                Confirm destructive commands
              </div>
              <div style={{ fontSize: '11px', color: t.colors.text.muted, marginTop: '2px' }}>
                Always require confirmation for <code style={{ fontFamily: t.fontFamily.mono }}>rm -rf</code>,{' '}
                <code style={{ fontFamily: t.fontFamily.mono }}>git push --force</code>,{' '}
                <code style={{ fontFamily: t.fontFamily.mono }}>DROP TABLE</code>,{' '}
                <code style={{ fontFamily: t.fontFamily.mono }}>sudo</code>, and similar risky operations.
              </div>
            </div>
          </div>
          <ToggleSwitch
            checked={settings.confirmDestructive}
            onChange={(confirmDestructive) => updateSettings({ confirmDestructive })}
            label="Confirm destructive commands"
            theme={t}
          />
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          CARD 5: RUN HISTORY & MEMORY
      ══════════════════════════════════════════════════════════════════ */}
      <div style={cardStyle}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            marginBottom: '14px',
          }}
        >
          <div>
            <h3 style={sectionTitleStyle}>
              <Database size={16} style={{ color: t.colors.accent.primary }} />
              Run History &amp; Memory
            </h3>
            <p style={sectionDescStyle}>
              Local SQLite persistence for orchestration plans, subtask outcomes, and model preferences.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadPlanHistory(false)}
            disabled={loadingPlans}
            style={{
              ...buttonBase(t),
              ...buttonSize(t, 'sm'),
              ...buttonVariant(t, 'secondary'),
              gap: '6px',
              fontSize: '11px',
            }}
          >
            <RefreshCw size={12} className={loadingPlans ? 'animate-spin' : ''} />
            {loadingPlans ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '10px',
          }}
        >
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              background: t.colors.bg.elevated,
              border: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <div style={{ fontSize: '11px', color: t.colors.text.muted }}>Saved Orchestration Plans</div>
            <div style={{ fontSize: '18px', fontWeight: 700, color: t.colors.text.primary, marginTop: '4px' }}>
              {planCount !== null ? planCount : loadingPlans ? '…' : '—'}
            </div>
            {plansError && (
              <div style={{ fontSize: '10.5px', color: t.colors.warning.primary, marginTop: '2px' }}>
                {plansError}
              </div>
            )}
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              background: t.colors.bg.elevated,
              border: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <div style={{ fontSize: '11px', color: t.colors.text.muted }}>SQLite Memory Store</div>
            <code
              style={{
                display: 'block',
                marginTop: '6px',
                fontSize: '12px',
                fontFamily: t.fontFamily.mono,
                color: t.colors.text.primary,
                wordBreak: 'break-all',
              }}
            >
              ~/.DPO/qwen_memory.sqlite
            </code>
          </div>
        </div>
      </div>
    </div>
  );
}
