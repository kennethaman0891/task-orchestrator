"""Wake-word configuration, 5-sample enrollment & calibration service.

Persists state in ``~/.DPO/wake_models/`` (or ``SKYDIVE_WAKE_DIR``), gracefully
detecting optional native wake-word engines (``sherpa_onnx``, ``openwakeword``)
via ``importlib.util.find_spec`` without ever crashing when absent.
"""
from __future__ import annotations

import base64
import importlib
import importlib.util
import json
import os
import struct
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

DEFAULT_PHRASE = "Hey Task Orchestrator"
DEFAULT_SENSITIVITY = 0.72
DEFAULT_SPEAKER_LOCK = True
DEFAULT_WAKE_CHIME = True
MAX_SLOTS = 5


def get_wake_dir(base_dir: Optional[Path] = None) -> Path:
    """Resolve ``~/.DPO/wake_models`` and ensure subdirectories exist."""
    if base_dir is not None:
        root = Path(base_dir)
    else:
        override = (os.environ.get("SKYDIVE_WAKE_DIR") or "").strip()
        root = Path(override) if override else (Path.home() / ".DPO" / "wake_models")
    root.mkdir(parents=True, exist_ok=True)
    (root / "samples").mkdir(parents=True, exist_ok=True)
    return root


def _detect_engines(wake_dir: Path) -> Dict[str, bool]:
    importlib.invalidate_caches()
    sherpa_ok = importlib.util.find_spec("sherpa_onnx") is not None
    oww_ok = importlib.util.find_spec("openwakeword") is not None

    piper_dirs = [
        wake_dir,
        Path.home() / ".DPO" / "piper",
        Path.home() / ".local" / "share" / "piper",
        Path(__file__).resolve().parent.parent / "voice" / "models",
    ]
    piper_present = False
    for d in piper_dirs:
        try:
            if d.is_dir() and any(p.suffix == ".onnx" for p in d.iterdir()):
                piper_present = True
                break
        except OSError:
            continue

    return {
        "sherpa_onnx_available": sherpa_ok,
        "openwakeword_available": oww_ok,
        "piper_model_present": piper_present,
    }


def _default_config(engines: Dict[str, bool]) -> Dict[str, Any]:
    if engines["sherpa_onnx_available"]:
        default_engine = "sherpa-onnx"
    elif engines["openwakeword_available"]:
        default_engine = "openwakeword"
    else:
        default_engine = "browser-hybrid"
    return {
        "phrase": DEFAULT_PHRASE,
        "engine": default_engine,
        "sensitivity": DEFAULT_SENSITIVITY,
        "speaker_lock": DEFAULT_SPEAKER_LOCK,
        "wake_chime": DEFAULT_WAKE_CHIME,
        "samples_meta": {},
        "calibration": {
            "calibrated": False,
            "timestamp": None,
            "recommended_threshold": DEFAULT_SENSITIVITY,
            "keywords_file": None,
            "sample_count": 0,
        },
    }


def _load_config(wake_dir: Path, engines: Dict[str, bool]) -> Dict[str, Any]:
    cfg_path = wake_dir / "config.json"
    cfg = _default_config(engines)
    if cfg_path.exists():
        try:
            raw = json.loads(cfg_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                cfg.update(raw)
        except (OSError, json.JSONDecodeError):
            pass
    if not isinstance(cfg.get("samples_meta"), dict):
        cfg["samples_meta"] = {}
    if not isinstance(cfg.get("calibration"), dict):
        cfg["calibration"] = _default_config(engines)["calibration"]
    return cfg


def _save_config(wake_dir: Path, cfg: Dict[str, Any]) -> None:
    cfg_path = wake_dir / "config.json"
    tmp = wake_dir / "config.json.tmp"
    tmp.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(cfg_path)


def _minimal_wav_bytes(sample_rate: int = 16000, duration_ms: int = 50) -> bytes:
    """Create a minimal silent PCM16 mono WAV buffer for calibration metadata."""
    num_samples = max(1, int(sample_rate * duration_ms / 1000))
    data_size = num_samples * 2
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_size,
        b"WAVE",
        b"fmt ",
        16,
        1,  # PCM
        1,  # mono
        sample_rate,
        sample_rate * 2,
        2,
        16,
        b"data",
        data_size,
    )
    return header + (b"\x00" * data_size)


