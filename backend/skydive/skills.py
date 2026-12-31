"""SQLite store for Skydive trained voice workflows / macros (Skills).

Persists skills in ``~/.DPO/skydive_skills.sqlite`` (or ``SKYDIVE_SKILLS_DB``),
seeds 3 helpful default skills on first init, and supports exact, parameterized
``{slot}`` extraction, and fuzzy phrase matching.
"""
from __future__ import annotations

from contextlib import closing
import difflib
import json
import os
import re
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

_SLOT_RE = re.compile(r"\{([a-zA-Z0-9_]+)\}")
_PUNCT_RE = re.compile(r"[^\w\s/\-\.{}:]+")
_WS_RE = re.compile(r"\s+")

DEFAULT_SKILLS: List[Dict[str, Any]] = [
    {
        "id": "skill-default-fullstack",
        "name": "Start Full Stack",
        "trigger_phrase": "start my full stack",
        "description": "Switch workspace and spawn backend and frontend terminal panes.",
        "steps": [
            {
                "action": "workspace.switch",
                "args": {"name": "active"},
                "label": "Switch to active workspace",
            },
            {
                "action": "pane.add",
                "args": {"name": "Backend", "command": "uvicorn main:app --reload"},
                "label": "Spawn backend pane",
            },
            {
                "action": "pane.add",
                "args": {"name": "Frontend", "command": "npm run dev"},
                "label": "Spawn frontend pane",
            },
        ],
    },
    {
        "id": "skill-default-tests",
        "name": "Run Tests",
        "trigger_phrase": "run tests",
        "description": "Spawn a terminal pane and run pytest -q.",
        "steps": [
            {
                "action": "pane.add",
                "args": {"name": "Tests"},
                "label": "Spawn test terminal pane",
            },
            {
                "action": "pane.sendCommand",
                "args": {"command": "pytest -q"},
                "label": "Run pytest -q",
            },
        ],
    },
    {
        "id": "skill-default-desk",
        "name": "Create Isolated Desk",
        "trigger_phrase": "create isolated desk for {branch}",
        "description": "Create an isolated git worktree desk for a branch, open its terminal, and navigate to grid.",
        "steps": [
            {
                "action": "desk.create",
                "args": {"branch": "{branch}"},
                "label": "Create isolated desk for {branch}",
            },
            {
                "action": "desk.openTerminal",
                "args": {"branch": "{branch}"},
                "label": "Open desk terminal for {branch}",
            },
            {
                "action": "view.navigate",
                "args": {"view": "grid"},
                "label": "Navigate to grid view",
            },
        ],
    },
]


def get_db_path(db_path: Optional[Path] = None) -> Path:
    """Resolve the skills SQLite database path, creating its parent directory."""
    if db_path is not None:
        resolved = Path(db_path)
    else:
        override = (os.environ.get("SKYDIVE_SKILLS_DB") or "").strip()
        resolved = Path(override) if override else (Path.home() / ".DPO" / "skydive_skills.sqlite")
    resolved.parent.mkdir(parents=True, exist_ok=True)
    return resolved


def _connect(db_path: Optional[Path] = None) -> sqlite3.Connection:
    path = get_db_path(db_path)
    conn = sqlite3.connect(str(path), timeout=5.0)
    conn.row_factory = sqlite3.Row
    _ensure_schema_and_seed(conn)
    return conn


def _ensure_schema_and_seed(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS skills (
            id TEXT PRIMARY KEY,
            name TEXT,
            trigger_phrase TEXT,
            description TEXT,
            steps_json TEXT,
            created_at REAL,
            use_count INTEGER
        )
        """
    )
    row = conn.execute("SELECT COUNT(*) AS cnt FROM skills").fetchone()
    if row and int(row["cnt"]) == 0:
        now = time.time()
        for skill in DEFAULT_SKILLS:
            conn.execute(
                """
                INSERT INTO skills (id, name, trigger_phrase, description, steps_json, created_at, use_count)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    skill["id"],
                    skill["name"],
                    skill["trigger_phrase"],
                    skill["description"],
                    json.dumps(skill["steps"], ensure_ascii=False),
                    now,
                    0,
                ),
            )
    conn.commit()


