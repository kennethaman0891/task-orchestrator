"""Separate Desks (Git Worktree) Python API & NeuroCity memory hook.

Rust (`frontend/src-tauri/src/worktree/`) is the primary low-latency engine
inside the desktop app. This router mirrors the core endpoints over HTTP for
browser mode / remote control and records merged desks into NeuroCity memory.
"""
from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

try:
    from neurocity_store import record_episode
except ImportError:
    try:
        from backend.neurocity_store import record_episode
    except ImportError:
        record_episode = None  # type: ignore[assignment]

try:
    from routers import projects as projects_mod
except ImportError:
    try:
        from backend.routers import projects as projects_mod
    except ImportError:
        projects_mod = None  # type: ignore[assignment]

router = APIRouter(prefix="/api/worktrees", tags=["worktrees"])

BRANCH_PREFIX = "tto/"


class CreateDeskIn(BaseModel):
    repo_path: str
    agent_name: str = "agent"
    task_label: str = "task"


class MergeDeskIn(BaseModel):
    repo_path: str
    worktree_path: str
    branch: str
    commit_message: Optional[str] = None


class RecordMergeIn(BaseModel):
    repo_path: str
    branch: str
    agent: str = "agent"
    task_label: str = ""
    commit_sha: Optional[str] = None
    files_changed: int = 0


class RemoveDeskIn(BaseModel):
    repo_path: str
    worktree_path: str
    branch: str


def _slugify(value: str, fallback: str, max_len: int = 24) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", (value or "").lower()).strip("-")
    if not cleaned:
        return fallback
    return cleaned[:max_len].strip("-") or fallback


