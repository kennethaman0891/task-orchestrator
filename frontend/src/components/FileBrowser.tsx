import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { listFiles, type FileEntry, uploadProject } from '../api/client';
import { splitPath } from '../lib/format';

// ── API helpers for file/folder operations ────────────────────────────────
async function createFile(targetPath: string, name: string, onToast: (msg: string, error?: boolean) => void) {
  const fullPath = targetPath ? `${targetPath}/${name}` : name;
  try {
    const res = await fetch('/api/file/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: fullPath, content: '' }),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j.detail || j.message || 'Failed');
    onToast(`Created file "${name}"`);
    return true;
  } catch (e: any) {
    onToast(`Failed to create file: ${e.message}`, true);
    return false;
  }
}

async function createDir(targetPath: string, name: string, onToast: (msg: string, error?: boolean) => void) {
  const fullPath = targetPath ? `${targetPath}/${name}` : name;
  try {
    const res = await fetch('/api/dir/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: fullPath }),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j.detail || j.message || 'Failed');
    onToast(`Created folder "${name}"`);
    return true;
  } catch (e: any) {
    onToast(`Failed to create folder: ${e.message}`, true);
    return false;
  }
}

async function deleteItem(targetPath: string, name: string, _isDir: boolean, onToast: (msg: string, error?: boolean) => void) {
  const fullPath = targetPath ? `${targetPath}/${name}` : name;
  try {
    const res = await fetch(`/api/file/delete?path=${encodeURIComponent(fullPath)}`, { method: 'DELETE' });
    const j = await res.json();
    if (!res.ok) throw new Error(j.detail || j.message || 'Failed');
    onToast(`Deleted ${_isDir ? 'folder' : 'file'} "${name}"`);
    return true;
  } catch (e: any) {
    onToast(`Failed to delete: ${e.message}`, true);
    return false;
  }
}

async function renameItem(targetPath: string, oldName: string, newName: string, _isDir: boolean,
  onToast: (msg: string, error?: boolean) => void, refresh: () => void) {
  const oldFull = targetPath ? `${targetPath}/${oldName}` : oldName;
  const newFull = targetPath ? `${targetPath}/${newName}` : newName;
  console.info(`[FileBrowser] rename intent: ${oldFull} → ${newFull}`);
  try {
    const res = await fetch('/api/file/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: oldFull, new_path: newFull }),
    });
    if (res.ok) { onToast(`Renamed to "${newName}"`); refresh(); return; }
  } catch { /* non-fatal — continue with stub */ }
  onToast(`Rename "${oldName}" → "${newName}" (stub — no backend endpoint yet)`, true);
}

interface MenuPos { x: number; y: number; }
interface MenuTarget { path: string; name: string; isDir: boolean; }

interface Props {
  onOpenFile: (path: string, name: string) => void;
  onToast?: (msg: string, error?: boolean) => void;
  /** Initialize the file browser to this path */
  initialPath?: string;
}

export function FileBrowser({ onOpenFile, onToast = () => {}, initialPath }: Props) {
  const [path, setPath] = useState(initialPath || ''); // Initialize from workspace path
  // Reset path when workspace changes
  useEffect(() => {
    setPath(initialPath || '');
  }, [initialPath]);

  // No path configured → show placeholder instead of listing home directory
  // Check `path` state (synced via useEffect) rather than `initialPath` prop,
  // so the placeholder only appears when there's genuinely no path to work with.
  if (!path || !path.trim()) {
    return (
      <div className="fb-no-path">
        <p>No project folder set</p>
        <span className="fb-no-path-hint">
          Click the 📁 path below the workspace name in the sidebar to set your project folder
        </span>
      </div>
    );
  }

  const [menuPos, setMenuPos] = useState<MenuPos | null>(null);
  const [menuTarget, setMenuTarget] = useState<MenuTarget | null>(null);

  // Close context menu on outside click
  useEffect(() => {
    if (!menuPos) return;
    const handler = () => setMenuPos(null);
    // Delay so the originating click fires first
    const t = window.setTimeout(() => window.addEventListener('click', handler), 0);
    return () => { window.clearTimeout(t); window.removeEventListener('click', handler); };
  }, [menuPos]);

  return (
    <>
      <FileTree
        path={path}
        setPath={setPath}
        onOpenFile={onOpenFile}
        depth={0}
        onToast={onToast}
        menuPos={menuPos}
        menuTarget={menuTarget}
        setMenuPos={setMenuPos}
        setMenuTarget={setMenuTarget}
      />
      {menuPos && menuTarget && createPortal(
        <ContextMenu
          key={`${menuPos.x}-${menuPos.y}`}
          target={menuTarget}
          pos={menuPos}
          onToast={onToast}
          onOpenFile={onOpenFile}
          onDismiss={() => setMenuPos(null)}
        />,
        document.body,
      )}
    </>
  );
}

function ContextMenu({
  target, pos, onToast, onOpenFile, onDismiss,
}: {
  target: MenuTarget;
  pos: MenuPos;
  onToast: (msg: string, error?: boolean) => void;
  onOpenFile: (path: string, name: string) => void;
  onDismiss: () => void;
}) {
  const snapX = Math.min(pos.x, window.innerWidth - 170);
  const snapY = Math.min(pos.y, window.innerHeight - 240);

  return (
    <div className="fb-context-menu" style={{ left: snapX, top: snapY }} onClick={(e) => e.stopPropagation()}>
      <button
        className="fb-menu-item"
        onClick={() => {
          if (!target.isDir) onOpenFile(target.path ? `${target.path}/${target.name}` : target.name, target.name);
          onDismiss();
        }}
      >
        Open
      </button>
      <div className="fb-menu-sep" />
      <button
        className="fb-menu-item"
        onClick={() => {
          const n = prompt('New file name:');
          if (n) { createFile(target.path, n, onToast).then((ok) => { if (ok) onDismiss(); }); }
        }}
      >
        New File…
      </button>
      <button
        className="fb-menu-item"
        onClick={() => {
          const n = prompt('New folder name:');
          if (n) { createDir(target.path, n, onToast).then((ok) => { if (ok) onDismiss(); }); }
        }}
      >
        New Folder…
      </button>
      <div className="fb-menu-sep" />
      <button
        className="fb-menu-item"
        onClick={() => {
          const n = prompt('Rename to:', target.name);
          if (n && n !== target.name) {
            console.info(`[FileBrowser] rename: ${target.path ? `${target.path}/${target.name}` : target.name} → ${n}`);
            // Don't dismiss until rename completes — keep menu open on failure
            renameItem(target.path, target.name, n, target.isDir, onToast, () => {})
              .then(() => onDismiss())
              .catch(() => onToast(`Rename failed`, true));
          }
        }}
      >
        Rename…
      </button>
      <button
        className={`fb-menu-item${target.isDir ? '' : ' danger'}`}
        onClick={() => {
          if (target.isDir) {
            deleteItem(target.path, target.name, true, onToast).then((ok) => { if (ok) onDismiss(); });
          } else {
            if (confirm(`Delete "${target.name}"?`)) {
              deleteItem(target.path, target.name, false, onToast).then((ok) => { if (ok) onDismiss(); });
            }
          }
        }}
      >
        Delete
      </button>
    </div>
  );
}

function FileTree({
  path, setPath, onOpenFile, depth, onToast,
  menuPos, menuTarget, setMenuPos, setMenuTarget,
}: {
  path: string;
  setPath: (p: string) => void;
  onOpenFile: (path: string, name: string) => void;
  depth: number;
  onToast: (msg: string, error?: boolean) => void;
  menuPos: MenuPos | null;
  menuTarget: MenuTarget | null;
  setMenuPos: (p: MenuPos | null) => void;
  setMenuTarget: (t: MenuTarget | null) => void;
}) {
  const [files, setFiles] = useState<FileEntry[] | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [dragOver, setDragOver] = useState(false);
  // Track whether a double-click is imminent so onClick doesn't open the file
  // while the user is trying to rename it.
  const pendingDblClickRef = useRef(false);

  const refresh = useCallback(() => {
    if (!path || !path.trim()) return; // backend rejects empty path (400)
    setLoading(true);
    listFiles(path)
      .then((d) => setFiles(d.files))
      .catch(() => setFiles([]))
      .finally(() => setLoading(false));
  }, [path]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Clear expanded state when navigating to a new path
  useEffect(() => {
    setExpanded({});
  }, [path]);

  const handleContextMenu = useCallback((e: React.MouseEvent, entry: FileEntry) => {
    e.preventDefault();
    e.stopPropagation();
    setMenuPos({ x: e.clientX, y: e.clientY });
    setMenuTarget({ path, name: entry.name, isDir: entry.is_dir });
  }, [path, setMenuPos, setMenuTarget]);

  const handleDoubleClick = useCallback((entry: FileEntry) => {
    if (entry.is_dir) return;
    pendingDblClickRef.current = true;
    setRenaming(path ? `${path}/${entry.name}` : entry.name);
    setRenameValue(entry.name);
  }, [path]);

  // Reset the dbl-click guard after each click cycle so single clicks work normally.
  useEffect(() => {
    const t = window.setTimeout(() => { pendingDblClickRef.current = false; }, 50);
    return () => window.clearTimeout(t);
  }, [renaming]);

  const commitRename = useCallback((_: string, oldName: string, isDir: boolean) => {
    const newName = renameValue.trim();
    if (!newName || newName === oldName) { setRenaming(null); return; }
    renameItem(path, oldName, newName, isDir, onToast, refresh);
    setRenaming(null);
  }, [path, renameValue, onToast, refresh]);

  // ── Drag & Drop ──────────────────────────────────────────────────────────
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(true);
  }, []);

  // Debounced drag leave timer ref — tracks the pending timeout so only the
  // latest drag-leave call's timer is active (old timeouts are cleared).
  const dragLeaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounced drag leave: only clear the global drag-into-terminal-input flag
  // after the cursor has been outside for a short delay. This prevents the flag
  // from being cleared mid-drag when the mouse briefly moves outside (e.g. over
  // sidebar edges), which would cause files to route to the terminal PTY instead
  // of the command line for user review.
  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // Clear any pending timer from a previous drag-leave
    if (dragLeaveTimer.current) {
      clearTimeout(dragLeaveTimer.current);
      dragLeaveTimer.current = null;
    }
    // Set a new debounced timeout to clear the global flag
    dragLeaveTimer.current = setTimeout(() => setDragOver(false), 150);
  }, []);

  // Clean up the debounced timer on component unmount
  useEffect(() => {
    return () => {
      if (dragLeaveTimer.current) {
        clearTimeout(dragLeaveTimer.current);
        dragLeaveTimer.current = null;
      }
    };
  }, []);

  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const filesList = Array.from(e.dataTransfer.files);
    if (!filesList.length) return;
    for (const file of filesList) {
      try {
        const result = await uploadProject(file);
        if (result.ok) {
          onToast(`Uploaded "${file.name}" → ${result.path}`);
          refresh();
        } else {
          onToast(`Failed to upload "${file.name}"`, true);
        }
      } catch (err: any) {
        onToast(`Upload failed: ${err.message}`, true);
      }
    }
  }, [onToast, refresh]);

  if (files === null) return <div className="sidebar-placeholder">Loading...</div>;

  const dirs = files.filter((f) => f.is_dir);
  const fileItems = files.filter((f) => !f.is_dir);

  return (
    <div
      className={`fb-tree${dragOver ? ' drag-over' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {dragOver && (
        <div className="fb-drop-overlay">
          <span>📂 Drop files here to upload</span>
        </div>
      )}
      {depth > 0 && (
        <div
          className="fb-back"
          onClick={() => {
            const parts = splitPath(path);
            parts.pop();
            setPath(parts.join('/'));
          }}
        >
          ← back
        </div>
      )}
      {loading && <div className="sidebar-placeholder">Loading...</div>}
      {dirs.map((d) => {
        const full = path ? `${path}/${d.name}` : d.name;
        const isOpen = !!expanded[full];
        return (
            <div
            key={full}
            className="fb-item fb-dir"
            draggable="true"
            onDragStart={(e) => {
              e.dataTransfer.setData('text/plain', full);
              e.dataTransfer.setData('application/x-tto-file', full);
              e.dataTransfer.effectAllowed = 'copy';
              const ghost = document.createElement('div');
              ghost.textContent = `📁 ${d.name}`;
              ghost.style.cssText = 'position:fixed;top:-1000px;left:-1000px;padding:4px 10px;background:#1a1d1a;border:1px solid #4a9eff;border-radius:6px;color:#e8e8e8;font:12px monospace;white-space:nowrap;z-index:9999;pointer-events:none;';
              document.body.appendChild(ghost);
              e.dataTransfer.setDragImage(ghost, 0, 0);
              setTimeout(() => ghost.remove(), 0);
            }}
            onContextMenu={(e) => handleContextMenu(e, d)}
          >
            <span
              className="fb-toggle"
              onClick={() => setExpanded((e) => ({ ...e, [full]: !e[full] }))}
            >
              {isOpen ? '▾' : '▸'}
            </span>
            {renaming === full ? (
              <input
                className="fb-rename-input"
                value={renameValue}
                autoFocus
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={() => commitRename(full, d.name, true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename(full, d.name, true);
                  if (e.key === 'Escape') setRenaming(null);
                }}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span
                className="fb-name"
                onClick={() => setExpanded((e) => ({ ...e, [full]: !e[full] }))}
                onDoubleClick={() => { setPath(full); setExpanded((e) => ({ ...e, [full]: true })); }}
                title={full}
              >
                📁 {d.name}
              </span>
            )}
          </div>
        );
      })}
      {dirs.map((d) => {
        const full = path ? `${path}/${d.name}` : d.name;
        if (!expanded[full]) return null;
        return (
          <div key={`sub-${full}`} style={{ paddingLeft: 12 }}>
            <FileTree
              path={full}
              setPath={setPath}
              onOpenFile={onOpenFile}
              depth={depth + 1}
              onToast={onToast}
              menuPos={menuPos}
              menuTarget={menuTarget}
              setMenuPos={setMenuPos}
              setMenuTarget={setMenuTarget}
            />
          </div>
        );
      })}
      {fileItems.map((f) => {
        const full = path ? `${path}/${f.name}` : f.name;
        return (
          <div
            key={full}
            className="fb-item fb-file"
            draggable="true"
            onDragStart={(e) => {
              // Set the file path as drag data so terminals can receive it
              e.dataTransfer.setData('text/plain', full);
              e.dataTransfer.setData('application/x-tto-file', full);
              e.dataTransfer.effectAllowed = 'copy';
              // Create a compact drag ghost
              const ghost = document.createElement('div');
              ghost.textContent = `📄 ${f.name}`;
              ghost.style.cssText = 'position:fixed;top:-1000px;left:-1000px;padding:4px 10px;background:#1a1d1a;border:1px solid #4a9eff;border-radius:6px;color:#e8e8e8;font:12px monospace;white-space:nowrap;z-index:9999;pointer-events:none;';
              document.body.appendChild(ghost);
              e.dataTransfer.setDragImage(ghost, 0, 0);
              setTimeout(() => ghost.remove(), 0);
            }}
            onClick={() => {
              // Prevent single-click from opening the file when the user is
              // in the middle of a double-click rename sequence.
              if (pendingDblClickRef.current) return;
              onOpenFile(full, f.name);
            }}
            onContextMenu={(e) => handleContextMenu(e, f)}
            onDoubleClick={() => handleDoubleClick(f)}
          >
            {renaming === full ? (
              <input
                className="fb-rename-input"
                value={renameValue}
                autoFocus
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={() => commitRename(full, f.name, false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename(full, f.name, false);
                  if (e.key === 'Escape') setRenaming(null);
                }}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span className="fb-name" title={full}>
                {f.name}
              </span>
            )}
            {f.size != null && (
              <span className="fb-size">
                {f.size >= 1048576
                  ? (f.size / 1048576).toFixed(1) + 'M'
                  : f.size >= 1024
                    ? (f.size / 1024).toFixed(0) + 'K'
                    : String(f.size)}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
