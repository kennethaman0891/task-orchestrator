"""FastAPI router for Skydive / Freefall Wake-Word, Skills, Planner & Audit."""
from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from skydive import audit as skydive_audit
from skydive import brain as skydive_brain
from skydive import planner as skydive_planner
from skydive import skills as skydive_skills
from skydive import wakeword as skydive_wakeword

router = APIRouter(prefix="/api/skydive", tags=["skydive"])


_DEFAULT_SKYDIVE_CONFIG: Dict[str, Any] = {
    "operating_mode": "hands_free",
    "dry_run": False,
    "allow_cloud_fallback": False,
    "brain_model": "",
    "brain_runtime": "",
    "app_allowlist": [],
    "wake_phrase": "Hey Task Orchestrator",
    "enabled": True,
}


def _get_skydive_config_path() -> Path:
    override = (os.environ.get("SKYDIVE_CONFIG_PATH") or "").strip()
    return Path(override) if override else (Path.home() / ".DPO" / "skydive_config.json")


def _load_skydive_config() -> Dict[str, Any]:
    path = _get_skydive_config_path()
    config = dict(_DEFAULT_SKYDIVE_CONFIG)
    if path.exists():
        try:
            raw = json.loads(path.read_text(encoding="utf-8") or "{}")
            if isinstance(raw, dict):
                for key in _DEFAULT_SKYDIVE_CONFIG:
                    if key in raw and raw[key] is not None:
                        config[key] = raw[key]
        except (OSError, json.JSONDecodeError):
            pass
    return config


