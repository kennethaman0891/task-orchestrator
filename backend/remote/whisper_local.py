# ── Voice → text (Whisper, 100% local, no more Discord-typing needed) ──
import os, tempfile, shutil, threading
from typing import Optional

_ffmpeg = shutil.which("ffmpeg")
_whisper = None  # tuple: ("fw", model) or ("ollama", None)
_whisper_model_name: Optional[str] = None
_whisper_lock = threading.Lock()


DEFAULT_STT_LANGUAGE = "en"
DEFAULT_STT_PROMPT = (
    "Hey Task Orchestrator, open terminal, focus Claude, Codex, Gemini, OpenCode, "
    "Qwen, type, edit, delete, clear prompt, press enter, run pytest, workspace."
)


def _resolve_model_name(model_name: Optional[str] = None) -> str:
    return (model_name or os.environ.get("TTO_WHISPER_MODEL", "")).strip() or "small"


def _resolve_language(language: Optional[str] = None) -> Optional[str]:
    """Resolve STT language code. Only returns None (auto-detect) if explicitly 'auto' or ''."""
    raw = language if language is not None else os.environ.get("TTO_STT_LANGUAGE", DEFAULT_STT_LANGUAGE)
    lang = (raw or "").strip().lower()
    if lang in ("", "auto"):
        return None
    return lang


def _resolve_prompt(initial_prompt: Optional[str] = None) -> Optional[str]:
    raw = initial_prompt if initial_prompt is not None else os.environ.get("TTO_STT_PROMPT", DEFAULT_STT_PROMPT)
    return (raw or "").strip() or None


def _get_model(model_name: Optional[str] = None):
    """Thread-safe lazy loader for local faster-whisper (default 'small')."""
    global _whisper, _whisper_model_name
    target = _resolve_model_name(model_name)
    if _whisper is None or (_whisper[0] == "fw" and _whisper_model_name != target):
        try:
            from faster_whisper import WhisperModel
            _whisper = ("fw", WhisperModel(target, device="cpu", compute_type="int8"))
            _whisper_model_name = target
        except Exception:
            _whisper = ("ollama", None)  # fall through to ollama whisper
            _whisper_model_name = None
    return _whisper


def _transcribe_audio(
    path: str,
    model_name: Optional[str] = None,
    language: Optional[str] = None,
    initial_prompt: Optional[str] = None,
) -> str:
    """Transcribe a voice message (opus-encoded .ogg from Discord) to text.
    Completely local — runs Whisper via faster-whisper when present, else
    routes to a local ollama whisper server. No cloud, no keys.
    """
    whisper_lang = _resolve_language(language)
    prompt = _resolve_prompt(initial_prompt)
    with _whisper_lock:
        engine, model = _get_model(model_name)
        if engine == "fw" and model is not None:
            segments, _ = model.transcribe(
                path,
                language=whisper_lang,
                initial_prompt=prompt,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 300},
                condition_on_previous_text=False,
                beam_size=5,
            )
            return " ".join(seg.text.strip() for seg in segments).strip()

    # ollama whisper fallback (local, same box — no cloud)
    try:
        r = _post_ollama_audio(path)
        if r:
            return r.strip()
    except Exception:
        pass
    return ""

def _post_ollama_audio(path: str) -> str:
    """POST the audio to a local ollama whisper model and return text."""
    import urllib.request
    apis = ["http://127.0.0.1:11434/api/generate"]
    # whisper needs the full file; ollama whisper accepts base64 in prompt
    b64 = _base64_file(path)
    body = (
        '{"model":"whisper","prompt":"transcribe this audio","media":["data:'
        'audio/ogg;base64,' + b64 + '"],"stream":false}'
    ).encode("utf-8")
    for api in apis:
        try:
            req = urllib.request.Request(api, data=body, headers={"Content-Type":"application/json"})
            with urllib.request.urlopen(req, timeout=180) as r:
                import json
                j = json.loads(r.read().decode("utf-8", "replace"))
                return (j.get("response") or "").strip()
        except Exception:
            continue
    return ""

def _base64_file(path: str) -> str:
    import base64
    with open(path, "rb") as f:
        return base64.b64encode(f.read()).decode("ascii")
