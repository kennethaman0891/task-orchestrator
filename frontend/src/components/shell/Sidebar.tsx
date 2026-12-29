'use client';

import { useState, useEffect, useRef, useCallback, useMemo, type ChangeEvent } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { buttonBase, buttonSize, buttonVariant, inputBase, scrollbarStyle } from '@/lib/theme';
import type { Workspace } from '@/lib/workspace';
import { templateLabel, type TemplateKey, type View } from '@/lib/workspace';
import { baseName } from '@/lib/format';
import {
  FolderOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Monitor,
  LayoutGrid,
  Activity,
  Plus,
  Terminal,
  Pencil,
  X,
  Settings,
  Folder,
  Code2,
  AppWindow,
  Building2,
  ImagePlus,
  Trash2,
  Users,
  MoreHorizontal,
  ExternalLink,
  Search,
  Bot,
  RefreshCw,
  Columns2,
  FilePlus,
  FolderPlus,
  Check,
  GitBranch,
} from 'lucide-react';
import {
  listFiles,
  createFile,
  createDir,
  renameFile,
  deleteFile,
  deleteDir,
  searchProjectFiles,
  type FileEntry,
  type FileSearchResult,
} from '@/lib/api';
import { isTauri as checkTauri, tauri } from '@/lib/tauri';
import { FolderIcon, FileIcon } from '@/lib/treeIcons';
import { usePointerFileDrag } from '@/hooks/usePointerFileDrag';
import { useWindowFullscreen } from '@/hooks/useWindowFullscreen';
import { extractDropPaths } from '@/terminal/dropPaths';
import type { UnifiedTerminal } from '@/types';
import { isClosed } from '@/lib/format';
import { CliLogo } from '@/lib/cliLogos';
import { deriveTaskStatus, statusLabel, minTerminal, getTerminalWorkDuration, type TermStatus } from '@/lib/status';
import { TerminalManager } from '@/terminal/TerminalManager';
import { detectCLI } from '@/jarvis/adapters';

interface Props {
  workspaces: Workspace[];
  activeId: string;
  activeWorkspace?: Workspace;
  onSelectWorkspace: (id: string) => void;
  onRenameWorkspace: (id: string, name: string) => void;
  onSetProjectPath: (id: string, path: string) => void;
  onOpenProjectFolder?: () => void;
  /** Upload (data URL) or clear a workspace icon; mirrored onto its city building. */
  onSetWorkspaceLogo?: (id: string, logo: string | null) => void;
  onCloseWorkspace: (id: string) => void;
  onNewWorkspace: () => void;
  onAddTerminal: () => void;
  onOpenFile: (path: string, name: string) => void;
  view: View;
  onView: (v: View) => void;
  connected: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onDropToTerminal?: (sessionId: string, paths: string[]) => void;
  onToast?: (msg: string, error?: boolean) => void;
  focusedTerminal?: string | null;
  terminals?: Record<string, UnifiedTerminal>;
  openFiles?: { path: string; name: string; dirty?: boolean }[];
  activeFile?: string | null;
  onSelectTerminal?: (id: string | null) => void;
  onCloseFile?: (path: string) => void;
  onSaveFile?: (path: string, content: string) => Promise<void>;
  onMarkDirty?: (path: string, dirty: boolean) => void;
  viewMode?: 'focus' | 'split' | 'grid';
  onSetViewMode?: (mode: 'focus' | 'split' | 'grid') => void;
  onRenameTerminal?: (tty: string, currentLabel: string) => void;
  onCloseTerminal?: (tty: string) => void;
  editingTerminalId?: string | null;
  terminalNameDraft?: string;
  setTerminalNameDraft?: (s: string) => void;
  commitRenameTerminal?: (tty: string) => void;
  onCancelRenameTerminal?: () => void;
  /** Per-workspace collab activity: workspaceId -> array of online usernames */
  collabActivity?: Record<string, string[]>;
}

// Active views with implementations available in top navigation.
const VIEW_TABS: { key: View; label: string; icon: React.ReactNode }[] = [
  { key: 'workspace', label: 'Workspace', icon: <Monitor size={13} /> },
  { key: 'agent', label: 'Qwen Prime', icon: <Bot size={13} /> },
  { key: 'grid', label: 'Grid', icon: <LayoutGrid size={13} /> },
  { key: 'ide', label: 'IDE', icon: <Code2 size={13} /> },
  { key: 'city', label: 'City', icon: <Building2 size={13} /> },
  { key: 'colab', label: 'Colab', icon: <Users size={13} /> },
  { key: 'dashboard', label: 'Dashboard', icon: <Activity size={13} /> },
  { key: 'desks', label: 'Desks', icon: <GitBranch size={13} /> },
];

type SidebarTab = 'workspaces' | 'terminals' | 'files';
const SIDEBAR_TABS: SidebarTab[] = ['workspaces', 'terminals', 'files'];

/* Curated jewel-tone avatar palettes for distinct, professional workspace identities */
const WORKSPACE_PALETTES = [
  { bg: 'rgba(99, 102, 241, 0.14)', text: '#818cf8', border: 'rgba(99, 102, 241, 0.3)' }, // Indigo
  { bg: 'rgba(16, 185, 129, 0.14)', text: '#34d399', border: 'rgba(16, 185, 129, 0.3)' }, // Emerald
  { bg: 'rgba(56, 189, 248, 0.14)', text: '#38bdf8', border: 'rgba(56, 189, 248, 0.3)' }, // Sky
  { bg: 'rgba(245, 158, 11, 0.14)', text: '#fbbf24', border: 'rgba(245, 158, 11, 0.3)' }, // Amber
  { bg: 'rgba(168, 85, 247, 0.14)', text: '#c084fc', border: 'rgba(168, 85, 247, 0.3)' }, // Purple
  { bg: 'rgba(244, 63, 94, 0.14)', text: '#fb7185', border: 'rgba(244, 63, 94, 0.3)' },   // Rose
  { bg: 'rgba(20, 184, 166, 0.14)', text: '#2dd4bf', border: 'rgba(20, 184, 166, 0.3)' }, // Teal
  { bg: 'rgba(249, 115, 22, 0.14)', text: '#fb923c', border: 'rgba(249, 115, 22, 0.3)' }, // Orange
];

function getWorkspacePalette(id: string, name: string) {
  let hash = 0;
  const str = (id || '') + (name || '');
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  const idx = Math.abs(hash) % WORKSPACE_PALETTES.length;
  return WORKSPACE_PALETTES[idx];
}

/** Max size for storing an image RAW (no decode): keeps localStorage light. */
const RAW_LOGO_MAX_BYTES = 300 * 1024;

function readAsDataURL(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error || new Error('read failed'));
    r.readAsDataURL(file);
  });
}

function logoFileName(file: File): string {
  return file.name || file.type.replace('image/', 'image-') || 'image';
}

/**
 * Turn an image file into a data URL for the workspace icon.
 * Format-agnostic:
 *   • Small files (≤ 300 KB) are stored RAW — no decode, so any format the
 *     system can display works (HEIC, WebP, AVIF, …). If it can't display,
 *     the avatar/sign fall back to initials.
 *   • Large files must be downscaled to `size`×`size` PNG (localStorage
 *     quota). We try `createImageBitmap` first (broadest decode coverage in
 *     WebKit), then fall back to `<img>` decoding. If both fail we throw
 *     with the file name + MIME so the user gets an actionable message.
 */
