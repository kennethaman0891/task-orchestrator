// tto — Antigravity IDE View
'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import type { UnifiedTerminal } from '@/types';
import type { Workspace } from '@/lib/workspace';
import {
  listFiles,
  getFile,
  putFile,
  createFile,
  createDir,
  deleteFile,
  deleteDir,
  renameFile,
  getGitStatus,
  searchProjectFiles,
  startFileWatcher,
  type GitStatus,
  type FileSearchResult,
} from '@/lib/api';
import { baseName, isImageFile, isVideoFile, isAudioFile, isBinaryFile, getLanguage } from '@/lib/format';
import { buttonBase, buttonSize, buttonVariant, inputBase, scrollbarStyle, getTerminalSurfaceBg } from '@/lib/theme';
import { CodeEditor } from '@/components/editor/CodeEditor';
import { ImageViewer } from '@/components/editor/ImageViewer';
import { VideoViewer } from '@/components/editor/VideoViewer';
import { BinaryViewer } from '@/components/editor/BinaryViewer';
import { TerminalAnchor } from '@/components/terminal/TerminalPool';
import { CliLogo } from '@/lib/cliLogos';
import { TerminalManager } from '@/terminal/TerminalManager';
import {
  ChevronRight,
  ChevronDown,
  Plus,
  RefreshCw,
  Search,
  Terminal as TerminalIcon,
  ChevronUp,
  Maximize2,
  Minimize2,
  X,
  GitBranch,
  Code2,
  Trash2,
  Edit2,
  FilePlus,
  FolderPlus,
  FolderOpen,
  FolderMinus,
  FileUp,
} from 'lucide-react';
import { open as openDialog, confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import { tauri, isTauri } from '@/lib/tauri';
import { FolderIcon, FileIcon } from '@/lib/treeIcons';

interface Props {
  activeWorkspace?: Workspace;
  workspaces: Workspace[];
  terminals?: Record<string, UnifiedTerminal>;
  openFiles: { path: string; name: string; dirty?: boolean }[];
  activeFile: string | null;
  onOpenFile: (path: string, name: string) => void;
  onCloseFile: (path: string) => void;
  onToast: (msg: string, error?: boolean) => void;
  onSaveFile?: (path: string, content: string) => Promise<void>;
  onMarkDirty?: (path: string, dirty: boolean) => void;
  onAddIdeTerminal?: () => Promise<string | undefined>;
  onRemoveIdeTerminal?: (tty: string) => void;
  onSetProjectPath?: (path: string) => void;
}

interface TreeNode {
  name: string;
  path: string;
  is_dir: boolean;
  size: number | null;
  mtime: number;
  children?: TreeNode[];
  loaded?: boolean;
}

export function IDEView({
  activeWorkspace,
  workspaces: _workspaces,
  terminals = {},
  openFiles,
  activeFile,
  onOpenFile,
  onCloseFile,
  onToast,
  onSaveFile,
  onMarkDirty,
  onAddIdeTerminal,
  onRemoveIdeTerminal,
  onSetProjectPath,
}: Props) {
  const { theme: t } = useTheme();

  // Root project path for the explorer
  const rootPath = activeWorkspace?.projectPath || '';

  // ── Explorer state ──
  const [treeData, setTreeData] = useState<TreeNode[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [searchFilter, setSearchFilter] = useState('');
  const [searchResults, setSearchResults] = useState<FileSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [loadingTree, setLoadingTree] = useState(false);
  const [creatingItem, setCreatingItem] = useState<{ parentPath: string; isDir: boolean } | null>(
    null,
  );
  const [newItemName, setNewItemName] = useState('');
  const [renamingItem, setRenamingItem] = useState<{ path: string; oldName: string } | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [gitStatus, setGitStatus] = useState<GitStatus | null>(null);
  const [explorerWidth, setExplorerWidth] = useState(250);
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });

  // ── Editor file content ──
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [forceRawText, setForceRawText] = useState<string | null>(null);
  const [detectedBinaryFiles, setDetectedBinaryFiles] = useState<Set<string>>(new Set());

  // ── Bottom terminal dock state ──
  const [terminalDockOpen, setTerminalDockOpen] = useState(true);
  const [terminalDockHeight, setTerminalDockHeight] = useState(240);
  const [terminalMaximized, setTerminalMaximized] = useState(false);

  // ── Dedicated IDE Terminal State (isolated from workspace/grid panes) ──
  const idePanes = useMemo(() => {
    return activeWorkspace?.idePanes || [];
  }, [activeWorkspace?.idePanes]);

  const availableSessionIds = useMemo(() => {
    return idePanes.map((p) => p.tty).filter((tty): tty is string => !!tty);
  }, [idePanes]);

  const [selectedIdeTerminalId, setSelectedIdeTerminalId] = useState<string | null>(null);

  const activeTerminalId = useMemo(() => {
    if (selectedIdeTerminalId && availableSessionIds.includes(selectedIdeTerminalId)) {
      return selectedIdeTerminalId;
    }
    return availableSessionIds[0] ?? null;
  }, [selectedIdeTerminalId, availableSessionIds]);

  // Auto-initialize dedicated IDE terminal if none exists for this workspace
  useEffect(() => {
    if (availableSessionIds.length === 0 && onAddIdeTerminal) {
      onAddIdeTerminal().then((sid) => {
        if (sid) setSelectedIdeTerminalId(sid);
      });
    }
  }, [availableSessionIds.length, onAddIdeTerminal]);

  const openFilesRef = useRef(openFiles);
  useEffect(() => {
    openFilesRef.current = openFiles;
  }, [openFiles]);

  const treeDataRef = useRef<TreeNode[]>(treeData);
  useEffect(() => {
    treeDataRef.current = treeData;
  }, [treeData]);

  // Debounced recursive project search
  useEffect(() => {
    const q = searchFilter.trim();
    if (!q) {
      setSearchResults([]);
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    const lower = q.toLowerCase();

    if (!rootPath) {
      const matches = openFilesRef.current
        .filter((f) => f.name.toLowerCase().includes(lower))
        .map((f) => ({
          name: f.name,
          path: f.path,
          rel_path: f.name,
          is_dir: false,
        }));
      setSearchResults(matches);
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    // Immediate local matches from already-loaded tree nodes for 0ms feedback
    const cleanRoot = rootPath.replace(/\/+$/, '');
    const localMatches: FileSearchResult[] = [];
    const seenPaths = new Set<string>();
    const collectLocal = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        const rel = n.path.startsWith(`${cleanRoot}/`)
          ? n.path.slice(cleanRoot.length + 1)
          : n.name;
        if (
          !seenPaths.has(n.path) &&
          (n.name.toLowerCase().includes(lower) || rel.toLowerCase().includes(lower))
        ) {
          seenPaths.add(n.path);
          localMatches.push({
            name: n.name,
            path: n.path,
            rel_path: rel,
            is_dir: n.is_dir,
          });
        }
        if (n.children && n.children.length > 0) {
          collectLocal(n.children);
        }
      }
    };
    collectLocal(treeDataRef.current);
    setSearchResults(localMatches);
    setSearchError(null);

    let active = true;
    setIsSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchProjectFiles(rootPath, q, 100);
        if (active) {
          setSearchResults(res.results || []);
          setSearchError(null);
        }
      } catch (err: any) {
        console.error('Project search error:', err);
        if (active) {
          setSearchError(String(err?.message || 'Search failed'));
        }
      } finally {
        if (active) setIsSearching(false);
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchFilter, rootPath]);

  const expandedFoldersRef = useRef<Set<string>>(expandedFolders);
  useEffect(() => {
    expandedFoldersRef.current = expandedFolders;
  }, [expandedFolders]);

  const refreshSeqRef = useRef(0);

  // Load directory tree for a specific path
  const fetchDirectory = useCallback(
    async (dirPath: string, throwOnError = false): Promise<TreeNode[]> => {
      try {
        const res = await listFiles(dirPath);
        const base = dirPath.replace(/\/+$/, '');
        return (res.files || [])
          .map((f) => ({
            name: f.name,
            path: base ? `${base}/${f.name}` : f.name,
            is_dir: f.is_dir,
            size: f.size,
            mtime: f.mtime,
            children: f.is_dir ? [] : undefined,
            loaded: false,
          }))
          .sort((a, b) => {
            if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
            return a.name.localeCompare(b.name);
          });
      } catch (err) {
        if (throwOnError) throw err;
        return [];
      }
    },
    [],
  );

  // Refresh tree preserving all open/expanded folders (race-safe via sequence counter)
  const refreshTree = useCallback(
    async (opts?: { throwOnError?: boolean; expandedOverride?: Set<string> }) => {
      if (!rootPath) {
        setTreeData([]);
        return;
      }
      const seq = ++refreshSeqRef.current;
      const expanded = opts?.expandedOverride ?? expandedFoldersRef.current;
      setLoadingTree(true);
      try {
        const loadTreeRecursively = async (dirPath: string, isRoot: boolean): Promise<TreeNode[]> => {
          const nodes = await fetchDirectory(dirPath, isRoot && Boolean(opts?.throwOnError));
          return Promise.all(
            nodes.map(async (n) => {
              if (n.is_dir && expanded.has(n.path)) {
                const children = await loadTreeRecursively(n.path, false);
                return { ...n, children, loaded: true };
              }
              return n;
            }),
          );
        };
        const rootFiles = await loadTreeRecursively(rootPath, true);
        if (seq !== refreshSeqRef.current) return;
        setTreeData(rootFiles);
      } catch (err: any) {
        if (opts?.throwOnError) throw err;
        onToast(`Failed to load directory: ${err?.message || err}`, true);
      } finally {
        if (seq === refreshSeqRef.current) {
          setLoadingTree(false);
        }
      }
    },
    [rootPath, fetchDirectory, onToast],
  );

  // Refresh git status
  const refreshGit = useCallback(async () => {
    if (!rootPath) return;
    try {
      const status = await getGitStatus(rootPath);
      setGitStatus(status);
    } catch {
      setGitStatus(null);
    }
  }, [rootPath]);

  useEffect(() => {
    refreshTree();
    refreshGit();
  }, [refreshTree, refreshGit]);

  // Start backend file watcher + listen for live filesystem changes & window focus
  useEffect(() => {
    if (!rootPath) return;
    startFileWatcher(rootPath).catch(() => {});

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        refreshTree();
        refreshGit();
      }, 250);
    };

    const handleFilesChanged = () => {
      scheduleRefresh();
    };
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        scheduleRefresh();
      }
    };

    window.addEventListener('tto:files-changed', handleFilesChanged);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      window.removeEventListener('tto:files-changed', handleFilesChanged);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [rootPath, refreshTree, refreshGit]);

  // Native macOS Finder File Picker
  const handlePickFile = useCallback(async () => {
    try {
      let selected: string | null = null;
      if (isTauri()) {
        try {
          selected = await tauri.pickFile();
        } catch {
          const res = await openDialog({
            multiple: false,
            directory: false,
            title: 'Open File in Antigravity IDE',
          });
          selected = Array.isArray(res) ? res[0] : res;
        }
      } else {
        const input = document.createElement('input');
        input.type = 'file';
        input.onchange = (e) => {
          const file = (e.target as HTMLInputElement).files?.[0];
          if (file) {
            onOpenFile((file as any).path || file.name, file.name);
          }
        };
        input.click();
        return;
      }
      if (selected && typeof selected === 'string') {
        const name = baseName(selected);
        onOpenFile(selected, name);
        onToast(`Opened file: ${name}`);
      }
    } catch (err: any) {
      console.warn('[IDEView] Open file dialog error:', err);
      onToast(`Could not open file: ${err?.message || err}`, true);
    }
  }, [onOpenFile, onToast]);

  // Native macOS Finder Folder Picker
  const handlePickFolder = useCallback(async () => {
    try {
      let selected: string | null = null;
      if (isTauri()) {
        try {
          selected = await tauri.pickFolder();
        } catch {
          const res = await openDialog({
            directory: true,
            multiple: false,
            title: 'Open Project Folder in Antigravity IDE',
          });
          selected = Array.isArray(res) ? res[0] : res;
        }
      } else {
        const manual = window.prompt('Enter absolute project folder path:', rootPath || '/Users');
        if (manual && manual.trim()) {
          selected = manual.trim();
        }
      }
      if (selected && typeof selected === 'string') {
        onSetProjectPath?.(selected);
        onToast(`Opened project folder: ${baseName(selected)}`);
        refreshTree();
      }
    } catch (err: any) {
      console.warn('[IDEView] Open folder dialog error:', err);
      onToast(`Could not open folder: ${err?.message || err}`, true);
    }
  }, [onSetProjectPath, onToast, rootPath, refreshTree]);

  // Global shortcuts: Cmd+O (Open File from Finder)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handlePickFile();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handlePickFile]);

  // Toggle folder expansion and always fetch fresh contents on expand
  const toggleFolder = useCallback(
    async (folderPath: string) => {
      const wasExpanded = expandedFoldersRef.current.has(folderPath);
      const nextExpanded = new Set(expandedFoldersRef.current);
      if (wasExpanded) {
        nextExpanded.delete(folderPath);
      } else {
        nextExpanded.add(folderPath);
      }
      expandedFoldersRef.current = nextExpanded;
      setExpandedFolders(nextExpanded);

      if (wasExpanded) return;

      const children = await fetchDirectory(folderPath);
      const patchChildren = (nodes: TreeNode[]): TreeNode[] =>
        nodes.map((n) => {
          if (n.path === folderPath && n.is_dir) {
            return { ...n, children, loaded: true };
          }
          if (n.children && n.children.length > 0) {
            return { ...n, children: patchChildren(n.children) };
          }
          return n;
        });

      setTreeData((curr) => patchChildren(curr));
    },
    [fetchDirectory],
  );

  // Load content of active file
  useEffect(() => {
    if (!activeFile) {
      setFileContent(null);
      setFileError(null);
      setFileLoading(false);
      return;
    }
    if (isImageFile(activeFile) || isVideoFile(activeFile) || isAudioFile(activeFile)) {
      setFileContent(null);
      setFileError(null);
      setFileLoading(false);
      return;
    }
    if (isBinaryFile(activeFile) && forceRawText !== activeFile) {
      setFileContent(null);
      setFileError(null);
      setFileLoading(false);
      return;
    }

    let cancelled = false;
    setFileLoading(true);
    setFileError(null);

    getFile(activeFile)
      .then((res) => {
        if (!cancelled) {
          if (res.is_binary && forceRawText !== activeFile) {
            setDetectedBinaryFiles((prev) => new Set(prev).add(activeFile));
            setFileContent(null);
          } else {
            setFileContent(res.content ?? '');
          }
        }
      })
      .catch((err: any) => {
        if (!cancelled) setFileError(String(err?.message || err));
      })
      .finally(() => {
        if (!cancelled) setFileLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeFile, forceRawText]);

  const isBinary = Boolean(
    activeFile &&
    (isBinaryFile(activeFile) || detectedBinaryFiles.has(activeFile)) &&
    forceRawText !== activeFile,
  );

  // Save active file
  const handleSaveCurrentFile = useCallback(
    async (text?: string) => {
      if (!activeFile) return;
      const contentToSave = text !== undefined ? text : fileContent;
      if (contentToSave === null) return;
      try {
        if (onSaveFile) {
          await onSaveFile(activeFile, contentToSave);
        } else {
          await putFile(activeFile, contentToSave);
        }
        onMarkDirty?.(activeFile, false);
        onToast('File saved');
      } catch (err: any) {
        onToast(`Failed to save: ${err?.message || err}`, true);
      }
    },
    [activeFile, fileContent, onSaveFile, onMarkDirty, onToast],
  );

  // Start inline creation with project path validation
  const handleStartCreate = useCallback((isDir: boolean) => {
    if (!rootPath) {
      onToast('Please open a project folder first', true);
      handlePickFolder();
      return;
    }
    setCreatingItem((prev) => {
      if (prev && prev.isDir === isDir) {
        return null;
      }
      return { parentPath: rootPath, isDir };
    });
    setNewItemName('');
  }, [rootPath, onToast, handlePickFolder]);

  // Create new file or folder
  const handleCreateConfirm = useCallback(async () => {
    if (!creatingItem || !newItemName.trim()) return;
    const name = newItemName.trim();
    const parent = (creatingItem.parentPath || rootPath).replace(/\/+$/, '');
    if (!parent) {
      onToast('Cannot create item: project path is missing', true);
      return;
    }
    const fullPath = `${parent}/${name}`;
    try {
      if (creatingItem.isDir) {
        await createDir(fullPath);
        onToast(`Created folder "${name}"`);
      } else {
        await createFile(fullPath, '');
        onToast(`Created file "${name}"`);
        onOpenFile(fullPath, name);
      }
      setCreatingItem(null);
      setNewItemName('');

      // Auto-expand parent folder (and intermediate ancestors) so the new item is immediately visible
      const nextExpanded = new Set(expandedFoldersRef.current);
      const cleanRoot = rootPath.replace(/\/+$/, '');
      if (parent && parent !== cleanRoot) {
        let cur = parent;
        while (cur && cur.length >= cleanRoot.length && cur !== cleanRoot) {
          nextExpanded.add(cur);
          const idx = cur.lastIndexOf('/');
          if (idx <= 0) break;
          cur = cur.slice(0, idx);
        }
      }
      expandedFoldersRef.current = nextExpanded;
      setExpandedFolders(nextExpanded);

      await Promise.all([refreshTree({ expandedOverride: nextExpanded }), refreshGit()]);
      window.dispatchEvent(new CustomEvent('tto:files-changed', { detail: { path: fullPath, event: 'created' } }));
    } catch (err: any) {
      onToast(`Create failed: ${err?.message || err}`, true);
    }
  }, [creatingItem, newItemName, rootPath, onOpenFile, onToast, refreshTree, refreshGit]);

  // Manual refresh with full feedback
  const handleManualRefresh = useCallback(async () => {
    try {
      const tasks: Promise<unknown>[] = [refreshTree({ throwOnError: true }), refreshGit()];
      if (searchFilter.trim() && rootPath) {
        tasks.push(
          searchProjectFiles(rootPath, searchFilter.trim(), 100).then((res) => {
            setSearchResults(res.results || []);
          }),
        );
      }
      await Promise.all(tasks);
      onToast('Explorer refreshed');
    } catch (err: any) {
      onToast(`Refresh failed: ${err?.message || err}`, true);
    }
  }, [refreshTree, refreshGit, searchFilter, rootPath, onToast]);

  // Reveal and expand a folder selected from search results
  const handleRevealSearchFolder = useCallback(
    async (folderPath: string) => {
      const nextExpanded = new Set(expandedFoldersRef.current);
      const cleanRoot = rootPath.replace(/\/+$/, '');
      const cleanTarget = folderPath.replace(/\/+$/, '');
      let cur = cleanTarget;
      while (cur && cur.length >= cleanRoot.length && cur !== cleanRoot) {
        nextExpanded.add(cur);
        const idx = cur.lastIndexOf('/');
        if (idx <= 0) break;
        cur = cur.slice(0, idx);
      }
      expandedFoldersRef.current = nextExpanded;
      setExpandedFolders(nextExpanded);
      setSearchFilter('');
      await refreshTree({ expandedOverride: nextExpanded });
    },
    [rootPath, refreshTree],
  );

  // Collapse all open folders in explorer
  const handleCollapseAll = useCallback(() => {
    const empty = new Set<string>();
    expandedFoldersRef.current = empty;
    setExpandedFolders(empty);
    onToast('Collapsed all folders');
  }, [onToast]);

  // Rename item
  const handleRenameConfirm = useCallback(async () => {
    if (!renamingItem || !renameDraft.trim()) return;
    const newName = renameDraft.trim();
    const oldPath = renamingItem.path;
    const parentDir = oldPath.slice(0, oldPath.lastIndexOf('/'));
    const newPath = parentDir ? `${parentDir}/${newName}` : newName;
    try {
      await renameFile(oldPath, newName);
      onToast(`Renamed to "${newName}"`);
      setRenamingItem(null);
      setRenameDraft('');

      const nextExpanded = new Set<string>();
      for (const p of expandedFoldersRef.current) {
        if (p === oldPath) nextExpanded.add(newPath);
        else if (p.startsWith(`${oldPath}/`)) nextExpanded.add(`${newPath}${p.slice(oldPath.length)}`);
        else nextExpanded.add(p);
      }
      expandedFoldersRef.current = nextExpanded;
      setExpandedFolders(nextExpanded);

      await Promise.all([refreshTree({ expandedOverride: nextExpanded }), refreshGit()]);
      window.dispatchEvent(new CustomEvent('tto:files-changed', { detail: { path: newPath, event: 'modified' } }));
    } catch (err: any) {
      onToast(`Rename failed: ${err?.message || err}`, true);
    }
  }, [renamingItem, renameDraft, onToast, refreshTree, refreshGit]);

  // Delete item (file or directory recursively)
  const handleDeleteItem = useCallback(
    async (path: string, name: string, isDir = false) => {
      const promptMsg = isDir
        ? `Are you sure you want to delete folder "${name}" and all of its contents?`
        : `Are you sure you want to delete "${name}"?`;
      let confirmed = false;
      if (isTauri()) {
        try {
          confirmed = await confirmDialog(promptMsg, { title: 'Confirm Delete', kind: 'warning' });
        } catch {
          confirmed = window.confirm(promptMsg);
        }
      } else {
        confirmed = window.confirm(promptMsg);
      }
      if (!confirmed) return;

      try {
        if (isDir) {
          await deleteDir(path);
        } else {
          await deleteFile(path);
        }
        onToast(`Deleted "${name}"`);

        // Close any open files matching this path or inside a deleted folder
        for (const f of openFiles) {
          if (f.path === path || (isDir && f.path.startsWith(`${path}/`))) {
            onCloseFile(f.path);
          }
        }
        if (activeFile === path || (isDir && activeFile?.startsWith(`${path}/`))) {
          onCloseFile(activeFile);
        }

        // Prune deleted directory paths from expandedFolders
        const nextExpanded = new Set<string>();
        for (const p of expandedFoldersRef.current) {
          if (p !== path && !p.startsWith(`${path}/`)) {
            nextExpanded.add(p);
          }
        }
        expandedFoldersRef.current = nextExpanded;
        setExpandedFolders(nextExpanded);

        await Promise.all([refreshTree({ expandedOverride: nextExpanded }), refreshGit()]);
        window.dispatchEvent(new CustomEvent('tto:files-changed', { detail: { path, event: 'deleted' } }));
      } catch (err: any) {
        onToast(`Delete failed: ${err?.message || err}`, true);
      }
    },
    [activeFile, openFiles, onCloseFile, onToast, refreshTree, refreshGit],
  );

  // Recursive Tree Node Renderer
  const renderNode = (node: TreeNode, depth = 0) => {
    const isExpanded = expandedFolders.has(node.path);
    const isCurrentFile = activeFile === node.path;

    return (
      <div key={node.path} style={{ display: 'flex', flexDirection: 'column' }}>
        <div
          className="ide-tree-row"
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: `4px 8px 4px ${8 + depth * 14}px`,
            fontSize: t.fontSize.sm,
            cursor: 'pointer',
            backgroundColor: isCurrentFile ? t.colors.accent.light : 'transparent',
            color: isCurrentFile ? t.colors.accent.primary : t.colors.text.primary,
            borderRadius: t.borderRadius.sm,
            gap: 6,
            userSelect: 'none',
            transition: `background-color ${t.transition.fast}`,
          }}
          onClick={() => {
            if (node.is_dir) {
              toggleFolder(node.path);
            } else {
              onOpenFile(node.path, node.name);
            }
          }}
        >
          {node.is_dir ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', opacity: 0.85 }}>
              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span style={{ marginLeft: 3 }}>
                <FolderIcon name={node.name} open={isExpanded} size={15} />
              </span>
            </span>
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', marginLeft: 14 }}>
              <FileIcon name={node.name} size={15} />
            </span>
          )}

          <span
            style={{
              flex: 1,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontFamily: node.is_dir ? 'inherit' : t.fontFamily.mono,
            }}
            title={node.path}
          >
            {node.name}
          </span>

          {/* Quick node action buttons (revealed on hover) */}
          <div
            className="ide-tree-actions"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {node.is_dir && (
              <>
                <button
                  type="button"
                  title="New File inside folder"
                  onClick={() => {
                    setCreatingItem({ parentPath: node.path, isDir: false });
                    setNewItemName('');
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'inherit',
                    padding: 2,
                    display: 'flex',
                  }}
                >
                  <FilePlus size={12} />
                </button>
                <button
                  type="button"
                  title="New Folder inside"
                  onClick={() => {
                    setCreatingItem({ parentPath: node.path, isDir: true });
                    setNewItemName('');
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'inherit',
                    padding: 2,
                    display: 'flex',
                  }}
                >
                  <FolderPlus size={12} />
                </button>
              </>
            )}
            <button
              type="button"
              title="Rename"
              onClick={() => {
                setRenamingItem({ path: node.path, oldName: node.name });
                setRenameDraft(node.name);
              }}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: 'inherit',
                padding: 2,
                display: 'flex',
              }}
            >
              <Edit2 size={12} />
            </button>
            <button
              type="button"
              title="Delete"
              onClick={() => handleDeleteItem(node.path, node.name, node.is_dir)}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: t.colors.danger.primary,
                padding: 2,
                display: 'flex',
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>

        {/* Directory children */}
        {node.is_dir && isExpanded && node.children && (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {node.children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  const activeLanguage = useMemo(() => {
    if (!activeFile) return 'Plain Text';
    return getLanguage(activeFile);
  }, [activeFile]);

  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        backgroundColor: t.colors.bg.primary,
        color: t.colors.text.primary,
      }}
    >
      {/* ── IDE Workspace Header ── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 14px',
          borderBottom: `1px solid ${t.colors.border.subtle}`,
          backgroundColor: t.colors.bg.secondary,
          fontSize: t.fontSize.xs,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Code2 size={15} style={{ color: t.colors.accent.primary }} />
          <span style={{ fontWeight: 600 }}>{activeWorkspace?.name || 'Antigravity IDE'}</span>
          {rootPath && (
            <span
              style={{
                color: t.colors.text.muted,
                fontFamily: t.fontFamily.mono,
                backgroundColor: t.colors.bg.tertiary,
                padding: '2px 8px',
                borderRadius: t.borderRadius.sm,
              }}
            >
              {rootPath}
            </span>
          )}
          {gitStatus?.branch && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                color: t.colors.accent.primary,
                backgroundColor: t.colors.accent.light,
                padding: '2px 8px',
                borderRadius: t.borderRadius.sm,
                fontWeight: 500,
              }}
            >
              <GitBranch size={12} />
              {gitStatus.branch}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            style={{
              ...buttonBase(t),
              ...buttonSize(t, 'sm'),
              ...buttonVariant(t, 'secondary'),
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              height: '26px',
            }}
            onClick={() => setTerminalDockOpen((v) => !v)}
            title="Toggle Bottom Terminal Dock"
          >
            <TerminalIcon size={12} />
            <span>Terminal</span>
            {terminalDockOpen ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
          </button>
        </div>
      </div>

      {/* ── Main IDE Content Split (Left File Tree, Center Code Editor) ── */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
        {/* Left: Project File Explorer */}
        <div
          style={{
            width: explorerWidth,
            borderRight: `1px solid ${t.colors.border.subtle}`,
            backgroundColor: t.colors.bg.secondary,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/* File Explorer Header */}
          <div
            style={{
              padding: '8px 10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderBottom: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <span
              style={{
                fontSize: t.fontSize.xs,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: t.colors.text.muted,
              }}
            >
              Explorer
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
              <button
                type="button"
                style={{
                  ...buttonBase(t),
                  ...buttonSize(t, 'sm'),
                  ...buttonVariant(t, 'ghost'),
                  padding: 3,
                  height: 'auto',
                }}
                title="Open File from Finder (⌘O)"
                onClick={handlePickFile}
              >
                <FileUp size={13} />
              </button>
              <button
                type="button"
                style={{
                  ...buttonBase(t),
                  ...buttonSize(t, 'sm'),
                  ...buttonVariant(t, 'ghost'),
                  padding: 3,
                  height: 'auto',
                }}
                title="Open Project Folder from Finder"
                onClick={handlePickFolder}
              >
                <FolderOpen size={13} />
              </button>
              <button
                type="button"
                style={{
                  ...buttonBase(t),
                  ...buttonSize(t, 'sm'),
                  ...buttonVariant(t, 'ghost'),
                  padding: 3,
                  height: 'auto',
                  backgroundColor: creatingItem && !creatingItem.isDir ? t.colors.accent.light : undefined,
                  color: creatingItem && !creatingItem.isDir ? t.colors.accent.primary : undefined,
                }}
                title="New File in Project (Root)"
                onClick={() => handleStartCreate(false)}
              >
                <FilePlus size={13} />
              </button>
              <button
                type="button"
                style={{
                  ...buttonBase(t),
                  ...buttonSize(t, 'sm'),
                  ...buttonVariant(t, 'ghost'),
                  padding: 3,
                  height: 'auto',
                  backgroundColor: creatingItem && creatingItem.isDir ? t.colors.accent.light : undefined,
                  color: creatingItem && creatingItem.isDir ? t.colors.accent.primary : undefined,
                }}
                title="New Folder in Project (Root)"
                onClick={() => handleStartCreate(true)}
              >
                <FolderPlus size={13} />
              </button>
              <button
                type="button"
                style={{
                  ...buttonBase(t),
                  ...buttonSize(t, 'sm'),
                  ...buttonVariant(t, 'ghost'),
                  padding: 3,
                  height: 'auto',
                }}
                title="Refresh Explorer"
                onClick={handleManualRefresh}
              >
                <RefreshCw size={13} className={loadingTree ? 'spin' : ''} />
              </button>
              {expandedFolders.size > 0 && (
                <button
                  type="button"
                  style={{
                    ...buttonBase(t),
                    ...buttonSize(t, 'sm'),
                    ...buttonVariant(t, 'ghost'),
                    padding: 3,
                    height: 'auto',
                  }}
                  title="Collapse All Folders"
                  onClick={handleCollapseAll}
                >
                  <FolderMinus size={13} />
                </button>
              )}
            </div>
          </div>

          {/* Quick Search */}
          <div style={{ padding: '6px 8px', borderBottom: `1px solid ${t.colors.border.subtle}` }}>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <Search
                size={12}
                style={{ position: 'absolute', left: 8, opacity: 0.5, pointerEvents: 'none' }}
              />
              <input
                type="text"
                placeholder="Search files in project..."
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchFilter('');
                  } else if (e.key === 'Enter' && searchResults.length > 0) {
                    const top = searchResults[0];
                    if (top.is_dir) {
                      handleRevealSearchFolder(top.path);
                    } else {
                      onOpenFile(top.path, top.name);
                    }
                  }
                }}
                style={{
                  ...inputBase(t),
                  padding: searchFilter ? '4px 26px 4px 26px' : '4px 8px 4px 26px',
                  fontSize: t.fontSize.xs,
                  width: '100%',
                  height: '26px',
                }}
              />
              {searchFilter && (
                <button
                  type="button"
                  onClick={() => setSearchFilter('')}
                  style={{
                    position: 'absolute',
                    right: 6,
                    background: 'none',
                    border: 'none',
                    padding: 2,
                    cursor: 'pointer',
                    color: t.colors.text.muted,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                  title="Clear search (Esc)"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          {/* Creation input modal / inline */}
          {creatingItem && (
            <div
              style={{
                padding: '6px 8px',
                backgroundColor: t.colors.bg.tertiary,
                borderBottom: `1px solid ${t.colors.border.subtle}`,
              }}
            >
              <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted, marginBottom: 4 }}>
                New {creatingItem.isDir ? 'Folder' : 'File'}
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <input
                  type="text"
                  autoFocus
                  placeholder={creatingItem.isDir ? 'folder_name' : 'filename.ext'}
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateConfirm();
                    if (e.key === 'Escape') setCreatingItem(null);
                  }}
                  style={{
                    ...inputBase(t),
                    flex: 1,
                    padding: '3px 6px',
                    fontSize: t.fontSize.xs,
                    height: '24px',
                  }}
                />
                <button
                  type="button"
                  style={{
                    ...buttonBase(t),
                    ...buttonSize(t, 'sm'),
                    ...buttonVariant(t, 'primary'),
                    height: '24px',
                    padding: '0 8px',
                  }}
                  onClick={handleCreateConfirm}
                >
                  OK
                </button>
                <button
                  type="button"
                  style={{
                    ...buttonBase(t),
                    ...buttonSize(t, 'sm'),
                    ...buttonVariant(t, 'ghost'),
                    height: '24px',
                    padding: '0 6px',
                  }}
                  onClick={() => setCreatingItem(null)}
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* Renaming inline prompt */}
          {renamingItem && (
            <div
              style={{
                padding: '6px 8px',
                backgroundColor: t.colors.bg.tertiary,
                borderBottom: `1px solid ${t.colors.border.subtle}`,
              }}
            >
              <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted, marginBottom: 4 }}>
                Rename: {renamingItem.oldName}
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <input
                  type="text"
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRenameConfirm();
                    if (e.key === 'Escape') setRenamingItem(null);
                  }}
                  style={{
                    ...inputBase(t),
                    flex: 1,
                    padding: '3px 6px',
                    fontSize: t.fontSize.xs,
                    height: '24px',
                  }}
                />
                <button
                  type="button"
                  style={{
                    ...buttonBase(t),
                    ...buttonSize(t, 'sm'),
                    ...buttonVariant(t, 'primary'),
                    height: '24px',
                    padding: '0 8px',
                  }}
                  onClick={handleRenameConfirm}
                >
                  OK
                </button>
                <button
                  type="button"
                  style={{
                    ...buttonBase(t),
                    ...buttonSize(t, 'sm'),
                    ...buttonVariant(t, 'ghost'),
                    height: '24px',
                    padding: '0 6px',
                  }}
                  onClick={() => setRenamingItem(null)}
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* Tree items & Search results */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0', ...scrollbarStyle(t) }}>
            {searchFilter.trim() ? (
              <div>
                <div
                  style={{
                    padding: '4px 10px',
                    fontSize: '11px',
                    color: t.colors.text.muted,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderBottom: `1px solid ${t.colors.border.subtle}`,
                    marginBottom: 4,
                  }}
                >
                  <span>
                    {isSearching
                      ? 'Searching...'
                      : searchError
                        ? 'Search error'
                        : `${searchResults.length} ${searchResults.length === 1 ? 'result' : 'results'}`}
                  </span>
                  {isSearching && <RefreshCw size={10} className="spin" />}
                </div>

                {searchError && !isSearching && (
                  <div
                    style={{
                      padding: '8px 12px',
                      fontSize: t.fontSize.xs,
                      color: t.colors.danger.primary,
                      borderBottom: `1px solid ${t.colors.border.subtle}`,
                    }}
                  >
                    {searchError}
                  </div>
                )}

                {searchResults.length === 0 && !isSearching && !searchError && (
                  <div
                    style={{
                      padding: '16px 12px',
                      textAlign: 'center',
                      fontSize: t.fontSize.xs,
                      color: t.colors.text.muted,
                    }}
                  >
                    No files found matching &quot;{searchFilter}&quot;
                  </div>
                )}

                {searchResults.map((item) => {
                  const isCurrent = !item.is_dir && activeFile === item.path;
                  const dirPart = item.rel_path.includes('/')
                    ? item.rel_path.substring(0, item.rel_path.lastIndexOf('/'))
                    : '';

                  return (
                    <div
                      key={item.path}
                      className="ide-tree-row"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        padding: '4px 8px',
                        fontSize: t.fontSize.xs,
                        cursor: 'pointer',
                        backgroundColor: isCurrent ? t.colors.accent.light : 'transparent',
                        color: isCurrent ? t.colors.accent.primary : t.colors.text.primary,
                        borderRadius: t.borderRadius.sm,
                        gap: 6,
                        userSelect: 'none',
                        transition: `background-color ${t.transition.fast}`,
                      }}
                      onClick={() => {
                        if (item.is_dir) {
                          handleRevealSearchFolder(item.path);
                        } else {
                          onOpenFile(item.path, item.name);
                        }
                      }}
                      title={item.path}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
                        {item.is_dir ? (
                          <FolderIcon name={item.name} open={false} size={15} />
                        ) : (
                          <FileIcon name={item.name} size={15} />
                        )}
                      </span>
                      <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                        <div
                          style={{
                            fontWeight: 500,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            fontFamily: t.fontFamily.mono,
                          }}
                        >
                          {item.name}
                        </div>
                        {dirPart && (
                          <div
                            style={{
                              fontSize: '10px',
                              color: t.colors.text.muted,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {dirPart}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                {treeData.length === 0 && !loadingTree && (
                  <div
                    style={{
                      padding: 16,
                      textAlign: 'center',
                      fontSize: t.fontSize.xs,
                      color: t.colors.text.muted,
                    }}
                  >
                    {rootPath
                      ? 'No files found in directory'
                      : 'Select a project path in workspace'}
                  </div>
                )}
                {treeData.map((node) => renderNode(node, 0))}
              </>
            )}
          </div>
        </div>

        {/* Explorer Resize Splitter */}
        <div
          onMouseDown={(e) => {
            e.preventDefault();
            const startX = e.clientX;
            const startW = explorerWidth;
            const onMove = (moveEv: MouseEvent) => {
              const delta = moveEv.clientX - startX;
              setExplorerWidth(Math.min(550, Math.max(160, startW + delta)));
            };
            const onUp = () => {
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
          }}
          style={{
            width: 4,
            cursor: 'col-resize',
            backgroundColor: 'transparent',
            zIndex: 10,
            transition: 'background-color 0.15s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = t.colors.accent.primary;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent';
          }}
          title="Drag to resize explorer"
        />

        {/* Center: Multi-Tab Code Editor & Welcome Area */}
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            overflow: 'hidden',
          }}
        >
          {/* File Tab Strip (Authentic VS Code Tabs) */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              backgroundColor: '#181818',
              borderBottom: '1px solid #2d2d2d',
              height: '35px',
              overflowX: 'auto',
              flexShrink: 0,
              ...scrollbarStyle(t),
            }}
          >
            {openFiles.map((file) => {
              const isActive = activeFile === file.path;
              return (
                <div
                  key={file.path}
                  onClick={() => onOpenFile(file.path, file.name)}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onCloseFile(file.path);
                    }
                  }}
                  className="ide-tab-item"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    height: '35px',
                    padding: '0 12px',
                    fontSize: '12px',
                    cursor: 'pointer',
                    userSelect: 'none',
                    borderRight: isActive ? '1px solid #2d2d2d' : '1px solid #252526',
                    borderTop: isActive
                      ? `2px solid ${t.colors.accent.primary}`
                      : '2px solid transparent',
                    backgroundColor: isActive ? '#1e1e1e' : '#181818',
                    color: isActive ? '#ffffff' : '#969696',
                    transition: 'all 0.15s ease',
                    position: 'relative',
                  }}
                  title={file.path}
                >
                  <FileIcon name={file.name} size={14} />
                  <span
                    style={{
                      fontFamily: t.fontFamily.mono,
                      fontSize: '12px',
                      fontWeight: isActive ? 500 : 400,
                    }}
                  >
                    {file.name}
                  </span>

                  {/* Dirty indicator & Close button */}
                  <div
                    style={{
                      width: 16,
                      height: 16,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginLeft: 2,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseFile(file.path);
                    }}
                  >
                    {file.dirty && (
                      <span
                        className="tab-dirty-dot"
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          backgroundColor: '#e2c08d',
                          display: 'inline-block',
                        }}
                      />
                    )}
                    <button
                      type="button"
                      className="tab-close-btn"
                      title="Close (⌘W)"
                      style={{
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: 2,
                        display: file.dirty ? 'none' : 'flex',
                        color: 'inherit',
                        opacity: 0.6,
                        borderRadius: t.borderRadius.sm,
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              );
            })}

            {openFiles.length === 0 && (
              <div
                style={{ padding: '8px 14px', fontSize: t.fontSize.xs, color: t.colors.text.muted }}
              >
                No files open
              </div>
            )}
          </div>

          {/* Editor Body */}
          <div
            style={{
              flex: 1,
              position: 'relative',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {activeFile ? (
              isImageFile(activeFile) ? (
                <div
                  style={{
                    flex: 1,
                    overflow: 'auto',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <ImageViewer path={activeFile} />
                </div>
              ) : isVideoFile(activeFile) || isAudioFile(activeFile) ? (
                <div
                  style={{
                    flex: 1,
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    minHeight: 0,
                  }}
                >
                  <VideoViewer path={activeFile} />
                </div>
              ) : isBinary ? (
                <BinaryViewer
                  path={activeFile}
                  onOpenRaw={() => {
                    setForceRawText(activeFile);
                  }}
                />
              ) : (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                  <CodeEditor
                    path={activeFile}
                    rootPath={rootPath}
                    initialContent={fileContent ?? ''}
                    onSave={(newText) => handleSaveCurrentFile(newText)}
                    onChange={(val) => {
                      setFileContent(val);
                      onMarkDirty?.(activeFile, true);
                    }}
                    onDirtyChange={(dirty) => onMarkDirty?.(activeFile, dirty)}
                    onCursorChange={(l, c) => setCursorPos({ line: l, col: c })}
                    loading={fileLoading}
                    error={fileError}
                  />
                </div>
              )
            ) : (
              /* Antigravity Welcome Surface */
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 16,
                  color: t.colors.text.muted,
                  padding: 32,
                }}
              >
                <div
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: 16,
                    backgroundColor: t.colors.accent.light,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: t.colors.accent.primary,
                  }}
                >
                  <Code2 size={36} />
                </div>
                <div style={{ textAlign: 'center' }}>
                  <h3
                    style={{
                      margin: '0 0 6px 0',
                      fontSize: t.fontSize.xl,
                      color: t.colors.text.primary,
                    }}
                  >
                    Antigravity Developer IDE
                  </h3>
                  <p style={{ margin: 0, fontSize: t.fontSize.sm, maxWidth: 460 }}>
                    Open any file or folder from your Mac Finder, browse your workspace, or launch
                    the interactive terminal dock below.
                  </p>
                </div>
                <div
                  style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}
                >
                  <button
                    type="button"
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      ...buttonVariant(t, 'primary'),
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                    onClick={handlePickFile}
                  >
                    <FileUp size={14} />
                    <span>Open File...</span>
                    <span
                      style={{
                        fontSize: '10px',
                        opacity: 0.7,
                        padding: '1px 4px',
                        borderRadius: '3px',
                        background: 'rgba(255,255,255,0.2)',
                      }}
                    >
                      ⌘O
                    </span>
                  </button>
                  <button
                    type="button"
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      ...buttonVariant(t, 'secondary'),
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                    onClick={handlePickFolder}
                  >
                    <FolderOpen size={14} />
                    <span>Open Folder...</span>
                  </button>
                  {treeData[0] && (
                    <button
                      type="button"
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'secondary'),
                      }}
                      onClick={() => onOpenFile(treeData[0].path, treeData[0].name)}
                    >
                      Open First File ({treeData[0].name})
                    </button>
                  )}
                  <button
                    type="button"
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      ...buttonVariant(t, 'secondary'),
                    }}
                    onClick={() => setTerminalDockOpen(true)}
                  >
                    Focus Terminal
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Terminal Dock Resize Splitter */}
          {terminalDockOpen && !terminalMaximized && (
            <div
              onMouseDown={(e) => {
                e.preventDefault();
                const startY = e.clientY;
                const startH = terminalDockHeight;
                const onMove = (moveEv: MouseEvent) => {
                  const delta = startY - moveEv.clientY;
                  setTerminalDockHeight(Math.min(600, Math.max(120, startH + delta)));
                };
                const onUp = () => {
                  window.removeEventListener('mousemove', onMove);
                  window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
              }}
              style={{
                height: 4,
                cursor: 'row-resize',
                backgroundColor: 'transparent',
                zIndex: 10,
                transition: 'background-color 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = t.colors.accent.primary;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
              }}
              title="Drag to resize terminal dock"
            />
          )}

          {/* ── Bottom Dockable Terminal ── */}
          {terminalDockOpen && (
            <div
              style={{
                height: terminalMaximized ? '80%' : terminalDockHeight,
                borderTop: `1px solid ${t.colors.border.subtle}`,
                backgroundColor: t.colors.bg.primary,
                display: 'flex',
                flexDirection: 'column',
                transition: 'height 0.15s ease',
              }}
            >
              {/* Dock Terminal Header */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '4px 10px',
                  backgroundColor: t.colors.bg.secondary,
                  borderBottom: `1px solid ${t.colors.border.subtle}`,
                  fontSize: t.fontSize.xs,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0, overflowX: 'auto', ...scrollbarStyle(t, false) }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '0 4px', flexShrink: 0 }}>
                    <TerminalIcon size={12} style={{ color: t.colors.accent.primary }} />
                    <span style={{ fontWeight: 600, fontSize: '11px', color: t.colors.text.secondary }}>TERMINAL</span>
                  </div>

                  {/* VS Code fidelity horizontal tabs */}
                  {idePanes.map((p, idx) => {
                    if (!p.tty) return null;
                    const isActive = p.tty === activeTerminalId;
                    const termEntry = terminals[p.tty];
                    const cliName = (termEntry?.cli || '').toLowerCase().trim();
                    const label = p.label || (cliName && cliName !== 'shell' ? cliName : `Terminal ${idx + 1}`);

                    return (
                      <div
                        key={p.tty}
                        onClick={() => {
                          setSelectedIdeTerminalId(p.tty!);
                          TerminalManager.focus(p.tty!);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '3px 8px',
                          borderRadius: '4px',
                          cursor: 'pointer',
                          backgroundColor: isActive ? t.colors.bg.elevated : 'transparent',
                          border: `1px solid ${isActive ? t.colors.border.primary : 'transparent'}`,
                          color: isActive ? t.colors.text.primary : t.colors.text.muted,
                          fontSize: '11px',
                          fontWeight: isActive ? 600 : 400,
                          flexShrink: 0,
                          transition: 'all 0.12s ease',
                        }}
                        onMouseEnter={(e) => {
                          if (!isActive) e.currentTarget.style.backgroundColor = t.colors.bg.hover;
                        }}
                        onMouseLeave={(e) => {
                          if (!isActive) e.currentTarget.style.backgroundColor = 'transparent';
                        }}
                      >
                        {cliName ? <CliLogo cli={cliName} size={11} /> : <TerminalIcon size={11} />}
                        <span>{label}</span>
                        {availableSessionIds.length > 1 && onRemoveIdeTerminal && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveIdeTerminal(p.tty!);
                            }}
                            title="Close Terminal"
                            style={{
                              background: 'transparent',
                              border: 'none',
                              color: 'inherit',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              padding: '1px',
                              borderRadius: '3px',
                              opacity: 0.7,
                              marginLeft: 2,
                            }}
                            onMouseEnter={(e) => {
                              e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.2)';
                              e.currentTarget.style.color = '#f87171';
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.backgroundColor = 'transparent';
                              e.currentTarget.style.color = 'inherit';
                            }}
                          >
                            <X size={10} />
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {onAddIdeTerminal && (
                    <button
                      type="button"
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'ghost'),
                        padding: '2px 6px',
                        height: '22px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: '4px',
                        flexShrink: 0,
                      }}
                      title="New Dedicated IDE Terminal"
                      onClick={async () => {
                        const sid = await onAddIdeTerminal();
                        if (sid) {
                          setSelectedIdeTerminalId(sid);
                          setTimeout(() => TerminalManager.focus(sid), 50);
                        }
                      }}
                    >
                      <Plus size={12} />
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      ...buttonVariant(t, 'ghost'),
                      padding: 3,
                      height: 'auto',
                    }}
                    title={terminalMaximized ? 'Restore' : 'Maximize'}
                    onClick={() => setTerminalMaximized((v) => !v)}
                  >
                    {terminalMaximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                  </button>
                  <button
                    type="button"
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      ...buttonVariant(t, 'ghost'),
                      padding: 3,
                      height: 'auto',
                    }}
                    title="Close Terminal Dock"
                    onClick={() => setTerminalDockOpen(false)}
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>

              {/* Real PTY Terminal Anchor */}
              <div
                className="term-pane"
                style={{
                  flex: 1,
                  position: 'relative',
                  overflow: 'hidden',
                  width: '100%',
                  height: '100%',
                  minHeight: 0,
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  backgroundColor: getTerminalSurfaceBg(t),
                }}
              >
                {activeTerminalId ? (
                  <TerminalAnchor key={activeTerminalId} sessionId={activeTerminalId} />
                ) : (
                  <div
                    style={{
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: t.colors.text.muted,
                      fontSize: t.fontSize.sm,
                      gap: 8,
                    }}
                  >
                    <RefreshCw size={14} className="animate-spin" />
                    Initializing dedicated IDE terminal in {rootPath || 'project'}...
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Bottom Status Bar (VS Code Fidelity) */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 10px',
              height: '22px',
              backgroundColor: '#181818',
              borderTop: '1px solid #2d2d2d',
              fontSize: '11px',
              color: '#858585',
              userSelect: 'none',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              {gitStatus?.branch ? (
                <span
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#cccccc' }}
                >
                  <GitBranch size={11} /> {gitStatus.branch}
                </span>
              ) : (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <GitBranch size={11} style={{ opacity: 0.5 }} /> main
                </span>
              )}
              {activeFile && (
                <span style={{ fontFamily: t.fontFamily.mono, color: '#cccccc' }}>
                  {baseName(activeFile)}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <span>
                Ln {cursorPos.line}, Col {cursorPos.col}
              </span>
              <span>
                Spaces:{' '}
                {['python', 'rust', 'yaml', 'yml'].includes(activeLanguage.toLowerCase()) ? 4 : 2}
              </span>
              <span>UTF-8</span>
              <span>LF</span>
              <span style={{ color: '#cccccc' }}>{activeLanguage}</span>
              {activeTerminalId && (
                <span
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#38bdf8' }}
                >
                  <span
                    style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: '#38bdf8' }}
                  />
                  IDE PTY: {activeTerminalId}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
