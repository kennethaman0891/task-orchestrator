"""Tamper-evident JSONL audit logger for Skydive / Freefall voice actions.

Appends hash-chained JSON lines to ``~/.DPO/skydive_audit.jsonl`` (or the path
configured via ``SKYDIVE_AUDIT_PATH``). Each record hashes its canonical payload
together with the previous record's hash so post-hoc edits break verification.
"""
from __future__ import annotations

import hashlib
import json
import os
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

_LOCK = threading.Lock()
_GENESIS_HASH = "GENESIS"


def get_audit_path(path: Optional[Path] = None) -> Path:
    """Resolve the audit log path, creating its parent directory if needed."""
    if path is not None:
        resolved = Path(path)
    else:
        override = (os.environ.get("SKYDIVE_AUDIT_PATH") or "").strip()
        resolved = Path(override) if override else (Path.home() / ".DPO" / "skydive_audit.jsonl")
    resolved.parent.mkdir(parents=True, exist_ok=True)
    return resolved


def _canonical_hash(payload: Dict[str, Any], prev_hash: str) -> str:
    """Compute a deterministic SHA-256 digest over ``prev_hash`` and payload."""
    body = {k: v for k, v in payload.items() if k != "hash"}
    body["prev_hash"] = prev_hash
    raw = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _read_last_hash(audit_path: Path) -> str:
    if not audit_path.exists():
        return _GENESIS_HASH
    last_line = ""
    try:
        with audit_path.open("r", encoding="utf-8") as fh:
            for line in fh:
                stripped = line.strip()
                if stripped:
                    last_line = stripped
    except OSError:
        return _GENESIS_HASH
    if not last_line:
        return _GENESIS_HASH
    try:
        parsed = json.loads(last_line)
        if isinstance(parsed, dict) and isinstance(parsed.get("hash"), str):
            return parsed["hash"]
    except json.JSONDecodeError:
        pass
    return _GENESIS_HASH


def log_event(event: Dict[str, Any], path: Optional[Path] = None) -> Dict[str, Any]:
    """Append a tamper-evident audit event to the JSONL log and return it."""
    audit_path = get_audit_path(path)
    now = time.time()
    record: Dict[str, Any] = dict(event or {})
    record.setdefault("id", uuid.uuid4().hex[:16])
    record.setdefault("ts", now)
    record.setdefault(
        "iso_ts",
        datetime.fromtimestamp(float(record["ts"]), tz=timezone.utc).isoformat(),
    )

    with _LOCK:
        prev_hash = _read_last_hash(audit_path)
        record["prev_hash"] = prev_hash
        record["hash"] = _canonical_hash(record, prev_hash)
        line = json.dumps(record, separators=(",", ":"), ensure_ascii=False)
        with audit_path.open("a", encoding="utf-8") as fh:
            fh.write(line + "\n")
    return record


def list_events(limit: int = 50, path: Optional[Path] = None) -> List[Dict[str, Any]]:
    """Return up to ``limit`` most recent audit events, newest first."""
    audit_path = get_audit_path(path)
    if not audit_path.exists() or limit <= 0:
        return []
    events: List[Dict[str, Any]] = []
    with _LOCK:
        try:
            with audit_path.open("r", encoding="utf-8") as fh:
                for line in fh:
                    stripped = line.strip()
                    if not stripped:
                        continue
                    try:
                        parsed = json.loads(stripped)
                        if isinstance(parsed, dict):
                            events.append(parsed)
                    except json.JSONDecodeError:
                        continue
        except OSError:
            return []
    events.reverse()
    return events[:limit]


def verify_chain(path: Optional[Path] = None) -> Dict[str, Any]:
    """Verify the SHA-256 hash chain across all lines of the audit log."""
    audit_path = get_audit_path(path)
    if not audit_path.exists():
        return {"valid": True, "checked": 0, "broken_index": None}
    expected_prev = _GENESIS_HASH
    checked = 0
    with _LOCK:
        with audit_path.open("r", encoding="utf-8") as fh:
            for idx, line in enumerate(fh):
                stripped = line.strip()
                if not stripped:
                    continue
                try:
                    entry = json.loads(stripped)
                except json.JSONDecodeError:
                    return {"valid": False, "checked": checked, "broken_index": idx}
                if entry.get("prev_hash") != expected_prev:
                    return {"valid": False, "checked": checked, "broken_index": idx}
                expected_hash = _canonical_hash(entry, expected_prev)
                if entry.get("hash") != expected_hash:
                    return {"valid": False, "checked": checked, "broken_index": idx}
                expected_prev = expected_hash
                checked += 1
    return {"valid": True, "checked": checked, "broken_index": None}
