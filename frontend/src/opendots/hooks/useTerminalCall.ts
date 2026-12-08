'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { jarvisManager } from '@/jarvis/agent/JarvisManager';
import { sessionContextStore } from '@/jarvis/contextStore';
import { speechCoordinator } from '@/jarvis/speechCoordinator';
import { apiBase } from '@/lib/api';
import { requestSessionSuggestion } from '@/jarvis/sessionSuggest';
import type { DetectedTerminalPrompt } from '@/jarvis/terminalPromptDetector';
import type { UnifiedTerminal } from '@/types';

export interface UseTerminalCallOptions {
  terminalId: string;
  onSaved?: () => void;
  /** Foreground call may silently compute a suggested task on the card without speaking it aloud. */
  suggest?: boolean;
  entry?: UnifiedTerminal;
}

export type CallStatus = 'idle' | 'connecting' | 'active' | 'ending';
export type CallPhase = 'listening' | 'thinking' | 'speaking';

export interface UseTerminalCallReturn {
  status: CallStatus;
  phase: CallPhase;
  startedAt: number;
  muted: boolean;
  speakerMuted: boolean;
  volume: number;
  setVolume: (v: number) => void;
  volumeUp: (step?: number) => void;
  volumeDown: (step?: number) => void;
  userCaption: string;
  caption: string;
  error: string | null;
  pendingPrompt?: DetectedTerminalPrompt | null;
  selectPromptOption?: (optionKey: string) => Promise<void>;
  sendTask: (text: string) => Promise<void>;
  toggleMute: () => void;
  toggleSpeaker: () => void;
  end: () => Promise<void>;
}

