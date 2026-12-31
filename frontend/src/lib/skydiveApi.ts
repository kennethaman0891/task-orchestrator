/**
 * Skydive / Freefall Sidecar API Client.
 * Connects to sidecar endpoints (/api/skydive/*) using the same loopback origin
 * and X-Task-Orchestrator-Token session auth pattern as qwenApi.ts.
 */

import { isTauri } from './api';
import { apiBaseAsync, wsBase } from '@/api/base';
import { getSessionToken, sessionAuthReady, withSessionToken } from './sessionAuth';
import type { SkydiveOperatingMode, WakeWordEngine } from './aiSettings';
import type { TtoActionType } from './actionBus';
import type { RiskLevel } from './safetyClassifier';

export type SkydiveFailKind = 'network' | 'timeout' | 'unauthorized' | 'http' | 'parse';

export class SkydiveRequestError extends Error {
  readonly kind: SkydiveFailKind;
  readonly status?: number;

  constructor(kind: SkydiveFailKind, message: string, status?: number) {
    super(message);
    this.name = 'SkydiveRequestError';
    this.kind = kind;
    this.status = status;
  }
}

export interface SkydivePermissions {
  microphone: 'granted' | 'denied' | 'unknown';
  accessibility: 'granted' | 'denied' | 'unknown';
  screen_recording: 'granted' | 'denied' | 'unknown';
}

export interface SkydiveStatusResponse {
  ok: boolean;
  running: boolean;
  operating_mode: SkydiveOperatingMode;
  wake_word_active: boolean;
  wake_word_engine: WakeWordEngine;
  wake_word_phrase: string;
  speaker_enrolled: boolean;
  permissions: SkydivePermissions;
  capabilities: {
    sherpa_onnx: boolean;
    openwakeword: boolean;
    ax_tree: boolean;
    screen_capture: boolean;
  };
}

export interface SkydivePlannedAction {
  action: TtoActionType;
  params: Record<string, unknown>;
  tier: 1 | 2 | 3;
  summary: string;
  risk?: RiskLevel;
  confidence?: number;
}

export interface SkydivePlanRequest {
  transcript: string;
  workspace_id?: string;
  workspace_name?: string;
  active_view?: string;
  panes?: Array<{ id: string; label: string; cli?: string; cwd?: string }>;
  operating_mode?: SkydiveOperatingMode;
  model?: string;
  runtime?: string;
}

export interface SkydivePlanResponse {
  ok: boolean;
  plan_id: string;
  transcript: string;
  actions: SkydivePlannedAction[];
  reply?: string;
  model?: string;
  latency_ms?: number;
}

export interface SkydiveGuiActionRequest {
  app_name: string;
  target_label: string;
  action_type: 'click' | 'doubleClick' | 'type' | 'hotkey' | 'scroll' | 'focus';
  text?: string;
  x?: number;
  y?: number;
  dry_run?: boolean;
}

export interface SkydiveGuiActionResponse {
  ok: boolean;
  executed: boolean;
  dry_run?: boolean;
  message?: string;
  error?: string;
}

export interface SkydiveAxNode {
  role: string;
  title?: string;
  label?: string;
  frame?: { x: number; y: number; width: number; height: number };
  children?: SkydiveAxNode[];
}

export interface SkydiveAxTreeResponse {
  ok: boolean;
  app_name: string;
  window_title: string;
  nodes: SkydiveAxNode[];
}

export interface SkydiveVisionCaptureResponse {
  ok: boolean;
  width: number;
  height: number;
  timestamp: number;
  image_base64?: string;
  analysis?: string;
}

export interface SkydiveWakeConfigRequest {
  enabled: boolean;
  phrase: string;
  engine: WakeWordEngine;
  sensitivity: number;
  speaker_lock: boolean;
}

export interface SkydiveEnrollSpeakerRequest {
  audio_base64: string;
  sample_rate?: number;
  phrase?: string;
}

export interface SkydiveEnrollSpeakerResponse {
  ok: boolean;
  enrolled: boolean;
  samples_count?: number;
  message?: string;
}

const DEFAULT_TIMEOUT_MS = 15000;
const SESSION_HEADER = 'X-Task-Orchestrator-Token';

async function skydiveOrigin(): Promise<string> {
  await sessionAuthReady();
  if (!isTauri()) return '';
  return apiBaseAsync();
}

function beginRequest(
  timeoutMs: number,
  parent?: AbortSignal,
): { signal: AbortSignal; finish: () => void; timedOut: () => boolean } {
  const controller = new AbortController();
  let didTimeout = false;
  const timer = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);
  const onParent = () => controller.abort();
  parent?.addEventListener('abort', onParent);
  return {
    signal: controller.signal,
    finish: () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onParent);
    },
    timedOut: () => didTimeout,
  };
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === 'string') return body.detail;
    if (typeof body?.error === 'string') return body.error;
  } catch {
    /* response body was not JSON */
  }
  return `HTTP ${res.status}`;
}

