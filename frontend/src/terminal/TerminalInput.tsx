import { useCallback, useEffect, useRef, useState } from 'react';
import { TerminalManager } from './TerminalManager';
import { isTauri } from './channels';
import { normalizeClaudeFresh } from '../lib/claude';
import { permGuard } from '../lib/permGuard';
import { apiBase } from '../api/base';

/** Shared drop-routing flags (set by TerminalInput, read by App's drop handler). */
declare global {
  interface Window {
    /** True while the cursor is over this command line — App routes OS drops here. */
    __tto_dragOverTerminalInput?: boolean;
    /** Insert shell-escaped paths into the focused command line. */
    __tto_insertIntoTerminalInput?: (paths: string[]) => void;
  }
}

/** Shell-escape an absolute path for use in a shell command line. */
function shellQuote(p: string): string {
  return `'${p.replace(/'/g, `'\\''`)}'`;
}

/**
 * Always-visible prompt bar at the bottom of the focused terminal (workspace
 * view). Type a command + Enter to send it to the PTY — no need to find xterm
 * focus. Also accepts file drops: dragging a file from the File Browser (or
 * the OS) onto this field types its shell-quoted path into the line so the
 * user can see/adjust it before pressing Enter (it does NOT auto-execute).
 *
 * A 🎤 voice button lets you dictate the command instead of typing it. The
 * Tauri webview has NO Web Speech API, so we capture mic audio (getUserMedia),
 * stop on the second click, and POST the blob to the sidecar's
 * /api/voice/transcribe proxy — which uses the speech-to-text provider already
 * configured on this machine (OpenRouter audio model via opencode creds, or a
 * custom TTO_STT_URL). The transcript lands in the field; you press Enter to
 * send it to the terminal's own agent.
 */
export function TerminalInput({ sessionId }: { sessionId: string }) {
  const [val, setVal] = useState('');
  const ref = useRef<HTMLInputElement>(null);

  // ── Voice input: real mic capture → backend STT proxy (WKWebView has no
  // Web Speech API, so SpeechRecognition would never work here) ──
  const [listening, setListening] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  const cleanup = useCallback(() => {
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {
      /* noop */
    }
    streamRef.current = null;
    recRef.current = null;
    chunksRef.current = [];
    setListening(false);
  }, []);

  const transcribe = useCallback(async (blob: Blob, mime: string) => {
    setVoiceBusy(true);
    setVoiceError('');
    try {
      const res = await fetch(`${apiBase()}/api/voice/transcribe`, {
        method: 'POST',
        headers: { 'Content-Type': mime || 'audio/webm' },
        body: blob,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setVoiceError(data?.detail || `Transcription failed (${res.status})`);
        return;
      }
      const text = (data?.text || '').trim();
      if (text) setVal((prev) => (prev ? `${prev} ${text}` : text));
      else setVoiceError('Heard nothing — try again closer to the mic');
    } catch {
      setVoiceError('Transcription failed — is the sidecar running?');
    } finally {
      setVoiceBusy(false);
    }
  }, []);

  const stopListening = useCallback(() => {
    // Stop the recorder; onstop transcribes whatever was captured.
    try {
      recRef.current?.stop();
    } catch {
      cleanup();
    }
  }, [cleanup]);

  const toggleVoice = useCallback(() => {
    if (listening) {
      stopListening();
      return;
    }
    setVoiceError('');
    const mic = permGuard('microphone');
    if (!mic.ok) {
      setVoiceError(mic.reason);
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        streamRef.current = stream;
        const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(
          (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
        );
        let rec: MediaRecorder;
        try {
          rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        } catch {
          cleanup();
          setVoiceError('Audio recording is not supported in this webview');
          return;
        }
        chunksRef.current = [];
        rec.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
        };
        rec.onstop = () => {
          const type = rec.mimeType || mime || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type });
          cleanup();
          if (blob.size > 800) void transcribe(blob, type);
          else setVoiceError('Too short — hold the conversation, then stop');
        };
        recRef.current = rec;
        rec.start();
        setListening(true);
      })
      .catch(() => {
        setVoiceError('Microphone access denied — allow it in System Settings');
      });
  }, [listening, stopListening, transcribe, cleanup]);

  // Stop listening when the input unmounts.
  useEffect(() => {
    return () => stopListening();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = useCallback(() => {
    if (!val || !isTauri()) return;
    // Append \r (Enter) — same as typing in a real terminal.
    // Guarantee Claude Code launches a fresh session (strip resume) before
    // the full line reaches the native PTY (which bypasses the backend
    // normalizer in Tauri mode).
    const normalized = normalizeClaudeFresh(val + '\r');
    TerminalManager.write(sessionId, normalized);
    setVal('');
    ref.current?.focus();
  }, [val, sessionId]);

  /** Pull the dropped path out of whatever drag format the source used. */
  const extractDropPaths = useCallback((dt: DataTransfer): string[] => {
    // Sidebar / File Browser drags use these two formats with the absolute path.
    const custom = dt.getData('application/x-tto-file');
    if (custom) return [custom.trim()];
    const text = dt.getData('text/plain');
    if (text) {
      // URLs get dropped as text/plain too; only take plain filesystem paths.
      if (!/^[a-z]+:\/\//i.test(text.trim())) return [text.trim()];
    }
    // OS file drags (browser/webview fallback where dataTransfer.files is set).
    const files = Array.from(dt.files || [])
      .map((f: any) => f.path || f.name)
      .filter(Boolean);
    return files;
  }, []);

  /** Append shell-quoted paths (joined with spaces) to the field. */
  const insertPaths = useCallback((paths: string[]) => {
    if (paths.length === 0) return;
    const escaped = paths.map(shellQuote).join(' ');
    setVal((prev) => (prev.endsWith(' ') || prev === '' ? prev + escaped : prev + ' ' + escaped));
  }, []);

  const markDragActive = useCallback((active: boolean) => {
    if (typeof window !== 'undefined') window.__tto_dragOverTerminalInput = active;
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLFormElement>) => {
      e.preventDefault();
      e.stopPropagation();
      markDragActive(false);
      insertPaths(extractDropPaths(e.dataTransfer));
      ref.current?.focus();
    },
    [extractDropPaths, insertPaths, markDragActive],
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent<HTMLFormElement>) => {
      // Allow the drop (and keep the cursor a copy rather than 'no-drop').
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      markDragActive(true);
    },
    [markDragActive],
  );

  const handleDragLeave = useCallback(() => markDragActive(false), [markDragActive]);

  // Expose the shared "insert into the focused command line" function so App's
  // window-level / tauri://drag-drop handler can route OS file drops here.
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.__tto_insertIntoTerminalInput = insertPaths;
    }
    return () => markDragActive(false);
  }, [insertPaths, markDragActive]);

  if (!isTauri()) return null;

  return (
    <form
      className={`ws-input${listening ? ' listening' : ''}`}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
    >
      <span className="ws-input-prompt">❯</span>
      <input
        ref={ref}
        className="ws-input-field"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        placeholder={
          voiceBusy
            ? 'transcribing…'
            : listening
              ? 'Listening… click 🔴 to finish'
              : 'type a command… (or drop a file in)'
        }
        spellCheck={false}
        autoComplete="off"
      />
      {voiceError && (
        <span className="ws-input-voice-error" title={voiceError}>
          {voiceError}
        </span>
      )}
      <button
        type="button"
        className={`ws-input-voice${listening ? ' listening' : ''}${voiceBusy ? ' busy' : ''}`}
        onClick={toggleVoice}
        disabled={voiceBusy}
        title={
          voiceBusy
            ? 'Transcribing…'
            : listening
              ? 'Stop and transcribe'
              : 'Speak a command instead of typing'
        }
        aria-label={listening ? 'Stop voice input' : 'Voice command input'}
      >
        {voiceBusy ? (
          /* Transcribing: spinner */
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true" className="ws-mic-spin">
            <path d="M12 3a9 9 0 1 0 9 9" />
          </svg>
        ) : listening ? (
          /* Listening: solid stop dot */
          <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="6" fill="currentColor" />
          </svg>
        ) : (
          /* Idle: clean mic glyph */
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="9" y="2.5" width="6" height="11" rx="3" />
            <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5M8.5 21.5h7" />
          </svg>
        )}
      </button>
    </form>
  );
}
