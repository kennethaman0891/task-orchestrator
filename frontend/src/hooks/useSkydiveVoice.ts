'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ALL_ACTION_TYPES,
  useActionBus,
  type ActionSource,
  type ObservedWorkspaceContext,
  type TtoActionType,
} from '@/lib/actionBus';
import {
  loadAiSettings,
  subscribeAiSettings,
  type AiOrchestratorSettings,
} from '@/lib/aiSettings';
import { isTauri } from '@/lib/api';
import { apiBaseAsync } from '@/api/base';
import { getSessionToken, sessionAuthReady } from '@/lib/sessionAuth';
import { invoke } from '@/lib/tauri';
import { playSkydiveChime } from '@/lib/wakeChime';

// ── Minimal Web Speech API typings (not always present in lib.dom.d.ts) ──────

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

// ── Sidecar planner & audit helpers (matches backend/routers/skydive.py) ─────

const SESSION_HEADER = 'X-Task-Orchestrator-Token';

interface BackendPlannedStep {
  action: string;
  args?: Record<string, unknown>;
  params?: Record<string, unknown>;
  label?: string;
  summary?: string;
  tier?: 1 | 2 | 3;
}

interface BackendPlanResponse {
  ok: boolean;
  transcript?: string;
  cleaned_transcript?: string;
  source?: string;
  model?: string;
  thought?: string;
  reply?: string;
  steps?: BackendPlannedStep[];
  actions?: BackendPlannedStep[];
  summary?: string;
}

interface ScreenCaptureResult {
  ok?: boolean;
  active_app?: string;
  thumbnail_b64?: string;
  mime_type?: string;
  error?: string;
}

function isScreenInspectionQuery(transcript: string): boolean {
  return /(?:can\s+you\s+|do\s+you\s+)?(?:see|look\s+at|check|describe|read)\s+(?:my\s+|the\s+|this\s+)?screen|what(?:'s|s|\s+is|\s+are\s+you)\s+(?:on\s+(?:my\s+|the\s+|this\s+)?screen|seeing|looking\s+at)/i.test(
    transcript,
  );
}