def _slot_status_list(wake_dir: Path, cfg: Dict[str, Any]) -> List[Dict[str, Any]]:
    samples_dir = wake_dir / "samples"
    meta = cfg.get("samples_meta") or {}
    slots: List[Dict[str, Any]] = []
    for slot in range(1, MAX_SLOTS + 1):
        wav_path = samples_dir / f"slot_{slot}.wav"
        slot_meta = meta.get(str(slot)) or {}
        if wav_path.exists():
            stat = wav_path.stat()
            slots.append(
                {
                    "slot": slot,
                    "enrolled": True,
                    "label": str(slot_meta.get("label") or f"Sample {slot}"),
                    "timestamp": float(slot_meta.get("timestamp") or stat.st_mtime),
                    "size_bytes": int(stat.st_size),
                    "path": str(wav_path),
                }
            )
        else:
            slots.append(
                {
                    "slot": slot,
                    "enrolled": False,
                    "label": f"Sample {slot}",
                    "timestamp": None,
                    "size_bytes": 0,
                    "path": None,
                }
            )
    return slots


def get_wake_status(base_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Return wake-word engine availability, config, enrolled slots, and calibration status."""
    wake_dir = get_wake_dir(base_dir)
    engines = _detect_engines(wake_dir)
    cfg = _load_config(wake_dir, engines)
    samples = _slot_status_list(wake_dir, cfg)
    enrolled_count = sum(1 for s in samples if s["enrolled"])
    calibration = dict(cfg.get("calibration") or {})
    return {
        **engines,
        "phrase": str(cfg.get("phrase") or DEFAULT_PHRASE),
        "engine": str(cfg.get("engine") or "browser-hybrid"),
        "sensitivity": float(cfg.get("sensitivity", DEFAULT_SENSITIVITY)),
        "speaker_lock": bool(cfg.get("speaker_lock", DEFAULT_SPEAKER_LOCK)),
        "wake_chime": bool(cfg.get("wake_chime", DEFAULT_WAKE_CHIME)),
        "samples": samples,
        "enrolled_count": enrolled_count,
        "max_slots": MAX_SLOTS,
        "calibrated": bool(calibration.get("calibrated", False)),
        "calibration": calibration,
        "storage_dir": str(wake_dir),
    }


def update_wake_config(
    phrase: Optional[str] = None,
    engine: Optional[str] = None,
    sensitivity: Optional[float] = None,
    speaker_lock: Optional[bool] = None,
    wake_chime: Optional[bool] = None,
    base_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    """Update persisted wake-word settings and return the new status."""
    wake_dir = get_wake_dir(base_dir)
    engines = _detect_engines(wake_dir)
    cfg = _load_config(wake_dir, engines)

    if phrase is not None and phrase.strip():
        cfg["phrase"] = phrase.strip()
    if engine is not None and engine.strip():
        cfg["engine"] = engine.strip()
    if sensitivity is not None:
        cfg["sensitivity"] = round(max(0.1, min(0.99, float(sensitivity))), 3)
    if speaker_lock is not None:
        cfg["speaker_lock"] = bool(speaker_lock)
    if wake_chime is not None:
        cfg["wake_chime"] = bool(wake_chime)

    _save_config(wake_dir, cfg)
    return get_wake_status(base_dir=wake_dir)


def enroll_sample(
    slot: int,
    audio_b64: str = "",
    label: str = "",
    base_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    """Decode base64 audio (or calibration metadata) and save ``slot_{slot}.wav``."""
    if not isinstance(slot, int) or slot < 1 or slot > MAX_SLOTS:
        raise ValueError(f"slot must be an integer between 1 and {MAX_SLOTS}")

    wake_dir = get_wake_dir(base_dir)
    engines = _detect_engines(wake_dir)
    cfg = _load_config(wake_dir, engines)

    raw_b64 = (audio_b64 or "").strip()
    if raw_b64:
        if "," in raw_b64 and raw_b64.lower().startswith("data:"):
            raw_b64 = raw_b64.split(",", 1)[1]
        try:
            audio_bytes = base64.b64decode(raw_b64, validate=True)
        except Exception as exc:
            raise ValueError(f"Invalid base64 audio payload: {exc}") from exc
        if not audio_bytes:
            audio_bytes = _minimal_wav_bytes()
    else:
        audio_bytes = _minimal_wav_bytes()

    wav_path = wake_dir / "samples" / f"slot_{slot}.wav"
    wav_path.write_bytes(audio_bytes)

    now = time.time()
    cfg.setdefault("samples_meta", {})[str(slot)] = {
        "label": (label or "").strip() or f"Sample {slot}",
        "timestamp": now,
        "size_bytes": len(audio_bytes),
    }
    _save_config(wake_dir, cfg)

    status = get_wake_status(base_dir=wake_dir)
    slot_info = next((s for s in status["samples"] if s["slot"] == slot), None)
    return {
        "ok": True,
        "slot": slot_info,
        "enrolled_count": status["enrolled_count"],
        "status": status,
    }


def clear_samples(base_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Remove all enrolled wake-word samples and reset calibration state."""
    wake_dir = get_wake_dir(base_dir)
    engines = _detect_engines(wake_dir)
    cfg = _load_config(wake_dir, engines)

    samples_dir = wake_dir / "samples"
    for slot in range(1, MAX_SLOTS + 1):
        wav_path = samples_dir / f"slot_{slot}.wav"
        try:
            if wav_path.exists():
                wav_path.unlink()
        except OSError:
            pass

    cfg["samples_meta"] = {}
    cfg["calibration"] = {
        "calibrated": False,
        "timestamp": None,
        "recommended_threshold": float(cfg.get("sensitivity", DEFAULT_SENSITIVITY)),
        "keywords_file": None,
        "sample_count": 0,
    }
    _save_config(wake_dir, cfg)
    return get_wake_status(base_dir=wake_dir)


def _format_sherpa_keyword_line(phrase: str, threshold: float) -> str:
    """Format a wake phrase for sherpa-onnx KWS ``keywords.txt``."""
    tokens = [tok.upper() for tok in phrase.strip().split() if tok]
    token_str = " ".join(tokens) if tokens else "HEY TASK ORCHESTRATOR"
    return f"{token_str} :{threshold:.2f} #{phrase.strip()}\n"


def calibrate_wakeword(base_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Validate enrolled samples, write ``keywords.txt``, and compute threshold."""
    wake_dir = get_wake_dir(base_dir)
    engines = _detect_engines(wake_dir)
    cfg = _load_config(wake_dir, engines)
    samples = _slot_status_list(wake_dir, cfg)
    enrolled = [s for s in samples if s["enrolled"] and s["size_bytes"] > 0]

    if not enrolled:
        return {
            "ok": False,
            "calibrated": False,
            "error": "No wake-word samples enrolled. Record at least 1 sample (5 recommended).",
            "sample_count": 0,
            "recommended_threshold": float(cfg.get("sensitivity", DEFAULT_SENSITIVITY)),
            "keywords_file": None,
        }

    sizes = [s["size_bytes"] for s in enrolled]
    avg_size = sum(sizes) / len(sizes)
    variance = sum((sz - avg_size) ** 2 for sz in sizes) / len(sizes)
    cv = (variance ** 0.5) / avg_size if avg_size > 0 else 0.0

    # More samples + tighter consistency allow a slightly sharper threshold.
    base_threshold = float(cfg.get("sensitivity", DEFAULT_SENSITIVITY))
    coverage_bonus = min(0.05, 0.01 * len(enrolled))
    consistency_adj = -0.02 if cv > 0.35 else 0.01
    recommended = round(max(0.50, min(0.92, base_threshold + coverage_bonus + consistency_adj)), 3)

    phrase = str(cfg.get("phrase") or DEFAULT_PHRASE)
    keywords_path = wake_dir / "keywords.txt"
    keywords_path.write_text(_format_sherpa_keyword_line(phrase, recommended), encoding="utf-8")

    now = time.time()
    report = {
        "ok": True,
        "calibrated": True,
        "timestamp": now,
        "phrase": phrase,
        "sample_count": len(enrolled),
        "recommended_slots": MAX_SLOTS,
        "avg_sample_bytes": round(avg_size, 1),
        "consistency_cv": round(cv, 4),
        "recommended_threshold": recommended,
        "keywords_file": str(keywords_path),
        "engine": str(cfg.get("engine") or "browser-hybrid"),
        "speaker_lock": bool(cfg.get("speaker_lock", DEFAULT_SPEAKER_LOCK)),
    }
    cfg["calibration"] = report
    _save_config(wake_dir, cfg)
    return report