async function fileToLogoDataUrl(file: File, size = 256): Promise<string> {
  if (file.size <= RAW_LOGO_MAX_BYTES) {
    return readAsDataURL(file);
  }

  // Large: downscale. Path A — createImageBitmap (best format coverage).
  try {
    const bmp = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    const scale = size / Math.max(bmp.width, bmp.height);
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    ctx.drawImage(bmp, (size - w) / 2, (size - h) / 2, w, h);
    bmp.close?.();
    return canvas.toDataURL('image/png');
  } catch {
    /* fall through to <img> decode */
  }

  // Path B — classic <img> decode (with an actionable failure message).
  let img: HTMLImageElement;
  const url = URL.createObjectURL(file);
  try {
    img = await new Promise<HTMLImageElement>((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('decode failed'));
      im.src = url;
    });
  } catch {
    URL.revokeObjectURL(url);
    const fmt = file.type || logoFileName(file);
    throw new Error(
      `This large image (${logoFileName(file)}, ${fmt || 'unknown type'}) can't be read on this system. ` +
      `Convert it to JPG or PNG (macOS Preview → File → Export as JPEG) and try again.`,
    );
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    const scale = size / Math.max(img.width, img.height);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function getWorkspaceInitials(name: string): string {
  if (!name) return 'WS';
  // Strip out brackets, special punctuation, keep letters and digits
  const clean = name.replace(/[[\](){}<>@#$%^&*+=~`|\\:;"',.?/!]/g, ' ').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'W';
  if (parts.length === 1) {
    const word = parts[0];
    return word.slice(0, 2).toUpperCase();
  }
  // If first token is short code like "M3", prioritize it
  if (parts[0].length <= 2 && /\d/.test(parts[0])) {
    return parts[0].toUpperCase();
  }
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

/* VS Code-style authentic per-file-type icon from treeIcons */
function FileRowIcon({ name }: { name: string }) {
  return (
    <span style={{ width: '16px', height: '14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      <FileIcon name={name} size={14} />
    </span>
  );
}

export function Sidebar({
  workspaces,
  activeId,
  activeWorkspace,
  onSelectWorkspace,
  onRenameWorkspace,
  onSetProjectPath,
  onOpenProjectFolder,
  onSetWorkspaceLogo,
  onCloseWorkspace,
  onNewWorkspace,
  onAddTerminal,
  onOpenFile,
  view,
  onView,
  connected,
  sidebarOpen,
  onToggleSidebar,
  onDropToTerminal,
  onToast,
  focusedTerminal,
  terminals,
  openFiles,
  activeFile,
  onSelectTerminal,
  onCloseFile,
  viewMode,
  onSetViewMode,
  onRenameTerminal,
  onCloseTerminal,
  editingTerminalId,
  terminalNameDraft,
  setTerminalNameDraft,
  commitRenameTerminal,
  onCancelRenameTerminal,
  collabActivity,
}: Props) {
  const { theme: t } = useTheme();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [hoveredWsId, setHoveredWsId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [wsSearchQuery, setWsSearchQuery] = useState('');
  const [activeSidebarTab, setActiveSidebarTab] = useState<SidebarTab>(() => {
    const initialWs = activeWorkspace || workspaces[0];
    const hasTerminals = Boolean(
      terminals &&
      Object.keys(terminals).length > 0 &&
      initialWs?.panes?.some((p) => Boolean(p.tty))
    );
    return hasTerminals ? 'terminals' : 'workspaces';
  });
  const tabRefs = useRef<Record<SidebarTab, HTMLButtonElement | null>>({
    workspaces: null,
    terminals: null,
    files: null,
  });
  const [tick, setTick] = useState(0);
  const [menuOpenWsId, setMenuOpenWsId] = useState<string | null>(null);
  const { isFullscreen } = useWindowFullscreen();

  useEffect(() => {
    if (!menuOpenWsId) return;
    const handleClickOutside = () => setMenuOpenWsId(null);
    window.addEventListener('click', handleClickOutside);
    return () => window.removeEventListener('click', handleClickOutside);
  }, [menuOpenWsId]);

  useEffect(() => {
    const id = window.setInterval(() => setTick((v) => v + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  // ── Workspace icon (favicon) upload ──
  const [iconUploadId, setIconUploadId] = useState<string | null>(null);
  const iconFileRef = useRef<HTMLInputElement>(null);
  // Workspaces whose stored logo the webview can't render (visual fallback
  // to initials only — the data itself stays intact).
  const [brokenLogos, setBrokenLogos] = useState<Set<string>>(new Set());

  const pickWorkspaceIcon = async (wsId: string) => {
    if (!onSetWorkspaceLogo) return;
    if (checkTauri()) {
      const ws = workspaces.find((w) => w.id === wsId);
      const initialDir = ws?.projectPath || undefined;
      try {
        const picked = await tauri.pickImageFile(initialDir);
        if (!picked) return;
        const binary = atob(picked.data_base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const file = new File([bytes], picked.name, { type: picked.mime });
        const dataUrl = await fileToLogoDataUrl(file, 256);
        onSetWorkspaceLogo(wsId, dataUrl);
        setBrokenLogos((prev) => {
          const next = new Set(prev);
          next.delete(wsId);
          return next;
        });
      } catch (err) {
        onToast?.(
          err instanceof Error && err.message.includes('can\'t be read')
            ? err.message
            : 'Could not read selected image — try a JPG, PNG, or WEBP file',
          true,
        );
      }
      return;
    }
    // Browser fallback: sync state first (iconUploadId is read on onChange),
    // then open the picker inside the same user-gesture tick.
    setIconUploadId(wsId);
    iconFileRef.current?.click();
  };

  const onIconFileChosen = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file later
    if (!file || !iconUploadId || !onSetWorkspaceLogo) return;
    try {
      const dataUrl = await fileToLogoDataUrl(file, 256);
      onSetWorkspaceLogo(iconUploadId, dataUrl);
      setBrokenLogos((prev) => {
        const next = new Set(prev);
        next.delete(iconUploadId);
        return next;
      });
    } catch (err) {
      onToast?.(
        err instanceof Error && err.message.includes('can\'t be read')
          ? err.message
          : `Could not read ${file.name} — try a JPG, PNG, or WEBP file`,
        true,
      );
    } finally {
      setIconUploadId(null);
    }
  };

  const [hoveredTty, setHoveredTty] = useState<string | null>(null);
  const [hoveredFilePath, setHoveredFilePath] = useState<string | null>(null);
  const [fileTree, setFileTree] = useState<FileEntry[]>([]);
  const [fileTreePath, setFileTreePath] = useState('');
  const [dragOverTree, setDragOverTree] = useState(false);

  // File & folder CRUD state
  const [creatingItem, setCreatingItem] = useState<{ kind: 'file' | 'folder'; parentDir: string } | null>(null);
  const [createNameDraft, setCreateNameDraft] = useState('');
  const [renamingFilePath, setRenamingFilePath] = useState<string | null>(null);
  const [fileRenameDraft, setFileRenameDraft] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [crudBusy, setCrudBusy] = useState(false);

  // File search state
  const [fileSearchQuery, setFileSearchQuery] = useState('');
  const [isSearchingFiles, setIsSearchingFiles] = useState(false);
  const [searchResults, setSearchResults] = useState<FileSearchResult[]>([]);

  // Hook for reliable drag-and-drop from the sidebar (WKWebView-safe + standard)
  const { beginDrag, consumeDrag } = usePointerFileDrag({
    onDropTerminal: (paths, sid) => {
      const targetSession =
        sid ||
        focusedTerminal ||
        activeWorkspace?.panes?.find((p) => p.tty)?.tty ||
        workspaces.flatMap((w) => w.panes).find((p) => p.tty)?.tty;

      if (targetSession && onDropToTerminal) {
        onDropToTerminal(targetSession, paths);
      } else if (onToast) {
        onToast('No active terminal to drop file into', true);
      }
    },
    onDropEditor: (path, name) => {
      onOpenFile(path, name);
      if (onToast) onToast(`Opened ${name}`);
    },
    onDropFolder: async (sourcePath, destFolder) => {
      const name = sourcePath.split('/').filter(Boolean).pop();
      if (!name) return;
      const targetPath = `${destFolder}/${name}`;
      try {
        await renameFile(sourcePath, targetPath);
        if (onToast) onToast(`Moved ${name} → ${destFolder.split('/').pop()}`);
        if (fileTreePath) navigateTo(fileTreePath);
      } catch (err: any) {
        if (onToast) onToast(`Move failed: ${err?.message || err}`, true);
      }
    },
  });

  // Load file tree when project path changes
  useEffect(() => {
    if (!activeWorkspace?.projectPath) {
      setFileTree([]);
      setFileTreePath('');
      return;
    }
    const root = activeWorkspace.projectPath;
    rootPathRef.current = root;
    listFiles(root)
      .then((r) => {
        setFileTree(r.files || []);
        setFileTreePath(root);
      })
      .catch(() => {});
  }, [activeWorkspace?.projectPath]);

  // Reset search & CRUD state when active workspace or its project path changes
  useEffect(() => {
    setFileSearchQuery('');
    setSearchResults([]);
    setIsSearchingFiles(false);
    setCreatingItem(null);
    setCreateNameDraft('');
    setRenamingFilePath(null);
    setFileRenameDraft('');
    setConfirmDeletePath(null);
  }, [activeWorkspace?.id, activeWorkspace?.projectPath]);

  // Handle file search with instant local filter + debounced recursive search
  useEffect(() => {
    const q = fileSearchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setIsSearchingFiles(false);
      return;
    }

    const lower = q.toLowerCase();
    // Immediate local matches from current fileTree for 0ms visual response
    const localMatches: FileSearchResult[] = fileTree
      .filter((f) => f.name.toLowerCase().includes(lower))
      .map((f) => ({
        name: f.name,
        path: fileTreePath ? `${fileTreePath}/${f.name}` : f.name,
        rel_path: f.name,
        is_dir: f.is_dir,
      }));
    setSearchResults(localMatches);

    const root = activeWorkspace?.projectPath || fileTreePath;
    if (!root) return;

    let active = true;
    setIsSearchingFiles(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchProjectFiles(root, q, 100);
        if (active) {
          const map = new Map<string, FileSearchResult>();
          for (const item of localMatches) {
            map.set(item.path, item);
          }
          for (const item of res.results || []) {
            map.set(item.path, item);
          }
          setSearchResults(Array.from(map.values()));
        }
      } catch (err) {
        console.warn('Failed to search project files:', err);
      } finally {
        if (active) setIsSearchingFiles(false);
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [fileSearchQuery, activeWorkspace?.projectPath, fileTree, fileTreePath]);

  // ── Terminal helpers (scoped strictly to current active workspace) ──
  const terminalList = useMemo(() => {
    if (!terminals || Object.keys(terminals).length === 0) return [];
    const currentWs = activeWorkspace || workspaces[0];
    if (!currentWs || !currentWs.panes) return [];

    const seen = new Set<string>();
    const result: Array<{
      tty: string;
      label: string;
      cli: string;
      status: TermStatus;
      statusLabelInfo: { text: string; color: string };
      duration: ReturnType<typeof getTerminalWorkDuration>;
      paneLabel?: string;
      registeredAt?: number;
    }> = [];

    let paneCounter = 1;
    for (const p of currentWs.panes) {
      if (p.tty && !seen.has(p.tty)) {
        seen.add(p.tty);
        const entry = terminals[p.tty];
        const closed = isClosed(entry || minTerminal(p.tty));
        const meta = TerminalManager.getTerminalMetadata(
          p.tty,
          entry,
          closed,
          detectCLI,
          deriveTaskStatus,
          getTerminalWorkDuration,
          'shell'
        );

        const defaultName = meta.cliName && meta.cli !== 'shell'
          ? `${meta.cliName} · ${paneCounter}`
          : (entry?.session_name || entry?.pane_title || `Terminal ${paneCounter}`);

        const label = p.label || meta.autoName || defaultName;

        result.push({
          tty: p.tty,
          label,
          cli: meta.cli,
          status: meta.status,
          statusLabelInfo: statusLabel(meta.status),
          duration: meta.duration,
          paneLabel: p.label,
          registeredAt: entry?.registered_at,
        });
        paneCounter++;
      }
    }
    return result;
  }, [terminals, activeWorkspace, workspaces, tick]);

  const hasWaitingTerminal = useMemo(
    () => terminalList.some((item) => item.status === 'asking'),
    [terminalList]
  );

  const filteredWorkspaces = useMemo(() => {
    const q = wsSearchQuery.trim().toLowerCase();
    if (!q) return workspaces;
    return workspaces.filter(
      (ws) =>
        ws.name.toLowerCase().includes(q) ||
        (ws.projectPath && ws.projectPath.toLowerCase().includes(q))
    );
  }, [workspaces, wsSearchQuery]);

  const openFileMap = useMemo(() => {
    const map = new Map<string, { name: string; dirty?: boolean }>();
    for (const f of openFiles || []) {
      map.set(f.path, { name: f.name, dirty: f.dirty });
    }
    return map;
  }, [openFiles]);

  const handleTabKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, current: SidebarTab) => {
      const idx = SIDEBAR_TABS.indexOf(current);
      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % SIDEBAR_TABS.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + SIDEBAR_TABS.length) % SIDEBAR_TABS.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = SIDEBAR_TABS.length - 1;
      if (nextIdx !== null) {
        e.preventDefault();
        const nextTab = SIDEBAR_TABS[nextIdx];
        setActiveSidebarTab(nextTab);
        tabRefs.current[nextTab]?.focus();
      }
    },
    []
  );

  const startRename = (ws: Workspace) => {
    setEditingId(ws.id);
    setNameDraft(ws.name);
  };

  const commitRename = (id: string) => {
    const name = nameDraft.trim();
    if (name) onRenameWorkspace(id, name);
    setEditingId(null);
  };

  const rootPathRef = useRef<string>('');
  const navigateTo = useCallback((path: string) => {
    listFiles(path)
      .then((r) => {
        setFileTree(r.files || []);
        setFileTreePath(path);
      })
      .catch(() => {
        setFileTree([]);
        setFileTreePath(path);
      });
  }, []);

  const toggleDir = useCallback(
    (path: string) => {
      if (fileTreePath === path) {
        const parent = fileTreePath.split('/').slice(0, -1).join('/') || rootPathRef.current;
        navigateTo(parent);
        return;
      }
      navigateTo(path);
    },
    [fileTreePath, navigateTo]
  );

  const goUp = useCallback(() => {
    if (!fileTreePath) return;
    const parent = fileTreePath.split('/').slice(0, -1).join('/') || rootPathRef.current;
    navigateTo(parent);
  }, [fileTreePath, navigateTo]);

  const [isRefreshingFiles, setIsRefreshingFiles] = useState(false);

  const handleRefreshProjectFiles = useCallback(async () => {
    const root = activeWorkspace?.projectPath || rootPathRef.current;
    if (!root) {
      if (onToast) onToast('No project folder selected', true);
      return;
    }
    setIsRefreshingFiles(true);
    try {
      if (fileSearchQuery) {
        setFileSearchQuery('');
        setSearchResults([]);
      }
      rootPathRef.current = root;
      const r = await listFiles(root);
      setFileTree(r.files || []);
      setFileTreePath(root);
      setActiveSidebarTab('files');
      if (onToast) onToast(`Refreshed ${baseName(root)}`);
    } catch (err: any) {
      if (onToast) onToast(`Refresh failed: ${err?.message || err}`, true);
    } finally {
      setIsRefreshingFiles(false);
    }
  }, [activeWorkspace?.projectPath, fileSearchQuery, onToast]);

  // Keep sidebar project file tree synced when files change in IDE, terminal, or disk
  useEffect(() => {
    const targetPath = fileTreePath || activeWorkspace?.projectPath || rootPathRef.current;
    if (!targetPath) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onFilesChanged = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        listFiles(targetPath)
          .then((r) => setFileTree(r.files || []))
          .catch(() => {});
      }, 300);
    };
    window.addEventListener('tto:files-changed', onFilesChanged);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('tto:files-changed', onFilesChanged);
    };
  }, [fileTreePath, activeWorkspace?.projectPath]);

  // ── File & Folder CRUD Handlers ──
  const startCreateItem = useCallback(
    (kind: 'file' | 'folder', targetDir?: string) => {
      const parentDir = targetDir || fileTreePath || activeWorkspace?.projectPath || rootPathRef.current;
      if (!parentDir) {
        onToast?.('No project folder selected', true);
        return;
      }
      if (fileSearchQuery) {
        setFileSearchQuery('');
        setSearchResults([]);
      }
      if (targetDir && targetDir !== fileTreePath) {
        navigateTo(targetDir);
      }
      setRenamingFilePath(null);
      setConfirmDeletePath(null);
      setCreatingItem({ kind, parentDir });
      setCreateNameDraft('');
    },
    [fileTreePath, activeWorkspace?.projectPath, fileSearchQuery, navigateTo, onToast]
  );

  const commitCreateItem = useCallback(async () => {
    if (!creatingItem || crudBusy) return;
    const trimmed = createNameDraft.trim();
    if (!trimmed) {
      setCreatingItem(null);
      setCreateNameDraft('');
      return;
    }
    const baseDir = creatingItem.parentDir.replace(/\/+$/, '');
    const fullPath = `${baseDir}/${trimmed}`;
    setCrudBusy(true);
    try {
      if (creatingItem.kind === 'file') {
        await createFile(fullPath, '');
        onOpenFile(fullPath, trimmed);
        onToast?.(`Created ${trimmed}`);
      } else {
        await createDir(fullPath);
        onToast?.(`Created folder ${trimmed}`);
      }
      setCreatingItem(null);
      setCreateNameDraft('');
      navigateTo(creatingItem.parentDir);
      window.dispatchEvent(new CustomEvent('tto:files-changed', { detail: { path: fullPath, event: 'created' } }));
    } catch (err: any) {
      onToast?.(`Create failed: ${err?.message || err}`, true);
    } finally {
      setCrudBusy(false);
    }
  }, [creatingItem, createNameDraft, crudBusy, navigateTo, onOpenFile, onToast]);

  const startRenameFileItem = useCallback((fullPath: string, currentName: string) => {
    setCreatingItem(null);
    setConfirmDeletePath(null);
    setRenamingFilePath(fullPath);
    setFileRenameDraft(currentName);
  }, []);

  const commitRenameFileItem = useCallback(
    async (oldPath: string, originalName: string) => {
      if (crudBusy) return;
      const trimmed = fileRenameDraft.trim();
      if (!trimmed || trimmed === originalName) {
        setRenamingFilePath(null);
        setFileRenameDraft('');
        return;
      }
      setCrudBusy(true);
      try {
        await renameFile(oldPath, trimmed);
        const parentDir = oldPath.slice(0, oldPath.lastIndexOf('/'));
        const newPath = parentDir ? `${parentDir}/${trimmed}` : trimmed;
        setRenamingFilePath(null);
        setFileRenameDraft('');
        if (fileTreePath) navigateTo(fileTreePath);
        if (fileSearchQuery.trim()) {
          setSearchResults((prev) =>
            prev.map((item) =>
              item.path === oldPath
                ? {
                    ...item,
                    name: trimmed,
                    path: newPath,
                    rel_path: item.rel_path.includes('/')
                      ? `${item.rel_path.slice(0, item.rel_path.lastIndexOf('/') + 1)}${trimmed}`
                      : trimmed,
                  }
                : item
            )
          );
        }
        onToast?.(`Renamed to ${trimmed}`);
        window.dispatchEvent(new CustomEvent('tto:files-changed', { detail: { path: newPath, event: 'modified' } }));
      } catch (err: any) {
        onToast?.(`Rename failed: ${err?.message || err}`, true);
      } finally {
        setCrudBusy(false);
      }
    },
    [crudBusy, fileRenameDraft, fileTreePath, fileSearchQuery, navigateTo, onToast]
  );

  const commitDeleteFileItem = useCallback(
    async (targetPath: string, name: string, isDir: boolean) => {
      if (crudBusy) return;
      setCrudBusy(true);
      try {
        if (isDir) {
          await deleteDir(targetPath);
        } else {
          await deleteFile(targetPath);
          if (openFileMap.has(targetPath)) {
            onCloseFile?.(targetPath);
          }
        }
        setConfirmDeletePath(null);
        if (fileTreePath) navigateTo(fileTreePath);
        if (fileSearchQuery.trim()) {
          setSearchResults((prev) => prev.filter((item) => item.path !== targetPath));
        }
        onToast?.(`Deleted ${name}`);
        window.dispatchEvent(new CustomEvent('tto:files-changed', { detail: { path: targetPath, event: 'deleted' } }));
      } catch (err: any) {
        onToast?.(`Delete failed: ${err?.message || err}`, true);
      } finally {
        setCrudBusy(false);
      }
    },
    [crudBusy, fileTreePath, fileSearchQuery, navigateTo, onCloseFile, onToast, openFileMap]
  );

  const renderWorkspaceAvatar = (ws: Workspace, size = 28, isActive = false) => {
    const palette = getWorkspacePalette(ws.id, ws.name);
    const initials = getWorkspaceInitials(ws.name);
    return (
      <span
        style={{
          width: `${size}px`,
          height: `${size}px`,
          borderRadius: '7px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: size >= 30 ? '11px' : '10px',
          fontWeight: 700,
          background: ws.logo
            ? 'transparent'
            : isActive
              ? palette.bg.replace('0.14', '0.24')
              : palette.bg,
          color: palette.text,
          border: `1px solid ${isActive ? palette.border.replace('0.3', '0.6') : palette.border}`,
          boxShadow: isActive ? `0 0 10px ${palette.text}33` : 'none',
          flexShrink: 0,
          letterSpacing: '0.2px',
          fontFamily: t.fontFamily.mono,
          transition: 'all 0.15s ease',
          overflow: 'hidden',
        }}
      >
        {ws.logo && !brokenLogos.has(ws.id) ? (
          <img
            src={ws.logo}
            alt=""
            onError={() => setBrokenLogos((prev) => new Set(prev).add(ws.id))}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        ) : (
          initials
        )}
      </span>
    );
  };

  const renderFileRow = (
    name: string,
    fullPath: string,
    isDir: boolean,
    relPath?: string,
    keyPrefix = ''
  ) => {
    const dirHint =
      relPath && relPath !== name && relPath.includes('/')
        ? relPath.slice(0, relPath.lastIndexOf('/'))
        : '';
    const openMeta = !isDir ? openFileMap.get(fullPath) : undefined;
    const isActiveOpenFile = !isDir && activeFile === fullPath;
    const isHovered = hoveredFilePath === fullPath;
    const isRenaming = renamingFilePath === fullPath;
    const isConfirmingDelete = confirmDeletePath === fullPath;

    if (isRenaming) {
      return (
        <div
          key={`${keyPrefix}-${fullPath}`}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            padding: '3px 6px 3px 10px',
            borderRadius: '5px',
            background: t.colors.bg.active,
            border: `1px solid ${t.colors.accent.primary}66`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {isDir ? <FolderIcon name={name} open={false} size={14} /> : <FileRowIcon name={name} />}
          <input
            autoFocus
            value={fileRenameDraft}
            onChange={(e) => setFileRenameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitRenameFileItem(fullPath, name);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setRenamingFilePath(null);
                setFileRenameDraft('');
              }
            }}
            style={{
              ...inputBase(t),
              flex: 1,
              minWidth: 0,
              height: '22px',
              fontSize: '11.5px',
              padding: '2px 6px',
            }}
          />
          <button
            type="button"
            disabled={crudBusy}
            onClick={() => commitRenameFileItem(fullPath, name)}
            title="Confirm rename"
            style={{
              width: '20px',
              height: '20px',
              borderRadius: '4px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(34, 197, 94, 0.16)',
              border: '1px solid rgba(34, 197, 94, 0.35)',
              color: '#4ade80',
              cursor: 'pointer',
              padding: 0,
              flexShrink: 0,
            }}
          >
            <Check size={11} />
          </button>
          <button
            type="button"
            onClick={() => {
              setRenamingFilePath(null);
              setFileRenameDraft('');
            }}
            title="Cancel rename"
            style={{
              width: '20px',
              height: '20px',
              borderRadius: '4px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: 'none',
              color: t.colors.text.muted,
              cursor: 'pointer',
              padding: 0,
              flexShrink: 0,
            }}
          >
            <X size={11} />
          </button>
        </div>
      );
    }

    if (isConfirmingDelete) {
      return (
        <div
          key={`${keyPrefix}-${fullPath}`}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 6px 4px 10px',
            borderRadius: '5px',
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <Trash2 size={12} style={{ color: '#f87171', flexShrink: 0 }} />
          <span
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: '11px',
              color: t.colors.text.primary,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={`Delete ${name}?`}
          >
            {name}
          </span>
          <button
            type="button"
            disabled={crudBusy}
            onClick={() => commitDeleteFileItem(fullPath, name, isDir)}
            style={{
              height: '20px',
              padding: '0 7px',
              borderRadius: '4px',
              background: '#ef4444',
              border: 'none',
              color: '#ffffff',
              fontSize: '10px',
              fontWeight: 600,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            Delete
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeletePath(null)}
            style={{
              height: '20px',
              padding: '0 6px',
              borderRadius: '4px',
              background: t.colors.bg.elevated,
              border: `1px solid ${t.colors.border.primary}`,
              color: t.colors.text.secondary,
              fontSize: '10px',
              fontWeight: 500,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            Cancel
          </button>
        </div>
      );
    }

    return (
      <div
        key={`${keyPrefix}-${fullPath}`}
        className={`fb-item ${isDir ? 'fb-dir' : 'fb-file'}`}
        data-folder-path={isDir ? fullPath : undefined}
        draggable={true}
        onMouseEnter={() => setHoveredFilePath(fullPath)}
        onMouseLeave={() => setHoveredFilePath((cur) => (cur === fullPath ? null : cur))}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          beginDrag(e, {
            label: name,
            path: fullPath,
            kind: isDir ? 'folder' : 'file',
          });
        }}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', fullPath);
          e.dataTransfer.setData('application/x-tto-file', fullPath);
          e.dataTransfer.setData('text/uri-list', `file://${encodeURI(fullPath)}`);
          e.dataTransfer.effectAllowed = 'copyMove';

          try {
            const ghost = document.createElement('div');
            ghost.className = 'tto-drag-ghost';
            const emoji = isDir ? '📁' : '📄';
            ghost.textContent = `${emoji} ${name}`;
            document.body.appendChild(ghost);
            e.dataTransfer.setDragImage(ghost, 0, 0);
            setTimeout(() => ghost.remove(), 0);
          } catch {}
        }}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '4px 6px 4px 10px',
          fontSize: '11.5px',
          color: isActiveOpenFile
            ? t.colors.text.primary
            : isDir
              ? t.colors.text.secondary
              : t.colors.text.muted,
          fontWeight: isActiveOpenFile ? 500 : 400,
          background: isActiveOpenFile
            ? t.colors.bg.active
            : isHovered
              ? t.colors.bg.hover
              : 'transparent',
          cursor: 'grab',
          borderRadius: '4px',
          transition: 'background 0.12s ease, color 0.12s ease',
          userSelect: 'none',
        }}
        onClick={() => {
          if (consumeDrag()) return;
          if (isDir) {
            toggleDir(fullPath);
            if (fileSearchQuery) setFileSearchQuery('');
          } else {
            onOpenFile(fullPath, name);
          }
        }}
        title={relPath || fullPath}
      >
        {isDir ? <FolderIcon name={name} open={false} size={14} /> : <FileRowIcon name={name} />}
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            flex: 1,
            minWidth: 0,
          }}
        >
          {name}
        </span>

        {!isHovered && openMeta?.dirty && (
          <span
            title="Unsaved changes"
            style={{
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              background: t.colors.warning.primary,
              flexShrink: 0,
            }}
          />
        )}

        {!isHovered && dirHint && (
          <span
            style={{
              fontSize: '9.5px',
              color: t.colors.text.muted,
              opacity: 0.6,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '80px',
              textAlign: 'right',
              flexShrink: 0,
            }}
            title={relPath}
          >
            {dirHint}
          </span>
        )}

        {isHovered && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '2px',
              flexShrink: 0,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {isDir && (
              <>
                <button
                  type="button"
                  onClick={() => startCreateItem('file', fullPath)}
                  title={`New file inside ${name}`}
                  style={{
                    width: '18px',
                    height: '18px',
                    borderRadius: '4px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'transparent',
                    border: 'none',
                    color: t.colors.text.muted,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = t.colors.bg.elevated;
                    e.currentTarget.style.color = t.colors.text.primary;
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                    e.currentTarget.style.color = t.colors.text.muted;
                  }}
                >
                  <FilePlus size={11} />
                </button>
                <button
                  type="button"
                  onClick={() => startCreateItem('folder', fullPath)}
                  title={`New folder inside ${name}`}
                  style={{
                    width: '18px',
                    height: '18px',
                    borderRadius: '4px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'transparent',
                    border: 'none',
                    color: t.colors.text.muted,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = t.colors.bg.elevated;
                    e.currentTarget.style.color = t.colors.text.primary;
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                    e.currentTarget.style.color = t.colors.text.muted;
                  }}
                >
                  <FolderPlus size={11} />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => startRenameFileItem(fullPath, name)}
              title={`Rename ${name}`}
              style={{
                width: '18px',
                height: '18px',
                borderRadius: '4px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'transparent',
                border: 'none',
                color: t.colors.text.muted,
                cursor: 'pointer',
                padding: 0,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = t.colors.bg.elevated;
                e.currentTarget.style.color = t.colors.text.primary;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'transparent';
                e.currentTarget.style.color = t.colors.text.muted;
              }}
            >
              <Pencil size={10.5} />
            </button>
            <button
              type="button"
              onClick={() => {
                setCreatingItem(null);
                setRenamingFilePath(null);
                setConfirmDeletePath(fullPath);
              }}
              title={`Delete ${name}`}
              style={{
                width: '18px',
                height: '18px',
                borderRadius: '4px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'transparent',
                border: 'none',
                color: t.colors.text.muted,
                cursor: 'pointer',
                padding: 0,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'rgba(239, 68, 68, 0.16)';
                e.currentTarget.style.color = '#f87171';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'transparent';
                e.currentTarget.style.color = t.colors.text.muted;
              }}
            >
              <Trash2 size={10.5} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const handlePickFolder = async (wsId: string) => {
    if (!checkTauri()) return;
    try {
      const ws = workspaces.find((w) => w.id === wsId);
      const path = await tauri.pickFolder(ws?.projectPath || undefined);
      if (path) onSetProjectPath(wsId, path);
    } catch {}
  };

  return (
    <aside
      style={{
        width: sidebarOpen ? t.layout.sidebarWidth : '48px',
        minWidth: sidebarOpen ? t.layout.sidebarWidth : '48px',
        maxWidth: sidebarOpen ? t.layout.sidebarWidth : '48px',
        background: t.colors.bg.secondary,
        borderRight: `1px solid ${t.colors.border.primary}`,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        flexShrink: 0,
        transition: 'width 0.2s cubic-bezier(0.4, 0, 0.2, 1), min-width 0.2s cubic-bezier(0.4, 0, 0.2, 1), max-width 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
        userSelect: 'none',
      }}
    >
      {/* Hidden picker for workspace icon uploads (driven by the per-row buttons) */}
      <input
        ref={iconFileRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={onIconFileChosen}
      />
      {/* ── Top Header ── */}
      <div
        data-tauri-drag-region
        style={{
          height: '40px',
          paddingLeft: sidebarOpen ? (checkTauri() && !isFullscreen ? '72px' : '10px') : 0,
          paddingRight: sidebarOpen ? '8px' : 0,
          display: 'flex',
          alignItems: 'center',
          gap: sidebarOpen && checkTauri() && !isFullscreen ? '5px' : '8px',
          borderBottom: `1px solid ${t.colors.border.subtle}`,
          flexShrink: 0,
        }}
      >
        {sidebarOpen && (
          <>
            <button
              style={{
                ...buttonBase(t),
                ...buttonSize(t, 'sm'),
                ...buttonVariant(t, 'ghost'),
                width: '26px',
                height: '26px',
                padding: 0,
                flexShrink: 0,
                borderRadius: '6px',
              }}
              onClick={onToggleSidebar}
              title="Collapse sidebar"
            >
              <PanelLeftClose size={15} />
            </button>
            <img
              src="/desktop-icon.png"
              alt="Task Orchestrator Logo"
              style={{
                width: '22px',
                height: '22px',
                borderRadius: '6px',
                flexShrink: 0,
                objectFit: 'cover',
                boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                pointerEvents: 'none',
              }}
            />
            <span
              data-tauri-drag-region
              style={{
                flex: 1,
                minWidth: 0,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                fontSize: '13px',
                fontWeight: '600',
                color: t.colors.text.primary,
                letterSpacing: '-0.2px',
              }}
            >
              Task Orchestrator
            </span>
            <span
              data-tauri-drag-region
              style={{
                fontSize: '10px',
                padding: '2px 6px',
                background: t.colors.bg.elevated,
                border: `1px solid ${t.colors.border.primary}`,
                borderRadius: '12px',
                color: t.colors.text.muted,
                fontWeight: '500',
                fontFamily: t.fontFamily.mono,
                flexShrink: 0,
              }}
            >
              v1.0
            </span>
          </>
        )}
      </div>

      {/* ── Collapsed icon strip ── */}
      {!sidebarOpen && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '10px',
            padding: '10px 0 12px',
            flex: 1,
          }}
        >
          <button
            onClick={onToggleSidebar}
            title="Expand sidebar"
            aria-label="Expand sidebar"
            style={{
              width: '32px',
              height: '32px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '6px',
              border: 'none',
              background: 'transparent',
              color: t.colors.text.muted,
              cursor: 'pointer',
            }}
          >
            <PanelLeftOpen size={15} />
          </button>

          <img
            src="/desktop-icon.png"
            alt="Task Orchestrator"
            style={{ width: '26px', height: '26px', borderRadius: '6px', objectFit: 'cover' }}
          />

          <div style={{ width: '24px', height: '1px', background: t.colors.border.primary, margin: '4px 0' }} />

          {VIEW_TABS.map((tab) => {
            const showWaitingDot = tab.key === 'workspace' && hasWaitingTerminal;
            return (
              <button
                key={tab.key}
                onClick={() => onView(tab.key)}
                title={showWaitingDot ? `${tab.label} — terminal waiting for input` : tab.label}
                aria-label={tab.label}
                aria-current={view === tab.key ? 'page' : undefined}
                style={{
                  position: 'relative',
                  width: '32px',
                  height: '32px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '6px',
                  border: 'none',
                  background: view === tab.key ? t.colors.bg.active : 'transparent',
                  color: view === tab.key ? t.colors.accent.primary : t.colors.text.muted,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                {tab.icon}
                {showWaitingDot && (
                  <span
                    style={{
                      position: 'absolute',
                      top: '5px',
                      right: '5px',
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      background: '#fbbf24',
                      boxShadow: '0 0 6px rgba(251, 191, 36, 0.7)',
                    }}
                  />
                )}
              </button>
            );
          })}

          <div
            style={{
              marginTop: 'auto',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '8px',
              marginBottom: '4px',
            }}
          >
            <span
              title={connected ? 'Backend Connected' : 'Backend Disconnected'}
              aria-label={connected ? 'Backend Connected' : 'Backend Disconnected'}
              style={{
                width: '7px',
                height: '7px',
                borderRadius: '50%',
                background: connected ? '#22c55e' : '#ef4444',
                boxShadow: connected
                  ? '0 0 6px rgba(34, 197, 94, 0.6)'
                  : '0 0 6px rgba(239, 68, 68, 0.6)',
              }}
            />
            <button
              onClick={() => onView('settings')}
              title="Account & Settings"
              aria-label="Account & Settings"
              aria-current={view === 'settings' ? 'page' : undefined}
              style={{
                width: '32px',
                height: '32px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: '6px',
                border: 'none',
                background: view === 'settings' ? t.colors.accent.light : 'transparent',
                color: view === 'settings' ? t.colors.accent.primary : t.colors.text.muted,
                cursor: 'pointer',
              }}
            >
              <Settings size={14} />
            </button>
          </div>
        </div>
      )}

      {/* ── Expanded sidebar body ── */}
      {sidebarOpen && (
        <>
          {/* Segmented view switcher (2x2 Grid) */}
          <div style={{ padding: '8px 10px', borderBottom: `1px solid ${t.colors.border.primary}` }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, 1fr)',
                background: t.colors.bg.primary,
                padding: '4px',
                borderRadius: '8px',
                border: `1px solid ${t.colors.border.subtle}`,
                gap: '4px',
              }}
            >
              {VIEW_TABS.map((tab) => {
                const isSelected = view === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => onView(tab.key)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '7px',
                      padding: '7px 8px',
                      borderRadius: '6px',
                      fontSize: '11.5px',
                      fontWeight: isSelected ? '600' : '500',
                      color: isSelected ? t.colors.text.primary : t.colors.text.secondary,
                      background: isSelected ? t.colors.bg.elevated : 'transparent',
                      border: isSelected
                        ? `1px solid ${t.colors.border.primary}`
                        : '1px solid transparent',
                      boxShadow: isSelected ? '0 1px 3px rgba(0,0,0,0.35)' : 'none',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                      whiteSpace: 'nowrap',
                      minWidth: 0,
                    }}
                    onMouseEnter={(e) => {
                      if (!isSelected) {
                        e.currentTarget.style.background = t.colors.bg.hover;
                        e.currentTarget.style.color = t.colors.text.primary;
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!isSelected) {
                        e.currentTarget.style.background = 'transparent';
                        e.currentTarget.style.color = t.colors.text.secondary;
                      }
                    }}
                  >
                    <span style={{ color: isSelected ? t.colors.accent.primary : t.colors.text.muted, display: 'flex', alignItems: 'center' }}>
                      {tab.icon}
                    </span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Contextual Grid Controls — visible ONLY when view === 'grid' */}
          {view === 'grid' && onSetViewMode && (
            <div
              role="group"
              aria-label="Grid layout mode"
              style={{
                margin: '8px 10px 0',
                padding: '3px',
                background: t.colors.bg.primary,
                border: `1px solid ${t.colors.border.subtle}`,
                borderRadius: '8px',
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: '3px',
                flexShrink: 0,
              }}
            >
              {(
                [
                  { key: 'focus', label: 'Focus' },
                  { key: 'split', label: 'Split' },
                  { key: 'grid', label: 'Grid' },
                ] as const
              ).map((mode) => {
                const active = viewMode === mode.key;
                return (
                  <button
                    key={mode.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSetViewMode(mode.key)}
                    style={{
                      height: '24px',
                      borderRadius: '5px',
                      border: active
                        ? `1px solid ${t.colors.accent.primary}55`
                        : '1px solid transparent',
                      background: active ? t.colors.accent.light : 'transparent',
                      color: active ? t.colors.accent.primary : t.colors.text.secondary,
                      fontSize: '11px',
                      fontWeight: active ? 600 : 500,
                      cursor: 'pointer',
                      transition: 'all 0.12s ease',
                    }}
                    onMouseEnter={(e) => {
                      if (!active) {
                        e.currentTarget.style.background = t.colors.bg.hover;
                        e.currentTarget.style.color = t.colors.text.primary;
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!active) {
                        e.currentTarget.style.background = 'transparent';
                        e.currentTarget.style.color = t.colors.text.secondary;
                      }
                    }}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Flat 3-Tab Panel Switcher (WAI-ARIA tablist) */}
          <div style={{ padding: '8px 10px 0', flexShrink: 0 }}>
            <div
              role="tablist"
              aria-label="Sidebar sections"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '2px',
                padding: '3px',
                background: t.colors.bg.primary,
                border: `1px solid ${t.colors.border.subtle}`,
                borderRadius: '8px',
              }}
            >
              {(
                [
                  {
                    key: 'workspaces' as SidebarTab,
                    label: 'Workspaces',
                    count: workspaces.length,
                    alert: false,
                  },
                  {
                    key: 'terminals' as SidebarTab,
                    label: 'Terminals',
                    count: terminalList.length,
                    alert: hasWaitingTerminal,
                  },
                  {
                    key: 'files' as SidebarTab,
                    label: 'Files',
                    count: fileTree.length > 0 ? fileTree.length : (openFiles?.length || 0),
                    alert: false,
                  },
                ]
              ).map((tab) => {
                const isSelected = activeSidebarTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    ref={(el) => {
                      tabRefs.current[tab.key] = el;
                    }}
                    type="button"
                    role="tab"
                    id={`sidebar-tab-${tab.key}`}
                    aria-selected={isSelected}
                    aria-controls={`sidebar-panel-${tab.key}`}
                    tabIndex={isSelected ? 0 : -1}
                    onClick={() => setActiveSidebarTab(tab.key)}
                    onKeyDown={(e) => handleTabKeyDown(e, tab.key)}
                    style={{
                      flex: '1 0 auto',
                      height: '28px',
                      padding: '0 6px',
                      borderRadius: '5px',
                      border: isSelected
                        ? `1px solid ${t.colors.border.primary}`
                        : '1px solid transparent',
                      background: isSelected ? t.colors.bg.active : 'transparent',
                      color: isSelected ? t.colors.text.primary : t.colors.text.muted,
                      fontSize: '10.5px',
                      fontWeight: isSelected ? 600 : 500,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '3px',
                      cursor: 'pointer',
                      transition: 'all 0.12s ease',
                      whiteSpace: 'nowrap',
                    }}
                    onMouseEnter={(e) => {
                      if (!isSelected) {
                        e.currentTarget.style.color = t.colors.text.secondary;
                        e.currentTarget.style.background = t.colors.bg.hover;
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!isSelected) {
                        e.currentTarget.style.color = t.colors.text.muted;
                        e.currentTarget.style.background = 'transparent';
                      }
                    }}
                  >
                    <span>{tab.label}</span>
                    <span
                      style={{
                        fontFamily: t.fontFamily.mono,
                        fontSize: '9.5px',
                        color: isSelected ? t.colors.text.secondary : t.colors.text.muted,
                        opacity: 0.85,
                        flexShrink: 0,
                      }}
                    >
                      {tab.count}
                    </span>
                    {tab.alert && (
                      <span
                        title="Terminal waiting for input"
                        style={{
                          width: '6px',
                          height: '6px',
                          borderRadius: '50%',
                          background: '#fbbf24',
                          boxShadow: '0 0 6px rgba(251, 191, 36, 0.7)',
                          flexShrink: 0,
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── Dedicated Active Tab Panel (100% of lower height, zero accordions) ── */}
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {/* PANEL 1: WORKSPACES */}
            {activeSidebarTab === 'workspaces' && (
              <div
                role="tabpanel"
                id="sidebar-panel-workspaces"
                aria-labelledby="sidebar-tab-workspaces"
                style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
              >
                {/* Workspaces Toolbar: Search + Open Project + New */}
                <div
                  style={{
                    padding: '8px 10px 6px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                    flexShrink: 0,
                  }}
                >
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <Search
                      size={12}
                      style={{
                        position: 'absolute',
                        left: '8px',
                        color: t.colors.text.muted,
                        pointerEvents: 'none',
                        opacity: 0.65,
                      }}
                    />
                    <input
                      type="text"
                      value={wsSearchQuery}
                      onChange={(e) => setWsSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setWsSearchQuery('');
                      }}
                      placeholder="Filter workspaces..."
                      style={{
                        width: '100%',
                        height: '26px',
                        background: t.colors.bg.primary,
                        border: `1px solid ${t.colors.border.subtle || t.colors.border.primary}`,
                        borderRadius: '6px',
                        paddingLeft: '26px',
                        paddingRight: wsSearchQuery ? '24px' : '8px',
                        fontSize: '11.5px',
                        color: t.colors.text.primary,
                        outline: 'none',
                        boxSizing: 'border-box',
                        fontFamily: 'inherit',
                        transition: 'border-color 0.15s ease',
                      }}
                      onFocus={(e) => {
                        e.currentTarget.style.borderColor = t.colors.accent.primary;
                      }}
                      onBlur={(e) => {
                        e.currentTarget.style.borderColor = t.colors.border.subtle || t.colors.border.primary;
                      }}
                    />
                    {wsSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setWsSearchQuery('')}
                        title="Clear filter"
                        style={{
                          position: 'absolute',
                          right: '6px',
                          background: 'transparent',
                          border: 'none',
                          padding: '2px',
                          cursor: 'pointer',
                          color: t.colors.text.muted,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onOpenProjectFolder) {
                          onOpenProjectFolder();
                        } else {
                          handlePickFolder(activeId);
                        }
                      }}
                      title="Open any project folder from Finder"
                      style={{
                        flex: 1,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '5px',
                        height: '26px',
                        padding: '0 9px',
                        borderRadius: '6px',
                        background: 'linear-gradient(180deg, rgba(56, 189, 248, 0.18) 0%, rgba(56, 189, 248, 0.08) 100%)',
                        border: '1px solid rgba(56, 189, 248, 0.35)',
                        color: '#38bdf8',
                        fontSize: '11px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.12)',
                        transition: 'all 0.14s cubic-bezier(0.16, 1, 0.3, 1)',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = 'linear-gradient(180deg, rgba(56, 189, 248, 0.28) 0%, rgba(56, 189, 248, 0.16) 100%)';
                        e.currentTarget.style.borderColor = 'rgba(56, 189, 248, 0.6)';
                        e.currentTarget.style.color = '#7dd3fc';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = 'linear-gradient(180deg, rgba(56, 189, 248, 0.18) 0%, rgba(56, 189, 248, 0.08) 100%)';
                        e.currentTarget.style.borderColor = 'rgba(56, 189, 248, 0.35)';
                        e.currentTarget.style.color = '#38bdf8';
                      }}
                    >
                      <FolderOpen size={12} style={{ flexShrink: 0 }} />
                      <span>Open Project</span>
                    </button>

                    <button
                      type="button"
                      onClick={onNewWorkspace}
                      title="Create new workspace"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '4px',
                        height: '26px',
                        padding: '0 9px',
                        borderRadius: '6px',
                        background: t.colors.bg.elevated,
                        border: `1px solid ${t.colors.border.primary}`,
                        color: t.colors.text.primary,
                        fontSize: '11px',
                        fontWeight: 500,
                        cursor: 'pointer',
                        flexShrink: 0,
                        transition: 'all 0.14s ease',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = t.colors.bg.hover;
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = t.colors.bg.elevated;
                      }}
                    >
                      <Plus size={12} />
                      <span>New</span>
                    </button>
                  </div>
                </div>

                {/* Workspaces Scrollable List */}
                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: 'auto',
                    padding: '2px 8px 10px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                    ...scrollbarStyle(t),
                  }}
                >
                  {filteredWorkspaces.length === 0 ? (
                    <div
                      style={{
                        padding: '16px 12px',
                        fontSize: '11.5px',
                        color: t.colors.text.muted,
                        textAlign: 'center',
                        fontStyle: 'italic',
                      }}
                    >
                      {wsSearchQuery.trim()
                        ? `No workspaces matching "${wsSearchQuery}"`
                        : 'No workspaces yet'}
                    </div>
                  ) : (
                    filteredWorkspaces.map((ws) => {
                      const isActive = ws.id === activeId;
                      const isHovered = hoveredWsId === ws.id;
                      const editing = editingId === ws.id;
                      const isMenuOpen = menuOpenWsId === ws.id;
                      const liveCount = ws.panes?.filter((p) => p.tty).length || 0;
                      const palette = getWorkspacePalette(ws.id, ws.name);
                      const initials = getWorkspaceInitials(ws.name);
                      const onlineUsers = collabActivity?.[ws.id] || [];

                      return (
                        <div
                          key={ws.id}
                          style={{ position: 'relative' }}
                          onMouseEnter={() => setHoveredWsId(ws.id)}
                          onMouseLeave={() => setHoveredWsId(null)}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '10px',
                              padding: '8px 10px',
                              background: isActive
                                ? t.colors.bg.active
                                : isHovered
                                  ? t.colors.bg.hover
                                  : 'transparent',
                              cursor: 'pointer',
                              borderRadius: '7px',
                              border: isActive
                                ? `1px solid ${t.colors.border.primary}`
                                : isHovered
                                  ? `1px solid ${t.colors.border.subtle}`
                                  : '1px solid transparent',
                              boxShadow: isActive ? '0 1px 4px rgba(0,0,0,0.25)' : 'none',
                              transition: 'all 0.12s ease',
                              position: 'relative',
                            }}
                            onClick={() => {
                              if (editing) return;
                              onSelectWorkspace(ws.id);
                              setActiveSidebarTab('terminals');
                            }}
                          >
                            {/* Active indicator bar */}
                            {isActive && (
                              <span
                                style={{
                                  position: 'absolute',
                                  left: 0,
                                  top: '6px',
                                  bottom: '6px',
                                  width: '3.5px',
                                  borderRadius: '0 4px 4px 0',
                                  background: t.colors.accent.primary,
                                  boxShadow: '0 0 8px rgba(56, 189, 248, 0.4)',
                                }}
                              />
                            )}

                            {/* Workspace Avatar / Custom Logo */}
                            <span
                              style={{
                                width: '28px',
                                height: '28px',
                                borderRadius: '7px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '10px',
                                fontWeight: 700,
                                background: ws.logo
                                  ? 'transparent'
                                  : isActive
                                    ? palette.bg.replace('0.14', '0.24')
                                    : palette.bg,
                                color: palette.text,
                                border: `1px solid ${isActive ? palette.border.replace('0.3', '0.6') : palette.border}`,
                                boxShadow: isActive ? `0 0 10px ${palette.text}33` : 'none',
                                flexShrink: 0,
                                letterSpacing: '0.2px',
                                fontFamily: t.fontFamily.mono,
                                transition: 'all 0.15s ease',
                                overflow: 'hidden',
                              }}
                            >
                              {ws.logo && !brokenLogos.has(ws.id) ? (
                                <img
                                  src={ws.logo}
                                  alt=""
                                  onError={() => setBrokenLogos((prev) => new Set(prev).add(ws.id))}
                                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                />
                              ) : (
                                initials
                              )}
                            </span>

                            {editing ? (
                              <input
                                autoFocus
                                value={nameDraft}
                                onChange={(e) => setNameDraft(e.target.value)}
                                onBlur={() => commitRename(ws.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitRename(ws.id);
                                  if (e.key === 'Escape') setEditingId(null);
                                }}
                                onClick={(e) => e.stopPropagation()}
                                style={{
                                  ...inputBase(t),
                                  flex: 1,
                                  height: '24px',
                                  fontSize: t.fontSize.xs,
                                  padding: '2px 6px',
                                }}
                              />
                            ) : (
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                  }}
                                >
                                  <span
                                    style={{
                                      fontSize: '12.5px',
                                      color: isActive ? t.colors.text.primary : t.colors.text.secondary,
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                      fontWeight: isActive ? 600 : 500,
                                      letterSpacing: '-0.1px',
                                      flex: 1,
                                      minWidth: 0,
                                    }}
                                  >
                                    {ws.name}
                                  </span>

                                  {onlineUsers.length > 0 && (
                                    <span
                                      title={`Online: ${onlineUsers.join(', ')}`}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '3px',
                                        padding: '1px 5px',
                                        borderRadius: '999px',
                                        background: 'rgba(34, 197, 94, 0.14)',
                                        border: '1px solid rgba(34, 197, 94, 0.3)',
                                        color: '#4ade80',
                                        fontSize: '9.5px',
                                        fontWeight: 600,
                                        fontFamily: t.fontFamily.mono,
                                        flexShrink: 0,
                                      }}
                                    >
                                      <Users size={9} />
                                      <span>{onlineUsers.length}</span>
                                    </span>
                                  )}
                                </div>

                                {/* Metadata row */}
                                <div
                                  style={{
                                    fontSize: '10px',
                                    color: t.colors.text.muted,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    marginTop: '2px',
                                    overflow: 'hidden',
                                  }}
                                >
                                  {ws.projectPath ? (
                                    <span
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '3.5px',
                                        fontFamily: t.fontFamily.mono,
                                        fontSize: '9.5px',
                                        color: isActive ? t.colors.text.secondary : t.colors.text.muted,
                                        background: isActive ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.02)',
                                        border: `1px solid ${isActive ? t.colors.border.subtle : 'transparent'}`,
                                        padding: '1px 5px',
                                        borderRadius: '4px',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        maxWidth: '115px',
                                        transition: 'all 0.14s ease',
                                        cursor: 'pointer',
                                      }}
                                      title={`${ws.projectPath} (Click to change folder in Finder)`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handlePickFolder(ws.id);
                                      }}
                                      onMouseEnter={(e) => {
                                        e.currentTarget.style.background = 'rgba(56, 189, 248, 0.14)';
                                        e.currentTarget.style.borderColor = 'rgba(56, 189, 248, 0.35)';
                                        e.currentTarget.style.color = '#38bdf8';
                                      }}
                                      onMouseLeave={(e) => {
                                        e.currentTarget.style.background = isActive ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.02)';
                                        e.currentTarget.style.borderColor = isActive ? t.colors.border.subtle : 'transparent';
                                        e.currentTarget.style.color = isActive ? t.colors.text.secondary : t.colors.text.muted;
                                      }}
                                    >
                                      <FolderOpen size={10} style={{ flexShrink: 0, opacity: 0.85 }} />
                                      <span>{baseName(ws.projectPath)}</span>
                                    </span>
                                  ) : (
                                    <span
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '3px',
                                        fontSize: '9px',
                                        color: t.colors.text.muted,
                                        background: 'rgba(255, 255, 255, 0.03)',
                                        border: `1px dashed ${t.colors.border.subtle}`,
                                        padding: '1px 5px',
                                        borderRadius: '4px',
                                        cursor: 'pointer',
                                        transition: 'all 0.14s ease',
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handlePickFolder(ws.id);
                                      }}
                                      onMouseEnter={(e) => {
                                        e.currentTarget.style.color = t.colors.accent.primary;
                                        e.currentTarget.style.borderColor = t.colors.accent.primary;
                                      }}
                                      onMouseLeave={(e) => {
                                        e.currentTarget.style.color = t.colors.text.muted;
                                        e.currentTarget.style.borderColor = t.colors.border.subtle;
                                      }}
                                      title="Assign project folder from Finder"
                                    >
                                      <FolderOpen size={9} />
                                      <span>+ Folder</span>
                                    </span>
                                  )}

                                  <span style={{ opacity: 0.3 }}>·</span>

                                  <span
                                    style={{
                                      fontSize: '9px',
                                      padding: '1px 5px',
                                      background: t.colors.bg.elevated,
                                      border: `1px solid ${t.colors.border.subtle}`,
                                      borderRadius: '4px',
                                      color: t.colors.text.muted,
                                      fontWeight: 500,
                                      flexShrink: 0,
                                    }}
                                  >
                                    {templateLabel(ws.template as TemplateKey)}
                                  </span>

                                  {liveCount > 0 ? (
                                    <span
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '3.5px',
                                        color: '#22c55e',
                                        fontSize: '9.5px',
                                        fontWeight: 500,
                                        flexShrink: 0,
                                      }}
                                    >
                                      <span
                                        style={{
                                          width: '5px',
                                          height: '5px',
                                          borderRadius: '50%',
                                          background: '#22c55e',
                                          boxShadow: '0 0 5px rgba(34, 197, 94, 0.6)',
                                        }}
                                      />
                                      <span>{liveCount}</span>
                                    </span>
                                  ) : (
                                    <span style={{ fontSize: '9px', color: t.colors.text.muted, opacity: 0.6, flexShrink: 0 }}>
                                      idle
                                    </span>
                                  )}
                                </div>
                              </div>
                            )}

                            {/* Overflow options menu button */}
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                opacity: isHovered || isActive || isMenuOpen ? 1 : 0.72,
                                transition: 'opacity 0.15s ease',
                                flexShrink: 0,
                              }}
                            >
                              <button
                                type="button"
                                style={{
                                  width: '26px',
                                  height: '26px',
                                  borderRadius: '6px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  background: isMenuOpen
                                    ? `${t.colors.accent.primary}28`
                                    : isHovered || isActive
                                      ? t.colors.bg.elevated
                                      : 'rgba(255, 255, 255, 0.05)',
                                  border: `1px solid ${
                                    isMenuOpen
                                      ? t.colors.accent.primary
                                      : isHovered || isActive
                                        ? t.colors.border.primary
                                        : 'rgba(255, 255, 255, 0.1)'
                                  }`,
                                  color:
                                    isMenuOpen || isHovered || isActive
                                      ? t.colors.text.primary
                                      : t.colors.text.secondary,
                                  cursor: 'pointer',
                                  padding: 0,
                                  transition: 'all 0.15s ease',
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setMenuOpenWsId(isMenuOpen ? null : ws.id);
                                }}
                                onMouseEnter={(e) => {
                                  e.currentTarget.style.background = `${t.colors.accent.primary}28`;
                                  e.currentTarget.style.borderColor = t.colors.accent.primary;
                                  e.currentTarget.style.color = t.colors.text.primary;
                                }}
                                onMouseLeave={(e) => {
                                  if (!isMenuOpen) {
                                    e.currentTarget.style.background =
                                      isHovered || isActive ? t.colors.bg.elevated : 'rgba(255, 255, 255, 0.05)';
                                    e.currentTarget.style.borderColor =
                                      isHovered || isActive ? t.colors.border.primary : 'rgba(255, 255, 255, 0.1)';
                                    e.currentTarget.style.color =
                                      isHovered || isActive ? t.colors.text.primary : t.colors.text.secondary;
                                  }
                                }}
                                title="Workspace options"
                              >
                                <MoreHorizontal size={15} strokeWidth={2.2} />
                              </button>
                            </div>
                          </div>

                          {/* Floating Context Menu */}
                          {isMenuOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              style={{
                                position: 'absolute',
                                right: '8px',
                                top: '38px',
                                zIndex: 100,
                                background: t.colors.bg.elevated,
                                border: `1px solid ${t.colors.border.primary}`,
                                borderRadius: '8px',
                                padding: '4px',
                                minWidth: '180px',
                                boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '2px',
                              }}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenWsId(null);
                                  handlePickFolder(ws.id);
                                }}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '8px',
                                  padding: '6px 10px',
                                  borderRadius: '5px',
                                  background: 'transparent',
                                  border: 'none',
                                  color: t.colors.text.primary,
                                  fontSize: '11px',
                                  cursor: 'pointer',
                                  textAlign: 'left',
                                  width: '100%',
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = t.colors.bg.hover; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                              >
                                <FolderOpen size={13} style={{ color: t.colors.accent.primary }} />
                                <span>Change Project Folder...</span>
                              </button>

                              {ws.projectPath && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuOpenWsId(null);
                                    tauri.revealInFinder(ws.projectPath!);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    padding: '6px 10px',
                                    borderRadius: '5px',
                                    background: 'transparent',
                                    border: 'none',
                                    color: t.colors.text.primary,
                                    fontSize: '11px',
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    width: '100%',
                                  }}
                                  onMouseEnter={(e) => { e.currentTarget.style.background = t.colors.bg.hover; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                                >
                                  <ExternalLink size={13} style={{ color: '#2dd4bf' }} />
                                  <span>Reveal in macOS Finder</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenWsId(null);
                                  pickWorkspaceIcon(ws.id);
                                }}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '8px',
                                  padding: '6px 10px',
                                  borderRadius: '5px',
                                  background: 'transparent',
                                  border: 'none',
                                  color: t.colors.text.primary,
                                  fontSize: '11px',
                                  cursor: 'pointer',
                                  textAlign: 'left',
                                  width: '100%',
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = t.colors.bg.hover; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                              >
                                <ImagePlus size={13} style={{ color: '#fbbf24' }} />
                                <span>Change Workspace Icon...</span>
                              </button>

                              {ws.logo && onSetWorkspaceLogo && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuOpenWsId(null);
                                    onSetWorkspaceLogo(ws.id, null);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    padding: '6px 10px',
                                    borderRadius: '5px',
                                    background: 'transparent',
                                    border: 'none',
                                    color: t.colors.text.secondary,
                                    fontSize: '11px',
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    width: '100%',
                                  }}
                                  onMouseEnter={(e) => { e.currentTarget.style.background = t.colors.bg.hover; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                                >
                                  <Trash2 size={13} />
                                  <span>Reset Icon to Initials</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenWsId(null);
                                  startRename(ws);
                                }}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '8px',
                                  padding: '6px 10px',
                                  borderRadius: '5px',
                                  background: 'transparent',
                                  border: 'none',
                                  color: t.colors.text.primary,
                                  fontSize: '11px',
                                  cursor: 'pointer',
                                  textAlign: 'left',
                                  width: '100%',
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = t.colors.bg.hover; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                              >
                                <Pencil size={13} style={{ color: '#38bdf8' }} />
                                <span>Rename Workspace</span>
                              </button>

                              <div style={{ height: '1px', background: t.colors.border.subtle, margin: '2px 0' }} />

                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenWsId(null);
                                  onCloseWorkspace(ws.id);
                                }}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '8px',
                                  padding: '6px 10px',
                                  borderRadius: '5px',
                                  background: 'transparent',
                                  border: 'none',
                                  color: '#ef4444',
                                  fontSize: '11px',
                                  cursor: 'pointer',
                                  textAlign: 'left',
                                  width: '100%',
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(239, 68, 68, 0.12)'; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                              >
                                <X size={13} />
                                <span>Close Workspace</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* PANEL 2: TERMINALS */}
            {activeSidebarTab === 'terminals' && (
              <div
                role="tabpanel"
                id="sidebar-panel-terminals"
                aria-labelledby="sidebar-tab-terminals"
                style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
              >
                {/* Elevated Active Workspace Card + New Terminal CTA */}
                <div
                  style={{
                    padding: '8px 10px 6px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '7px',
                    flexShrink: 0,
                  }}
                >
                  {activeWorkspace && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '9px',
                        padding: '8px 9px',
                        borderRadius: '8px',
                        background: t.colors.bg.elevated,
                        border: `1px solid ${t.colors.border.primary}`,
                        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.22)',
                      }}
                    >
                      {renderWorkspaceAvatar(activeWorkspace, 30, true)}

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: '12.5px',
                            fontWeight: 600,
                            color: t.colors.text.primary,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            letterSpacing: '-0.1px',
                          }}
                          title={activeWorkspace.name}
                        >
                          {activeWorkspace.name}
                        </div>
                        <div
                          style={{
                            fontSize: '10px',
                            color: t.colors.text.muted,
                            fontFamily: t.fontFamily.mono,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            marginTop: '1px',
                            overflow: 'hidden',
                          }}
                        >
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={activeWorkspace.projectPath || undefined}
                          >
                            {activeWorkspace.projectPath ? baseName(activeWorkspace.projectPath) : 'No folder'}
                          </span>
                          <span style={{ opacity: 0.45 }}>·</span>
                          <span style={{ flexShrink: 0 }}>
                            {templateLabel(activeWorkspace.template as TemplateKey)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setActiveSidebarTab('workspaces')}
                        style={{
                          padding: '3px 9px',
                          borderRadius: '999px',
                          fontSize: '10.5px',
                          fontWeight: 600,
                          color: t.colors.accent.primary,
                          background: t.colors.accent.light,
                          border: `1px solid ${t.colors.accent.primary}45`,
                          cursor: 'pointer',
                          flexShrink: 0,
                          transition: 'all 0.14s ease',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.borderColor = t.colors.accent.primary;
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.borderColor = `${t.colors.accent.primary}45`;
                        }}
                      >
                        Switch
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={onAddTerminal}
                    title="Add terminal pane to active workspace"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px',
                      width: '100%',
                      height: '28px',
                      borderRadius: '6px',
                      background: 'linear-gradient(180deg, rgba(56, 189, 248, 0.16) 0%, rgba(56, 189, 248, 0.08) 100%)',
                      border: '1px solid rgba(56, 189, 248, 0.35)',
                      color: '#38bdf8',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
                      transition: 'all 0.14s ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = 'linear-gradient(180deg, rgba(56, 189, 248, 0.25) 0%, rgba(56, 189, 248, 0.14) 100%)';
                      e.currentTarget.style.borderColor = 'rgba(56, 189, 248, 0.6)';
                      e.currentTarget.style.color = '#7dd3fc';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'linear-gradient(180deg, rgba(56, 189, 248, 0.16) 0%, rgba(56, 189, 248, 0.08) 100%)';
                      e.currentTarget.style.borderColor = 'rgba(56, 189, 248, 0.35)';
                      e.currentTarget.style.color = '#38bdf8';
                    }}
                  >
                    <Plus size={13} />
                    <span>New Terminal</span>
                  </button>
                </div>

                {/* Terminals Scrollable List */}
                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: 'auto',
                    padding: '2px 10px 10px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '5px',
                    ...scrollbarStyle(t),
                  }}
                >
                  {terminalList.length === 0 ? (
                    <div
                      style={{
                        padding: '22px 12px',
                        fontSize: '11.5px',
                        color: t.colors.text.muted,
                        textAlign: 'center',
                        fontStyle: 'italic',
                      }}
                    >
                      No active terminals in workspace
                    </div>
                  ) : (
                    terminalList.map(({ tty, label, cli, status, statusLabelInfo, duration }) => {
                      const isActive = tty === focusedTerminal;
                      const isEditing = editingTerminalId === tty;
                      const isHovered = hoveredTty === tty;
                      const statusBadgeText =
                        status === 'running'
                          ? 'RUNNING'
                          : status === 'asking'
                            ? 'WAITING'
                            : status === 'over'
                              ? 'OVER'
                              : statusLabelInfo.text;
                      const subtitleParts: string[] = [cli || 'shell'];
                      if (status === 'running' && duration?.durationStr) {
                        subtitleParts.push(duration.durationStr);
                      } else if (status === 'asking' && duration?.durationStr) {
                        subtitleParts.push(duration.durationStr);
                      } else if (status === 'over' && duration?.durationStr) {
                        subtitleParts.push(duration.durationStr);
                      }

                      return (
                        <div
                          key={tty}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '7px 8px 7px 10px',
                            background: isActive
                              ? t.colors.bg.active
                              : isHovered
                                ? t.colors.bg.hover
                                : t.colors.bg.primary,
                            border: `1px solid ${
                              isActive
                                ? `${t.colors.accent.primary}55`
                                : isHovered
                                  ? t.colors.border.primary
                                  : t.colors.border.subtle
                            }`,
                            cursor: 'pointer',
                            borderRadius: '7px',
                            transition: 'all 0.12s ease',
                            position: 'relative',
                            flexShrink: 0,
                            boxShadow: isActive ? '0 1px 4px rgba(0, 0, 0, 0.25)' : 'none',
                          }}
                          onMouseEnter={() => setHoveredTty(tty)}
                          onMouseLeave={() => setHoveredTty(null)}
                          onClick={() => onSelectTerminal?.(tty)}
                          title={`${label} · ${cli || 'shell'} (${tty})\nStatus: ${statusLabelInfo.text}${
                            status === 'running'
                              ? `\nStarted: ${duration.startTimeFormatted}\nDuration: ${duration.durationStr}`
                              : status === 'asking'
                                ? `\nWaiting: ${duration.durationStr}`
                                : (duration as any)?.lastTaskDurationStr
                                  ? `\nLast Task: ${(duration as any).lastTaskDurationStr}${duration.endTimeFormatted ? ` (ended ${duration.endTimeFormatted})` : ''}`
                                  : status === 'stopped'
                                    ? '\n(Idle)'
                                    : ''
                          }`}
                        >
                          {/* Crisp left accent bar on focused terminal */}
                          {isActive && (
                            <span
                              style={{
                                position: 'absolute',
                                left: 0,
                                top: '5px',
                                bottom: '5px',
                                width: '3px',
                                borderRadius: '0 3px 3px 0',
                                background: t.colors.accent.primary,
                                boxShadow: '0 0 8px rgba(56, 189, 248, 0.45)',
                              }}
                            />
                          )}

                          {/* 24x24 CLI Icon Badge + anchored live status dot */}
                          <div
                            style={{
                              position: 'relative',
                              width: '24px',
                              height: '24px',
                              borderRadius: '6px',
                              background: t.colors.bg.elevated,
                              border: `1px solid ${t.colors.border.subtle}`,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            {cli && ['zsh', 'bash', 'sh'].includes(cli) ? (
                              <Terminal
                                size={12}
                                style={{
                                  opacity: 0.85,
                                  color: isActive ? t.colors.accent.primary : t.colors.text.secondary,
                                }}
                              />
                            ) : (
                              <CliLogo cli={cli} size={13} />
                            )}
                            <span
                              style={{
                                position: 'absolute',
                                right: '-2px',
                                bottom: '-2px',
                                width: '7px',
                                height: '7px',
                                borderRadius: '50%',
                                background: statusLabelInfo.color,
                                border: `1.5px solid ${t.colors.bg.secondary}`,
                                boxShadow:
                                  status === 'running' || status === 'asking'
                                    ? `0 0 5px ${statusLabelInfo.color}99`
                                    : 'none',
                              }}
                            />
                          </div>

                          {/* Terminal title + CLI/duration subtitle OR inline rename input */}
                          {isEditing ? (
                            <input
                              autoFocus
                              value={terminalNameDraft}
                              onChange={(e) => setTerminalNameDraft?.(e.target.value)}
                              onBlur={() => commitRenameTerminal?.(tty)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRenameTerminal?.(tty);
                                if (e.key === 'Escape') {
                                  onCancelRenameTerminal?.();
                                }
                              }}
                              onClick={(e) => e.stopPropagation()}
                              style={{
                                ...inputBase(t),
                                flex: 1,
                                height: '24px',
                                fontSize: '11.5px',
                                padding: '2px 6px',
                              }}
                            />
                          ) : (
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div
                                style={{
                                  fontSize: '12px',
                                  fontWeight: isActive ? 600 : 500,
                                  color: isActive ? t.colors.text.primary : t.colors.text.secondary,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  letterSpacing: '-0.1px',
                                  lineHeight: '15px',
                                }}
                              >
                                {label}
                              </div>
                              <div
                                style={{
                                  fontSize: '10px',
                                  fontFamily: t.fontFamily.mono,
                                  color: t.colors.text.muted,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  lineHeight: '13px',
                                  marginTop: '1px',
                                }}
                              >
                                {subtitleParts.join(' · ')}
                              </div>
                            </div>
                          )}

                          {/* Right-aligned fixed slot: Status badge at rest, Action icons on hover (zero layout shift) */}
                          {!isEditing && (
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'flex-end',
                                minWidth: '58px',
                                flexShrink: 0,
                              }}
                            >
                              {isHovered ? (
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '2px',
                                  }}
                                >
                                  <button
                                    type="button"
                                    style={{
                                      width: '20px',
                                      height: '20px',
                                      borderRadius: '4px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      background: 'transparent',
                                      border: 'none',
                                      color: t.colors.text.muted,
                                      cursor: 'pointer',
                                      padding: 0,
                                    }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onRenameTerminal?.(tty, label);
                                    }}
                                    onMouseEnter={(e) => {
                                      e.currentTarget.style.background = t.colors.bg.elevated;
                                      e.currentTarget.style.color = t.colors.text.primary;
                                    }}
                                    onMouseLeave={(e) => {
                                      e.currentTarget.style.background = 'transparent';
                                      e.currentTarget.style.color = t.colors.text.muted;
                                    }}
                                    title="Rename terminal"
                                  >
                                    <Pencil size={11} />
                                  </button>
                                  {onSetViewMode && (
                                    <button
                                      type="button"
                                      style={{
                                        width: '20px',
                                        height: '20px',
                                        borderRadius: '4px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        background: 'transparent',
                                        border: 'none',
                                        color: t.colors.text.muted,
                                        cursor: 'pointer',
                                        padding: 0,
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onSelectTerminal?.(tty);
                                        onSetViewMode('split');
                                      }}
                                      onMouseEnter={(e) => {
                                        e.currentTarget.style.background = t.colors.bg.elevated;
                                        e.currentTarget.style.color = t.colors.text.primary;
                                      }}
                                      onMouseLeave={(e) => {
                                        e.currentTarget.style.background = 'transparent';
                                        e.currentTarget.style.color = t.colors.text.muted;
                                      }}
                                      title="Split view"
                                    >
                                      <Columns2 size={11} />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    style={{
                                      width: '20px',
                                      height: '20px',
                                      borderRadius: '4px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      background: 'transparent',
                                      border: 'none',
                                      color: t.colors.text.muted,
                                      cursor: 'pointer',
                                      padding: 0,
                                    }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onCloseTerminal?.(tty);
                                    }}
                                    onMouseEnter={(e) => {
                                      e.currentTarget.style.background = 'rgba(239, 68, 68, 0.15)';
                                      e.currentTarget.style.color = '#f87171';
                                    }}
                                    onMouseLeave={(e) => {
                                      e.currentTarget.style.background = 'transparent';
                                      e.currentTarget.style.color = t.colors.text.muted;
                                    }}
                                    title="Close terminal"
                                  >
                                    <X size={12} />
                                  </button>
                                </div>
                              ) : (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    fontSize: '9px',
                                    fontWeight: 600,
                                    fontFamily: t.fontFamily.mono,
                                    letterSpacing: '0.02em',
                                    background:
                                      status === 'running'
                                        ? 'rgba(34, 197, 94, 0.14)'
                                        : status === 'asking'
                                          ? 'rgba(245, 158, 11, 0.16)'
                                          : 'rgba(148, 163, 184, 0.12)',
                                    border: `1px solid ${
                                      status === 'running'
                                        ? 'rgba(34, 197, 94, 0.3)'
                                        : status === 'asking'
                                          ? 'rgba(245, 158, 11, 0.35)'
                                          : 'rgba(148, 163, 184, 0.22)'
                                    }`,
                                    color:
                                      status === 'running'
                                        ? '#4ade80'
                                        : status === 'asking'
                                          ? '#fbbf24'
                                          : statusLabelInfo.color,
                                    lineHeight: '12px',
                                  }}
                                >
                                  {statusBadgeText}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* PANEL 3: FILES */}
            {activeSidebarTab === 'files' && (
              <div
                role="tabpanel"
                id="sidebar-panel-files"
                aria-labelledby="sidebar-tab-files"
                style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
              >
                {/* Elevated Active Workspace Header Card + File CRUD Toolbar + Search */}
                <div
                  style={{
                    padding: '8px 10px 6px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                    flexShrink: 0,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '7px 8px',
                      borderRadius: '8px',
                      background: t.colors.bg.elevated,
                      border: `1px solid ${t.colors.border.primary}`,
                      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.22)',
                    }}
                  >
                    {activeWorkspace ? (
                      renderWorkspaceAvatar(activeWorkspace, 28, true)
                    ) : (
                      <Folder size={16} style={{ color: t.colors.accent.primary, flexShrink: 0 }} />
                    )}

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: '12px',
                          fontWeight: 600,
                          color: t.colors.text.primary,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={activeWorkspace?.name || 'Project Files'}
                      >
                        {activeWorkspace?.name || 'Project Files'}
                      </div>
                      <div
                        style={{
                          fontSize: '10px',
                          fontFamily: t.fontFamily.mono,
                          color: t.colors.text.muted,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={activeWorkspace?.projectPath || 'No project folder selected'}
                      >
                        {activeWorkspace?.projectPath ? baseName(activeWorkspace.projectPath) : 'No project folder'}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
                      <button
                        type="button"
                        onClick={() => startCreateItem('file')}
                        title="New file"
                        disabled={!activeWorkspace?.projectPath}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: '22px',
                          height: '22px',
                          borderRadius: '5px',
                          background: 'transparent',
                          border: 'none',
                          color: t.colors.text.secondary,
                          cursor: activeWorkspace?.projectPath ? 'pointer' : 'default',
                          opacity: activeWorkspace?.projectPath ? 1 : 0.4,
                          padding: 0,
                          transition: 'all 0.14s ease',
                        }}
                        onMouseEnter={(e) => {
                          if (activeWorkspace?.projectPath) {
                            e.currentTarget.style.background = t.colors.bg.hover;
                            e.currentTarget.style.color = t.colors.text.primary;
                          }
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'transparent';
                          e.currentTarget.style.color = t.colors.text.secondary;
                        }}
                      >
                        <FilePlus size={13} />
                      </button>

                      <button
                        type="button"
                        onClick={() => startCreateItem('folder')}
                        title="New folder"
                        disabled={!activeWorkspace?.projectPath}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: '22px',
                          height: '22px',
                          borderRadius: '5px',
                          background: 'transparent',
                          border: 'none',
                          color: t.colors.text.secondary,
                          cursor: activeWorkspace?.projectPath ? 'pointer' : 'default',
                          opacity: activeWorkspace?.projectPath ? 1 : 0.4,
                          padding: 0,
                          transition: 'all 0.14s ease',
                        }}
                        onMouseEnter={(e) => {
                          if (activeWorkspace?.projectPath) {
                            e.currentTarget.style.background = t.colors.bg.hover;
                            e.currentTarget.style.color = t.colors.text.primary;
                          }
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'transparent';
                          e.currentTarget.style.color = t.colors.text.secondary;
                        }}
                      >
                        <FolderPlus size={13} />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRefreshProjectFiles();
                        }}
                        title="Refresh project files"
                        disabled={isRefreshingFiles || !activeWorkspace?.projectPath}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: '22px',
                          height: '22px',
                          borderRadius: '5px',
                          background: 'transparent',
                          border: 'none',
                          color: t.colors.text.secondary,
                          cursor: activeWorkspace?.projectPath ? 'pointer' : 'default',
                          opacity: activeWorkspace?.projectPath ? 1 : 0.4,
                          padding: 0,
                          transition: 'all 0.14s ease',
                        }}
                        onMouseEnter={(e) => {
                          if (activeWorkspace?.projectPath) {
                            e.currentTarget.style.background = t.colors.bg.hover;
                            e.currentTarget.style.color = t.colors.text.primary;
                          }
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'transparent';
                          e.currentTarget.style.color = t.colors.text.secondary;
                        }}
                      >
                        <RefreshCw size={12} className={isRefreshingFiles ? 'spin' : ''} />
                      </button>
                    </div>
                  </div>

                  {/* File Search Input */}
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <Search
                      size={12}
                      style={{
                        position: 'absolute',
                        left: '8px',
                        color: t.colors.text.muted,
                        pointerEvents: 'none',
                        opacity: 0.65,
                      }}
                    />
                    <input
                      type="text"
                      value={fileSearchQuery}
                      onChange={(e) => setFileSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setFileSearchQuery('');
                        } else if (e.key === 'Enter' && searchResults.length > 0) {
                          const top = searchResults[0];
                          if (top.is_dir) {
                            navigateTo(top.path);
                            setFileSearchQuery('');
                          } else {
                            onOpenFile(top.path, top.name);
                          }
                        }
                      }}
                      placeholder="Search files..."
                      style={{
                        width: '100%',
                        height: '26px',
                        background: t.colors.bg.primary,
                        border: `1px solid ${t.colors.border.subtle || t.colors.border.primary}`,
                        borderRadius: '6px',
                        paddingLeft: '26px',
                        paddingRight: fileSearchQuery ? '24px' : '8px',
                        fontSize: '11.5px',
                        color: t.colors.text.primary,
                        outline: 'none',
                        boxSizing: 'border-box',
                        fontFamily: 'inherit',
                        transition: 'border-color 0.15s ease',
                      }}
                      onFocus={(e) => {
                        e.currentTarget.style.borderColor = t.colors.accent.primary;
                      }}
                      onBlur={(e) => {
                        e.currentTarget.style.borderColor = t.colors.border.subtle || t.colors.border.primary;
                      }}
                    />
                    {fileSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setFileSearchQuery('')}
                        style={{
                          position: 'absolute',
                          right: '6px',
                          background: 'transparent',
                          border: 'none',
                          padding: '2px',
                          cursor: 'pointer',
                          color: t.colors.text.muted,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                        title="Clear search"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>

                  {/* Compact Open Files Strip (non-accordion, only when files are open) */}
                  {openFiles && openFiles.length > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        overflowX: 'auto',
                        paddingBottom: '2px',
                      }}
                    >
                      {openFiles.map((f) => {
                        const isActiveOpen = f.path === activeFile;
                        return (
                          <div
                            key={f.path}
                            onClick={() => onOpenFile(f.path, f.name)}
                            title={f.path}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '2px 6px',
                              borderRadius: '5px',
                              fontSize: '10.5px',
                              cursor: 'pointer',
                              flexShrink: 0,
                              maxWidth: '130px',
                              background: isActiveOpen ? t.colors.bg.active : t.colors.bg.primary,
                              border: `1px solid ${isActiveOpen ? t.colors.accent.primary + '55' : t.colors.border.subtle}`,
                              color: isActiveOpen ? t.colors.text.primary : t.colors.text.secondary,
                            }}
                          >
                            {f.dirty ? (
                              <span style={{ color: t.colors.warning.primary, fontSize: '8px' }}>●</span>
                            ) : (
                              <FileIcon name={f.name} size={11} />
                            )}
                            <span
                              style={{
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                fontWeight: isActiveOpen ? 500 : 400,
                              }}
                            >
                              {f.name}
                            </span>
                            {onCloseFile && (
                              <span
                                role="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onCloseFile(f.path);
                                }}
                                title="Close file"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  color: t.colors.text.muted,
                                  cursor: 'pointer',
                                }}
                              >
                                <X size={10} />
                              </span>
                            )}
                          </div>
                        );
                      })}
                      {activeFile && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenFile(
                              activeFile,
                              openFiles.find((f) => f.path === activeFile)?.name || baseName(activeFile),
                            )
                          }
                          title={`Open ${activeFile} in editor window`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: '22px',
                            height: '22px',
                            borderRadius: '5px',
                            background: t.colors.bg.elevated,
                            border: `1px solid ${t.colors.border.subtle}`,
                            color: t.colors.accent.primary,
                            cursor: 'pointer',
                            flexShrink: 0,
                          }}
                        >
                          <AppWindow size={11} />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* File Tree Scrollable Body */}
                <div
                  className={`fb-tree${dragOverTree ? ' drag-over' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
                    setDragOverTree(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDragOverTree(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDragOverTree(false);
                    const paths = extractDropPaths(e.dataTransfer);
                    if (paths.length > 0) {
                      if (onToast) onToast(`Received ${paths.length} file(s) in project folder`);
                      if (fileTreePath) navigateTo(fileTreePath);
                    }
                  }}
                  style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: 'auto',
                    position: 'relative',
                    padding: '2px 6px 10px',
                    borderRadius: '6px',
                    ...scrollbarStyle(t),
                  }}
                >
                  {dragOverTree && (
                    <div className="fb-drop-overlay">
                      <span>📂 Drop files here</span>
                    </div>
                  )}

                  {fileSearchQuery.trim() ? (
                    <>
                      <div
                        style={{
                          padding: '2px 8px 4px',
                          fontSize: '10px',
                          color: t.colors.text.muted,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          borderBottom: `1px solid ${t.colors.border.subtle || t.colors.border.primary}`,
                          marginBottom: '2px',
                        }}
                      >
                        <span>
                          {isSearchingFiles
                            ? 'Searching...'
                            : `${searchResults.length} ${searchResults.length === 1 ? 'result' : 'results'}`}
                        </span>
                      </div>

                      {searchResults.length === 0 && !isSearchingFiles && (
                        <div
                          style={{
                            padding: '12px 10px',
                            fontSize: '11px',
                            color: t.colors.text.muted,
                            fontStyle: 'italic',
                            textAlign: 'center',
                          }}
                        >
                          No files found matching &quot;{fileSearchQuery}&quot;
                        </div>
                      )}

                      {searchResults.map((item) =>
                        renderFileRow(item.name, item.path, item.is_dir, item.rel_path, 'search')
                      )}
                    </>
                  ) : (
                    <>
                      {/* Up one level */}
                      {fileTreePath && fileTreePath !== rootPathRef.current && (
                        <button
                          type="button"
                          onClick={goUp}
                          title={fileTreePath}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            width: '100%',
                            padding: '4px 8px 4px 12px',
                            background: 'transparent',
                            border: 'none',
                            fontSize: '11px',
                            color: t.colors.text.secondary,
                            cursor: 'pointer',
                            textAlign: 'left',
                            borderRadius: '4px',
                            transition: 'background 0.12s ease',
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.background = t.colors.bg.hover;
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.background = 'transparent';
                          }}
                        >
                          <span style={{ fontSize: '11px' }}>↑</span>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {baseName(fileTreePath)}
                          </span>
                        </button>
                      )}

                      {/* Inline Create File / Folder Row */}
                      {creatingItem && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '4px 6px 4px 10px',
                            marginBottom: '3px',
                            borderRadius: '5px',
                            background: t.colors.bg.active,
                            border: `1px solid ${t.colors.accent.primary}66`,
                          }}
                        >
                          {creatingItem.kind === 'folder' ? (
                            <FolderPlus size={13} style={{ color: t.colors.accent.primary, flexShrink: 0 }} />
                          ) : (
                            <FilePlus size={13} style={{ color: t.colors.accent.primary, flexShrink: 0 }} />
                          )}
                          <input
                            autoFocus
                            value={createNameDraft}
                            onChange={(e) => setCreateNameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitCreateItem();
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setCreatingItem(null);
                                setCreateNameDraft('');
                              }
                            }}
                            placeholder={creatingItem.kind === 'file' ? 'New file name...' : 'New folder name...'}
                            style={{
                              ...inputBase(t),
                              flex: 1,
                              minWidth: 0,
                              height: '22px',
                              fontSize: '11.5px',
                              padding: '2px 6px',
                            }}
                          />
                          <button
                            type="button"
                            disabled={crudBusy}
                            onClick={commitCreateItem}
                            title="Create"
                            style={{
                              width: '20px',
                              height: '20px',
                              borderRadius: '4px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: 'rgba(34, 197, 94, 0.16)',
                              border: '1px solid rgba(34, 197, 94, 0.35)',
                              color: '#4ade80',
                              cursor: 'pointer',
                              padding: 0,
                              flexShrink: 0,
                            }}
                          >
                            <Check size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCreatingItem(null);
                              setCreateNameDraft('');
                            }}
                            title="Cancel"
                            style={{
                              width: '20px',
                              height: '20px',
                              borderRadius: '4px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: 'transparent',
                              border: 'none',
                              color: t.colors.text.muted,
                              cursor: 'pointer',
                              padding: 0,
                              flexShrink: 0,
                            }}
                          >
                            <X size={11} />
                          </button>
                        </div>
                      )}

                      {fileTree.length === 0 && !creatingItem && (
                        <div
                          style={{
                            padding: '12px',
                            fontSize: '11px',
                            color: t.colors.text.muted,
                            fontStyle: 'italic',
                          }}
                        >
                          {activeWorkspace?.projectPath ? 'Loading directory...' : 'No project folder selected'}
                        </div>
                      )}

                      {[...fileTree]
                        .sort((a, b) => (b.is_dir ? 1 : 0) - (a.is_dir ? 1 : 0) || a.name.localeCompare(b.name))
                        .map((entry) => {
                          const fullPath = fileTreePath ? `${fileTreePath}/${entry.name}` : entry.name;
                          return renderFileRow(entry.name, fullPath, entry.is_dir, undefined, 'tree');
                        })}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ── Compact Single-Row Footer (Backend status left, Settings right) ── */}
          <div
            style={{
              padding: '7px 10px',
              borderTop: `1px solid ${t.colors.border.primary}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              background: t.colors.bg.secondary,
              flexShrink: 0,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '7px',
                minWidth: 0,
                color: connected ? '#22c55e' : '#ef4444',
              }}
              title={connected ? 'Backend Connected' : 'Backend Disconnected'}
            >
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  background: 'currentColor',
                  boxShadow: connected
                    ? '0 0 6px rgba(34, 197, 94, 0.6)'
                    : '0 0 6px rgba(239, 68, 68, 0.6)',
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontWeight: 500,
                  fontSize: '11px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {connected ? 'Backend Connected' : 'Backend Disconnected'}
              </span>
            </div>

            <button
              type="button"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '5px 8px',
                borderRadius: '5px',
                background: view === 'settings' ? t.colors.accent.light : 'transparent',
                border:
                  view === 'settings'
                    ? `1px solid ${t.colors.accent.primary}50`
                    : '1px solid transparent',
                color: view === 'settings' ? t.colors.accent.primary : t.colors.text.secondary,
                fontWeight: view === 'settings' ? 600 : 500,
                fontSize: '11px',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                flexShrink: 0,
              }}
              onClick={() => onView('settings')}
              onMouseEnter={(e) => {
                if (view !== 'settings') {
                  e.currentTarget.style.background = t.colors.bg.hover;
                  e.currentTarget.style.color = t.colors.text.primary;
                }
              }}
              onMouseLeave={(e) => {
                if (view !== 'settings') {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = t.colors.text.secondary;
                }
              }}
              title="Account Details, Plans & Settings"
            >
              <Settings size={13} />
              <span>Settings</span>
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