def _run_git(cwd: str, args: List[str]) -> str:
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    proc = subprocess.run(
        ["git", *args],
        cwd=cwd,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()
        raise RuntimeError(detail or f"git {' '.join(args)} failed")
    return proc.stdout


def _repo_root(repo_path: str) -> str:
    if not repo_path or not os.path.isdir(repo_path):
        raise HTTPException(404, "Folder does not exist")
    try:
        return _run_git(repo_path, ["rev-parse", "--show-toplevel"]).strip()
    except RuntimeError:
        raise HTTPException(400, "This folder needs Git turned on first")


def _current_branch(repo_root: str) -> str:
    try:
        return _run_git(repo_root, ["symbolic-ref", "--short", "HEAD"]).strip() or "HEAD"
    except RuntimeError:
        return _run_git(repo_root, ["rev-parse", "--short", "HEAD"]).strip() or "HEAD"


def _repo_hash(repo_root: str) -> str:
    return hashlib.sha256(repo_root.encode("utf-8")).hexdigest()[:12]


def _worktrees_root() -> Path:
    return Path.home() / ".tto-web" / "worktrees"


def _symlink_env_files(repo_root: str, desk_path: str) -> None:
    try:
        for entry in os.scandir(repo_root):
            if not entry.is_file():
                continue
            if not entry.name.startswith(".env") or entry.name == ".env.example":
                continue
            dst = os.path.join(desk_path, entry.name)
            if os.path.exists(dst):
                continue
            try:
                os.symlink(entry.path, dst)
            except OSError:
                shutil.copy2(entry.path, dst)
    except OSError:
        pass


def _parse_branch_meta(branch: str) -> tuple[str, str, str]:
    stripped = branch[len(BRANCH_PREFIX):] if branch.startswith(BRANCH_PREFIX) else branch
    parts = stripped.split("-")
    if len(parts) >= 3:
        return parts[-1], parts[0], " ".join(parts[1:-1])
    return stripped, "agent", stripped.replace("-", " ")


def _collect_files(worktree_path: str, base_branch: str) -> List[Dict[str, Any]]:
    by_path: Dict[str, Dict[str, Any]] = {}
    try:
        numstat = _run_git(worktree_path, ["diff", "--numstat", f"{base_branch}...HEAD"])
        for line in numstat.splitlines():
            parts = line.split("\t")
            if len(parts) >= 3:
                added = int(parts[0]) if parts[0].isdigit() else 0
                removed = int(parts[1]) if parts[1].isdigit() else 0
                fp = parts[2].strip()
                if fp:
                    by_path[fp] = {"path": fp, "status": "M", "added": added, "removed": removed}
    except RuntimeError:
        pass

    try:
        status_out = _run_git(worktree_path, ["status", "--porcelain=v1"])
        for line in status_out.splitlines():
            if len(line) < 4:
                continue
            code = line[:2]
            raw = line[3:].strip()
            fp = raw.split(" -> ")[-1].strip('"')
            if not fp or fp.startswith(".env"):
                continue
            if code == "??":
                lines = 0
                full = os.path.join(worktree_path, fp)
                if os.path.isfile(full):
                    try:
                        with open(full, "r", encoding="utf-8", errors="ignore") as f:
                            lines = sum(1 for _ in f)
                    except OSError:
                        pass
                by_path.setdefault(fp, {"path": fp, "status": "A", "added": lines, "removed": 0})
            else:
                st = code.strip()[:1] or "M"
                entry = by_path.setdefault(fp, {"path": fp, "status": st, "added": 0, "removed": 0})
                entry["status"] = st
    except RuntimeError:
        pass

    return list(by_path.values())


@router.get("/info")
def repo_info(repo_path: str) -> Dict[str, Any]:
    if not repo_path or not os.path.isdir(repo_path):
        return {"is_git_repo": False, "repo_root": None, "current_branch": None, "has_commits": False, "is_dirty": False}
    try:
        root = _run_git(repo_path, ["rev-parse", "--show-toplevel"]).strip()
    except RuntimeError:
        return {"is_git_repo": False, "repo_root": None, "current_branch": None, "has_commits": False, "is_dirty": False}

    has_commits = True
    try:
        _run_git(root, ["rev-parse", "--verify", "HEAD"])
    except RuntimeError:
        has_commits = False

    is_dirty = False
    try:
        is_dirty = bool(_run_git(root, ["status", "--porcelain=v1"]).strip())
    except RuntimeError:
        pass

    return {
        "is_git_repo": True,
        "repo_root": root,
        "current_branch": _current_branch(root) if has_commits else None,
        "has_commits": has_commits,
        "is_dirty": is_dirty,
    }


@router.post("/create")
def create_desk(body: CreateDeskIn) -> Dict[str, Any]:
    root = _repo_root(body.repo_path)
    try:
        _run_git(root, ["rev-parse", "--verify", "HEAD"])
    except RuntimeError:
        raise HTTPException(400, "Make at least one Git commit before creating a separate desk.")

    base_branch = _current_branch(root)
    agent_slug = _slugify(body.agent_name, "agent", 16)
    task_slug = _slugify(body.task_label, "task", 24)
    short_id = uuid.uuid4().hex[:6]
    suffix = f"{agent_slug}-{task_slug}-{short_id}"
    branch = f"{BRANCH_PREFIX}{suffix}"

    desk_dir = _worktrees_root() / _repo_hash(root) / suffix
    desk_dir.parent.mkdir(parents=True, exist_ok=True)
    desk_str = str(desk_dir)

    try:
        _run_git(root, ["worktree", "add", "-b", branch, desk_str, base_branch])
    except RuntimeError as exc:
        raise HTTPException(500, f"Could not create desk: {exc}")

    _symlink_env_files(root, desk_str)
    head_sha = ""
    try:
        head_sha = _run_git(desk_str, ["rev-parse", "--short", "HEAD"]).strip()
    except RuntimeError:
        pass

    return {
        "id": short_id,
        "repo_path": root,
        "worktree_path": desk_str,
        "branch": branch,
        "base_branch": base_branch,
        "agent": body.agent_name.strip() or "agent",
        "task_label": body.task_label.strip() or "Separate Desk",
        "head_sha": head_sha,
        "created_at": int(time.time()),
        "files_changed": 0,
        "added": 0,
        "removed": 0,
        "files": [],
        "overlaps": [],
        "overlapping_files": [],
    }


@router.get("/list")
def list_desks(repo_path: str) -> Dict[str, Any]:
    root = _repo_root(repo_path)
    base_branch = _current_branch(root)
    raw = _run_git(root, ["worktree", "list", "--porcelain"])

    desks: List[Dict[str, Any]] = []
    cur_path: Optional[str] = None
    cur_head = ""
    cur_branch: Optional[str] = None

    def flush() -> None:
        nonlocal cur_path, cur_head, cur_branch
        if cur_path and cur_branch and cur_branch.startswith(BRANCH_PREFIX) and os.path.isdir(cur_path):
            desk_id, agent, task_label = _parse_branch_meta(cur_branch)
            files = _collect_files(cur_path, base_branch)
            try:
                created_at = int(os.path.getctime(cur_path))
            except OSError:
                created_at = 0
            desks.append({
                "id": desk_id,
                "repo_path": root,
                "worktree_path": cur_path,
                "branch": cur_branch,
                "base_branch": base_branch,
                "agent": agent,
                "task_label": task_label,
                "head_sha": cur_head[:7],
                "created_at": created_at,
                "files_changed": len(files),
                "added": sum(f["added"] for f in files),
                "removed": sum(f["removed"] for f in files),
                "files": files,
                "overlaps": [],
                "overlapping_files": [],
            })
        cur_path = None
        cur_head = ""
        cur_branch = None

    for line in raw.splitlines():
        if not line:
            flush()
        elif line.startswith("worktree "):
            cur_path = line[len("worktree "):].strip()
        elif line.startswith("HEAD "):
            cur_head = line[len("HEAD "):].strip()
        elif line.startswith("branch refs/heads/"):
            cur_branch = line[len("branch refs/heads/"):].strip()
    flush()

    file_owners: Dict[str, List[str]] = {}
    for d in desks:
        for f in d["files"]:
            file_owners.setdefault(f["path"], []).append(d["branch"])
    for d in desks:
        peers = set()
        overlap_files = set()
        for f in d["files"]:
            owners = file_owners.get(f["path"], [])
            if len(owners) > 1:
                overlap_files.add(f["path"])
                for o in owners:
                    if o != d["branch"]:
                        peers.add(o)
        d["overlaps"] = sorted(peers)
        d["overlapping_files"] = sorted(overlap_files)

    desks.sort(key=lambda d: d["created_at"], reverse=True)
    return {"desks": desks}


@router.get("/diff")
def desk_diff(worktree_path: str, base_branch: str = "HEAD", file_path: Optional[str] = None) -> Dict[str, Any]:
    if not os.path.isdir(worktree_path):
        raise HTTPException(404, "This desk folder no longer exists.")
    files = _collect_files(worktree_path, base_branch)
    args = ["diff", base_branch]
    if file_path:
        args.extend(["--", file_path])
    try:
        diff = _run_git(worktree_path, args)
    except RuntimeError:
        diff = ""
    if not diff.strip() and file_path:
        full = os.path.join(worktree_path, file_path)
        if os.path.isfile(full):
            try:
                with open(full, "r", encoding="utf-8", errors="ignore") as f:
                    lines = f.read().splitlines()[:500]
                diff = f"--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,{len(lines)} @@\n" + "\n".join(f"+{ln}" for ln in lines) + "\n"
            except OSError:
                pass
    return {
        "worktree_path": worktree_path,
        "branch": _current_branch(worktree_path),
        "base_branch": base_branch,
        "file_path": file_path,
        "diff": diff,
        "files": files,
    }


@router.post("/record-merge")
def record_merge(body: RecordMergeIn) -> Dict[str, Any]:
    """Save a merged desk into NeuroCity spatial memory when the project is registered."""
    if record_episode is None or projects_mod is None:
        return {"ok": True, "recorded": False}
    try:
        all_projects = projects_mod.list_projects() if hasattr(projects_mod, "list_projects") else []
        norm_repo = os.path.realpath(body.repo_path)
        match = None
        for p in all_projects:
            p_path = p.get("path") or ""
            if p_path and os.path.realpath(p_path) == norm_repo:
                match = p
                break
        if not match:
            return {"ok": True, "recorded": False}
        summary = f"Merged desk {body.branch} ({body.agent}): {body.task_label or 'work'} ({body.files_changed} files)"
        record_episode(
            match,
            {
                "source": "git_commit",
                "summary": summary[:480],
                "commit_sha": body.commit_sha or body.branch,
                "cwd": body.repo_path,
                "ts": int(time.time()),
            },
        )
        return {"ok": True, "recorded": True}
    except Exception:
        return {"ok": True, "recorded": False}


@router.post("/remove")
def remove_desk(body: RemoveDeskIn) -> Dict[str, Any]:
    root = _repo_root(body.repo_path)
    if not body.branch.startswith(BRANCH_PREFIX):
        raise HTTPException(400, "Refusing to remove a non-TTO branch.")
    try:
        _run_git(root, ["worktree", "remove", "--force", body.worktree_path])
    except RuntimeError:
        pass
    try:
        _run_git(root, ["worktree", "prune"])
    except RuntimeError:
        pass
    try:
        _run_git(root, ["branch", "-D", body.branch])
    except RuntimeError:
        pass
    return {"ok": True}