def _row_to_dict(row: sqlite3.Row) -> Dict[str, Any]:
    steps_raw = row["steps_json"] or "[]"
    try:
        steps = json.loads(steps_raw)
        if not isinstance(steps, list):
            steps = []
    except json.JSONDecodeError:
        steps = []
    return {
        "id": row["id"],
        "name": row["name"] or "",
        "trigger_phrase": row["trigger_phrase"] or "",
        "description": row["description"] or "",
        "steps": steps,
        "steps_json": steps_raw,
        "created_at": float(row["created_at"] or 0.0),
        "use_count": int(row["use_count"] or 0),
    }


def _normalize_phrase(text: str) -> str:
    cleaned = (text or "").strip().lower()
    cleaned = _PUNCT_RE.sub(" ", cleaned)
    cleaned = _WS_RE.sub(" ", cleaned).strip()
    return cleaned


def _substitute_slots(value: Any, params: Dict[str, str]) -> Any:
    if isinstance(value, str):
        out = value
        for k, v in params.items():
            out = out.replace("{" + k + "}", v)
        return out
    if isinstance(value, list):
        return [_substitute_slots(item, params) for item in value]
    if isinstance(value, dict):
        return {k: _substitute_slots(v, params) for k, v in value.items()}
    return value


def _compile_slot_pattern(trigger_phrase: str) -> Optional[re.Pattern[str]]:
    norm = _normalize_phrase(trigger_phrase)
    if not _SLOT_RE.search(norm):
        return None
    parts: List[str] = []
    last = 0
    matches = list(_SLOT_RE.finditer(norm))
    for idx, m in enumerate(matches):
        literal = norm[last : m.start()]
        if literal:
            parts.append(re.escape(literal))
        slot_name = m.group(1)
        is_last = idx == len(matches) - 1 and m.end() == len(norm)
        parts.append(f"(?P<{slot_name}>.+)" if is_last else f"(?P<{slot_name}>.+?)")
        last = m.end()
    tail = norm[last:]
    if tail:
        parts.append(re.escape(tail))
    return re.compile(r"^" + "".join(parts) + r"$", re.IGNORECASE)


def list_skills(db_path: Optional[Path] = None) -> List[Dict[str, Any]]:
    """Return all stored skills ordered by use_count desc, then created_at desc."""
    with closing(_connect(db_path)) as conn:
        rows = conn.execute(
            "SELECT id, name, trigger_phrase, description, steps_json, created_at, use_count "
            "FROM skills ORDER BY use_count DESC, created_at DESC"
        ).fetchall()
    return [_row_to_dict(r) for r in rows]


