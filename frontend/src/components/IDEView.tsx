import { useEffect, useState, useCallback, useRef } from 'react';
import { CodeEditor, fileIcon } from './CodeEditor';
import { SearchPanel } from './SearchPanel';
import { GitSourceControl } from './GitSourceControl';
import { SettingsModal } from './SettingsModal';
import { listFiles } from '../api/client';
import type { FileEntry } from '../api/client';

type SidebarTab = 'explorer' | 'search' | 'git' | 'settings';

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: TreeNode[];
  size?: number | null;
  mtime?: number;
}

// Simple in-memory cache to avoid re-fetching

interface Props {
  openFiles: { path: string; name: string; dirty?: boolean }[];
  activeFile: string | null;
  setActiveFile: (path: string) => void;
  setOpenFiles: React.Dispatch<React.SetStateAction<{ path: string; name: string; dirty?: boolean }[]>>;
  handleOpenFile: (path: string, name: string, lineNumber?: number) => void;
  onToast: (msg: string, error?: boolean) => void;
  /** Workspace project path — file tree loads from this directory */
  projectPath?: string;
}

export function IDEView({
  openFiles,
  activeFile,
  setActiveFile,
  setOpenFiles,
  handleOpenFile,
  onToast,
  projectPath,
}: Props) {
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('explorer');
  const [fileTree, setFileTree] = useState<TreeNode[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set());
  const [sidebarWidth, setSidebarWidth] = useState(240);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Load root directory based on workspace path
  useEffect(() => {
    if (!projectPath) return; // backend rejects empty path (400)
    loadFileTree(projectPath);
  }, [projectPath]);

  const loadFileTree = async (rootPath: string) => {
    setTreeLoading(true);
    try {
      const result = await listFiles(rootPath);
      const nodes: TreeNode[] = (result.files || []).map((e: FileEntry) => ({
        name: e.name,
        path: rootPath ? `${rootPath}/${e.name}` : e.name,
        isDir: e.is_dir,
        size: e.size,
        mtime: e.mtime,
      }));
      setFileTree(nodes.sort((a, b) => a.name.localeCompare(b.name)));
    } catch {
      onToast('Failed to load file tree', true);
    } finally {
      setTreeLoading(false);
    }
  };

  const toggleDir = useCallback((path: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const handleFileClick = async (node: TreeNode) => {
    if (!node.isDir) {
      handleOpenFile(node.path, node.name);
      return;
    }
    try {
      setLoadingDirs((prev) => new Set(prev).add(node.path));
      const result = await listFiles(node.path);
      const children: TreeNode[] = (result.files || []).map((e: FileEntry) => ({
        name: e.name,
        path: `${node.path}/${e.name}`,
        isDir: e.is_dir,
        size: e.size,
        mtime: e.mtime,
      }));
      children.sort((a, b) => a.name.localeCompare(b.name));
      const updatedNode = { ...node, children };
      setFileTree((prev) => updateNode(prev, node.path, updatedNode));
      setExpandedDirs((prev) => new Set(prev).add(node.path));
    } catch {
      onToast('Failed to load directory', true);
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

  return (
    <div className="ide-container">
      {/* Title Bar */}
      <div className="ide-titlebar">
        <div className="ide-titlebar-left">
          <button className="ide-menu-btn" onClick={() => setSidebarTab('explorer')}>☰</button>
          <img src="/desktop-icon.png" alt="tto Terminal Task Orchestrator logo" className="ide-logo" />
          <span className="ide-app-name">tto — Terminal Task Orchestrator</span>
        </div>
        <div className="ide-titlebar-center">
          {activeFile && <span className="ide-titlebar-file">{activeFile}</span>}
        </div>
        <div className="ide-titlebar-right">
          <button className="ide-titlebar-btn">−</button>
          <button className="ide-titlebar-btn">□</button>
          <button className="ide-titlebar-btn ide-close">✕</button>
        </div>
      </div>

      <div className="ide-body">
        {/* Activity Bar */}
        <div className="ide-activity-bar">
          <button className={`ide-activity-btn ${sidebarTab === 'explorer' ? 'active' : ''}`} onClick={() => setSidebarTab('explorer')} title="Explorer (Cmd+Shift+E)">📁</button>
          <button className={`ide-activity-btn ${sidebarTab === 'search' ? 'active' : ''}`} onClick={() => setSidebarTab('search')} title="Search (Cmd+Shift+F)">🔍</button>
          <button className={`ide-activity-btn ${sidebarTab === 'git' ? 'active' : ''}`} onClick={() => setSidebarTab('git')} title="Source Control (Cmd+Shift+G)">⎇</button>
          <button className={`ide-activity-btn ${sidebarTab === 'settings' ? 'active' : ''}`} onClick={() => { setSidebarTab('settings'); setSettingsOpen(true); }} title="Settings">⚙</button>
        </div>

        {/* Sidebar */}
        <div className="ide-sidebar" style={{ width: sidebarWidth }}>
          <div className="ide-sidebar-header">
            <span className="ide-sidebar-title">
              {sidebarTab === 'explorer' && 'Explorer'}
              {sidebarTab === 'search' && 'Search'}
              {sidebarTab === 'git' && 'Source Control'}
              {sidebarTab === 'settings' && 'Settings'}
            </span>
            <button className="ide-sidebar-close" onClick={() => setSidebarTab('explorer')}>×</button>
          </div>
          <div className="ide-sidebar-content">
            {sidebarTab === 'explorer' && !treeLoading && (
              <FileTree nodes={fileTree} onFileClick={handleFileClick} activeFile={activeFile} expandedDirs={expandedDirs} loadingDirs={loadingDirs} toggleDir={toggleDir} />
            )}
            {sidebarTab === 'explorer' && treeLoading && (
              <div className="ide-loading">Loading files...</div>
            )}
            {sidebarTab === 'search' && (
              <SearchPanel onClose={() => setSidebarTab('explorer')} onOpenFile={handleOpenFile} />
            )}
            {sidebarTab === 'git' && (
              <GitSourceControl onToast={onToast} onOpenFile={handleOpenFile} />
            )}
            {sidebarTab === 'settings' && (
              <SettingsContent onToast={onToast} />
            )}
          </div>
        </div>

        {/* Resize Handle */}
        <div className="ide-resize-h" onMouseDown={handleResizeH} />

        {/* Editor Area */}
        <div className="ide-editor-area">
          {/* Tabs */}
          <div className="ide-editor-tabs">
            {openFiles.length === 0 && (
              <div className="ide-welcome">
                <h1>Welcome to tto IDE</h1>
                <p>Select a file from Explorer to start editing</p>
                <div className="ide-shortcuts">
                  <span>⌘P — Command Palette</span>
                  <span>⌘⇧F — Search Files</span>
                  <span>⌘⇧G — Source Control</span>
                </div>
              </div>
            )}
            {openFiles.map((f) => (
              <button key={f.path} className={`ide-tab ${f.path === activeFile ? 'active' : ''}${f.dirty ? ' dirty' : ''}`} onClick={() => setActiveFile(f.path)}>
                <span className="ide-tab-icon">{fileIcon(f.name)}</span>
                <span className="ide-tab-name">{f.name}</span>
                {f.dirty && <span className="dirty-dot-mini">●</span>}
                <span className="ide-tab-close" onClick={(e) => { e.stopPropagation(); setOpenFiles((prev) => prev.filter((p) => p.path !== f.path)); if (activeFile === f.path) { const rest = openFiles.filter((p) => p.path !== f.path); setActiveFile(rest.length > 0 ? rest[0].path : ""); } }}>×</span>
              </button>
            ))}
          </div>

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
            {activeFile && (() => {
              const file = openFiles.find((f) => f.path === activeFile);
              return file ? (
                <CodeEditor
                  key={activeFile}
                  path={activeFile}
                  name={file.name}
                  onClose={() => { setOpenFiles((prev) => prev.filter((f) => f.path !== activeFile)); const rest = openFiles.filter((f) => f.path !== activeFile); setActiveFile(rest.length > 0 ? rest[0].path : ""); }}
                  onToast={onToast}
                  onChange={(dirty) => { setOpenFiles((prev) => prev.map((f) => f.path === activeFile ? { ...f, dirty } : f)); }}
                />
              ) : null;
            })()}
          </div>
        </div>
      </div>

      {/* Status Bar */}
      <div className="ide-statusbar">
        <div className="ide-status-left">
          <span className="ide-status-item">✓ Ready</span>
          {activeFile && <span className="ide-status-item">{activeFile.split('/').pop()}</span>}
        </div>
        <div className="ide-status-right">
          <span className="ide-status-item">Ln 1, Col 1</span>
          <span className="ide-status-item">UTF-8</span>
          <span className="ide-status-item">LF</span>
          {openFiles.some((f) => f.dirty) && <span className="ide-status-item ide-dirty">● Dirty</span>}
        </div>
      </div>

      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

function FileTree({ nodes, onFileClick, activeFile, expandedDirs, loadingDirs, toggleDir }: {
  nodes: TreeNode[];
  onFileClick: (node: TreeNode) => void;
  activeFile: string | null;
  expandedDirs: Set<string>;
  loadingDirs: Set<string>;
  toggleDir: (path: string) => void;
}) {
  return (
    <div className="ide-file-tree">
      {nodes.map((node) => (
        <TreeNodeItem key={node.path} node={node} onFileClick={onFileClick} activeFile={activeFile} expandedDirs={expandedDirs} loadingDirs={loadingDirs} toggleDir={toggleDir} />
      ))}
    </div>
  );
}

function TreeNodeItem({ node, onFileClick, activeFile, expandedDirs, loadingDirs, toggleDir }: {
  node: TreeNode;
  onFileClick: (node: TreeNode) => void;
  activeFile: string | null;
  expandedDirs: Set<string>;
  loadingDirs: Set<string>;
  toggleDir: (path: string) => void;
}) {
  const isExpanded = expandedDirs.has(node.path);
  const isLoading = loadingDirs.has(node.path);

  return (
    <div className="ide-tree-item">
      <button className={`ide-tree-row ${node.path === activeFile ? 'active' : ''}`} onClick={() => { if (node.isDir) { toggleDir(node.path); return; } onFileClick(node); }}>
        {node.isDir ? (
          <>
            <span className="ide-tree-toggle" title={isExpanded ? 'Collapse' : 'Expand'}>{isLoading ? '⟳' : isExpanded ? '▾' : '▸'}</span>
            <span className="ide-tree-icon">📁</span>
          </>
        ) : (
          <span className="ide-tree-icon" style={{ flex: '0 0 20px' }} />
        )}
        <span className="ide-tree-name">{node.name}</span>
        {isLoading && <span className="ide-tree-loading">⏳</span>}
      </button>
      {node.isDir && isExpanded && node.children && node.children.length > 0 && (
        <div className="ide-tree-children">
          {node.children.map((child) => (
            <TreeNodeItem key={child.path} node={child} onFileClick={onFileClick} activeFile={activeFile} expandedDirs={expandedDirs} loadingDirs={loadingDirs} toggleDir={toggleDir} />
          ))}
        </div>
      )}
    </div>
  );
}

function SettingsContent({ onToast }: { onToast?: (msg: string, error?: boolean) => void }) {
  const [fontSize, setFontSize] = useState(() => { try { return parseInt(localStorage.getItem('editorFontSize') || '14'); } catch { return 14; } });
  const [tabSize, setTabSize] = useState(() => { try { return parseInt(localStorage.getItem('editorTabSize') || '2'); } catch { return 2; } });
  const [wordWrap, setWordWrap] = useState(() => { try { return localStorage.getItem('editorWordWrap') !== 'false'; } catch { return true; } });
  const [minimapEnabled, setMinimapEnabled] = useState(() => { try { return localStorage.getItem('minimapEnabled') !== 'false'; } catch { return true; } });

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
        <div className="setting-row"><label>Font Size</label><input type="number" min={10} max={24} value={fontSize} onChange={(e) => setFontSize(parseInt(e.target.value) || 14)} className="setting-input" /></div>
        <div className="setting-row"><label>Tab Size</label><select value={tabSize} onChange={(e) => setTabSize(parseInt(e.target.value))} className="setting-select"><option value={2}>2 spaces</option><option value={4}>4 spaces</option><option value={8}>8 spaces (tabs)</option></select></div>
        <div className="setting-row"><label>Word Wrap</label><input type="checkbox" checked={wordWrap} onChange={(e) => setWordWrap(e.target.checked)} className="setting-checkbox" /></div>
        <div className="setting-row"><label>Minimap</label><input type="checkbox" checked={minimapEnabled} onChange={(e) => setMinimapEnabled(e.target.checked)} className="setting-checkbox" /></div>
        <button className="btn-primary" onClick={handleSave}>Save Settings</button>
      </div>
    </div>
  );
}
