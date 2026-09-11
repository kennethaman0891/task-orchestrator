import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { CodeEditor, fileIcon } from './CodeEditor';
import { FolderIcon, FileIcon } from '../lib/treeIcons';
import { SearchPanel } from './SearchPanel';
import { GitSourceControl } from './GitSourceControl';
import { SettingsModal } from './SettingsModal';
import { GoLivePanel } from './GoLivePanel';
import { CodeRunner } from './CodeRunner';
import { EmbeddedBrowser } from './EmbeddedBrowser';
import { TreeTab } from './TreeTab';
import { TerminalAnchor } from './TerminalHost';
import { TerminalManager } from '../terminal/TerminalManager';
import { listFiles, findDjangoRoot } from '../api/client';
import { apiBase } from '../api/base';
import type { FileEntry } from '../api/client';
import type { TerminalEntry } from '../types';
import type { Workspace } from '../workspace';
import { extractDropPaths } from '../terminal/dropPaths';
import { permGuard } from '../lib/permGuard';
import { termName } from '../lib/format';
import { isTauri } from '../api/base';
import { tauri } from '../terminal/channels';

type SidebarTab = 'explorer' | 'tree' | 'search' | 'git' | 'settings' | 'golive' | 'runner' | 'browser';

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: TreeNode[];
  size?: number | null;
  mtime?: number;
}