function shouldCaptureScreen(transcript: string): boolean {
  if (isScreenInspectionQuery(transcript)) return true;
  return /\b(?:(?:on|in)\s+(?:my\s+|the\s+|this\s+)?screen|(?:this|my|the)\s+screen|(?:which|that|what)\s+you(?:'re|\s+are)\s+(?:seeing|looking\s+at|viewing)|looking\s+at|(?:the\s+)?(?:above|previous|shown|visible)\s+(?:prompt|message|text|command|code|error|output)|(?:in|into)\s+(?:that|this|the)\s+(?:text\s*box|input\s*box|prompt\s*box|box))\b/i.test(
    transcript,
  );
}

async function captureScreenContextBestEffort(
  timeoutMs = 3500,
): Promise<{ active_app?: string; screen_thumbnail_b64?: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const cap = await Promise.race([
      invoke<ScreenCaptureResult>('skydive_capture_screen'),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    if (!cap || typeof cap !== 'object') return {};
    const out: { active_app?: string; screen_thumbnail_b64?: string } = {};
    if (typeof cap.active_app === 'string' && cap.active_app.trim()) {
      out.active_app = cap.active_app.trim();
    }
    if (typeof cap.thumbnail_b64 === 'string' && cap.thumbnail_b64.trim()) {
      out.screen_thumbnail_b64 = cap.thumbnail_b64.trim();
    }
    return out;
  } catch {
    return {};
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function skydiveSidecarOrigin(): Promise<string> {
  await sessionAuthReady();
  if (!isTauri()) return '';
  return apiBaseAsync();
}

async function postSidecarJson<T>(
  path: string,
  body: Record<string, unknown>,
  timeoutMs = 15000,
): Promise<T> {
  const origin = await skydiveSidecarOrigin();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = new Headers({ 'Content-Type': 'application/json' });
  const token = getSessionToken();
  if (token) headers.set(SESSION_HEADER, token);
  try {
    const res = await fetch(`${origin}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function planSkydiveVoice(
  transcript: string,
  context: Record<string, unknown> = {},
  allowCloud = false,
  model?: string,
  runtime?: string,
): Promise<BackendPlanResponse> {
  const payload: Record<string, unknown> = {
    transcript,
    context,
    allow_ollama: true,
    allow_cloud: allowCloud,
  };
  const trimmedModel = model?.trim();
  const trimmedRuntime = runtime?.trim();
  if (trimmedModel) {
    payload.preferred_model = trimmedModel;
  }
  if (trimmedRuntime) {
    payload.preferred_runtime = trimmedRuntime;
  }
  return postSidecarJson<BackendPlanResponse>(
    '/api/skydive/plan',
    payload,
    45000,
  );
}

async function transcribeAudioBlob(
  blob: Blob,
  wakePhrase?: string,
  externalSignal?: AbortSignal,
): Promise<string> {
  const origin = await skydiveSidecarOrigin();
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), 60000);
  const headers = new Headers({
    'Content-Type': blob.type || 'audio/mp4',
  });
  const token = getSessionToken();
  if (token) headers.set(SESSION_HEADER, token);
  const baseTerms =
    'Claude, Codex, Gemini, OpenCode, Qwen, terminal, workspace, focus, type, edit, delete, clear prompt, press enter, observe';
  const trimmedWake = (wakePhrase ?? '').trim();
  const whisperPrompt = trimmedWake ? `${trimmedWake}. ${baseTerms}` : baseTerms;
  const qs = new URLSearchParams({
    language: 'en',
    prompt: whisperPrompt,
  });
  try {
    const res = await fetch(`${origin}/api/voice/transcribe?${qs.toString()}`, {
      method: 'POST',
      headers,
      body: blob,
      signal: controller.signal,
    });
    let data: { ok?: boolean; text?: string; error?: string; detail?: string } | null = null;
    try {
      data = (await res.json()) as {
        ok?: boolean;
        text?: string;
        error?: string;
        detail?: string;
      };
    } catch {
      data = null;
    }
    if (!res.ok) {
      const detail = data?.error || data?.detail || `HTTP ${res.status}`;
      throw new Error(`Transcription failed (${detail})`);
    }
    if (data && data.ok === false) {
      throw new Error(data.error || 'Transcription failed');
    }
    return (data?.text ?? '').trim();
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) =>
    MediaRecorder.isTypeSupported(m),
  );
}

function describeMicError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission denied';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone detected';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Microphone is busy or unavailable';
  }
  return 'Microphone not accessible';
}

function computeSpeechBandEnergy(analyser: AnalyserNode, bins: Uint8Array<ArrayBuffer>): number {
  analyser.getByteFrequencyData(bins);
  // Focus on human speech frequency bins (~100Hz - 4kHz for fftSize=512)
  const speechBins = Math.min(bins.length, 64);
  let sum = 0;
  for (let i = 2; i < speechBins; i += 1) {
    sum += bins[i];
  }
  return sum / Math.max(1, speechBins - 2);
}

function computeVadThreshold(noiseFloor: number, sensitivity: number): number {
  const s = Number.isFinite(sensitivity) ? Math.min(0.95, Math.max(0.4, sensitivity)) : 0.72;
  let margin: number;
  let minFloor: number;
  let maxCap: number;
  if (s >= 0.72) {
    const t = (s - 0.72) / (0.95 - 0.72);
    margin = 10 - t * 3;
    minFloor = 16 - t * 2;
    maxCap = 36 - t * 6;
  } else {
    const t = (0.72 - s) / (0.72 - 0.4);
    margin = 10 + t * 6;
    minFloor = 16 + t * 5;
    maxCap = 36 + t * 12;
  }
  return Math.max(minFloor, Math.min(maxCap, noiseFloor + margin));
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

function matchWakePhrase(
  transcript: string,
  configuredPhrase: string,
): { matched: boolean; afterWake: string; matchedPhrase: string } {
  const cleaned = transcript.trim();
  if (!cleaned) return { matched: false, afterWake: '', matchedPhrase: '' };

  const rawCandidates = [
    configuredPhrase.trim(),
    'hey task orchestrator',
    'ok task orchestrator',
    'okay task orchestrator',
    'task orchestrator',
    'hey taskorchestrator',
    'ok taskorchestrator',
    'okay taskorchestrator',
    'taskorchestrator',
    'hey skydive',
    'ok skydive',
    'skydive',
  ];
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const c of rawCandidates) {
    const lower = c.toLowerCase();
    if (!lower || seen.has(lower)) continue;
    seen.add(lower);
    candidates.push(c);
  }

  for (const phrase of candidates) {
    const tokens = phrase
      .trim()
      .split(/[\s,.:;!?-]+/)
      .filter(Boolean)
      .map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (tokens.length === 0) continue;
    const flexiblePhrase = tokens.join('[\\s,.:;!?-]+');
    const re = new RegExp(`(?:^|\\b)${flexiblePhrase}(?:\\b|$|[.,!?;:-]+)`, 'i');
    const m = re.exec(cleaned);
    if (!m) continue;
    const afterWake = cleaned
      .slice(m.index + m[0].length)
      .replace(/^[\s,:;.!?-]+/, '')
      .trim();
    return { matched: true, afterWake, matchedPhrase: phrase };
  }

  // Fuzzy fallback for minor Whisper spelling/spacing variants
  const words: Array<{ norm: string; start: number; end: number }> = [];
  const wordRe = /[a-zA-Z0-9']+/g;
  let wm: RegExpExecArray | null;
  while ((wm = wordRe.exec(cleaned)) !== null) {
    words.push({
      norm: wm[0].toLowerCase().replace(/'/g, ''),
      start: wm.index,
      end: wm.index + wm[0].length,
    });
  }

  const sliceAfter = (endIdx: number) =>
    cleaned
      .slice(endIdx)
      .replace(/^[\s,:;.!?-]+/, '')
      .trim();

  // 1. Concatenated token (e.g. "taskorchestrator", "taskorchestrater")
  for (const w of words) {
    if (w.norm.length >= 12 && levenshteinDistance(w.norm, 'taskorchestrator') <= 2) {
      return { matched: true, afterWake: sliceAfter(w.end), matchedPhrase: 'task orchestrator' };
    }
  }

  // 2. "task" + /^orchestr\w*$/ (or split "orchestra tor")
  for (let i = 0; i < words.length - 1; i += 1) {
    const first = words[i].norm;
    const second = words[i + 1].norm;
    const isTask = first === 'task' || first === 'tasks';
    if (!isTask) continue;
    if (/^orchestr\w*$/.test(second) || levenshteinDistance(second, 'orchestrator') <= 2) {
      return {
        matched: true,
        afterWake: sliceAfter(words[i + 1].end),
        matchedPhrase: 'task orchestrator',
      };
    }
    if (i + 2 < words.length) {
      const joined = second + words[i + 2].norm;
      if (joined.length >= 9 && levenshteinDistance(joined, 'orchestrator') <= 2) {
        return {
          matched: true,
          afterWake: sliceAfter(words[i + 2].end),
          matchedPhrase: 'task orchestrator',
        };
      }
    }
  }

  // 3. Multi-word fuzzy match against configured phrase & primary wake phrases (total dist <= 2)
  const fuzzyTargets = [
    configuredPhrase.trim(),
    'hey task orchestrator',
    'ok task orchestrator',
    'okay task orchestrator',
    'task orchestrator',
  ]
    .filter(Boolean)
    .map((p) => ({
      phrase: p,
      tokens: p
        .toLowerCase()
        .split(/[\s,.:;!?-]+/)
        .map((t) => t.replace(/[^a-z0-9]/g, ''))
        .filter(Boolean),
    }))
    .filter((t) => t.tokens.length >= 2);

  for (const target of fuzzyTargets) {
    const len = target.tokens.length;
    if (words.length < len) continue;
    for (let i = 0; i <= words.length - len; i += 1) {
      let totalDist = 0;
      let ok = true;
      for (let k = 0; k < len; k += 1) {
        const tw = target.tokens[k];
        const ww = words[i + k].norm;
        const dist = levenshteinDistance(ww, tw);
        const maxWordDist = tw.length <= 2 ? 0 : tw.length <= 4 ? 1 : 2;
        if (dist > maxWordDist) {
          ok = false;
          break;
        }
        totalDist += dist;
        if (totalDist > 2) {
          ok = false;
          break;
        }
      }
      if (ok) {
        return {
          matched: true,
          afterWake: sliceAfter(words[i + len - 1].end),
          matchedPhrase: target.phrase,
        };
      }
    }
  }

  return { matched: false, afterWake: '', matchedPhrase: '' };
}

function logSkydiveAudit(payload: {
  type: string;
  transcript?: string;
  source?: string;
  status?: string;
  details?: Record<string, unknown>;
}): void {
  void postSidecarJson('/api/skydive/audit', payload, 5000).catch(() => {
    // Fire-and-forget audit logging; never disrupt UX when sidecar is offline.
  });
}

// ── Action normalization & offline local fallback planner ────────────────────

const VALID_ACTIONS = new Set<TtoActionType>(ALL_ACTION_TYPES);

function normalizeStepParams(
  action: TtoActionType,
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const params: Record<string, unknown> = { ...raw };
  // Common snake_case → camelCase aliases across Layer 1 & Layer 2 actions
  if (params.newName === undefined && typeof params.new_name === 'string') {
    params.newName = params.new_name;
  }
  if (params.oldPath === undefined && typeof params.old_path === 'string') {
    params.oldPath = params.old_path;
  }
  if (params.newPath === undefined && typeof params.new_path === 'string') {
    params.newPath = params.new_path;
  }
  if (params.fromIndex === undefined && typeof params.from_index === 'number') {
    params.fromIndex = params.from_index;
  }
  if (params.toIndex === undefined && typeof params.to_index === 'number') {
    params.toIndex = params.to_index;
  }
  if (params.workspaceId === undefined && typeof params.workspace_id === 'string') {
    params.workspaceId = params.workspace_id;
  }
  if (params.workspaceName === undefined && typeof params.workspace_name === 'string') {
    params.workspaceName = params.workspace_name;
  }
  if (action === 'workspace.switch') {
    if (!params.workspaceName && !params.workspaceId && typeof params.name === 'string') {
      params.workspaceName = params.name;
    }
  } else if (action === 'pane.add') {
    if (!params.label && typeof params.name === 'string') {
      params.label = params.name;
    }
  } else if (
    action === 'pane.observe' ||
    action === 'pane.editInput' ||
    action === 'pane.focus' ||
    action === 'pane.sendCommand' ||
    action === 'pane.close' ||
    action === 'pane.zoom' ||
    action === 'pane.rename' ||
    action === 'pane.clear' ||
    action === 'pane.restart' ||
    action === 'ide.dropFileToTerminal'
  ) {
    if (!params.paneId && typeof params.pane_id === 'string') {
      params.paneId = params.pane_id;
    }
  } else if (action === 'desk.create') {
    if (!params.name && typeof params.branch === 'string') {
      params.name = params.branch;
    }
  } else if (action === 'desk.openTerminal') {
    if (!params.deskName && !params.deskId && typeof params.branch === 'string') {
      params.deskName = params.branch;
    }
    if (!params.deskName && !params.deskId && typeof params.name === 'string') {
      params.deskName = params.name;
    }
  } else if (action === 'gui.action') {
    if (!params.appName && typeof params.app_name === 'string') params.appName = params.app_name;
    if (!params.targetLabel && typeof params.target_label === 'string') params.targetLabel = params.target_label;
    if (!params.actionType && typeof params.action_type === 'string') params.actionType = params.action_type;
  }
  return params;
}

function stripWakePrefix(text: string, wakePhrase: string): string {
  let cleaned = text.trim();
  const candidates = [
    wakePhrase.trim(),
    'hey task orchestrator',
    'ok task orchestrator',
    'okay task orchestrator',
    'hey taskorchestrator',
    'ok taskorchestrator',
    'okay taskorchestrator',
    'hey skydive',
    'ok skydive',
    'hey freefall',
    'task orchestrator',
    'taskorchestrator',
    'skydive',
  ].filter(Boolean);

  for (const phrase of candidates) {
    const tokens = phrase
      .split(/[\s,.:;!?-]+/)
      .filter(Boolean)
      .map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (tokens.length === 0) continue;
    const flexiblePhrase = tokens.join('[\\s,.:;!?-]+');
    const re = new RegExp(`^${flexiblePhrase}[,\\s:;.!?-]*`, 'i');
    if (re.test(cleaned)) {
      cleaned = cleaned.replace(re, '').trim();
      break;
    }
  }
  return cleaned;
}

interface LocalFallbackResult {
  steps: BackendPlannedStep[];
  reply?: string;
}

type UnwrappedMetaInstruction =
  | { kind: 'none' }
  | { kind: 'referential_no_payload' }
  | { kind: 'send_prompt'; command: string; submit: boolean };

const BARE_REFERENTIAL_PROMPT_RE =
  /^(?:the\s+|that\s+|this\s+)?(?:above|previous|shown|visible|current|same|existing|typed)\s+(?:prompt|message|command|text|input)(?:\s+(?:in|into|on|to)\s+.+)?[.?!]*$/i;

function unwrapSpokenMetaInstruction(text: string): UnwrappedMetaInstruction {
  const trimmed = text.trim();
  if (!trimmed) return { kind: 'none' };

  const leadIn =
    '(?:(?:i\\s+(?:need|want|would\\s+like)\\s+you\\s+to|can\\s+you(?:\\s+please)?|could\\s+you(?:\\s+please)?|please)\\s+)?';
  const targetLoc =
    '(?:in|into|to|on)\\s+(?:the\\s+|this\\s+|that\\s+|my\\s+)?(?:screen(?:\\s+(?:which|that)\\s+you(?:\'re|\\s+are)\\s+(?:seeing|looking\\s+at|viewing))?|text\\s*box|input(?:\\s*box)?|prompt(?:\\s*box)?|box|terminal|pane|cli|window|chat|editor)';

  // 1. Pure screen/buffer-referential send with no literal prompt payload
  // e.g. "I need you to send the above prompt", "send the prompt in the screen which you are seeing"
  const pureRefRe = new RegExp(
    `^${leadIn}(?:send|submit|run|execute|enter|type|paste)\\s+(?:(?:the|that|this)\\s+(?:above|previous|shown|visible|current|same|existing|typed)\\s+(?:prompt|message|command|text|input)(?:\\s+${targetLoc})?|(?:a|the|this|that)\\s+(?:prompt|message|command|text|input)\\s+${targetLoc})[.?!]*$`,
    'i',
  );
  if (pureRefRe.test(trimmed)) {
    return { kind: 'referential_no_payload' };
  }

  // 2. Spoken meta-instruction wrapping an explicit prompt payload
  // e.g. "I need you to send a prompt in the screen which you are seeing is that ..."
  const wrappedWithNounRe = new RegExp(
    `^${leadIn}(send|submit|type|enter|write|put|paste)\\s+(?:(?:a|the|this|my)\\s+)?(?:prompt|message|command|text|instruction|query)(?:\\s+${targetLoc})?(?:\\s*(?:is\\s+that|which\\s+is|that\\s+says|saying|says|like|as|:|,)\\s+|\\s+)(.+)$`,
    'i',
  );
  const wrappedLocOnlyRe = new RegExp(
    `^${leadIn}(send|submit|type|enter|write|put|paste)\\s+${targetLoc}(?:\\s*(?:is\\s+that|which\\s+is|that\\s+says|saying|says|like|as|:|,)\\s+|\\s+)(.+)$`,
    'i',
  );

  const match = wrappedWithNounRe.exec(trimmed) ?? wrappedLocOnlyRe.exec(trimmed);
  if (match) {
    const verb = match[1].toLowerCase();
    const rawPayload = match[2]
      .trim()
      .replace(/^["'`“”]+|["'`“”]+$/g, '')
      .trim();
    if (!rawPayload || BARE_REFERENTIAL_PROMPT_RE.test(rawPayload)) {
      return { kind: 'referential_no_payload' };
    }
    const submit = verb === 'send' || verb === 'submit' || verb === 'enter';
    return { kind: 'send_prompt', command: rawPayload, submit };
  }

  return { kind: 'none' };
}

function localFallbackPlan(
  rawTranscript: string,
  wakePhrase: string,
  observed?: ObservedWorkspaceContext,
): LocalFallbackResult {
  const cleaned = stripWakePrefix(rawTranscript, wakePhrase);
  if (!cleaned) return { steps: [] };

  // Conversational readiness / audio checks
  if (
    /^(?:can\s+you\s+hear\s+me|do\s+you\s+hear\s+me|are\s+you\s+there|are\s+you\s+listening|hello|hi|hey)(?:[\s?!.,]*)$/i.test(
      cleaned,
    )
  ) {
    return {
      steps: [],
      reply: 'Yes, I hear you. Ready in your active workspace.',
    };
  }

  // Unwrap spoken meta-instructions (e.g. "I need you to send a prompt in the screen which you are seeing is that ...")
  // before screen-question or prime.orchestrate fallback so raw meta-instructions are never dispatched.
  const unwrapped = unwrapSpokenMetaInstruction(cleaned);
  if (unwrapped.kind === 'referential_no_payload') {
    return {
      steps: [],
      reply:
        'I need the Skydive planner to inspect the referenced prompt on screen. Please try again or dictate the exact prompt.',
    };
  }
  if (unwrapped.kind === 'send_prompt') {
    return {
      steps: [
        {
          action: 'pane.sendCommand',
          params: { command: unwrapped.command, submit: unwrapped.submit },
          tier: 2,
          summary: `${unwrapped.submit ? 'Send' : 'Type'}: ${unwrapped.command.slice(0, 60)}`,
        },
      ],
    };
  }

  // Screen / vision questions (never echo verbatim into a CLI prompt)
  if (isScreenInspectionQuery(cleaned)) {
    const panes = observed?.panes ?? [];
    const focusedId = observed?.focusedTerminal ?? null;
    const targetPane =
      (focusedId
        ? panes.find((p) => p.paneId === focusedId || p.tty === focusedId)
        : undefined) ??
      panes.find((p) => p.category === 'agent') ??
      panes[0];

    const nonEmptyLines = (targetPane?.lastLines ?? [])
      .map((line) => line.trim())
      .filter(Boolean);
    const lastLine = nonEmptyLines.length > 0 ? nonEmptyLines[nonEmptyLines.length - 1] : '';

    let reply: string;
    if (targetPane) {
      const label = targetPane.label || targetPane.paneId || 'active terminal';
      const cli = targetPane.cli || targetPane.category || 'terminal';
      if (lastLine) {
        const snippet = lastLine.length > 140 ? `${lastLine.slice(0, 140)}…` : lastLine;
        reply = `I see ${label} (${cli}): ${snippet}`;
      } else {
        reply = `I see ${label} (${cli}), but its terminal buffer looks empty right now.`;
      }
    } else {
      reply = "I can't read any open terminal buffer right now.";
    }

    const wantsWriteInBox =
      /\b(?:write|type|put)\s+(?:something|anything|a\s+(?:test|message|note)|hello|in(?:to)?\s+(?:the\s+|my\s+)?(?:box|cli|prompt|terminal|input))/i.test(
        cleaned,
      );
    if (wantsWriteInBox) {
      const targetParams: Record<string, unknown> = targetPane
        ? { paneId: targetPane.paneId, label: targetPane.label }
        : {};
      return {
        steps: [
          {
            action: 'pane.focus',
            params: targetParams,
            tier: 1,
            summary: `Focus ${targetPane?.label || 'active CLI'}`,
          },
          {
            action: 'pane.sendCommand',
            params: {
              ...targetParams,
              command: 'Hello from Skydive! I can see your active CLI.',
              submit: false,
            },
            tier: 2,
            summary: 'Type test message into active CLI',
          },
        ],
        reply: `${reply} Typed a test message into your CLI box.`,
      };
    }

    return { steps: [], reply };
  }

  if (/^(?:(?:stop|cancel|abort|halt)\s+(?:everything|all|now)|kill\s+all|emergency\s+stop)$/i.test(cleaned)) {
    return {
      steps: [{ action: 'skydive.stopAll', params: { reason: 'voice_command' }, tier: 1, summary: 'Stop all Skydive actions' }],
    };
  }

  // Human terminal editing actions
  if (/^(?:clear\s+(?:the\s+)?(?:prompt|input|line))$/i.test(cleaned)) {
    return {
      steps: [{ action: 'pane.editInput', params: { operation: 'clear' }, tier: 1, summary: 'Clear terminal prompt' }],
    };
  }
  if (/^(?:delete|remove)\s+(?:the\s+)?(?:last\s+)?word$/i.test(cleaned)) {
    return {
      steps: [{ action: 'pane.editInput', params: { operation: 'delete_word' }, tier: 1, summary: 'Delete last word' }],
    };
  }
  if (/^(?:press|hit)\s+enter$/i.test(cleaned)) {
    return {
      steps: [{ action: 'pane.editInput', params: { operation: 'enter' }, tier: 1, summary: 'Press Enter' }],
    };
  }
  if (/^(?:press|hit)\s+(?:escape|esc)$/i.test(cleaned)) {
    return {
      steps: [{ action: 'pane.editInput', params: { operation: 'escape' }, tier: 1, summary: 'Press Escape' }],
    };
  }
  if (/^(?:(?:press\s+)?backspace|(?:delete|remove)\s+(?:the\s+)?(?:last\s+)?char(?:acter)?)$/i.test(cleaned)) {
    return {
      steps: [{ action: 'pane.editInput', params: { operation: 'backspace' }, tier: 1, summary: 'Press Backspace' }],
    };
  }

  // Terminal observation
  if (
    /^(?:observe|read|inspect|check|look\s+at)\s+(?:the\s+|this\s+|active\s+|current\s+)?(?:terminal|pane|output|screen)(?:\s+output)?$/i.test(
      cleaned,
    )
  ) {
    return {
      steps: [{ action: 'pane.observe', params: {}, tier: 1, summary: 'Observe active terminal' }],
    };
  }

  // Click / focus CLI pane
  const focusCliMatch = cleaned.match(
    /^(?:click(?:\s+on)?|focus(?:\s+on)?|select)\s+(?:the\s+)?(claude|codex|gemini|opencode|qwen|terminal|pane)(?:\s+(?:pane|terminal|tab|window))?$/i,
  );
  if (focusCliMatch) {
    const label = focusCliMatch[1].trim();
    return {
      steps: [{ action: 'pane.focus', params: { label }, tier: 1, summary: `Focus ${label}` }],
    };
  }

  // Tell / ask CLI agent a prompt
  const tellCliMatch = cleaned.match(
    /^(?:tell|ask)\s+(?:the\s+)?(claude|codex|gemini|opencode|qwen)(?:\s+(?:to|that))?\s+(.+)$/i,
  );
  if (tellCliMatch) {
    const label = tellCliMatch[1].trim();
    const prompt = tellCliMatch[2].trim();
    return {
      steps: [
        { action: 'pane.focus', params: { label }, tier: 1, summary: `Focus ${label}` },
        {
          action: 'pane.sendCommand',
          params: { label, command: prompt, submit: true },
          tier: 2,
          summary: `Send to ${label}: ${prompt.slice(0, 60)}`,
        },
      ],
    };
  }

  // Type literal text without pressing Enter
  const typeMatch = cleaned.match(/^type\s+(.+)$/i);
  if (typeMatch) {
    const text = typeMatch[1].trim();
    return {
      steps: [{ action: 'pane.sendCommand', params: { command: text, submit: false }, tier: 2, summary: `Type: ${text.slice(0, 60)}` }],
    };
  }

  const viewMatch = cleaned.match(
    /^(?:open|show|go\s+to|navigate\s+to|switch\s+to)\s+(?:the\s+)?(settings|grid|desks|worktrees|ide|prime\s+studio|prime|dashboard|terminals|skydive)(?:\s+(?:view|page|panel|tab))?$/i,
  );
  if (viewMatch) {
    const rawView = viewMatch[1].toLowerCase().trim();
    const mapped =
      rawView === 'terminals'
        ? 'grid'
        : rawView === 'worktrees'
          ? 'desks'
          : rawView === 'prime studio' || rawView === 'prime'
            ? 'agent'
            : rawView === 'skydive'
              ? 'settings'
              : rawView;
    return {
      steps: [{ action: 'view.navigate', params: { view: mapped }, tier: 1, summary: `Navigate to ${mapped}` }],
    };
  }

  if (/^(?:open|add|new|spawn|create)\s+(?:a\s+|new\s+)?(?:terminal|pane|shell)(?:\s+(?:pane|window|tab))?$/i.test(cleaned)) {
    return {
      steps: [{ action: 'pane.add', params: {}, tier: 1, summary: 'Add terminal pane' }],
    };
  }

  const runMatch = cleaned.match(/^(?:run|execute|exec)\s+(.+)$/i);
  if (runMatch) {
    const cmd = runMatch[1].trim();
    return {
      steps: [{ action: 'pane.sendCommand', params: { command: cmd, submit: true }, tier: 2, summary: `Run command: ${cmd}` }],
    };
  }

  const wsCreate = cleaned.match(/^(?:create|new|make)\s+(?:a\s+)?workspace(?:\s+(?:named|called))?\s+(.+)$/i);
  if (wsCreate) {
    const name = wsCreate[1].trim();
    return {
      steps: [{ action: 'workspace.create', params: { name }, tier: 1, summary: `Create workspace "${name}"` }],
    };
  }

  const wsSwitch = cleaned.match(/^(?:open|switch\s+to|go\s+to|load)\s+(?:the\s+)?workspace(?:\s+(?:named|called))?\s+(.+)$/i);
  if (wsSwitch) {
    const workspaceName = wsSwitch[1].trim();
    return {
      steps: [{ action: 'workspace.switch', params: { workspaceName }, tier: 1, summary: `Switch workspace to ${workspaceName}` }],
    };
  }

  const deskCreate = cleaned.match(/^(?:create|new|make)\s+(?:an?\s+)?(?:isolated\s+)?(?:desk|worktree)(?:\s+(?:for|on|named))?\s+(.+)$/i);
  if (deskCreate) {
    const name = deskCreate[1].trim();
    return {
      steps: [{ action: 'desk.create', params: { name }, tier: 1, summary: `Create desk "${name}"` }],
    };
  }

  if (/^list\s+workspaces$/i.test(cleaned)) {
    return {
      steps: [{ action: 'workspace.list', params: {}, tier: 1, summary: 'List workspaces' }],
    };
  }

  return {
    steps: [
      {
        action: 'prime.orchestrate',
        params: { prompt: cleaned },
        tier: 2,
        summary: `Orchestrate: ${cleaned.slice(0, 80)}`,
      },
    ],
  };
}

// ── Public Hook ──────────────────────────────────────────────────────────────

export interface UseSkydiveVoiceReturn {
  isListening: boolean;
  listeningSeconds: number;
  micLevel: number;
  wakeListening: boolean;
  startPushToTalk: (opts?: { playChime?: boolean }) => void;
  stopListening: () => void;
  submitTranscript: (text: string, source?: 'wake-word' | 'hotkey' | 'chat') => Promise<void>;
  triggerKill: () => void;
  lastError: string | null;
}

const DOUBLE_ESC_WINDOW_MS = 450;
const PTT_SILENCE_MS = 4500;
const PTT_MAX_MS = 120000;
const PTT_MIN_BLOB_BYTES = 1500;
const WAKE_SILENCE_MS = 1800;
const WAKE_MAX_MS = 25000;
const WAKE_MIN_DURATION_MS = 350;
const WAKE_MIN_BLOB_BYTES = 800;
const WAKE_POLL_MS = 80;
const WAKE_COOLDOWN_MS = 1200;
const WAKE_ERROR_NOTIFY_THRESHOLD = 2;

export function useSkydiveVoice(): UseSkydiveVoiceReturn {
  const [settings, setSettings] = useState<AiOrchestratorSettings>(() => loadAiSettings());
  const [isListening, setIsListening] = useState(false);
  const [listeningSeconds, setListeningSeconds] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [wakeListening, setWakeListening] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [forceMediaFallback, setForceMediaFallback] = useState(false);
  const isKilled = useActionBus((s) => s.isKilled);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const isListeningRef = useRef(isListening);
  isListeningRef.current = isListening;

  const webSpeechDisabledRef = useRef(false);
  const pttRecRef = useRef<SpeechRecognitionLike | null>(null);
  const pttStopRef = useRef<(() => void) | null>(null);
  const pttAbortRef = useRef<(() => void) | null>(null);
  const pttTranscribingRef = useRef(false);
  const wakeRecRef = useRef<SpeechRecognitionLike | null>(null);
  const wakeAbortClipRef = useRef<(() => void) | null>(null);
  const wakeRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEscTimeRef = useRef<number>(0);

  // Track elapsed recording seconds (resets to 0 on stop/abort/kill)
  useEffect(() => {
    if (!isListening) {
      setListeningSeconds(0);
      setMicLevel(0);
      return;
    }
    const startedAt = Date.now();
    setListeningSeconds(0);
    const timer = setInterval(() => {
      setListeningSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [isListening]);

  // Subscribe to AI / Skydive settings and synchronize HUD armed/disarmed state
  useEffect(() => {
    const applyEnabled = (next: AiOrchestratorSettings) => {
      const bus = useActionBus.getState();
      if (!next.skydive.enabled) {
        if (bus.hudState !== 'disarmed') {
          bus.setHudState('disarmed', '');
        }
      } else if (bus.hudState === 'disarmed') {
        bus.setHudState('armed', '');
      }
    };

    applyEnabled(loadAiSettings());
    return subscribeAiSettings((next) => {
      setSettings(next);
      settingsRef.current = next;
      applyEnabled(next);
    });
  }, []);

  const triggerKill = useCallback(() => {
    // Abort any active speech recognition or MediaRecorder capture immediately
    try {
      pttRecRef.current?.abort();
    } catch {
      /* ignore */
    }
    pttRecRef.current = null;
    try {
      pttAbortRef.current?.();
    } catch {
      /* ignore */
    }
    pttAbortRef.current = null;
    pttStopRef.current = null;
    pttTranscribingRef.current = false;
    setIsListening(false);
    isListeningRef.current = false;

    useActionBus.getState().triggerKillSwitch();
    playSkydiveChime('kill');

    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      invoke('skydive_set_kill_switch', { killed: true }).catch(() => {});
    }

    logSkydiveAudit({
      type: 'kill_switch_triggered',
      source: 'hotkey',
      status: 'killed',
      details: { reason: 'user_kill_switch' },
    });
  }, []);

  const submitTranscript = useCallback(
    async (text: string, source: 'wake-word' | 'hotkey' | 'chat' = 'chat') => {
      const trimmed = text.trim();
      if (!trimmed) return;

      const bus = useActionBus.getState();
      if (bus.isKilled) {
        setLastError('Kill switch is active. Re-arm Skydive to run commands.');
        return;
      }

      setLastError(null);
      bus.setHudState('planning', trimmed);

      const currentSettings = settingsRef.current;
      const observed = bus.getWorkspaceContext();
      let plannedSteps: BackendPlannedStep[] = [];
      let plannerSource = 'sidecar';
      let brainReply = '';

      const allowCloud = Boolean(currentSettings.skydive.allowCloudFallback);
      const explicitBrainRuntime = currentSettings.skydive.brainRuntime.trim();
      const explicitBrainModel = currentSettings.skydive.brainModel.trim();
      const selectedBrainRuntime =
        explicitBrainRuntime || currentSettings.defaultRuntime.trim();
      const selectedBrainModel =
        explicitBrainRuntime === 'cloud'
          ? explicitBrainModel
          : explicitBrainModel || currentSettings.defaultModel.trim();

      const observedPanes = observed.panes ?? [];
      const focusedId = observed.focusedTerminal;
      const focusedPaneObj =
        (focusedId
          ? observedPanes.find(
              (p) => p.tty === focusedId || p.paneId === focusedId,
            )
          : undefined) ??
        observedPanes.find((p) => (p.lastLines?.length ?? 0) > 0) ??
        observedPanes[0] ??
        null;

      const planContext: Record<string, unknown> = {
        operating_mode: currentSettings.skydive.operatingMode,
        dry_run: currentSettings.skydive.dryRun,
        allow_cloud: allowCloud,
        active_workspace_id: observed.activeWorkspaceId,
        active_workspace_name: observed.activeWorkspaceName,
        project_path: observed.projectPath,
        active_view: observed.activeView,
        focused_terminal: focusedPaneObj ?? observed.focusedTerminal,
        panes: observedPanes,
      };

      if (isTauri() && shouldCaptureScreen(trimmed)) {
        const cap = await captureScreenContextBestEffort(3500);
        if (cap.active_app) {
          planContext.active_app = cap.active_app;
        }
        if (cap.screen_thumbnail_b64) {
          planContext.screen_thumbnail_b64 = cap.screen_thumbnail_b64;
        }
      }

      try {
        const res = await planSkydiveVoice(
          trimmed,
          planContext,
          allowCloud,
          selectedBrainModel || undefined,
          selectedBrainRuntime || undefined,
        );
        const rawSteps = Array.isArray(res.steps)
          ? res.steps
          : Array.isArray(res.actions)
            ? res.actions
            : [];
        brainReply = typeof res.reply === 'string' ? res.reply.trim() : '';
        if (rawSteps.length > 0) {
          plannedSteps = rawSteps;
          plannerSource = res.source ?? 'sidecar';
        } else if (brainReply) {
          plannerSource = res.source ?? 'sidecar';
        } else {
          const fb = localFallbackPlan(trimmed, currentSettings.skydive.wakeWordPhrase, observed);
          plannedSteps = fb.steps;
          brainReply = fb.reply ?? '';
          plannerSource = 'local_fallback';
        }
      } catch {
        const fb = localFallbackPlan(trimmed, currentSettings.skydive.wakeWordPhrase, observed);
        plannedSteps = fb.steps;
        brainReply = fb.reply ?? '';
        plannerSource = 'local_fallback';
      }

      if (plannedSteps.length === 0) {
        if (brainReply) {
          bus.setHudState('armed', brainReply);
          playSkydiveChime('success');
        } else {
          bus.setHudState('armed', '');
        }
        logSkydiveAudit({
          type: 'transcript_executed',
          transcript: trimmed,
          source,
          status: 'done',
          details: {
            planner_source: plannerSource,
            step_count: 0,
            ...(brainReply ? { reply: brainReply } : {}),
          },
        });
        return;
      }

      let anyAwaitingApproval = false;
      let anyFailed = false;
      let anyKilled = false;
      let lastActionSummary = '';

      for (const step of plannedSteps) {
        if (useActionBus.getState().isKilled) {
          anyKilled = true;
          break;
        }
        const actionName = step.action as TtoActionType;
        if (!VALID_ACTIONS.has(actionName)) continue;

        const rawParams = step.params ?? step.args ?? {};
        const normalizedParams = normalizeStepParams(actionName, rawParams);
        const entry = await useActionBus.getState().dispatchAction({
          action: actionName,
          params: normalizedParams,
          source: source as ActionSource,
          transcript: trimmed,
          tier: step.tier,
          summary: step.summary ?? step.label,
        });

        if (entry.summary && entry.summary.trim()) {
          lastActionSummary = entry.summary.trim();
        }

        if (
          entry.status === 'awaiting_approval' ||
          entry.status === 'dry_run' ||
          actionName === 'pane.observe'
        ) {
          useActionBus.getState().setDrawerOpen(true);
        }

        if (entry.status === 'awaiting_approval') {
          anyAwaitingApproval = true;
        } else if (entry.status === 'failed' || entry.status === 'rejected') {
          anyFailed = true;
        } else if (entry.status === 'killed') {
          anyKilled = true;
          break;
        }
      }

      const finalBus = useActionBus.getState();
      const hudMessage = brainReply || lastActionSummary || trimmed;
      if (anyKilled || finalBus.isKilled) {
        // Kill chime already played by triggerKill / stopAll
      } else if (anyAwaitingApproval) {
        finalBus.setHudState('awaiting_approval', trimmed);
        playSkydiveChime('approval');
      } else {
        finalBus.setHudState('armed', hudMessage);
        if (!anyFailed) {
          playSkydiveChime('success');
        }
      }

      logSkydiveAudit({
        type: 'transcript_executed',
        transcript: trimmed,
        source,
        status: anyKilled
          ? 'killed'
          : anyAwaitingApproval
            ? 'awaiting_approval'
            : anyFailed
              ? 'partial_error'
              : 'done',
        details: {
          planner_source: plannerSource,
          step_count: plannedSteps.length,
          ...(brainReply ? { reply: brainReply } : {}),
        },
      });
    },
    [],
  );

  const stopListening = useCallback(() => {
    // MediaRecorder PTT: stop cleanly and transcribe what was captured.
    if (pttStopRef.current) {
      const stop = pttStopRef.current;
      pttStopRef.current = null;
      setIsListening(false);
      isListeningRef.current = false;
      try {
        stop();
      } catch {
        /* ignore */
      }
      return;
    }

    // Web Speech PTT (or idle)
    try {
      pttRecRef.current?.stop();
    } catch {
      /* ignore */
    }
    pttRecRef.current = null;
    setIsListening(false);
    isListeningRef.current = false;

    const bus = useActionBus.getState();
    if (bus.hudState === 'listening' || bus.hudState === 'waking') {
      bus.setHudState(settingsRef.current.skydive.enabled ? 'armed' : 'disarmed');
    }
  }, []);

  const startRecorderPushToTalk = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setLastError('Microphone recording is unavailable in this environment.');
      const b = useActionBus.getState();
      b.setHudState(settingsRef.current.skydive.enabled ? 'armed' : 'disarmed');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setLastError('MediaRecorder is unavailable in this environment.');
      const b = useActionBus.getState();
      b.setHudState(settingsRef.current.skydive.enabled ? 'armed' : 'disarmed');
      return;
    }

    let cancelled = false;
    let stopped = false;
    let stream: MediaStream | null = null;
    let recorder: MediaRecorder | null = null;
    let audioCtx: AudioContext | null = null;
    let silenceInterval: ReturnType<typeof setInterval> | null = null;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;
    const chunks: Blob[] = [];

    const cleanupResources = () => {
      if (silenceInterval) {
        clearInterval(silenceInterval);
        silenceInterval = null;
      }
      if (maxTimer) {
        clearTimeout(maxTimer);
        maxTimer = null;
      }
      if (audioCtx) {
        try {
          void audioCtx.close().catch(() => {});
        } catch {
          /* ignore */
        }
        audioCtx = null;
      }
      if (stream) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            /* ignore */
          }
        }
        stream = null;
      }
    };

    const stopAndTranscribe = () => {
      if (stopped || cancelled) return;
      stopped = true;
      if (silenceInterval) {
        clearInterval(silenceInterval);
        silenceInterval = null;
      }
      if (maxTimer) {
        clearTimeout(maxTimer);
        maxTimer = null;
      }
      pttStopRef.current = null;
      setIsListening(false);
      isListeningRef.current = false;

      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          cleanupResources();
          pttAbortRef.current = null;
        }
      } else {
        cleanupResources();
        pttAbortRef.current = null;
      }
    };

    const abortAndDiscard = () => {
      if (cancelled) return;
      cancelled = true;
      stopped = true;
      pttStopRef.current = null;
      pttAbortRef.current = null;
      pttTranscribingRef.current = false;
      setIsListening(false);
      isListeningRef.current = false;
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            /* ignore */
          }
        }
        recorder = null;
      }
      cleanupResources();
    };

    pttStopRef.current = stopAndTranscribe;
    pttAbortRef.current = abortAndDiscard;
    // Set synchronously BEFORE await getUserMedia to prevent races with wake loop or double clicks
    isListeningRef.current = true;
    setIsListening(true);
    try {
      wakeAbortClipRef.current?.();
    } catch {
      /* ignore */
    }
    useActionBus.getState().setHudState('listening', '');

    void (async () => {
      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled || stopped || useActionBus.getState().isKilled) {
          for (const track of mediaStream.getTracks()) {
            try {
              track.stop();
            } catch {
              /* ignore */
            }
          }
          abortAndDiscard();
          const b = useActionBus.getState();
          if (b.hudState === 'listening') {
            b.setHudState(settingsRef.current.skydive.enabled ? 'armed' : 'disarmed');
          }
          return;
        }
        stream = mediaStream;

        const mimeType = pickRecorderMimeType();
        const rec = mimeType
          ? new MediaRecorder(mediaStream, { mimeType })
          : new MediaRecorder(mediaStream);
        recorder = rec;

        rec.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunks.push(ev.data);
          }
        };

        rec.onstop = () => {
          const recMime = rec.mimeType || mimeType || 'audio/mp4';
          cleanupResources();
          recorder = null;
          pttStopRef.current = null;
          pttAbortRef.current = null;
          setIsListening(false);
          isListeningRef.current = false;
          setMicLevel(0);

          if (cancelled || useActionBus.getState().isKilled) {
            return;
          }

          const blob = new Blob(chunks, { type: recMime });
          if (blob.size < PTT_MIN_BLOB_BYTES) {
            const b = useActionBus.getState();
            if (b.hudState === 'listening') {
              b.setHudState(
                settingsRef.current.skydive.enabled ? 'armed' : 'disarmed',
                'Didn’t catch that',
              );
            }
            return;
          }

          pttTranscribingRef.current = true;
          useActionBus.getState().setHudState('planning', 'Transcribing…');

          void transcribeAudioBlob(blob, settingsRef.current.skydive.wakeWordPhrase)
            .then(async (text) => {
              if (cancelled || useActionBus.getState().isKilled) return;
              pttTranscribingRef.current = false;
              if (text) {
                await submitTranscript(text, 'hotkey');
              } else {
                const b = useActionBus.getState();
                if (!b.isKilled) {
                  b.setHudState(
                    settingsRef.current.skydive.enabled ? 'armed' : 'disarmed',
                    'Didn’t catch that',
                  );
                }
              }
            })
            .catch((err: unknown) => {
              pttTranscribingRef.current = false;
              if (cancelled || useActionBus.getState().isKilled) return;
              const msg = err instanceof Error ? err.message : 'Transcription failed';
              setLastError(msg);
              const b = useActionBus.getState();
              if (!b.isKilled) {
                b.setHudState(settingsRef.current.skydive.enabled ? 'armed' : 'disarmed', '');
              }
            });
        };

        rec.start(250);
        setIsListening(true);
        isListeningRef.current = true;

        // Long-form silence detector: requires 2 consecutive active ticks before latching
        // and adapts noiseFloor gently downward so pauses/coughs never lock the threshold high.
        const AudioCtx =
          window.AudioContext ??
          (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          try {
            const ctx = new AudioCtx();
            audioCtx = ctx;
            if ((ctx.state as string) === 'suspended' || (ctx.state as string) === 'interrupted') {
              void ctx.resume().catch(() => {});
            }
            const source = ctx.createMediaStreamSource(mediaStream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 512;
            analyser.smoothingTimeConstant = 0.6;
            source.connect(analyser);

            const bins = new Uint8Array(analyser.frequencyBinCount);
            let noiseFloor = 12;
            let speechDetected = false;
            let consecutiveSpeechTicks = 0;
            let lastSpeechAt = 0;
            let smoothedLevel = 0;
            let lastPublishedLevel = 0;

            silenceInterval = setInterval(() => {
              if (cancelled || stopped || useActionBus.getState().isKilled) return;
              const avg = computeSpeechBandEnergy(analyser, bins);
              if (!speechDetected) {
                noiseFloor = noiseFloor * 0.92 + Math.min(avg, 35) * 0.08;
              } else if (avg < noiseFloor + 6) {
                noiseFloor = Math.max(4, noiseFloor * 0.95 + avg * 0.05);
              }

              const rawLevel = Math.min(1, Math.max(0, (avg - noiseFloor * 0.6) / 48));
              smoothedLevel = smoothedLevel * 0.65 + rawLevel * 0.35;
              if (
                Math.abs(smoothedLevel - lastPublishedLevel) >= 0.02 ||
                (smoothedLevel < 0.01 && lastPublishedLevel !== 0)
              ) {
                lastPublishedLevel = smoothedLevel < 0.01 ? 0 : smoothedLevel;
                setMicLevel(lastPublishedLevel);
              }

              const threshold = computeVadThreshold(
                noiseFloor,
                settingsRef.current.skydive.wakeWordSensitivity,
              );
              const now = Date.now();
              if (avg > threshold) {
                consecutiveSpeechTicks += 1;
                if (speechDetected) {
                  lastSpeechAt = now;
                } else if (consecutiveSpeechTicks >= 2) {
                  speechDetected = true;
                  lastSpeechAt = now;
                }
              } else {
                consecutiveSpeechTicks = 0;
                if (speechDetected && now - lastSpeechAt >= PTT_SILENCE_MS) {
                  stopAndTranscribe();
                }
              }
            }, WAKE_POLL_MS);
          } catch {
            // Manual stop and max safety cap still apply if AnalyserNode setup fails.
          }
        }

        maxTimer = setTimeout(() => {
          stopAndTranscribe();
        }, PTT_MAX_MS);
      } catch (err) {
        const wasCancelled = cancelled;
        abortAndDiscard();
        if (!wasCancelled) {
          setLastError(describeMicError(err));
          const b = useActionBus.getState();
          if (b.hudState === 'listening') {
            b.setHudState(settingsRef.current.skydive.enabled ? 'armed' : 'disarmed');
          }
        }
      }
    })();
  }, [submitTranscript]);

  const startPushToTalk = useCallback(
    (opts?: { playChime?: boolean }) => {
      const cur = settingsRef.current;
      if (!cur.skydive.enabled) return;
      if (useActionBus.getState().isKilled) {
        setLastError('Kill switch is active. Re-arm Skydive to run commands.');
        return;
      }

      // Abort any previous PTT session (Web Speech or MediaRecorder)
      if (pttRecRef.current) {
        try {
          pttRecRef.current.abort();
        } catch {
          /* ignore */
        }
        pttRecRef.current = null;
      }
      if (pttAbortRef.current) {
        try {
          pttAbortRef.current();
        } catch {
          /* ignore */
        }
        pttAbortRef.current = null;
      }
      pttStopRef.current = null;
      try {
        wakeAbortClipRef.current?.();
      } catch {
        /* ignore */
      }

      setLastError(null);
      if (opts?.playChime !== false) {
        playSkydiveChime(cur.skydive.wakeChime);
      }

      const SpeechRec = getSpeechRecognitionCtor();
      if (isTauri() || webSpeechDisabledRef.current || !SpeechRec) {
        startRecorderPushToTalk();
        return;
      }

      const bus = useActionBus.getState();
      bus.setHudState('listening', '');

      let latestTranscript = '';
      let submitted = false;
      let fellBackToRecorder = false;

      try {
        const rec = new SpeechRec();
        rec.continuous = false;
        rec.interimResults = true;
        rec.lang = 'en-US';

        rec.onstart = () => {
          setIsListening(true);
          isListeningRef.current = true;
        };

        rec.onresult = (ev) => {
          if (useActionBus.getState().isKilled) return;
          let combined = '';
          let hasFinal = false;
          for (let i = 0; i < ev.results.length; i += 1) {
            const res = ev.results[i];
            if (res?.[0]?.transcript) {
              combined += res[0].transcript;
            }
            if (res?.isFinal) hasFinal = true;
          }
          latestTranscript = combined.trim();
          useActionBus.getState().setHudState('listening', latestTranscript);

          if (hasFinal && latestTranscript && !submitted) {
            submitted = true;
            setIsListening(false);
            isListeningRef.current = false;
            pttRecRef.current = null;
            void submitTranscript(latestTranscript, 'hotkey');
          }
        };

        rec.onerror = (ev) => {
          if (ev.error === 'service-not-allowed') {
            fellBackToRecorder = true;
            webSpeechDisabledRef.current = true;
            setForceMediaFallback(true);
            pttRecRef.current = null;
            setIsListening(false);
            isListeningRef.current = false;
            startRecorderPushToTalk();
            return;
          }
          if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
            setLastError(`Voice capture error: ${ev.error}`);
          }
          setIsListening(false);
          isListeningRef.current = false;
          pttRecRef.current = null;
          const b = useActionBus.getState();
          if (b.hudState === 'listening') {
            b.setHudState(settingsRef.current.skydive.enabled ? 'armed' : 'disarmed');
          }
        };

        rec.onend = () => {
          if (fellBackToRecorder) return;
          setIsListening(false);
          isListeningRef.current = false;
          pttRecRef.current = null;
          if (!submitted && latestTranscript && !useActionBus.getState().isKilled) {
            submitted = true;
            void submitTranscript(latestTranscript, 'hotkey');
          } else {
            const b = useActionBus.getState();
            if (b.hudState === 'listening') {
              b.setHudState(settingsRef.current.skydive.enabled ? 'armed' : 'disarmed');
            }
          }
        };

        pttRecRef.current = rec;
        rec.start();
      } catch {
        webSpeechDisabledRef.current = true;
        setForceMediaFallback(true);
        pttRecRef.current = null;
        startRecorderPushToTalk();
      }
    },
    [startRecorderPushToTalk, submitTranscript],
  );

  // Global keyboard shortcuts: Alt+Space (PTT toggle) and Esc x2 within 450ms (Kill Switch)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onKeyDown = (e: KeyboardEvent) => {
      const cur = settingsRef.current;
      if (!cur.skydive.enabled) return;

      // Double-Escape within 450ms -> Emergency Kill Switch (suppressed while a dialog/palette is open)
      if (e.key === 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (typeof document !== 'undefined' && document.querySelector('[role="dialog"]')) {
          lastEscTimeRef.current = 0;
          return;
        }
        const now = Date.now();
        if (now - lastEscTimeRef.current <= DOUBLE_ESC_WINDOW_MS) {
          lastEscTimeRef.current = 0;
          e.preventDefault();
          triggerKill();
          return;
        }
        lastEscTimeRef.current = now;
        return;
      }

      // Alt+Space -> Toggle Push-to-Talk
      if (e.altKey && e.code === 'Space' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        if (isListeningRef.current) {
          stopListening();
        } else {
          startPushToTalk();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, [startPushToTalk, stopListening, triggerKill]);

  // Continuous wake-word listener (Web Speech in browsers, MediaRecorder VAD in Tauri/fallback)
  const wakeActive =
    settings.skydive.enabled &&
    settings.skydive.voiceEnabled &&
    settings.skydive.wakeWordEnabled &&
    !isKilled;

  useEffect(() => {
    if (!wakeActive) {
      setWakeListening(false);
      wakeAbortClipRef.current = null;
      if (wakeRestartTimerRef.current) {
        clearTimeout(wakeRestartTimerRef.current);
        wakeRestartTimerRef.current = null;
      }
      try {
        wakeRecRef.current?.abort();
      } catch {
        /* ignore */
      }
      wakeRecRef.current = null;
      return;
    }

    const SpeechRec = getSpeechRecognitionCtor();
    const useVadLoop =
      isTauri() || forceMediaFallback || webSpeechDisabledRef.current || !SpeechRec;

    if (useVadLoop) {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        setWakeListening(false);
        return;
      }

      let cancelled = false;
      let stream: MediaStream | null = null;
      let audioCtx: AudioContext | null = null;
      let vadInterval: ReturnType<typeof setInterval> | null = null;
      let activeRecorder: MediaRecorder | null = null;
      let wakeTranscribeAbort: AbortController | null = null;
      let discardCurrent = false;
      let isRecording = false;
      let speechStartedAt = 0;
      let lastSpeechAt = 0;
      let consecutiveSpeechTicks = 0;
      let wakeInFlight = false;
      let lastSubmittedAt = 0;
      let consecutiveWakeErrors = 0;
      let wakeErrorShown: string | null = null;

      const abortActiveClip = () => {
        if (wakeTranscribeAbort) {
          try {
            wakeTranscribeAbort.abort();
          } catch {
            /* ignore */
          }
          wakeTranscribeAbort = null;
        }
        if (!activeRecorder) return;
        discardCurrent = true;
        isRecording = false;
        const rec = activeRecorder;
        activeRecorder = null;
        rec.ondataavailable = null;
        rec.onstop = null;
        if (rec.state !== 'inactive') {
          try {
            rec.stop();
          } catch {
            /* ignore */
          }
        }
      };

      wakeAbortClipRef.current = abortActiveClip;

      const stopActiveClip = () => {
        if (!activeRecorder || !isRecording) return;
        isRecording = false;
        const rec = activeRecorder;
        if (rec.state !== 'inactive') {
          try {
            rec.stop();
          } catch {
            activeRecorder = null;
          }
        }
      };

      void (async () => {
        try {
          const mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          if (cancelled || useActionBus.getState().isKilled) {
            for (const track of mediaStream.getTracks()) {
              try {
                track.stop();
              } catch {
                /* ignore */
              }
            }
            return;
          }
          stream = mediaStream;

          const AudioCtx =
            window.AudioContext ??
            (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!AudioCtx) {
            setWakeListening(false);
            return;
          }

          const ctx = new AudioCtx();
          audioCtx = ctx;
          if ((ctx.state as string) === 'suspended' || (ctx.state as string) === 'interrupted') {
            void ctx.resume().catch(() => {});
          }

          const source = ctx.createMediaStreamSource(mediaStream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.6;
          source.connect(analyser);

          const mimeType = pickRecorderMimeType();
          const bins = new Uint8Array(analyser.frequencyBinCount);
          let noiseFloor = 12;

          const startClipRecorder = () => {
            if (cancelled || isRecording || !stream) return;
            discardCurrent = false;
            const chunks: Blob[] = [];
            const rec = mimeType
              ? new MediaRecorder(stream, { mimeType })
              : new MediaRecorder(stream);
            activeRecorder = rec;
            speechStartedAt = Date.now();
            lastSpeechAt = speechStartedAt;

            rec.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) {
                chunks.push(ev.data);
              }
            };

            rec.onstop = () => {
              if (activeRecorder === rec) activeRecorder = null;
              isRecording = false;
              const durationMs = Date.now() - speechStartedAt;
              if (
                cancelled ||
                discardCurrent ||
                isListeningRef.current ||
                pttTranscribingRef.current ||
                useActionBus.getState().isKilled
              ) {
                return;
              }
              const blob = new Blob(chunks, { type: rec.mimeType || mimeType || 'audio/mp4' });
              if (durationMs < WAKE_MIN_DURATION_MS || blob.size < WAKE_MIN_BLOB_BYTES) {
                return;
              }

              const abortCtrl = new AbortController();
              wakeTranscribeAbort = abortCtrl;
              wakeInFlight = true;
              void transcribeAudioBlob(
                blob,
                settingsRef.current.skydive.wakeWordPhrase,
                abortCtrl.signal,
              )
                .then((text) => {
                  consecutiveWakeErrors = 0;
                  if (wakeErrorShown) {
                    const prev = wakeErrorShown;
                    wakeErrorShown = null;
                    setLastError((cur) => (cur === prev ? null : cur));
                  }
                  if (
                    cancelled ||
                    abortCtrl.signal.aborted ||
                    !text ||
                    isListeningRef.current ||
                    pttTranscribingRef.current ||
                    useActionBus.getState().isKilled
                  ) {
                    return;
                  }
                  const match = matchWakePhrase(text, settingsRef.current.skydive.wakeWordPhrase);
                  if (!match.matched) return;
                  const now = Date.now();
                  if (now - lastSubmittedAt < WAKE_COOLDOWN_MS) return;
                  lastSubmittedAt = now;

                  // Collapse repeated wake phrases (e.g. "Hey Task Orchestrator. Hey Task Orchestrator.")
                  // so they cleanly open PTT listening instead of sending an empty command.
                  let remaining = match.afterWake;
                  for (let guard = 0; guard < 3 && remaining; guard += 1) {
                    const again = matchWakePhrase(remaining, settingsRef.current.skydive.wakeWordPhrase);
                    if (!again.matched) break;
                    remaining = again.afterWake;
                  }
                  if (/^(?:hey|ok|okay|yo|hello|hi)?[\s,.!?-]*$/i.test(remaining)) {
                    remaining = '';
                  }

                  console.log('[skydive wake] matched:', match.matchedPhrase, 'remaining:', remaining);
                  playSkydiveChime(settingsRef.current.skydive.wakeChime);
                  if (remaining) {
                    void submitTranscript(remaining, 'wake-word');
                  } else {
                    startPushToTalk({ playChime: false });
                  }
                })
                .catch((err: unknown) => {
                  if (cancelled || abortCtrl.signal.aborted || isListeningRef.current) {
                    return;
                  }
                  console.warn('[skydive wake]', err);
                  consecutiveWakeErrors += 1;
                  if (consecutiveWakeErrors >= WAKE_ERROR_NOTIFY_THRESHOLD) {
                    const detail = err instanceof Error ? err.message : 'Transcription unavailable';
                    const msg = `Wake transcription error: ${detail}`;
                    wakeErrorShown = msg;
                    setLastError(msg);
                  }
                })
                .finally(() => {
                  if (wakeTranscribeAbort === abortCtrl) {
                    wakeTranscribeAbort = null;
                  }
                  wakeInFlight = false;
                });
            };

            try {
              isRecording = true;
              rec.start(150);
            } catch {
              isRecording = false;
              activeRecorder = null;
            }
          };

          vadInterval = setInterval(() => {
            if (cancelled) return;
            if (
              isListeningRef.current ||
              pttTranscribingRef.current ||
              useActionBus.getState().isKilled ||
              wakeInFlight
            ) {
              consecutiveSpeechTicks = 0;
              if (isRecording) abortActiveClip();
              return;
            }

            if ((ctx.state as string) === 'suspended' || (ctx.state as string) === 'interrupted') {
              void ctx.resume().catch(() => {});
            }

            const avg = computeSpeechBandEnergy(analyser, bins);
            if (!isRecording) {
              noiseFloor = noiseFloor * 0.92 + Math.min(avg, 35) * 0.08;
            } else if (avg < noiseFloor + 6) {
              noiseFloor = Math.max(4, noiseFloor * 0.95 + avg * 0.05);
            }
            const threshold = computeVadThreshold(
              noiseFloor,
              settingsRef.current.skydive.wakeWordSensitivity,
            );
            const now = Date.now();

            if (avg > threshold) {
              consecutiveSpeechTicks += 1;
              lastSpeechAt = now;
              if (!isRecording && consecutiveSpeechTicks >= 2) {
                startClipRecorder();
              }
            } else {
              consecutiveSpeechTicks = 0;
              if (isRecording && now - lastSpeechAt >= WAKE_SILENCE_MS) {
                stopActiveClip();
              }
            }

            if (isRecording && now - speechStartedAt >= WAKE_MAX_MS) {
              stopActiveClip();
            }
          }, WAKE_POLL_MS);

          if (!cancelled) {
            setWakeListening(true);
          }
        } catch (err) {
          if (!cancelled) {
            setWakeListening(false);
            setLastError(`Wake-word mic unavailable: ${describeMicError(err)}`);
          }
        }
      })();

      return () => {
        cancelled = true;
        setWakeListening(false);
        if (wakeAbortClipRef.current === abortActiveClip) {
          wakeAbortClipRef.current = null;
        }
        if (vadInterval) {
          clearInterval(vadInterval);
          vadInterval = null;
        }
        abortActiveClip();
        if (audioCtx) {
          try {
            void audioCtx.close().catch(() => {});
          } catch {
            /* ignore */
          }
          audioCtx = null;
        }
        if (stream) {
          for (const track of stream.getTracks()) {
            try {
              track.stop();
            } catch {
              /* ignore */
            }
          }
          stream = null;
        }
      };
    }

    // Browser Web Speech wake-word path (with automatic fallback on service-not-allowed)
    let cancelled = false;
    let fatalError = false;
    let lastSubmittedAt = 0;

    const startWakeListener = () => {
      if (cancelled || fatalError || isListeningRef.current) return;

      try {
        const rec = new SpeechRec();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = 'en-US';

        rec.onstart = () => {
          if (!cancelled && !fatalError) {
            setWakeListening(true);
          }
        };

        rec.onresult = (ev) => {
          if (cancelled || isListeningRef.current || useActionBus.getState().isKilled) return;
          const phrase = (settingsRef.current.skydive.wakeWordPhrase || 'Hey Task Orchestrator')
            .trim();
          if (!phrase) return;

          for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
            const res = ev.results[i];
            const transcript = res?.[0]?.transcript?.trim() ?? '';
            if (!transcript) continue;
            const match = matchWakePhrase(transcript, phrase);
            if (!match.matched) continue;

            if (!res.isFinal) {
              useActionBus.getState().setHudState('waking', match.afterWake || match.matchedPhrase);
            } else {
              const now = Date.now();
              if (now - lastSubmittedAt < WAKE_COOLDOWN_MS) continue;
              lastSubmittedAt = now;
              playSkydiveChime(settingsRef.current.skydive.wakeChime);
              if (match.afterWake) {
                void submitTranscript(match.afterWake, 'wake-word');
              } else {
                // User spoke only the wake phrase — open PTT without a second chime
                startPushToTalk({ playChime: false });
              }
            }
          }
        };

        rec.onerror = (ev) => {
          if (ev.error === 'service-not-allowed') {
            fatalError = true;
            setWakeListening(false);
            webSpeechDisabledRef.current = true;
            setForceMediaFallback(true);
            return;
          }
          if (ev.error === 'not-allowed' || ev.error === 'audio-capture') {
            fatalError = true;
            setWakeListening(false);
            setLastError(`Wake-word mic unavailable (${ev.error})`);
          }
        };

        rec.onend = () => {
          wakeRecRef.current = null;
          if (!cancelled && !fatalError) {
            wakeRestartTimerRef.current = setTimeout(startWakeListener, 600);
          } else {
            setWakeListening(false);
          }
        };

        wakeRecRef.current = rec;
        rec.start();
      } catch {
        fatalError = true;
        setWakeListening(false);
        webSpeechDisabledRef.current = true;
        setForceMediaFallback(true);
      }
    };

    startWakeListener();

    return () => {
      cancelled = true;
      setWakeListening(false);
      if (wakeRestartTimerRef.current) {
        clearTimeout(wakeRestartTimerRef.current);
        wakeRestartTimerRef.current = null;
      }
      try {
        wakeRecRef.current?.abort();
      } catch {
        /* ignore */
      }
      wakeRecRef.current = null;
    };
  }, [wakeActive, forceMediaFallback, submitTranscript, startPushToTalk]);

  // Cleanup PTT on unmount
  useEffect(() => {
    return () => {
      try {
        pttRecRef.current?.abort();
      } catch {
        /* ignore */
      }
      pttRecRef.current = null;
      try {
        pttAbortRef.current?.();
      } catch {
        /* ignore */
      }
      pttAbortRef.current = null;
      pttStopRef.current = null;
      pttTranscribingRef.current = false;
    };
  }, []);

  return {
    isListening,
    listeningSeconds,
    micLevel,
    wakeListening,
    startPushToTalk,
    stopListening,
    submitTranscript,
    triggerKill,
    lastError,
  };
}