def save_skill(
    name: str,
    trigger_phrase: str,
    steps: Any,
    description: str = "",
    skill_id: Optional[str] = None,
    db_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Create or update a voice skill and return the saved skill dict."""
    clean_name = (name or "").strip()
    clean_trigger = (trigger_phrase or "").strip()
    if not clean_name:
        raise ValueError("Skill name is required")
    if not clean_trigger:
        raise ValueError("Skill trigger_phrase is required")

    if isinstance(steps, str):
        parsed_steps = json.loads(steps)
        if not isinstance(parsed_steps, list):
            raise ValueError("steps_json must decode to a JSON array")
        steps_list = parsed_steps
    elif isinstance(steps, list):
        steps_list = steps
    else:
        raise ValueError("steps must be a list of action dicts")

    sid = (skill_id or "").strip() or f"skill-{uuid.uuid4().hex[:12]}"
    steps_json = json.dumps(steps_list, ensure_ascii=False)
    now = time.time()

    with closing(_connect(db_path)) as conn:
        existing = conn.execute(
            "SELECT created_at, use_count FROM skills WHERE id = ?", (sid,)
        ).fetchone()
        created_at = float(existing["created_at"]) if existing else now
        use_count = int(existing["use_count"]) if existing else 0
        conn.execute(
            """
            INSERT INTO skills (id, name, trigger_phrase, description, steps_json, created_at, use_count)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                trigger_phrase = excluded.trigger_phrase,
                description = excluded.description,
                steps_json = excluded.steps_json
            """,
            (sid, clean_name, clean_trigger, (description or "").strip(), steps_json, created_at, use_count),
        )
        conn.commit()
        row = conn.execute(
            "SELECT id, name, trigger_phrase, description, steps_json, created_at, use_count "
            "FROM skills WHERE id = ?",
            (sid,),
        ).fetchone()
    return _row_to_dict(row)


def delete_skill(skill_id: str, db_path: Optional[Path] = None) -> bool:
    """Delete a skill by id. Returns True if a row was deleted."""
    sid = (skill_id or "").strip()
    if not sid:
        return False
    with closing(_connect(db_path)) as conn:
        cur = conn.execute("DELETE FROM skills WHERE id = ?", (sid,))
        conn.commit()
        return cur.rowcount > 0


def match_skill(
    transcript: str,
    db_path: Optional[Path] = None,
    *,
    fuzzy_threshold: float = 0.80,
    increment_use: bool = True,
) -> Optional[Dict[str, Any]]:
    """Match a voice transcript against stored skills (exact, {slot}, or fuzzy).

    Returns a dict with ``skill``, ``steps``, ``params``, ``match_type``, and
    ``confidence``, or ``None`` if no skill matched.
    """
    norm_input = _normalize_phrase(transcript)
    if not norm_input:
        return None

    all_skills = list_skills(db_path=db_path)
    if not all_skills:
        return None

    matched: Optional[Tuple[Dict[str, Any], Dict[str, str], str, float]] = None

    # Pass 1: Exact match (non-slot skills)
    for skill in all_skills:
        trigger = skill["trigger_phrase"]
        if _SLOT_RE.search(trigger):
            continue
        if _normalize_phrase(trigger) == norm_input:
            matched = (skill, {}, "exact", 1.0)
            break

    # Pass 2: Parameterized {slot} extraction
    if matched is None:
        for skill in all_skills:
            pattern = _compile_slot_pattern(skill["trigger_phrase"])
            if pattern is None:
                continue
            m = pattern.match(norm_input)
            if m:
                params = {k: v.strip() for k, v in m.groupdict().items() if v is not None}
                if all(params.values()):
                    matched = (skill, params, "slot", 0.96)
                    break

    # Pass 3: Fuzzy match on non-slot skills
    if matched is None:
        best_ratio = 0.0
        best_skill: Optional[Dict[str, Any]] = None
        for skill in all_skills:
            trigger = skill["trigger_phrase"]
            if _SLOT_RE.search(trigger):
                continue
            norm_trigger = _normalize_phrase(trigger)
            if not norm_trigger:
                continue
            ratio = difflib.SequenceMatcher(None, norm_input, norm_trigger).ratio()
            if ratio > best_ratio:
                best_ratio = ratio
                best_skill = skill
        if best_skill is not None and best_ratio >= fuzzy_threshold:
            matched = (best_skill, {}, "fuzzy", round(best_ratio, 3))

    if matched is None:
        return None

    skill_dict, params, match_type, confidence = matched
    if increment_use:
        with closing(_connect(db_path)) as conn:
            conn.execute(
                "UPDATE skills SET use_count = COALESCE(use_count, 0) + 1 WHERE id = ?",
                (skill_dict["id"],),
            )
            conn.commit()
        skill_dict = dict(skill_dict)
        skill_dict["use_count"] = int(skill_dict.get("use_count", 0)) + 1

    resolved_steps = _substitute_slots(skill_dict["steps"], params)
    return {
        "skill": skill_dict,
        "steps": resolved_steps,
        "params": params,
        "match_type": match_type,
        "confidence": confidence,
    }