/** Sort dirs first, then by name (case-insensitive). */
function sortTreeNodes(nodes: TreeNode[]): TreeNode[] {
  return [...nodes].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

// Simple in-memory cache to avoid re-fetching

interface Props {
  openFiles: { path: string; name: string; dirty?: boolean }[];
  activeFile: string | null;
  setActiveFile: (path: string) => void;
  setOpenFiles: React.Dispatch<
    React.SetStateAction<{ path: string; name: string; dirty?: boolean }[]>
  >;
  handleOpenFile: (path: string, name: string, lineNumber?: number) => void;
  onToast: (msg: string, error?: boolean) => void;
  /** Workspace project path — file tree loads from this directory */
  projectPath?: string;
  /** ALL workspaces for the dropdown selector */
  workspaces?: Workspace[];
  /** Currently active workspace ID */
  activeId?: string;
  /** Callback invoked when user clicks "Send" in the send-to-terminal panel */
  onSendToTerminal?: (tty: string, filePath: string) => void | Promise<void>;
  /** Unified terminals keyed by tty (for agent-name lookup in terminal display) */
  terminals?: Record<string, TerminalEntry>;
  /** Switch the active workspace (sidebar + IDE file tree update) */
  onSelectWorkspace?: (id: string) => void;
  /** Send a raw command string to a terminal (Tauri: write to PTY; web: POST to backend) */
  onSendCommand?: (tty: string, command: string) => void | Promise<void>;
  /** Ensure a live terminal exists in the active workspace — auto-opens one if needed. Returns session id. */
  onEnsureTerminal?: () => Promise<string | null>;
  /** Session id of the active workspace's FOCUSED terminal — mounted in the
   *  in-IDE bottom terminal panel so the user can run long-lived commands
   *  (runserver, migrate, shell...) right inside the editor. */
  terminalSessionId?: string;
  /** Close an open file (confirms when dirty, picks the neighbour tab). */
  closeFile: (path: string) => boolean;
  /** Set the project path on a workspace (folder-pick saves it there). */
  onSetProjectPath?: (workspaceId: string, path: string) => void;
  /** Bumped whenever a goto-line jump is requested — forces editor remount. */
  gotoNonce?: number;
  // ── Embedded browser — LIVE AT APP LEVEL (survives tab switches) ─────────
  /** Whether the large browser overlay is open (owned by App, not IDEView). */
  browserOpen?: boolean;
  /** Current browser URL (App-owned). */
  browserUrl?: string;
  setBrowserUrl?: (url: string) => void;
  /** Navigate + open the browser (opens/keeps the App-level overlay open). */
  onBrowserNavigate?: (url: string) => void;
  /** Close the App-level browser overlay. */
  onCloseBrowser?: () => void;
  browserHistory?: string[];
  browserHistoryIndex?: number;
}

export function IDEView({
  openFiles,
  activeFile,
  setActiveFile,
  setOpenFiles,
  handleOpenFile,
  onToast,
  projectPath,
  workspaces,
  activeId,
  onSendToTerminal,
  terminals,
  onSelectWorkspace,
  onSendCommand,
  onEnsureTerminal,
  terminalSessionId,
  closeFile,
  onSetProjectPath,
  gotoNonce = 0,
  browserUrl = 'https://duckduckgo.com',
  setBrowserUrl,
  onBrowserNavigate: onBrowserNavigateProp,
  browserHistory,
  browserHistoryIndex,
}: Props) {
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('explorer');
  const [sidebarHidden, setSidebarHidden] = useState(false);
  // TREE tab takes the whole main area — remember the sidebar's prior state
  // so leaving the tab restores it exactly.
  const prevSidebarHidden = useRef(false);
  useEffect(() => {
    if (sidebarTab === 'tree') {
      prevSidebarHidden.current = sidebarHidden;
      setSidebarHidden(true);
    } else {
      setSidebarHidden(prevSidebarHidden.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidebarTab]);
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number } | null>(null);
  const [fileTree, setFileTree] = useState<TreeNode[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set());
  const [sidebarWidth, setSidebarWidth] = useState(240);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // True while a drag (file from sidebar/OS) hovers the editor-center area —
  // drives the dashed "Drop to open file" overlay (see .ide-editor-drop).
  const [editorDragOver, setEditorDragOver] = useState(false);

  // In-IDE terminal panel collapse state.
  const [termCollapsed, setTermCollapsed] = useState(false);
  // Sidebar terminal command section collapse state (persisted).
  const [sidebarTermCollapsed, setSidebarTermCollapsed] = useState(() => {
    try {
      const stored = localStorage.getItem('sidebarTermCollapsed');
      if (stored !== null) return stored === 'true';
    } catch {}
    return false;
  });
  // Terminal panel height state (persisted to localStorage)
  const [termPanelHeight, setTermPanelHeight] = useState(() => {
    try {
      const stored = localStorage.getItem('termPanelHeight');
      if (stored) {
        const h = parseInt(stored, 10);
        if (!isNaN(h) && h >= 80 && h <= window.innerHeight * 0.6) return h;
      }
    } catch {}
    return 180; // default
  });
  // Large Go Live preview (mounted over the editor center) — url + port are
  // handed up from GoLivePanel once the server starts.
  const [livePreview, setLivePreview] = useState(false);
  const [livePreviewUrl, setLivePreviewUrl] = useState('');
  const [livePreviewRefreshKey, setLivePreviewRefreshKey] = useState(0);

  // Send-to-terminal state
  const [selectedTty, setSelectedTty] = useState('');
  const [selectedFilePath, setSelectedFilePath] = useState('');
  const [sending, setSending] = useState(false);

  // Terminal comment/command input state
  const [terminalCommand, setTerminalCommand] = useState('');
  const [commandSending, setCommandSending] = useState(false);
  const commandInputRef = useRef<HTMLInputElement>(null);

  // ── Voice-to-terminal (Web Speech API; works in the Tauri webview too) ──
  const [listening, setListening] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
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
    try {
      const res = await fetch(`${apiBase()}/api/voice/transcribe`, {
        method: 'POST',
        headers: { 'Content-Type': mime || 'audio/webm' },
        body: blob,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast?.(data?.detail || `Transcription failed (${res.status})`, true);
        return;
      }
      const text = (data?.text || '').trim();
      if (text) {
        setTerminalCommand((prev) => (prev ? `${prev} ${text}` : text));
        onToast?.(`Recognized: "${text}"`);
      } else {
        onToast?.('Heard nothing — try again closer to the mic', true);
      }
    } catch {
      onToast?.('Transcription failed — is the sidecar running?', true);
    } finally {
      setVoiceBusy(false);
    }
  }, [onToast]);

  const stopListening = useCallback(() => {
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
    if (!navigator.mediaDevices?.getUserMedia) {
      onToast?.('Microphone capture is not available in this webview', true);
      return;
    }
    const mic = permGuard('microphone');
    if (!mic.ok) {
      onToast?.(mic.reason, true);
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
          onToast?.('Audio recording is not supported in this webview', true);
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
          else onToast?.('Audio too short — hold to speak, then stop', true);
        };
        recRef.current = rec;
        rec.start();
        setListening(true);
        onToast?.('Listening… speak your command');
      })
      .catch(() => {
        onToast?.('Microphone access denied — allow it in System Settings', true);
      });
  }, [listening, stopListening, transcribe, cleanup, onToast]);

  // Stop listening when the input unmounts.
  useEffect(() => {
    return () => stopListening();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Derive the active workspace
  const activeWs = workspaces?.find((w) => w.id === activeId) || workspaces?.[0];

  // Generation counter: any newer tree request invalidates in-flight ones, so
  // a stale listFiles can never overwrite the tree/expanded state after a
  // workspace switch.
  const treeGenRef = useRef(0);

  // Load root directory based on workspace path; reset expansion on switch so
  // the old workspace's open folders don't leak into the new one.
  useEffect(() => {
    if (!projectPath) return; // backend rejects empty path (400)
    setExpandedDirs(new Set());
    loadFileTree(projectPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPath]);

  // Reset selected tty/file when active workspace changes
  useEffect(() => {
    const ws = workspaces?.find((w) => w.id === activeId);
    if (ws) {
      const tty = ws.panes.find((p) => p.tty)?.tty ?? '';
      setSelectedTty(tty || '');
    }
    setSelectedFilePath('');
  }, [activeId, workspaces]);

  // Reset cursor position when switching active file so a fresh file starts
  // at "Ln 1, Col 1" until the first cursor event arrives from CodeMirror.
  useEffect(() => {
    setCursorPos(null);
  }, [activeFile]);

  const loadFileTree = async (rootPath: string, retries = 3) => {
    const gen = ++treeGenRef.current;
    setTreeLoading(true);
    setTreeError(false);
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        const result = await listFiles(rootPath);
        if (gen !== treeGenRef.current) return; // stale
        const nodes: TreeNode[] = (result.files || []).map((e: FileEntry) => ({
          name: e.name,
          path: rootPath ? `${rootPath}/${e.name}` : e.name,
          isDir: e.is_dir,
          size: e.size,
          mtime: e.mtime,
        }));
        setFileTree(sortTreeNodes(nodes));
        setTreeError(false);
        if (gen === treeGenRef.current) setTreeLoading(false);
        return; // success
      } catch (err) {
        lastErr = err;
        if (gen !== treeGenRef.current) return; // stale — abandon retries
        if (attempt < retries - 1) await new Promise((r) => setTimeout(r, 1200));
      }
    }
    if (gen === treeGenRef.current) {
      setTreeError(true);
      setTreeLoading(false);
      onToast(`Failed to load file tree${lastErr instanceof Error ? `: ${lastErr.message}` : ''}`, true);
    }
  };

  // Open a native folder picker (Tauri) and set the workspace's project path;
  // the useEffect on projectPath then calls loadFileTree automatically.
  const pickProjectFolder = async () => {
    if (!isTauri() || !activeId) return;
    try {
      const picked = await tauri.pickFolder();
      if (picked && onSetProjectPath) onSetProjectPath(activeId, picked);
    } catch {
      onToast('Failed to open folder picker.', true);
    }
  };

  const findNode = (nodes: TreeNode[], targetPath: string): TreeNode | undefined => {
    for (const n of nodes) {
      if (n.path === targetPath) return n;
      if (n.children) {
        const r = findNode(n.children, targetPath);
        if (r) return r;
      }
    }
    return undefined;
  };

  const handleFileClick = async (node: TreeNode) => {
    if (!node.isDir) {
      handleOpenFile(node.path, node.name);
      return;
    }
    // Directory: toggle expansion. Collapse when already expanded; otherwise
    // load children (if not cached) and expand.
    if (expandedDirs.has(node.path)) {
      setExpandedDirs((prev) => {
        const next = new Set(prev);
        next.delete(node.path);
        return next;
      });
      return;
    }
    if (findNode(fileTree, node.path)?.children) {
      setExpandedDirs((prev) => new Set(prev).add(node.path));
      return;
    }
    const gen = ++treeGenRef.current;
    try {
      setLoadingDirs((prev) => new Set(prev).add(node.path));
      const result = await listFiles(node.path);
      if (gen !== treeGenRef.current) return; // stale — workspace switched mid-fetch
      const children: TreeNode[] = (result.files || []).map((e: FileEntry) => ({
        name: e.name,
        path: `${node.path}/${e.name}`,
        isDir: e.is_dir,
        size: e.size,
        mtime: e.mtime,
      }));
      const updatedNode = { ...node, children: sortTreeNodes(children) };
      setFileTree((prev) => updateNode(prev, node.path, updatedNode));
      setExpandedDirs((prev) => new Set(prev).add(node.path));
    } catch {
      if (gen === treeGenRef.current) onToast('Failed to load directory', true);
    } finally {
      setLoadingDirs((prev) => {
        const next = new Set(prev);
        next.delete(node.path);
        return next;
      });
    }
  };

  const updateNode = (nodes: TreeNode[], targetPath: string, updated: TreeNode): TreeNode[] => {
    return nodes.map((n) => {
      if (n.path === targetPath) return updated;
      if (n.children) {
        return { ...n, children: updateNode(n.children, targetPath, updated) };
      }
      return n;
    });
  };

  // Track whether a sidebar-resize drag is in flight so we can tear its
  // listeners down if the component unmounts mid-drag (otherwise the
  // document-level listeners leak and keep calling setState on unmounted).
  const dragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handleResizeH = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    let active = true;
    const onMouseMove = (ev: MouseEvent) => {
      if (!active) return;
      const newWidth = Math.max(150, Math.min(500, startWidth + (ev.clientX - startX)));
      setSidebarWidth(newWidth);
    };
    const cleanup = () => {
      if (!active) return;
      active = false;
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', cleanup);
      document.removeEventListener('keydown', onKeyDown);
      dragCleanupRef.current = null;
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setSidebarWidth(startWidth); // cancel drag, restore original width
        cleanup();
      }
    };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', cleanup);
    document.addEventListener('keydown', onKeyDown);
    dragCleanupRef.current = cleanup;
  };

  // Vertical resize handler for terminal panel
  const handleResizeV = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = termPanelHeight;
    let active = true;
    const maxHeight = window.innerHeight * 0.6;
    const minHeight = 80;
    const onMouseMove = (ev: MouseEvent) => {
      if (!active) return;
      // Drag up = decrease height (ev.clientY < startY), drag down = increase
      const delta = startY - ev.clientY;
      const newHeight = Math.max(minHeight, Math.min(maxHeight, startHeight + delta));
      setTermPanelHeight(newHeight);
    };
    const cleanup = () => {
      if (!active) return;
      active = false;
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', cleanup);
      document.removeEventListener('keydown', onKeyDown);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setTermPanelHeight(startHeight);
        cleanup();
      }
    };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', cleanup);
    document.addEventListener('keydown', onKeyDown);
  };

  // Persist termPanelHeight to localStorage
  useEffect(() => {
    if (!termCollapsed) {
      try {
        localStorage.setItem('termPanelHeight', String(termPanelHeight));
      } catch {}
    }
  }, [termPanelHeight, termCollapsed]);

  // ── Workspace selector handler ───────────────────────────────────────────
  const handleWorkspaceChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const wsId = e.target.value;
    if (!wsId || !workspaces) return;
    // Switch to the selected workspace — updates sidebar highlight,
    // reloads file tree, and refreshes terminal list.
    onSelectWorkspace?.(wsId);
  };

  // ── Send-to-terminal handler ─────────────────────────────────────────────
  const handleSendToTerminal = async () => {
    if (!onSendToTerminal || !selectedTty || !selectedFilePath) return;
    setSending(true);
    try {
      await onSendToTerminal(selectedTty, selectedFilePath);
    } finally {
      setSending(false);
    }
  };

  // ── Terminal command handler ─────────────────────────────────────────────
  const handleSendCommand = async () => {
    if (!terminalCommand.trim()) return;
    setCommandSending(true);
    try {
      let targetTty: string | null = selectedTty || null;
      if (!targetTty && onEnsureTerminal) {
        targetTty = await onEnsureTerminal();
      }
      if (!targetTty) {
        onToast?.('No terminal available', true);
        return;
      }
      if (onSendCommand) {
        // Use the Tauri-aware callback (writes directly to PTY)
        await onSendCommand(targetTty, terminalCommand);
      } else {
        // Fallback: HTTP backend API (web mode: apiBase() is '' → same-origin
        // /api path served through the Vite proxy; Tauri: absolute sidecar URL).
        const baseUrl = apiBase();
        const res = await fetch(`${baseUrl}/api/terminals/${targetTty}/command`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: terminalCommand + '\n' }),
        });
        if (!res.ok) throw new Error('Failed to send command');
      }
      setTerminalCommand('');
    } catch (e) {
      console.error('Command send failed:', e);
      onToast?.('Failed to send command', true);
      setTerminalCommand('');
    } finally {
      setCommandSending(false);
    }
  };

  const handleCommandKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendCommand();
    }
  };

  // Available terminals for the active workspace (panes with a tty)
  const availableTerminals = activeWs
    ? activeWs.panes
        .filter((p) => p.tty)
        .map((p) => {
          const tty = p.tty!;
          // Native sessions: pane.tty holds the Rust session id (t-9-…), but
          // the unified terminal map is keyed by the OS tty (ttys0XX). Fall
          // back to a session_id match — same resolution TerminalWorkspace
          // uses — so names resolve instead of leaking the raw id.
          const entry =
            terminals?.[tty] ??
            Object.values(terminals ?? {}).find(
              (u) => (u as { session_id?: string }).session_id === tty,
            );
          return {
            tty,
            agent: entry?.agent ?? '',
            entry,
          };
        })
    : [];

  // Files available for sending (open files + top-level file-tree files)
  const availableFiles = (() => {
    const files: { path: string; name: string }[] = [...openFiles];
    // De-duplicate by path
    const seen = new Set(files.map((f) => f.path));
    for (const node of fileTree) {
      if (!node.isDir && !seen.has(node.path)) {
        files.push({ path: node.path, name: node.name });
        seen.add(node.path);
      }
    }
    return files;
  })();

  // Badge: does the active workspace have any live terminal?
  const hasActiveTerminal = activeWs?.panes.some((p) => p.tty) ?? false;

  // Short display name of the currently selected terminal (Send-to-Terminal
  // panel title + Terminal Command selects).
  const selectedTermName = availableTerminals.find((t) => t.tty === selectedTty)
    ? (() => {
        const t = availableTerminals.find((x) => x.tty === selectedTty)!;
        return t.entry ? termName(t.entry) : t.tty;
      })()
    : '';

  // ── Django Command Groups (for dropdown) ───────────────────────────────
  // Full lifecycle: environment setup → project scaffolding → run/debug →
  // migrations → static/i18n → users/sessions. `raw` commands are typed
  // VERBATIM (no `python3 manage.py` prefix is added); manage.py commands
  // are prefixed automatically and cd to the Django root first.
  const djangoCommandGroups: {
    group: string;
    icon: string;
    commands: { label: string; cmd: string; desc: string; icon: string; raw?: boolean }[];
  }[] = [
    {
      group: 'Environment Setup',
      icon: '📦',
      commands: [
        { label: 'python3 -m venv venv', cmd: 'python3 -m venv venv', desc: 'Create a virtual environment in ./venv', icon: '🐍', raw: true },
        { label: 'source venv/bin/activate', cmd: 'source venv/bin/activate', desc: 'Activate the virtual environment in this shell', icon: '⚡', raw: true },
        { label: 'pip install django', cmd: 'python3 -m pip install django', desc: 'Install Django into the environment', icon: '⬇', raw: true },
      ],
    },
    {
      group: 'Project & Apps',
      icon: '🏗',
      commands: [
        { label: 'django-admin startproject config .', cmd: 'django-admin startproject config .', desc: 'Scaffold a new project named config in the current folder', icon: '🚀', raw: true },
        { label: 'startapp app', cmd: 'startapp app', desc: 'Create a new Django app named app', icon: '📁' },
      ],
    },
    {
      group: 'Run & Debug',
      icon: '▶',
      commands: [
        { label: 'runserver', cmd: 'runserver', desc: 'Start the development server', icon: '▶' },
        { label: 'shell', cmd: 'shell', desc: 'Open a Python shell with Django environment', icon: '🐚' },
        { label: 'dbshell', cmd: 'dbshell', desc: 'Open the database shell', icon: '🗄' },
        { label: 'check', cmd: 'check', desc: 'Check for common problems in the project', icon: '✓' },
        { label: 'test', cmd: 'test', desc: 'Run tests for all installed apps', icon: '🧪' },
        { label: 'help', cmd: 'help', desc: 'List all available manage.py commands', icon: '❓' },
        { label: 'diffsettings', cmd: 'diffsettings', desc: 'Display differences between settings and defaults', icon: '🔎' },
      ],
    },
    {
      group: 'Migrations & Database',
      icon: '🗄',
      commands: [
        { label: 'makemigrations', cmd: 'makemigrations', desc: 'Create new migrations', icon: '📝' },
        { label: 'migrate', cmd: 'migrate', desc: 'Apply migrations', icon: '⏫' },
        { label: 'showmigrations', cmd: 'showmigrations', desc: 'Show all migrations and their status', icon: '📋' },
        { label: 'sqlmigrate', cmd: 'sqlmigrate', desc: 'Print SQL for a migration', icon: '🧾' },
        { label: 'sqlflush', cmd: 'sqlflush', desc: 'Print SQL to flush the database', icon: '🧹' },
        { label: 'sqlsequencereset', cmd: 'sqlsequencereset', desc: 'Print SQL to reset sequences', icon: '🔢' },
        { label: 'squashmigrations', cmd: 'squashmigrations', desc: 'Squash multiple migrations into one', icon: '🗜' },
        { label: 'inspectdb', cmd: 'inspectdb', desc: 'Introspect database and create models', icon: '🔬' },
        { label: 'flush', cmd: 'flush', desc: 'Flush the database (delete all data)', icon: '💥' },
        { label: 'loaddata', cmd: 'loaddata', desc: 'Load fixture data into the database', icon: '📥' },
        { label: 'dumpdata', cmd: 'dumpdata', desc: 'Dump database data to fixtures', icon: '📤' },
      ],
    },
    {
      group: 'Static & Files',
      icon: '🗂',
      commands: [
        { label: 'collectstatic', cmd: 'collectstatic', desc: 'Collect static files into STATIC_ROOT', icon: '📦' },
        { label: 'findstatic', cmd: 'findstatic', desc: 'Find static files', icon: '🔍' },
      ],
    },
    {
      group: 'Users & Sessions',
      icon: '👤',
      commands: [
        { label: 'createsuperuser', cmd: 'createsuperuser', desc: 'Create a superuser (admin) account', icon: '👑' },
        { label: 'changepassword', cmd: 'changepassword', desc: 'Change a user password', icon: '🔑' },
        { label: 'clearsessions', cmd: 'clearsessions', desc: 'Delete expired sessions', icon: '🧽' },
        { label: 'sendtestemail', cmd: 'sendtestemail', desc: 'Send a test email', icon: '✉' },
      ],
    },
    {
      group: 'Internationalization',
      icon: '🌐',
      commands: [
        { label: 'makemessages', cmd: 'makemessages', desc: 'Create message files for translation', icon: '🗺' },
        { label: 'compilemessages', cmd: 'compilemessages', desc: 'Compile message files to .mo format', icon: '📚' },
      ],
    },
  ];

  // ── Main 4 quick commands (always visible as buttons) ───────────────────
  const mainQuickCommands = [
    { label: '▶ runserver', cmd: 'python3 manage.py runserver' },
    { label: 'migrate', cmd: 'python3 manage.py migrate' },
    { label: 'makemigrations', cmd: 'python3 manage.py makemigrations' },
    { label: 'createsuperuser', cmd: 'python3 manage.py createsuperuser' },
  ];

  // ── Dropdown state ───────────────────────────────────────────────────────
  const [showCommandDropdown, setShowCommandDropdown] = useState(false);
  const dropdownAnchorRef = useRef<HTMLButtonElement>(null);
  // FIX: the outside-click guard must cover the WHOLE dropdown (button +
  // panel), not just the button. Watching only the button meant every
  // `mousedown` on a dropdown ITEM unmounted the panel before the item's
  // onClick could fire — the commands looked like dead buttons.
  const dropdownWrapRef = useRef<HTMLDivElement>(null);

  // Click outside to close dropdown (button + panel both count as "inside")
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const wrap = dropdownWrapRef.current;
      if (wrap && !wrap.contains(e.target as Node)) {
        setShowCommandDropdown(false);
      }
    };
    if (showCommandDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showCommandDropdown]);

  // Keyboard navigation for dropdown
  const handleDropdownKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setShowCommandDropdown(false);
      dropdownAnchorRef.current?.focus();
    }
  };

  // Detected folder containing manage.py (Django root), cached per project
  // path so we only probe once. Commands run from THIS folder, not the raw
  // workspace root — a Django project often lives in a subdirectory.
  const djangoRootRef = useRef<{ key: string; root: string | null }>({
    key: '',
    root: null,
  });

  const detectDjangoRoot = async (): Promise<string | null> => {
    const path = projectPath || '';
    if (djangoRootRef.current.key === path) return djangoRootRef.current.root;
    try {
      const res = await findDjangoRoot(path);
      djangoRootRef.current = { key: path, root: res.found ? res.root : null };
    } catch {
      djangoRootRef.current = { key: path, root: null };
    }
    return djangoRootRef.current.root;
  };

  /** Shared runner for the pill buttons + the More ▾ dropdown.  Auto-opens the
   *  dedicated IDE terminal when none is attached, expands the collapsed bottom
   *  panel so the user SEES the command run, and never fails silently — a click
   *  either lands in the terminal (or an error toast explains why not). */
  const runCommandInTerminal = async (cmd: string) => {
    let targetTty: string | null = terminalSessionId ?? null;
    if (!targetTty && onEnsureTerminal) {
      try {
        targetTty = await onEnsureTerminal();
      } catch {
        targetTty = null;
      }
    }
    if (!targetTty || !onSendCommand) {
      onToast?.('No terminal available — open or start a workspace terminal first', true);
      return;
    }
    setTermCollapsed(false); // reveal the bottom terminal so output is visible
    try {
      // manage.py commands must run from the Django project root. When the
      // terminal is not already there, cd once (the shell keeps its cwd for
      // later commands in the same session).
      if (/manage\.py/.test(cmd)) {
        const djangoRoot = await detectDjangoRoot();
        if (djangoRoot) {
          await onSendCommand(targetTty, `cd ${JSON.stringify(djangoRoot)}`);
        }
      }
      await onSendCommand(targetTty, cmd);
    } catch {
      onToast?.(`Failed to run ${cmd}`, true);
    }
  };

  const runQuickCommand = (cmd: string) => runCommandInTerminal(cmd);

  const runDropdownCommand = (cmd: { cmd: string; raw?: boolean }) => {
    // Raw commands (venv, pip, django-admin) are typed verbatim; manage.py
    // commands get the prefix and the cd-to-Django-root handling.
    runCommandInTerminal(cmd.raw ? cmd.cmd : `python3 manage.py ${cmd.cmd}`);
    setShowCommandDropdown(false);
  };

  // Get main commands as buttons (filter from groups or use mainQuickCommands)
  const quickCommands = mainQuickCommands;

  // ── Large Go Live preview URL (same rel-path logic GoLivePanel uses) ──
  const livePreviewFrameUrl = (() => {
    if (!livePreviewUrl) return '';
    if (activeFile) {
      const name = activeFile.split('/').pop() || '';
      const ext = name.split('.').pop()?.toLowerCase() || '';
      if (ext === 'html' || ext === 'htm' || ext === 'svg') {
        const projectIdx = activeFile.indexOf(projectPath || '');
        const relPath =
          projectIdx >= 0 ? activeFile.slice(projectIdx + (projectPath?.length || 0) + 1) : name;
        return `${livePreviewUrl}/${relPath}`;
      }
    }
    return `${livePreviewUrl}/`;
  })();

  const handlePreviewReady = (info: { url: string; port: number }) => {
    setLivePreviewUrl(info.url);
  };

  // Local navigate: sync the IDE's sidebar browser tab + open/keep the
  // App-level overlay. History + visibility live in App (tab-switch safe).
  const onBrowserNavigate = (url: string) => {
    setBrowserUrl?.(url);
    setSidebarTab('browser');
    setSidebarHidden(false);
    onBrowserNavigateProp?.(url);
  };

  const closeLivePreview = () => setLivePreview(false);

  return (
    <div className="ide-container">
      {/* Title Bar — hamburger + logo on the left, brand title centred.
          The redundant yellow/green/red window-control buttons were removed:
          they duplicated the OS window chrome and silently no-op'd without
          window permissions. */}
      <div className="ide-titlebar">
        <div className="ide-titlebar-left">
          <button
            className="ide-menu-btn"
            onClick={() => setSidebarHidden((v) => !v)}
            title={sidebarHidden ? 'Show Sidebar' : 'Hide Sidebar'}
          >
            ☰
          </button>
          <img src="/desktop-icon.png" alt="TTO IDE logo" className="ide-logo" />
        </div>
        <div className="ide-titlebar-center">
          <span className="ide-brand">TTO IDE</span>
          {activeFile && <span className="ide-titlebar-file">{activeFile}</span>}
        </div>
      </div>

      <div className="ide-body">
        {/* Activity Bar */}
        <div className="ide-activity-bar">
          <button
            className={`ide-activity-btn ${sidebarTab === 'explorer' ? 'active' : ''}`}
            onClick={() => {
              setSidebarHidden(false);
              setSidebarTab('explorer');
            }}
            title="Explorer (Cmd+Shift+E)"
            aria-label="Explorer"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 20h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-8L9.6 4.6A1.5 1.5 0 0 0 8.5 4H4a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1z" />
            </svg>
          </button>
          <button
            className={`ide-activity-btn ${sidebarTab === 'tree' ? 'active' : ''}`}
            onClick={() => {
              setSidebarHidden(false);
              setSidebarTab('tree');
            }}
            title="Tree — trunk & branches view"
            aria-label="Tree view"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 22V8" />
              <path d="M12 12c-3.5 0-6-2.5-6-6 3.5 0 6 2.5 6 6z" />
              <path d="M12 10c3.5 0 6-2.5 6-6-3.5 0-6 2.5-6 6z" />
              <path d="M12 16c-2.5 0-4.5-1.5-4.5-4M12 18c2.5 0 4.5-1.5 4.5-4" />
            </svg>
          </button>
          <button
            className={`ide-activity-btn ${sidebarTab === 'search' ? 'active' : ''}`}
            onClick={() => {
              setSidebarHidden(false);
              setSidebarTab('search');
            }}
            title="Search (Cmd+Shift+F)"
            aria-label="Search"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </button>
          <button
            className={`ide-activity-btn ${sidebarTab === 'git' ? 'active' : ''}`}
            onClick={() => {
              setSidebarHidden(false);
              setSidebarTab('git');
            }}
            title="Source Control (Cmd+Shift+G)"
            aria-label="Source Control"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="6" cy="6" r="2.6" />
              <circle cx="6" cy="18" r="2.6" />
              <circle cx="18" cy="9" r="2.6" />
              <path d="M6 8.6v6.8M15.4 9H12a4 4 0 0 0-4 4v2.4" />
            </svg>
          </button>
          <button
            className={`ide-activity-btn ${sidebarTab === 'runner' ? 'active' : ''}`}
            onClick={() => {
              setSidebarHidden(false);
              setSidebarTab('runner');
            }}
            title="Run / Compile (Cmd+Shift+R)"
            aria-label="Run"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M7 5.5v13l10-6.5z" />
            </svg>
          </button>
          <button
            className={`ide-activity-btn ${sidebarTab === 'golive' ? 'active' : ''}`}
            onClick={() => {
              setSidebarHidden(false);
              setSidebarTab('golive');
            }}
            title="Go Live"
            aria-label="Go Live"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3c2.6 2.5 4 5.6 4 9s-1.4 6.5-4 9c-2.6-2.5-4-5.6-4-9s1.4-6.5 4-9z" />
            </svg>
          </button>
          <button
            className={`ide-activity-btn ide-activity-google ${sidebarTab === 'browser' ? 'active' : ''}`}
            onClick={() => {
              setSidebarTab('browser');
              // Open the App-level overlay (survives tab switches).
              onBrowserNavigateProp?.(browserUrl);
            }}
            title="Browser (Ctrl+Shift+B)"
            aria-label="Google browser"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
          </button>
          <button
            className={`ide-activity-btn ${sidebarTab === 'settings' ? 'active' : ''}`}
            onClick={() => {
              setSidebarHidden(false);
              setSettingsOpen((o) => !o);
            }}
            title="Settings"
            aria-label="Settings"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3.2" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.03z" />
            </svg>
          </button>
        </div>

        {/* Sidebar */}
        <div
          className={`ide-sidebar${sidebarHidden ? ' hidden' : ''}`}
          style={{ width: sidebarWidth }}
        >
          <div className="ide-sidebar-header">
            <span className="ide-sidebar-title">
              {sidebarTab === 'explorer' && 'Explorer'}
              {sidebarTab === 'tree' && 'Tree'}
              {sidebarTab === 'search' && 'Search'}
              {sidebarTab === 'git' && 'Source Control'}
              {sidebarTab === 'runner' && 'Run / Compile'}
              {sidebarTab === 'golive' && 'Go Live'}
              {sidebarTab === 'browser' && 'Browser'}
              {sidebarTab === 'settings' && 'Settings'}
            </span>
            {sidebarTab === 'explorer' && projectPath && (
              <button
                className="ide-sidebar-reload"
                title="Reload file tree"
                disabled={treeLoading}
                onClick={() => loadFileTree(projectPath)}
              >
                ↻
              </button>
            )}
            {sidebarTab === 'explorer' && projectPath && expandedDirs.size > 0 && (
              <button
                className="ide-sidebar-reload"
                title="Collapse all folders"
                onClick={() => setExpandedDirs(new Set())}
              >
                ⊟
              </button>
            )}
            {sidebarTab === 'explorer' && projectPath && (
              <button
                className="ide-sidebar-reload"
                title="Expand all folders"
                onClick={() => setExpandedDirs(new Set(collectAllDirPaths(fileTree)))}
              >
                ⊞
              </button>
            )}
            <button className="ide-sidebar-close" onClick={() => setSidebarHidden(true)}>
              ×
            </button>
          </div>

          {/* Workspace selector — shown at top of sidebar when workspaces prop is provided */}
          {workspaces && workspaces.length > 1 && sidebarTab === 'explorer' && (
            <div className="ide-workspace-selector">
              <div
                className="ide-terminal-badge"
                title={hasActiveTerminal ? 'Terminal active in this workspace' : undefined}
              >
                {hasActiveTerminal ? '● Terminal' : '○ No terminal'}
              </div>
              <select
                className="ide-workspace-select"
                value={activeId || ''}
                onChange={handleWorkspaceChange}
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="ide-sidebar-content">
            {sidebarTab === 'explorer' && !treeLoading && (
              !projectPath ? (
                <div className="ide-empty-state">
                  <div>No project folder selected</div>
                  <button
                    className="btn"
                    onClick={pickProjectFolder}
                    disabled={!isTauri()}
                  >
                    {isTauri() ? 'Open Folder…' : 'Folder picker (desktop only)'}
                  </button>
                </div>
              ) : treeError ? (
                <div className="ide-empty-state">
                  <div>Failed to load files</div>
                  <button className="btn" onClick={() => loadFileTree(projectPath)}>
                    Retry
                  </button>
                </div>
              ) : (
                <FileTree
                  nodes={fileTree}
                  onFileClick={handleFileClick}
                  activeFile={activeFile}
                  expandedDirs={expandedDirs}
                  loadingDirs={loadingDirs}
                />
              )
            )}
            {sidebarTab === 'explorer' && treeLoading && (
              <div className="ide-loading">Loading files...</div>
            )}
            {sidebarTab === 'search' && (
              <SearchPanel
                searchPath={projectPath}
                onClose={() => setSidebarTab('explorer')}
                onOpenFile={handleOpenFile}
              />
            )}
            {sidebarTab === 'git' && (
              <GitSourceControl
                onToast={onToast}
                onOpenFile={handleOpenFile}
                workspacePath={projectPath}
              />
            )}{' '}
            {sidebarTab === 'settings' && <SettingsContent onToast={onToast} />}
            {sidebarTab === 'golive' && (
              <GoLivePanel
                projectPath={projectPath}
                activeFile={activeFile}
                onOpenPreview={() => setLivePreview(true)}
                onPreviewReady={handlePreviewReady}
                onBrowserNavigate={onBrowserNavigate}
              />
            )}
            {sidebarTab === 'browser' && (
              <EmbeddedBrowser
                url={browserUrl}
                onUrlChange={setBrowserUrl ?? (() => {})}
                onNavigate={onBrowserNavigate}
                initialHistory={browserHistory}
                initialHistoryIndex={browserHistoryIndex}
              />
            )}
            {sidebarTab === 'runner' && (
              <CodeRunner
                activeFile={activeFile}
                activeFileName={activeFile?.split('/').pop()}
                terminals={terminals}
                onSendCommand={onSendCommand}
                preferredTty={availableTerminals[0]?.tty}
              />
            )}
            {/* Terminal Command — merged panel: free-text command + file send */}
            {sidebarTab === 'explorer' && availableTerminals.length > 0 && (
              <div className={`ide-terminal-section${sidebarTermCollapsed ? ' collapsed' : ''}`}>
                <div className="ide-terminal-section-header">
                  <button
                    className="ide-terminal-collapse-btn"
                    onClick={() => {
                      const next = !sidebarTermCollapsed;
                      setSidebarTermCollapsed(next);
                      try { localStorage.setItem('sidebarTermCollapsed', String(next)); } catch {}
                    }}
                    title={sidebarTermCollapsed ? 'Expand terminal command' : 'Collapse terminal command'}
                    aria-expanded={!sidebarTermCollapsed}
                  >
                    {sidebarTermCollapsed ? '▸' : '▾'}
                  </button>
                  <div className="ide-terminal-section-title">
                    Terminal Command{selectedTermName ? ` · ${selectedTermName}` : ''}
                  </div>
                </div>
                {!sidebarTermCollapsed && (
                  <>
                    <div className="ide-terminal-term-select">
                      <select
                        className="ide-send-select"
                        value={selectedTty}
                        onChange={(e) => setSelectedTty(e.target.value)}
                        title="Select terminal to send to"
                      >
                        {availableTerminals.length === 0 && <option value="">No terminals</option>}
                        {availableTerminals.map((t) => (
                          <option key={t.tty} value={t.tty}>
                            {t.entry ? termName(t.entry) : t.tty}
                            {t.agent && !t.agent.includes('closed') ? ` · ${t.agent}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="ide-terminal-command-row">
                      <input
                        ref={commandInputRef}
                        type="text"
                        className="ide-terminal-input"
                        placeholder="Type a command and press Enter..."
                        value={terminalCommand}
                        onChange={(e) => setTerminalCommand(e.target.value)}
                        onKeyDown={handleCommandKeyDown}
                        disabled={commandSending}
                      />
                      <button
                        className={`ide-voice-btn${listening ? ' listening' : ''}${voiceBusy ? ' busy' : ''}`}
                        onClick={toggleVoice}
                        disabled={voiceBusy}
                        title={
                          voiceBusy
                            ? 'Transcribing via VoiceFlow...'
                            : listening
                              ? 'Stop voice input'
                              : 'Speak a command instead of typing (VoiceFlow)'
                        }
                        aria-label={
                          voiceBusy ? 'Transcribing audio' : listening ? 'Stop voice input' : 'Voice command input'
                        }
                      >
                        {voiceBusy ? (
                          <svg
                            className="ide-mic-spin"
                            width="13"
                            height="13"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                            <line x1="12" y1="19" x2="12" y2="23" />
                            <line x1="8" y1="23" x2="16" y2="23" />
                          </svg>
                        ) : (
                          <svg
                            width="13"
                            height="13"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                            <line x1="12" y1="19" x2="12" y2="23" />
                            <line x1="8" y1="23" x2="16" y2="23" />
                          </svg>
                        )}
                        {listening && <span className="ide-voice-rec" aria-hidden="true" />}
                      </button>
                      <button
                        className="ide-send-btn ide-terminal-send-btn"
                        disabled={!selectedTty || !terminalCommand.trim() || commandSending}
                        onClick={handleSendCommand}
                        title="Send command to terminal"
                      >
                        {commandSending ? '⏳' : '➤'}
                      </button>
                    </div>
                    {!!onSendToTerminal && availableFiles.length > 0 && (
                      <div className="ide-terminal-file-row">
                        <select
                          className="ide-send-select"
                          value={selectedFilePath}
                          onChange={(e) => setSelectedFilePath(e.target.value)}
                          title="Pick a file to send its path to the terminal"
                        >
                          <option value="">Send a file...</option>
                          {availableFiles.map((f) => (
                            <option key={f.path} value={f.path}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                        <button
                          className="ide-send-btn ide-terminal-send-btn"
                          disabled={!selectedTty || !selectedFilePath || sending}
                          onClick={handleSendToTerminal}
                          title="Send file path to terminal"
                        >
                          {sending ? '⏳' : '⤵'}
                        </button>
                      </div>
                    )}
                    <div className="ide-terminal-hint">
                      Enter sends the command · pick a file to send its path
                    </div>
                  </>
                )}
              </div>
            )}
        </div>
        </div>

        {/* Resize Handle */}
        <div
          className={`ide-resize-h${sidebarHidden ? ' hidden' : ''}`}
          onMouseDown={handleResizeH}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
        >
          <div className="ide-handle-lines">
            <span />
            <span />
            <span />
          </div>
        </div>

        {/* Editor Area */}
        <div className="ide-editor-area">
          {/* Tabs */}
          <div className="ide-editor-tabs">
            {openFiles.map((f) => (
              <button
                key={f.path}
                className={`ide-tab ${f.path === activeFile ? 'active' : ''}${f.dirty ? ' dirty' : ''}`}
                onClick={() => setActiveFile(f.path)}
              >
                <span className="ide-tab-icon">{fileIcon(f.name)}</span>
                <span className="ide-tab-name">{f.name}</span>
                {f.dirty && <span className="dirty-dot-mini">●</span>}
                <span
                  className="ide-tab-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeFile(f.path);
                  }}
                >
                  ×
                </span>
              </button>
            ))}
          </div>

          {/* Editor center drop zone — wraps empty state, breadcrumbs and
              editor content so a file dropped anywhere in the editor area
              (OS drag, sidebar tree drag, or URI list) opens it. */}
          <div
            className={`ide-editor-center ide-editor-drop${editorDragOver ? ' over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
            }}
            onDragEnter={(e) => {
              e.preventDefault();
              setEditorDragOver(true);
            }}
            onDragLeave={(e) => {
              // Only clear when the pointer actually leaves THIS container —
              // not when it moves onto a child.
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setEditorDragOver(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setEditorDragOver(false);
              const paths = extractDropPaths(e.dataTransfer);
              if (!paths.length) return;
              const p = paths[0];
              handleOpenFile(p, p.split('/').pop() || p);
            }}
          >
            {/* Empty state — shown below the tab strip when no file is open */}
            {!activeFile && (
              <div className="ide-welcome">
                <img src="/desktop-icon.png" alt="tto" className="ide-welcome-logo" />
                <h1>Welcome to tto IDE</h1>
                <p className="ide-welcome-sub">
                  Terminal Task Orchestrator — Code, Command, Conquer
                </p>
                <p>Select a file from Explorer to start editing</p>
                <div className="ide-shortcuts">
                  <span className="ide-shortcut">
                    <kbd>⌘P</kbd> Command Palette
                  </span>
                  <span className="ide-shortcut">
                    <kbd>⌘⇧F</kbd> Search Files
                  </span>
                  <span className="ide-shortcut">
                    <kbd>⌘⇧G</kbd> Source Control
                  </span>
                </div>
              </div>
            )}

            {/* Breadcrumbs */}
            {activeFile && (
              <div className="ide-breadcrumbs">
                {(() => {
                  const segments = activeFile.split('/').filter(Boolean);
                  return segments.map((seg, idx) => {
                    const segPath = segments.slice(0, idx + 1).join('/');
                    return (
                      <span key={segPath} className="ide-breadcrumb">
                        {idx > 0 && <span className="breadcrumb-sep">/</span>}
                        <span className="breadcrumb-part">{seg}</span>
                      </span>
                    );
                  });
                })()}
              </div>
            )}

            {/* Editor */}
            <div className="ide-editor-content">
              {activeFile &&
                (() => {
                  const file = openFiles.find((f) => f.path === activeFile);
                  return file ? (
                    <CodeEditor
                      key={`${activeFile}:${gotoNonce}`}
                      path={activeFile}
                      name={file.name}
                      onClose={() => {
                        if (activeFile) closeFile(activeFile);
                      }}
                      onToast={onToast}
                      gotoLine={(window as any).__tto_pending_goto_line || undefined}
                      onChange={(dirty) => {
                        setOpenFiles((prev) =>
                          prev.map((f) => (f.path === activeFile ? { ...f, dirty } : f)),
                        );
                      }}
                      onCursor={(line, col) => setCursorPos({ line, col })}
                    />
                  ) : null;
                })()}
            </div>
          </div>          {/* /ide-editor-center drop zone */}

          {/* TREE view — takes over the WHOLE main area (right of the activity
              bar) instead of squeezing into the narrow sidebar. */}
          {sidebarTab === 'tree' && (
            <div className="ide-tree-full">
              <TreeTab
                workspaces={workspaces}
                activeId={activeId}
                onSelectWorkspace={onSelectWorkspace ?? (() => {})}
                projectPath={projectPath}
                terminals={terminals ?? {}}
                onSendCommand={onSendCommand ?? (() => {})}
                onToast={onToast ?? (() => {})}
              />
            </div>
          )}

          {/* Large Go Live preview — overlays the editor center so the user
              can SEE the live site big while editing. Closes back to the
              editor code. */}
          {livePreview && livePreviewFrameUrl && (
            <div className="ide-live-preview">
              <div className="ide-live-preview-header">
                <span className="ide-live-preview-title">🌐 Live Preview</span>
                <span
                  className="ide-live-preview-url"
                  title="Open in embedded browser"
                  onClick={() => onBrowserNavigate(livePreviewFrameUrl)}
                >
                  {livePreviewFrameUrl}
                </span>
                <div style={{ flex: 1 }} />
                <button
                  className="ide-live-preview-btn"
                  title="Refresh preview"
                  onClick={() => setLivePreviewRefreshKey((k) => k + 1)}
                >
                  ⟳
                </button>
                <button className="ide-live-close" title="Close preview" onClick={closeLivePreview}>
                  ✕
                </button>
              </div>
              <iframe
                key={livePreviewRefreshKey}
                className="ide-live-preview-frame"
                src={livePreviewFrameUrl}
                title="Go Live Large Preview"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
              />
            </div>
          )}
        </div>
      </div>

      {/* Vertical Resize Handle for Terminal Panel */}
      {!termCollapsed && (
        <div
          className="ide-resize-v"
          onMouseDown={handleResizeV}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize terminal panel"
        >
          <div className="ide-handle-lines">
            <span />
            <span />
            <span />
          </div>
        </div>
      )}

      {/* In-IDE Terminal Panel */}
      <div
        className={`ide-term-panel${termCollapsed ? ' collapsed' : ''}`}
        style={{ height: termCollapsed ? 28 : termPanelHeight }}
      >
        <div className="ide-term-header">
          <button
            className="ide-term-collapse"
            onClick={() => setTermCollapsed((v) => !v)}
            title={termCollapsed ? 'Expand terminal' : 'Collapse terminal'}
          >
            {termCollapsed ? '▸' : '▾'}
          </button>
          <span className="ide-term-title">Terminal</span>
          <div className="ide-term-quick-btns">
            {quickCommands.map((qc) => (
              <button
                key={qc.label}
                className="ide-term-quick-btn"
                onClick={() => runQuickCommand(qc.cmd)}
                title={`Run ${qc.cmd} in terminal${terminalSessionId ? ` (${terminalSessionId})` : ''}`}
              >
                {qc.label}
              </button>
            ))}
          </div>
          <div style={{ flex: 1 }} />
          {/* More ▾ Dropdown */}
          <div className="ide-term-dropdown" style={{ position: 'relative' }} ref={dropdownWrapRef}>
            <button
              ref={dropdownAnchorRef}
              className="ide-term-quick-btn"
              onClick={() => setShowCommandDropdown((v) => !v)}
              title="More Django commands"
              onKeyDown={handleDropdownKeyDown}
            >
              More ▾
            </button>
            {showCommandDropdown && (
              <div className="ide-command-dropdown" onKeyDown={handleDropdownKeyDown} role="menu">
                {djangoCommandGroups.map((group) => (
                  <div key={group.group} className="ide-command-dropdown-group">
                    <div className="ide-command-dropdown-group-label">
                      <span aria-hidden="true">{group.icon}</span> {group.group}
                    </div>
                    {group.commands.map((cmd) => (
                      <button
                        key={cmd.cmd}
                        className="ide-command-dropdown-item"
                        role="menuitem"
                        onClick={() => runDropdownCommand(cmd)}
                        title={cmd.desc}
                      >
                        <span className="ide-command-dropdown-icon" aria-hidden="true">
                          {cmd.icon}
                        </span>
                        <span className="ide-command-dropdown-cmd">{cmd.label}</span>
                        <span className="ide-command-dropdown-desc">{cmd.desc}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
          {terminalSessionId && (
            <span className="ide-term-tty" title={terminalSessionId}>
              {terminalSessionId}
            </span>
          )}
          <button
            className="ide-term-clear"
            onClick={() => {
              if (terminalSessionId) {
                try {
                  TerminalManager.get(terminalSessionId)?.term?.clear();
                } catch {
                  /* noop */
                }
              }
            }}
            title="Clear terminal output"
          >
            Clear
          </button>
        </div>
        {!termCollapsed && (
          <div className="ide-term-anchor">
            {terminalSessionId ? (
              <TerminalAnchor sessionId={terminalSessionId} />
            ) : (
              <div className="ide-term-empty">
                Click a command above to auto-open a terminal in this workspace
              </div>
            )}
          </div>
        )}
      </div>

      {/* Status Bar */}
      <div className="ide-statusbar">
        <div className="ide-status-left">
          <span className="ide-status-item">✓ Ready</span>
          {activeFile && (
            <span className="ide-status-item">
              {openFiles.find((f) => f.path === activeFile)?.dirty && (
                <span className="ide-status-dirty-dot">●</span>
              )}
              {activeFile.split('/').pop()}
            </span>
          )}
        </div>
        <div className="ide-status-right">
          <span className="ide-status-item ide-cursor-pos">
            {cursorPos ? `Ln ${cursorPos.line}, Col ${cursorPos.col}` : 'Ln 1, Col 1'}
          </span>
          <span className="ide-status-item">UTF-8</span>
          <span className="ide-status-item">LF</span>
          {openFiles.some((f) => f.dirty) && (
            <span className="ide-status-item ide-dirty">● Dirty</span>
          )}
        </div>
      </div>

      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

/* ── Virtual-scroll file tree ──
   Flattens the recursive tree into a single list of {depth, node} pairs
   and only renders rows that are visible in the viewport. For 1000+ file
   projects this keeps DOM node count at ~40 instead of 1000+. */

interface FlatRow {
  depth: number;
  node: TreeNode;
  childCount: number; // total descendants (for badge)
}

/** Recursively flatten expanded dirs into a depth-first list. */
function flattenTree(
  nodes: TreeNode[],
  expandedDirs: Set<string>,
  depth = 0,
): FlatRow[] {
  const out: FlatRow[] = [];
  for (const node of nodes) {
    const childCount = countDescendants(node);
    out.push({ depth, node, childCount });
    if (node.isDir && expandedDirs.has(node.path) && node.children?.length) {
      out.push(...flattenTree(node.children, expandedDirs, depth + 1));
    }
  }
  return out;
}

/** Total descendant count (dirs + files). */
function countDescendants(node: TreeNode): number {
  if (!node.children?.length) return 0;
  let c = node.children.length;
  for (const ch of node.children) c += countDescendants(ch);
  return c;
}

/** Collect every dir path in the tree (for collapse-all). */
function collectAllDirPaths(nodes: TreeNode[]): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    if (n.isDir) {
      out.push(n.path);
      if (n.children?.length) out.push(...collectAllDirPaths(n.children));
    }
  }
  return out;
}

const ROW_HEIGHT = 28; // px — must match .ide-tree-row height
const OVERSCAN = 8; // extra rows above/below viewport

/** Prune tree to nodes matching the query (case-insensitive, substring).
 *  A dir whose NAME matches keeps its whole subtree; otherwise only
 *  branches containing matches survive. */
function filterNodes(nodes: TreeNode[], q: string): TreeNode[] {
  const lower = q.toLowerCase();
  const out: TreeNode[] = [];
  for (const n of nodes) {
    const nameMatch = n.name.toLowerCase().includes(lower);
    let childMatches: TreeNode[] | undefined;
    if (n.isDir && n.children?.length) {
      childMatches = filterNodes(n.children, q);
    }
    if (nameMatch) out.push(n); // matched folder → whole subtree visible
    else if (childMatches && childMatches.length > 0) {
      out.push({ ...n, children: childMatches });
    }
  }
  return out;
}

function FileTree({
  nodes,
  onFileClick,
  activeFile,
  expandedDirs,
  loadingDirs,
}: {
  nodes: TreeNode[];
  onFileClick: (node: TreeNode) => void;
  activeFile: string | null;
  expandedDirs: Set<string>;
  loadingDirs: Set<string>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(0);
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const q = query.trim();
    if (!q) return flattenTree(nodes, expandedDirs);
    const filtered = filterNodes(nodes, q);
    const allDirs = new Set(collectAllDirPaths(filtered));
    return flattenTree(filtered, allDirs); // show every match, fully expanded
  }, [nodes, expandedDirs, query]);

  const totalH = rows.length * ROW_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIdx = Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_HEIGHT) + OVERSCAN);
  const visible = rows.slice(startIdx, endIdx);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setViewH(entry.contentRect.height));
    ro.observe(el);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const onScroll = useCallback(() => {
    setScrollTop(containerRef.current?.scrollTop ?? 0);
  }, []);

  return (
    <div className="ide-file-tree-wrap">
      <div className="ide-tree-filter">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M21 21l-4.3-4.3" strokeLinecap="round" />
        </svg>
        <input
          className="ide-tree-filter-input"
          placeholder="Filter files…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
        />
        {query ? (
          <button className="ide-tree-filter-clear" title="Clear filter" onClick={() => setQuery('')}>
            ✕
          </button>
        ) : null}
        {query.trim() && (
          <span className="ide-tree-filter-count">
            {rows.length === 1 ? '1 match' : `${rows.length} matches`}
          </span>
        )}
      </div>
      <div className="ide-file-tree-virtual" ref={containerRef} onScroll={onScroll}>
        <div className="ide-file-tree-spacer" style={{ height: totalH }}>
          {visible.map((row, i) => (
            <TreeRow
              key={row.node.path}
              row={row}
              onFileClick={onFileClick}
              activeFile={activeFile}
              expandedDirs={expandedDirs}
              loadingDirs={loadingDirs}
              style={{ top: (startIdx + i) * ROW_HEIGHT }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function TreeRow({
  row,
  onFileClick,
  activeFile,
  expandedDirs,
  loadingDirs,
  style,
}: {
  row: FlatRow;
  onFileClick: (node: TreeNode) => void;
  activeFile: string | null;
  expandedDirs: Set<string>;
  loadingDirs: Set<string>;
  style: React.CSSProperties;
}) {
  const { depth, node, childCount } = row;
  const isExpanded = expandedDirs.has(node.path);
  const isLoading = loadingDirs.has(node.path);
  const isFile = !node.isDir;

  // Indent guide lines — one subtle vertical rule per ancestor level.
  const indentBg = useMemo(() => {
    if (depth === 0) return undefined;
    const stops: string[] = [];
    for (let l = 1; l <= depth; l++) {
      const x = l * 14 + 4;
      stops.push(
        `linear-gradient(to right, transparent 0, transparent ${x}px, rgba(255,255,255,0.055) ${x}px, transparent ${x + 1}px)`,
      );
    }
    return { backgroundImage: stops.join(', ') };
  }, [depth]);

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.dataTransfer.setData('text/plain', node.path);
    e.dataTransfer.setData('application/x-tto-file', node.path);
    e.dataTransfer.effectAllowed = 'copy';
    e.currentTarget.classList.add('dragging');
  };
  const handleDragEnd = (e: React.DragEvent<HTMLDivElement>) => {
    e.currentTarget.classList.remove('dragging');
  };

  return (
    <div
      className={`ide-tree-row ${node.path === activeFile ? 'active' : ''}`}
      style={{
        ...style,
        ...indentBg,
        paddingLeft: depth * 14 + 8,
        position: 'absolute',
        width: '100%',
        height: ROW_HEIGHT,
        boxSizing: 'border-box',
      }}
      onClick={() => onFileClick(node)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onFileClick(node);
        }
      }}
      draggable={isFile}
      onDragStart={isFile ? handleDragStart : undefined}
      onDragEnd={isFile ? handleDragEnd : undefined}
    >
      {node.isDir ? (
        <>
          <span
            className={`ide-tree-toggle${isExpanded ? ' open' : ''}`}
            title={isExpanded ? 'Collapse' : 'Expand'}
          >
            {isLoading ? '⟳' : '▸'}
          </span>
          <span className="ide-tree-icon">
            <FolderIcon open={isExpanded} />
          </span>
        </>
      ) : (
        <span className="ide-tree-icon">
          <FileIcon name={node.name} />
        </span>
      )}
      <span className="ide-tree-name">{node.name}</span>
      {node.isDir && childCount > 0 && (
        <span className="ide-tree-badge">{childCount}</span>
      )}
      {isLoading && <span className="ide-tree-loading">⏳</span>}
    </div>
  );
}

function SettingsContent({ onToast }: { onToast?: (msg: string, error?: boolean) => void }) {
  const [fontSize, setFontSize] = useState(() => {
    try {
      return parseInt(localStorage.getItem('editorFontSize') || '14');
    } catch {
      return 14;
    }
  });
  const [tabSize, setTabSize] = useState(() => {
    try {
      return parseInt(localStorage.getItem('editorTabSize') || '2');
    } catch {
      return 2;
    }
  });
  const [wordWrap, setWordWrap] = useState(() => {
    try {
      return localStorage.getItem('editorWordWrap') !== 'false';
    } catch {
      return true;
    }
  });
  const [minimapEnabled, setMinimapEnabled] = useState(() => {
    try {
      return localStorage.getItem('minimapEnabled') !== 'false';
    } catch {
      return true;
    }
  });

  const handleSave = () => {
    try {
      localStorage.setItem('editorFontSize', String(fontSize));
      localStorage.setItem('editorTabSize', String(tabSize));
      localStorage.setItem('editorWordWrap', wordWrap ? 'true' : 'false');
      localStorage.setItem('minimapEnabled', minimapEnabled ? 'true' : 'false');
      onToast?.('Settings saved');
    } catch {}
  };

  return (
    <div className="ide-settings">
      <div className="settings-section">
        <h3>Editor</h3>
        <div className="setting-row">
          <label>Font Size</label>
          <input
            type="number"
            min={10}
            max={24}
            value={fontSize}
            onChange={(e) => setFontSize(parseInt(e.target.value) || 14)}
            className="setting-input"
          />
        </div>
        <div className="setting-row">
          <label>Tab Size</label>
          <select
            value={tabSize}
            onChange={(e) => setTabSize(parseInt(e.target.value))}
            className="setting-select"
          >
            <option value={2}>2 spaces</option>
            <option value={4}>4 spaces</option>
            <option value={8}>8 spaces (tabs)</option>
          </select>
        </div>
        <div className="setting-row">
          <label>Word Wrap</label>
          <input
            type="checkbox"
            checked={wordWrap}
            onChange={(e) => setWordWrap(e.target.checked)}
            className="setting-checkbox"
          />
        </div>
        <div className="setting-row">
          <label>Minimap</label>
          <input
            type="checkbox"
            checked={minimapEnabled}
            onChange={(e) => setMinimapEnabled(e.target.checked)}
            className="setting-checkbox"
          />
        </div>
        <button className="btn-primary" onClick={handleSave}>
          Save Settings
        </button>
      </div>
    </div>
  );
}