async function skydiveFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const origin = await skydiveOrigin();
  const attempt = beginRequest(timeoutMs, init.signal ?? undefined);
  const headers = new Headers(init.headers);
  const token = getSessionToken();
  if (token && !headers.has(SESSION_HEADER)) {
    headers.set(SESSION_HEADER, token);
  }
  try {
    return await fetch(`${origin}${path}`, {
      ...init,
      headers,
      signal: attempt.signal,
    });
  } catch (err) {
    if (attempt.timedOut()) {
      throw new SkydiveRequestError('timeout', 'The Skydive sidecar did not answer in time');
    }
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    if (aborted) {
      throw new SkydiveRequestError('timeout', 'The Skydive request was cancelled');
    }
    throw new SkydiveRequestError('network', err instanceof Error ? err.message : 'Network error');
  } finally {
    attempt.finish();
  }
}

async function skydiveJson<T>(res: Response): Promise<T> {
  if (res.status === 401) {
    throw new SkydiveRequestError('unauthorized', 'Invalid session token', 401);
  }
  if (!res.ok) {
    throw new SkydiveRequestError('http', await errorMessage(res), res.status);
  }
  try {
    return (await res.json()) as T;
  } catch {
    throw new SkydiveRequestError('parse', 'The Skydive sidecar response was not JSON');
  }
}

/** Fetch Skydive runtime status, wake-word state, permissions, and capabilities. */
export async function fetchSkydiveStatus(signal?: AbortSignal): Promise<SkydiveStatusResponse> {
  const res = await skydiveFetch('/api/skydive/status', { signal });
  return skydiveJson(res);
}

/** Fetch current macOS permission states for Skydive. */
export async function fetchSkydivePermissions(signal?: AbortSignal): Promise<{ ok: boolean; permissions: SkydivePermissions }> {
  const res = await skydiveFetch('/api/skydive/permissions', { signal });
  return skydiveJson(res);
}

/** Push updated Skydive configuration to the sidecar. */
export async function updateSkydiveConfig(
  config: Partial<SkydiveWakeConfigRequest> & {
    operating_mode?: SkydiveOperatingMode;
    dry_run?: boolean;
    allow_cloud_fallback?: boolean;
    brain_model?: string;
    brain_runtime?: string;
    app_allowlist?: string[];
  },
): Promise<{ ok: boolean }> {
  const res = await skydiveFetch('/api/skydive/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return skydiveJson(res);
}

/** Plan structured TTO actions from a voice or text transcript. */
export async function planSkydiveIntent(
  req: SkydivePlanRequest,
  signal?: AbortSignal,
): Promise<SkydivePlanResponse> {
  const res = await skydiveFetch(
    '/api/skydive/plan',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
      signal,
    },
    60000,
  );
  return skydiveJson(res);
}

/** Execute (or dry-run) a Tier-3 desktop GUI action via the sidecar. */
export async function executeGuiAction(
  req: SkydiveGuiActionRequest,
): Promise<SkydiveGuiActionResponse> {
  const res = await skydiveFetch(
    '/api/skydive/gui/action',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    },
    20000,
  );
  return skydiveJson(res);
}

/** Inspect the accessibility tree of the frontmost or specified application. */
export async function inspectAccessibilityTree(
  appName?: string,
  signal?: AbortSignal,
): Promise<SkydiveAxTreeResponse> {
  const query = appName ? `?app_name=${encodeURIComponent(appName)}` : '';
  const res = await skydiveFetch(`/api/skydive/gui/ax-tree${query}`, { signal });
  return skydiveJson(res);
}

/** Capture a screen frame and optionally run vision model analysis. */
export async function captureScreenFrame(
  params: { prompt?: string; vision_model?: string; include_image?: boolean } = {},
  signal?: AbortSignal,
): Promise<SkydiveVisionCaptureResponse> {
  const res = await skydiveFetch(
    '/api/skydive/vision/capture',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal,
    },
    45000,
  );
  return skydiveJson(res);
}

/** Start the sidecar wake-word listener. */
export async function startWakeWord(req: SkydiveWakeConfigRequest): Promise<{ ok: boolean; active: boolean }> {
  const res = await skydiveFetch('/api/skydive/wake/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  return skydiveJson(res);
}

/** Stop the sidecar wake-word listener. */
export async function stopWakeWord(): Promise<{ ok: boolean; active: boolean }> {
  const res = await skydiveFetch('/api/skydive/wake/stop', { method: 'POST' });
  return skydiveJson(res);
}

/** Enroll a voice sample for speaker-locked wake-word detection. */
export async function enrollSpeakerVoice(
  req: SkydiveEnrollSpeakerRequest,
): Promise<SkydiveEnrollSpeakerResponse> {
  const res = await skydiveFetch('/api/skydive/wake/enroll', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  return skydiveJson(res);
}

/** Clear enrolled speaker voice profile. */
export async function resetSpeakerVoice(): Promise<{ ok: boolean }> {
  const res = await skydiveFetch('/api/skydive/wake/enroll', { method: 'DELETE' });
  return skydiveJson(res);
}

/** Global kill switch: abort all in-flight Skydive sidecar operations. */
export async function stopAllSkydive(reason = 'kill_switch'): Promise<{ ok: boolean; stopped: number }> {
  const res = await skydiveFetch('/api/skydive/stop-all', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  return skydiveJson(res);
}

/** Authenticated WebSocket URL for live Skydive wake-word & action events. */
export function skydiveEventsWsUrl(): string {
  return withSessionToken(`${wsBase()}/ws/skydive`);
}
