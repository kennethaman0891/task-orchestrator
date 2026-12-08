"""File watcher module for tto-web backend.

Monitors workspace directories for file and folder changes and broadcasts events
via WebSocket to connected frontend clients.
"""
import asyncio
import inspect
import os
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, Optional, Set, Union

# Directories to skip during scanning (avoid node_modules, .git, etc.)
EXCLUDED_DIRS = {
    '.git', '.venv', 'venv', '__pycache__', 'node_modules', 'dist', 'build',
    '.tox', '.mypy_cache', '.pytest_cache', 'target', '.next', '.parcel-cache',
}

# Track last-known mtimes and directories per watched root key
_file_mtime_cache: Dict[str, Dict[str, float]] = {}
_dir_set_cache: Dict[str, Set[str]] = {}
_active_watchers: Dict[str, asyncio.Task] = {}

BroadcastFn = Callable[[dict], Union[None, Awaitable[Any]]]


class FileEvent:
    """Represents a file system change event."""
    def __init__(self, path: str, event_type: str, rel_path: Optional[str] = None, is_dir: bool = False):
        self.path = path
        self.event_type = event_type  # 'created', 'modified', 'deleted'
        self.rel_path = rel_path or path
        self.is_dir = is_dir

    def to_dict(self) -> dict:
        return {
            "type": "file_changed",
            "path": self.path,
            "rel_path": self.rel_path,
            "event": self.event_type,
            "is_dir": self.is_dir,
        }


async def _emit(broadcast_fn: BroadcastFn, event: dict) -> None:
    """Invoke a sync or async broadcast callback safely."""
    try:
        res = broadcast_fn(event)
        if inspect.isawaitable(res):
            await res
    except Exception as e:
        print(f"[filewatcher] Broadcast error: {e}")


def _get_mtime(filepath: Path) -> Optional[float]:
    """Get modification time of a file, return None if deleted or broken symlink."""
    try:
        return filepath.stat().st_mtime
    except OSError:
        return None


async def watch_directory(
    directory: str,
    broadcast_fn: BroadcastFn,
    polling_interval: float = 1.5,
) -> None:
    """Poll a directory for file and folder changes and broadcast via WebSocket."""
    dir_path = Path(directory)
    if not dir_path.exists() or not dir_path.is_dir():
        return

    key = str(dir_path.resolve())
    existing = _active_watchers.get(key)
    if existing and not existing.done():
        return

    async def _poll_loop():
        # Initial baseline scan populates caches without emitting spurious created events
        try:
            await _scan_directory(dir_path, key, broadcast_fn, emit_events=False)
        except Exception as e:
            print(f"[filewatcher] Initial scan error for {key}: {e}")

        while True:
            await asyncio.sleep(polling_interval)
            try:
                await _scan_directory(dir_path, key, broadcast_fn, emit_events=True)
            except asyncio.CancelledError:
                raise
            except Exception as e:
                print(f"[filewatcher] Error scanning {key}: {e}")

    task = asyncio.create_task(_poll_loop())
    _active_watchers[key] = task


async def stop_watching(directory: str) -> None:
    """Stop watching a directory and clear its scoped caches."""
    dir_path = Path(directory)
    key = str(dir_path.resolve())
    task = _active_watchers.pop(key, None)
    if task and not task.done():
        task.cancel()
    _file_mtime_cache.pop(key, None)
    _dir_set_cache.pop(key, None)


def _is_excluded(path: Path, root: Path) -> bool:
    """Check if path contains any excluded directory component."""
    try:
        rel_parts = path.relative_to(root).parts
        return any(part in EXCLUDED_DIRS for part in rel_parts)
    except ValueError:
        return False


async def _scan_directory(
    root: Path,
    key: str,
    broadcast_fn: BroadcastFn,
    emit_events: bool = True,
) -> None:
    """Scan directory for file & folder changes with directory pruning."""
    file_cache = _file_mtime_cache.setdefault(key, {})
    dir_cache = _dir_set_cache.setdefault(key, set())

    current_files: Set[str] = set()
    current_dirs: Set[str] = set()

    for dirpath, dirnames, filenames in os.walk(root):
        # Prune excluded directories in-place so os.walk avoids descending into them
        dirnames[:] = [d for d in dirnames if d not in EXCLUDED_DIRS]

        base = Path(dirpath)

        for dname in dirnames:
            dpath = base / dname
            try:
                rel_d = str(dpath.relative_to(root))
            except ValueError:
                continue
            current_dirs.add(rel_d)
            if rel_d not in dir_cache:
                dir_cache.add(rel_d)
                if emit_events:
                    await _emit(broadcast_fn, FileEvent(str(dpath), "created", rel_d, is_dir=True).to_dict())

        for fname in filenames:
            path = base / fname
            try:
                rel = str(path.relative_to(root))
            except ValueError:
                continue

            mtime = _get_mtime(path)
            if mtime is None:
                continue
            current_files.add(rel)

            if rel in file_cache:
                old_mtime = file_cache[rel]
                if mtime > old_mtime + 0.5:
                    file_cache[rel] = mtime
                    if emit_events:
                        await _emit(broadcast_fn, FileEvent(str(path), "modified", rel, is_dir=False).to_dict())
            else:
                file_cache[rel] = mtime
                if emit_events:
                    await _emit(broadcast_fn, FileEvent(str(path), "created", rel, is_dir=False).to_dict())

    for rel in list(file_cache.keys()):
        if rel not in current_files:
            full_path = root / rel
            del file_cache[rel]
            if emit_events:
                await _emit(broadcast_fn, FileEvent(str(full_path), "deleted", rel, is_dir=False).to_dict())

    for rel_d in list(dir_cache):
        if rel_d not in current_dirs:
            full_path = root / rel_d
            dir_cache.discard(rel_d)
            if emit_events:
                await _emit(broadcast_fn, FileEvent(str(full_path), "deleted", rel_d, is_dir=True).to_dict())


def get_workspace_root() -> Optional[Path]:
    """Get the workspace root from environment or default."""
    root = os.environ.get("TTO_WORKSPACE_ROOT")
    if root:
        return Path(root).resolve()
    return Path.home()