def _save_skydive_config(updates: Dict[str, Any]) -> Dict[str, Any]:
    path = _get_skydive_config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    config = _load_skydive_config()
    for key in _DEFAULT_SKYDIVE_CONFIG:
        if key in updates and updates[key] is not None:
            config[key] = updates[key]
    tmp_path = path.with_suffix(".tmp")
    tmp_path.write_text(json.dumps(config, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp_path, path)
    return config


class SkydiveConfigRequest(BaseModel):
    operating_mode: Optional[str] = None
    dry_run: Optional[bool] = None
    allow_cloud_fallback: Optional[bool] = None
    brain_model: Optional[str] = None
    brain_runtime: Optional[str] = None
    app_allowlist: Optional[List[str]] = None
    wake_phrase: Optional[str] = None
    enabled: Optional[bool] = None


class WakeConfigRequest(BaseModel):
    phrase: Optional[str] = None
    engine: Optional[str] = None
    sensitivity: Optional[float] = None
    speaker_lock: Optional[bool] = None
    wake_chime: Optional[bool] = None


class WakeEnrollRequest(BaseModel):
    slot: int = Field(..., ge=1, le=5)
    audio_b64: str = ""
    label: str = ""


class SkillSaveRequest(BaseModel):
    id: Optional[str] = None
    name: str
    trigger_phrase: str
    description: str = ""
    steps: List[Dict[str, Any]] = Field(default_factory=list)


class PlanRequest(BaseModel):
    transcript: str
    context: Dict[str, Any] = Field(default_factory=dict)
    allow_ollama: bool = True
    allow_cloud: Optional[bool] = None
    preferred_model: Optional[str] = None
    preferred_runtime: Optional[str] = None


class AuditEventRequest(BaseModel):
    type: str = "client_event"
    transcript: Optional[str] = None
    source: Optional[str] = None
    status: Optional[str] = None
    details: Dict[str, Any] = Field(default_factory=dict)


@router.get("/status")
async def get_status(force_refresh: bool = Query(False)) -> Dict[str, Any]:
    """Return overall Skydive engine status (wake-word, skills, audit, config, brain)."""
    wake = skydive_wakeword.get_wake_status()
    all_skills = skydive_skills.list_skills()
    recent_events = skydive_audit.list_events(limit=5)
    brain_status = await asyncio.to_thread(
        skydive_brain.get_local_brain_status,
        force_refresh=force_refresh,
    )
    return {
        "ok": True,
        "wake": wake,
        "skills_count": len(all_skills),
        "recent_audit_count": len(recent_events),
        "config": _load_skydive_config(),
        "brain": brain_status,
    }


@router.post("/warmup")
async def post_warmup() -> Dict[str, Any]:
    """Pre-load the active Skydive Ollama Brain model into GPU memory."""
    cfg = _load_skydive_config()
    preferred = str(cfg.get("brain_model") or "").strip() or None
    result = await asyncio.to_thread(
        skydive_brain.warmup_local_brain,
        preferred_model=preferred,
    )
    return result


@router.post("/config")
async def post_skydive_config(req: SkydiveConfigRequest) -> Dict[str, Any]:
    """Persist Skydive runtime configuration in ~/.DPO/skydive_config.json."""
    updates = req.model_dump(exclude_none=True)
    config = _save_skydive_config(updates)
    skydive_audit.log_event(
        {
            "type": "skydive_config_updated",
            "keys": sorted(updates.keys()),
            "operating_mode": config["operating_mode"],
            "dry_run": config["dry_run"],
            "allow_cloud_fallback": config["allow_cloud_fallback"],
            "enabled": config["enabled"],
        }
    )
    return {"ok": True, "config": config}


@router.post("/wake/config")
async def post_wake_config(req: WakeConfigRequest) -> Dict[str, Any]:
    """Update wake-word configuration."""
    status = skydive_wakeword.update_wake_config(
        phrase=req.phrase,
        engine=req.engine,
        sensitivity=req.sensitivity,
        speaker_lock=req.speaker_lock,
        wake_chime=req.wake_chime,
    )
    skydive_audit.log_event(
        {
            "type": "wake_config_updated",
            "phrase": status["phrase"],
            "engine": status["engine"],
            "sensitivity": status["sensitivity"],
            "speaker_lock": status["speaker_lock"],
        }
    )
    return {"ok": True, "wake": status}


@router.post("/wake/enroll")
async def post_wake_enroll(req: WakeEnrollRequest) -> Dict[str, Any]:
    """Enroll a wake-word audio sample into slot 1..5."""
    try:
        result = skydive_wakeword.enroll_sample(
            slot=req.slot,
            audio_b64=req.audio_b64,
            label=req.label,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    skydive_audit.log_event(
        {
            "type": "wake_sample_enrolled",
            "slot": req.slot,
            "label": req.label,
            "enrolled_count": result["enrolled_count"],
        }
    )
    return result


@router.delete("/wake/samples")
async def delete_wake_samples() -> Dict[str, Any]:
    """Clear all enrolled wake-word samples."""
    status = skydive_wakeword.clear_samples()
    skydive_audit.log_event({"type": "wake_samples_cleared"})
    return {"ok": True, "wake": status}


@router.post("/wake/calibrate")
async def post_wake_calibrate() -> Dict[str, Any]:
    """Calibrate wake-word model from enrolled samples and write keywords.txt."""
    report = skydive_wakeword.calibrate_wakeword()
    skydive_audit.log_event(
        {
            "type": "wake_calibrated",
            "ok": report.get("ok", False),
            "sample_count": report.get("sample_count", 0),
            "recommended_threshold": report.get("recommended_threshold"),
        }
    )
    return report


@router.get("/skills")
async def get_skills() -> Dict[str, Any]:
    """List all stored Skydive voice skills."""
    return {"ok": True, "skills": skydive_skills.list_skills()}


@router.post("/skills")
async def post_skills(req: SkillSaveRequest) -> Dict[str, Any]:
    """Create or update a Skydive voice skill."""
    try:
        saved = skydive_skills.save_skill(
            name=req.name,
            trigger_phrase=req.trigger_phrase,
            steps=req.steps,
            description=req.description,
            skill_id=req.id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    skydive_audit.log_event(
        {
            "type": "skill_saved",
            "skill_id": saved["id"],
            "name": saved["name"],
            "trigger_phrase": saved["trigger_phrase"],
        }
    )
    return {"ok": True, "skill": saved}


@router.delete("/skills/{skill_id}")
async def delete_skill(skill_id: str) -> Dict[str, Any]:
    """Delete a Skydive voice skill by ID."""
    deleted = skydive_skills.delete_skill(skill_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Skill '{skill_id}' not found")
    skydive_audit.log_event({"type": "skill_deleted", "skill_id": skill_id})
    return {"ok": True, "deleted": True, "id": skill_id}


@router.post("/plan")
async def post_plan(req: PlanRequest) -> Dict[str, Any]:
    """Plan a voice command into structured, safety-classified TTO steps."""
    cfg = _load_skydive_config()
    effective_allow_cloud = (
        req.allow_cloud
        if req.allow_cloud is not None
        else bool(cfg.get("allow_cloud_fallback"))
    )
    effective_model = req.preferred_model or cfg.get("brain_model") or None
    effective_runtime = req.preferred_runtime or cfg.get("brain_runtime") or None
    plan = await asyncio.to_thread(
        skydive_planner.plan_voice_command,
        transcript=req.transcript,
        context=req.context,
        allow_ollama=req.allow_ollama,
        allow_cloud=effective_allow_cloud,
        preferred_model=effective_model,
        preferred_runtime=effective_runtime,
    )
    skydive_audit.log_event(
        {
            "type": "voice_plan",
            "transcript": req.transcript,
            "cleaned_transcript": plan.get("cleaned_transcript"),
            "source": plan.get("source"),
            "step_count": len(plan.get("steps") or []),
            "requires_approval": plan.get("requires_approval", False),
        }
    )
    return plan


@router.get("/audit")
async def get_audit(limit: int = Query(50, ge=1, le=500)) -> Dict[str, Any]:
    """Return recent tamper-evident Skydive audit events."""
    events = skydive_audit.list_events(limit=limit)
    return {"ok": True, "events": events, "count": len(events)}


@router.post("/audit")
async def post_audit(req: AuditEventRequest) -> Dict[str, Any]:
    """Record a client-side execution or approval audit event."""
    payload = req.model_dump(exclude_none=True)
    entry = skydive_audit.log_event(payload)
    return {"ok": True, "event": entry}