export function useTerminalCall({
  terminalId,
  onSaved,
  suggest = false,
  entry,
}: UseTerminalCallOptions): UseTerminalCallReturn {
  const [status, setStatus] = useState<CallStatus>('connecting');
  const [phase, setPhase] = useState<CallPhase>('listening');
  const [startedAt, setStartedAt] = useState<number>(0);
  const [muted, setMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [volume, setVolumeState] = useState<number>(() => speechCoordinator.getSavedVolume());
  const [userCaption, setUserCaption] = useState('');
  const [caption, setCaption] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<DetectedTerminalPrompt | null>(
    () => jarvisManager.getAgent(terminalId).pendingPrompt,
  );

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const isRecordingRef = useRef(false);
  const speechStartedAtRef = useRef<number>(0);
  const turnInFlightRef = useRef(false);
  const activeRef = useRef(true);
  const phaseRef = useRef<CallPhase>('listening');
  const suggestRef = useRef(suggest);
  const entryRef = useRef(entry);
  const mutedRef = useRef(false);
  const speakerMutedRef = useRef(false);
  const volumeRef = useRef(volume);

  phaseRef.current = phase;
  suggestRef.current = suggest;
  entryRef.current = entry;
  mutedRef.current = muted;
  speakerMutedRef.current = speakerMuted;
  volumeRef.current = volume;

  const setVolume = useCallback((v: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(v)));
    setVolumeState(clamped);
    volumeRef.current = clamped;
    try {
      localStorage.setItem('tto_call_volume', String(clamped));
    } catch {}
    if (clamped > 0 && speakerMutedRef.current) {
      setSpeakerMuted(false);
      speakerMutedRef.current = false;
      jarvisManager.setTerminalSpeakerMuted(terminalId, false);
    }
  }, [terminalId]);

  const volumeUp = useCallback((step = 10) => {
    setVolume(volumeRef.current + step);
  }, [setVolume]);

  const volumeDown = useCallback((step = 10) => {
    setVolume(volumeRef.current - step);
  }, [setVolume]);

  const stopBotSpeech = useCallback(() => {
    speechCoordinator.stopAll();
    if (activeRef.current && !turnInFlightRef.current) {
      setPhase('listening');
    }
  }, []);

  /**
   * Synchronized, echo-guarded TTS playback via SpeechCoordinator.
   * Resolves when macOS `/usr/bin/say` (or WebSpeech fallback) finishes speaking,
   * preventing self-barge-in and mid-sentence cutoffs.
   */
  const speakResponse = useCallback(
    async (text: string, alertKey?: string) => {
      if (typeof window === 'undefined' || !activeRef.current) return;
      const cleanText = text.trim();
      if (speakerMutedRef.current || !cleanText || volumeRef.current <= 0) {
        if (activeRef.current && !turnInFlightRef.current) {
          setPhase('listening');
        }
        return;
      }

      await speechCoordinator.speak(cleanText, {
        terminalId,
        alertKey,
        volume: volumeRef.current,
        muted: speakerMutedRef.current,
        onStart: () => {
          if (activeRef.current) setPhase('speaking');
        },
        onEnd: () => {
          if (activeRef.current && !turnInFlightRef.current) {
            setPhase('listening');
          }
        },
      });
    },
    [terminalId],
  );

  // Serialized conversational turn processor (prevents overlapping STT/LLM races)
  const handleTurn = useCallback(
    async (speechText: string, source: 'voice' | 'typed' = 'voice') => {
      const text = speechText.trim();
      if (!text || !activeRef.current) return;
      if (turnInFlightRef.current && source === 'voice') return;

      turnInFlightRef.current = true;
      speechCoordinator.stopAll();
      setPhase('thinking');
      setUserCaption(text);
      setError(null);

      try {
        const agent = jarvisManager.getAgent(terminalId);
        const res = await agent.processVoiceTurn(text, { source });

        if (activeRef.current) {
          setCaption(res.response);
          setPendingPrompt(agent.pendingPrompt);
          turnInFlightRef.current = false;
          await speakResponse(res.response);
        }
      } catch (err: any) {
        turnInFlightRef.current = false;
        if (activeRef.current) {
          const errText = `Could not process instruction: ${err?.message || err}`;
          setCaption(errText);
          await speakResponse(errText);
        }
      } finally {
        turnInFlightRef.current = false;
      }
    },
    [terminalId, speakResponse],
  );

  // Directly select a choice option (via chip click or voice helper)
  const selectPromptOption = useCallback(
    async (optionKey: string) => {
      await handleTurn(optionKey, 'typed');
    },
    [handleTurn],
  );

  // Initialize Call, Echo-Guarded VAD & Silent Observation Loop
  useEffect(() => {
    activeRef.current = true;
    let cleanupVad: (() => void) | null = null;
    let cleanupObservation: (() => void) | null = null;

    async function initCall() {
      try {
        setStatus('connecting');
        setError(null);

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        if (!activeRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        mediaStreamRef.current = stream;
        const agent = jarvisManager.getAgent(terminalId);
        setStartedAt(agent.callStartedAt || Date.now());
        setStatus('active');
        setPhase('listening');

        const ctx = sessionContextStore.get(terminalId);
        const terminalName = (ctx?.terminalName || '').trim() || `Terminal ${terminalId.slice(0, 6)}`;
        const cliLabel = ctx?.cliName || agent.workingMemory.cli || 'Terminal';

        // Greet once per call session (do not repeat on multi-call tab switches!)
        if (!agent.hasGreetedInCall) {
          agent.hasGreetedInCall = true;
          if (agent.pendingPrompt) {
            setPendingPrompt(agent.pendingPrompt);
            setCaption(agent.pendingPrompt.spokenPrompt);
            void speakResponse(agent.pendingPrompt.spokenPrompt, agent.pendingPrompt.id);
          } else {
            const greeting = `Connected to ${terminalName} running ${cliLabel}. Monitoring silently — speak anytime.`;
            setCaption(greeting);
            void speakResponse(greeting);
          }
        } else {
          setCaption(
            agent.pendingPrompt
              ? agent.pendingPrompt.spokenPrompt
              : `Monitoring ${terminalName} (${cliLabel}). Speak anytime.`,
          );
        }

        // Single Unified AudioContext VAD + MediaRecorder -> /api/voice/transcribe
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const audioCtx = new AudioCtx();
          audioContextRef.current = audioCtx;
          if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
          }
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.6;
          source.connect(analyser);

          const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm')
              ? 'audio/webm'
              : MediaRecorder.isTypeSupported('audio/mp4')
                ? 'audio/mp4'
                : '';

          const startFreshUtteranceRecorder = () => {
            if (!activeRef.current || isRecordingRef.current) return;
            const chunks: Blob[] = [];
            audioChunksRef.current = chunks;
            const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
            mediaRecorderRef.current = recorder;

            recorder.ondataavailable = (e) => {
              if (e.data && e.data.size > 0) {
                chunks.push(e.data);
              }
            };

            recorder.onstop = async () => {
              const durationMs = Date.now() - speechStartedAtRef.current;
              if (!activeRef.current) return;

              // Ignore audio captured if Jarvis started speaking during capture
              if (speechCoordinator.isSpeaking() || turnInFlightRef.current) {
                setUserCaption('');
                return;
              }

              const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
              // Short words like "yes", "no", "1", "stop" can be ~800-2500 bytes! Only skip empty headers (< 550B or < 160ms)
              if (blob.size < 550 || durationMs < 160) {
                setUserCaption('');
                if (activeRef.current && !speechCoordinator.isSpeaking()) {
                  setPhase('listening');
                }
                return;
              }

              try {
                turnInFlightRef.current = true;
                setPhase('thinking');
                setUserCaption('Transcribing...');

                const res = await fetch(`${apiBase()}/api/voice/transcribe`, {
                  method: 'POST',
                  headers: { 'Content-Type': blob.type || 'audio/webm' },
                  body: blob,
                });

                if (res.ok) {
                  const data = await res.json();
                  const text = (data.text || '').trim();
                  // Filter common Whisper silence hallucinations on room noise
                  const isHallucination =
                    /^(?:thank you\.?|thanks for watching\.?|you|bye\.?|\.+|\s*)$/i.test(text) && durationMs < 450;

                  if (text && !isHallucination) {
                    turnInFlightRef.current = false;
                    await handleTurn(text, 'voice');
                    return;
                  }
                } else if (res.status === 503) {
                  setError('Speech-to-text is not configured. Use the text input below or add TTO_GROQ_API_KEY.');
                }

                turnInFlightRef.current = false;
                setUserCaption('');
                if (activeRef.current && !speechCoordinator.isSpeaking()) {
                  setPhase('listening');
                }
              } catch (err) {
                console.warn('[useTerminalCall] Transcription error:', err);
                turnInFlightRef.current = false;
                setUserCaption('');
                if (activeRef.current && !speechCoordinator.isSpeaking()) {
                  setPhase('listening');
                }
              }
            };

            try {
              isRecordingRef.current = true;
              speechStartedAtRef.current = Date.now();
              setUserCaption('Listening…');
              recorder.start(100);
            } catch {
              isRecordingRef.current = false;
            }
          };

          const stopActiveRecorder = () => {
            if (!isRecordingRef.current) return;
            isRecordingRef.current = false;
            const rec = mediaRecorderRef.current;
            mediaRecorderRef.current = null;
            if (rec && rec.state !== 'inactive') {
              try {
                rec.stop();
              } catch {}
            }
          };

          // Adaptive Echo-Guarded VAD Polling Loop (every 80ms)
          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          let silenceStartTime: number | null = null;
          let noiseFloor = 12;
          const SILENCE_DURATION_MS = 820;
          const MAX_UTTERANCE_MS = 18_000;

          const vadInterval = setInterval(() => {
            if (!activeRef.current || mutedRef.current) {
              if (isRecordingRef.current) stopActiveRecorder();
              return;
            }

            // CRITICAL ECHO GUARD: Never trigger mic recording while Jarvis is speaking
            // or during the post-speech speaker reverb window, nor while a turn is thinking!
            if (speechCoordinator.isInEchoGuardWindow(420) || turnInFlightRef.current) {
              silenceStartTime = null;
              if (isRecordingRef.current) {
                // Discard partial recording contaminated by bot speech
                isRecordingRef.current = false;
                const rec = mediaRecorderRef.current;
                mediaRecorderRef.current = null;
                if (rec && rec.state !== 'inactive') {
                  rec.ondataavailable = null;
                  rec.onstop = null;
                  try {
                    rec.stop();
                  } catch {}
                }
                setUserCaption('');
              }
              return;
            }

            analyser.getByteFrequencyData(dataArray);
            // Focus on human speech frequency bins (approx 100Hz - 4kHz)
            const speechBins = Math.min(dataArray.length, 64);
            let sum = 0;
            for (let i = 2; i < speechBins; i++) {
              sum += dataArray[i];
            }
            const avg = sum / Math.max(1, speechBins - 2);

            if (!isRecordingRef.current) {
              // Slowly adapt ambient noise floor when idle
              noiseFloor = noiseFloor * 0.92 + Math.min(avg, 35) * 0.08;
            }
            const speechThreshold = Math.max(22, Math.min(48, noiseFloor + 14));

            if (avg > speechThreshold) {
              silenceStartTime = null;
              if (!isRecordingRef.current) {
                startFreshUtteranceRecorder();
              } else if (Date.now() - speechStartedAtRef.current > MAX_UTTERANCE_MS) {
                stopActiveRecorder();
              }
            } else if (isRecordingRef.current) {
              if (silenceStartTime === null) {
                silenceStartTime = Date.now();
              } else if (Date.now() - silenceStartTime > SILENCE_DURATION_MS) {
                silenceStartTime = null;
                stopActiveRecorder();
              }
            }
          }, 80);

          cleanupVad = () => {
            clearInterval(vadInterval);
            stopActiveRecorder();
            try {
              audioCtx.close();
            } catch {}
          };
        }

        // Real-time Silent Terminal Observation Loop:
        // Speaks ONLY when a CLI requests permission, asks a question, or finishes a user-dispatched task!
        const observationInterval = setInterval(() => {
          if (!activeRef.current) return;
          const liveAgent = jarvisManager.getAgent(terminalId);
          const obs = liveAgent.checkTerminalObservation();

          if (obs.prompt) {
            setPendingPrompt(obs.prompt);
            if (obs.isNewPrompt && !turnInFlightRef.current) {
              setCaption(obs.prompt.spokenPrompt);
              void speakResponse(obs.prompt.spokenPrompt, obs.prompt.id);
            }
          } else {
            setPendingPrompt((prev) => (prev ? null : prev));
          }

          if (obs.isCompleted && !turnInFlightRef.current) {
            const summary = obs.completedSummary || 'Task completed.';
            const nameNow = (sessionContextStore.get(terminalId)?.terminalName || terminalName).trim();
            const completionMsg = `Task in ${nameNow} finished.`;
            setCaption(`✓ ${completionMsg} (${summary})`);
            void speakResponse(completionMsg);
          }
        }, 650);

        // Silent background next-task suggestion (updates card text ONLY — never blurts unprompted speech!)
        const suggestInterval = setInterval(() => {
          if (!activeRef.current || !suggestRef.current) return;
          if (phaseRef.current !== 'listening' || turnInFlightRef.current) return;
          const live = sessionContextStore.get(terminalId);
          void requestSessionSuggestion({
            terminalId,
            entry: entryRef.current,
            cwd: live?.cwd,
            cliName: live?.cliName,
          });
        }, 25_000);

        cleanupObservation = () => {
          clearInterval(observationInterval);
          clearInterval(suggestInterval);
        };
      } catch (err: any) {
        if (activeRef.current) {
          setStatus('active');
          setPhase('listening');
          setError(`Microphone unavailable (${err?.message || 'permission denied'}). You can still send tasks below.`);
        }
      }
    }

    void initCall();

    return () => {
      activeRef.current = false;
      cleanupVad?.();
      cleanupObservation?.();
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
    };
  }, [terminalId, handleTurn, speakResponse]);

  // Toggle Mute Microphone
  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getAudioTracks().forEach((t) => {
          t.enabled = !next;
        });
      }
      if (next) {
        setUserCaption('');
      }
      return next;
    });
  }, []);

  // Toggle Speaker Audio Output
  const toggleSpeaker = useCallback(() => {
    setSpeakerMuted((prev) => {
      const next = !prev;
      speakerMutedRef.current = next;
      jarvisManager.setTerminalSpeakerMuted(terminalId, next);
      if (next) {
        stopBotSpeech();
      }
      return next;
    });
  }, [terminalId, stopBotSpeech]);

  // End Call
  const end = useCallback(async () => {
    setStatus('ending');
    activeRef.current = false;
    stopBotSpeech();

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
    if (audioContextRef.current) {
      try {
        audioContextRef.current.close();
      } catch {}
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }

    jarvisManager.endCall(terminalId);
    onSaved?.();
    setStatus('idle');
  }, [terminalId, onSaved, stopBotSpeech]);

  const sendTypedTask = useCallback(
    async (text: string) => {
      await handleTurn(text, 'typed');
    },
    [handleTurn],
  );

  return {
    status,
    phase,
    startedAt,
    muted,
    speakerMuted,
    volume,
    setVolume,
    volumeUp,
    volumeDown,
    userCaption,
    caption,
    error,
    pendingPrompt,
    selectPromptOption,
    sendTask: sendTypedTask,
    toggleMute,
    toggleSpeaker,
    end,
  };
}
