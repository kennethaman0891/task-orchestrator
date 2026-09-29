'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { buttonBase, buttonSize, buttonVariant, inputBase, scrollbarStyle, dividerHorizontal } from '@/lib/theme';
import type { Workspace } from '@/lib/workspace';
import { templateLabel, TEMPLATES, GRID_MODES, THEMES, type TemplateKey, type GridMode, type View } from '@/lib/workspace';
import { baseName } from '@/lib/format';
import { FolderOpen, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { listFiles, type FileEntry } from '@/lib/api';
import { isTauri as checkTauri, tauri } from '@/lib/tauri';

interface Props {
  workspaces: Workspace[];
  activeId: string;
  activeWorkspace?: Workspace;
  onSelectWorkspace: (id: string) => void;
  onRenameWorkspace: (id: string, name: string) => void;
  onSetProjectPath: (id: string, path: string) => void;
  onCloseWorkspace: (id: string) => void;
  onNewWorkspace: () => void;
  onOpenFile: (path: string, name: string) => void;
  view: View;
  onView: (v: View) => void;
  connected: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  gridMode: GridMode;
  onSetGridMode: (mode: GridMode) => void;
}

// Only views with a real implementation are listed. The remaining views
// (kanban, cards, planner, ide, agent, devices, django-reviewer) are still
// stubs and are intentionally hidden until they are built out.
const VIEW_TABS: { key: View; label: string; icon: React.ReactNode }[] = [
  { key: 'workspace', label: 'Workspace', icon: <PanelLeftOpen size={12} /> },
  { key: 'grid', label: 'Grid', icon: <PanelLeftClose size={12} /> },
];

export function Sidebar({
  workspaces, activeId, activeWorkspace,
  onSelectWorkspace, onRenameWorkspace, onSetProjectPath,
  onCloseWorkspace, onNewWorkspace, onOpenFile,
  view, onView, connected, sidebarOpen, onToggleSidebar,
  gridMode, onSetGridMode,
}: Props) {
  const { theme: t, setTheme } = useTheme();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [filesOpen, setFilesOpen] = useState(true);
  const [fileTree, setFileTree] = useState<FileEntry[]>([]);
  const [fileTreePath, setFileTreePath] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Load file tree when project path changes
  useEffect(() => {
    if (!activeWorkspace?.projectPath) { setFileTree([]); setFileTreePath(''); return; }
    const root = activeWorkspace.projectPath;
    rootPathRef.current = root;
    listFiles(root).then((r) => {
      setFileTree(r.files || []);
      setFileTreePath(root);
    }).catch(() => {});
  }, [activeWorkspace?.projectPath]);

  const startRename = (ws: Workspace) => { setEditingId(ws.id); setNameDraft(ws.name); };
  const commitRename = (id: string) => {
    const name = nameDraft.trim();
    if (name) onRenameWorkspace(id, name);
    setEditingId(null);
  };

  // Navigate into a subdirectory of the project file browser. The listing is
  // a single level at a time, tracked by `fileTreePath`; the project root is
  // kept so the "up" affordance can return to it.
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

  const toggleDir = useCallback((path: string) => {
    // Clicking the directory we are already inside goes back up one level.
    if (fileTreePath === path) {
      const parent = fileTreePath.split('/').slice(0, -1).join('/') || rootPathRef.current;
      navigateTo(parent);
      return;
    }
    navigateTo(path);
  }, [fileTreePath, navigateTo]);

  const goUp = useCallback(() => {
    if (!fileTreePath) return;
    const parent = fileTreePath.split('/').slice(0, -1).join('/') || rootPathRef.current;
    navigateTo(parent);
  }, [fileTreePath, navigateTo]);

  // Handle picking a folder via Tauri dialog
  const handlePickFolder = async (wsId: string) => {
    if (!checkTauri()) return;
    try {
      const path = await tauri.pickFolder();
      if (path) onSetProjectPath(wsId, path);
    } catch {}
  };

  return (
    <aside style={{
      width: sidebarOpen ? t.layout.sidebarWidth : '48px',
      minWidth: sidebarOpen ? t.layout.sidebarWidth : '48px',
      maxWidth: sidebarOpen ? t.layout.sidebarWidth : '48px',
      background: t.colors.bg.secondary,
      borderRight: `1px solid ${t.colors.border.primary}`,
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      flexShrink: 0,
      transition: 'width 0.2s ease',
    }}>
      {/* ── Header with hamburger ── */}
      <div style={{
        height: '50px',
        padding: '0 10px',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        borderBottom: `1px solid ${t.colors.border.primary}`,
        flexShrink: 0,
      }}>
        {/* Hamburger button */}
        <button
          style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), width: '28px', height: '28px', padding: 0, flexShrink: 0 }}
          onClick={onToggleSidebar}
          title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
        >
          {sidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
        </button>

        {/* Logo */}
        {sidebarOpen && (
          <>
            <img
              src="/desktop-icon.png"
              alt=" TTO logo"
              style={{ width: '28px', height: '28px', borderRadius: '6px', flexShrink: 0, objectFit: 'cover' }}
            />
            <span style={{ fontSize: '14px', fontWeight: '600', color: t.colors.text.primary, letterSpacing: '-0.2px' }}>
              tto-web
            </span>
            <span style={{ marginLeft: 'auto', fontSize: '10px', padding: '2px 7px', background: t.colors.bg.elevated, border: `1px solid ${t.colors.border.primary}`, borderRadius: '20px', color: t.colors.text.muted, fontWeight: '500' }}>
              v0.9
            </span>
          </>
        )}
      </div>

      {/* ── Icon strip when collapsed ── */}
      {!sidebarOpen && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', padding: '12px 0', flex: 1 }}>
          <img
            src="/desktop-icon.png"
            alt="TTO"
            style={{ width: '28px', height: '28px', borderRadius: '6px', objectFit: 'cover' }}
          />
          {VIEW_TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => onView(tab.key)}
              title={tab.label}
              aria-label={tab.label}
              aria-current={view === tab.key}
              style={{
                width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                borderRadius: '6px', border: 'none', background: 'transparent', padding: 0,
                color: view === tab.key ? t.colors.accent.primary : t.colors.text.muted,
                cursor: 'pointer',
              }}
            >
              {tab.icon}
            </button>
          ))}
          <button
            onClick={onToggleSidebar}
            title="Open sidebar"
            aria-label="Open sidebar"
            style={{
              width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center',
              borderRadius: '6px', border: 'none', background: 'transparent', padding: 0,
              color: t.colors.text.muted, cursor: 'pointer', marginTop: 'auto',
            }}
          >
            <PanelLeftOpen size={14} />
          </button>
        </div>
      )}

      {/* ── Full sidebar content ── */}
      {sidebarOpen && (
        <>
          {/* Connection status */}
          <div style={{
            margin: '10px 12px 0',
            padding: '8px 10px',
            background: connected ? 'rgba(34, 197, 94, 0.08)' : 'rgba(239, 68, 68, 0.08)',
            border: `1px solid ${connected ? 'rgba(34, 197, 94, 0.12)' : 'rgba(239, 68, 68, 0.12)'}`,
            borderRadius: '6px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '11px',
            color: connected ? '#22c55e' : '#ef4444',
          }}>
            <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'currentColor', boxShadow: `0 0 6px currentColor` }} />
            <span>{connected ? 'Connected' : 'Disconnected'}</span>
          </div>

          {/* View mode tabs */}
          <div style={{ display: 'flex', padding: '8px 10px', gap: '3px', borderBottom: `1px solid ${t.colors.border.primary}`, overflowX: 'auto' }}>
            {VIEW_TABS.map((tab) => (
              <button
                key={tab.key}
                style={{
                  display: 'flex', alignItems: 'center', gap: '5px',
                  padding: '5px 9px',
                  borderRadius: '4px',
                  fontSize: '11px',
                  color: view === tab.key ? t.colors.text.primary : t.colors.text.muted,
                  background: view === tab.key ? t.colors.bg.active : 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  whiteSpace: 'nowrap',
                }}
                onClick={() => onView(tab.key)}
                title={tab.label}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {/* Scrollable body */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '6px 8px', ...scrollbarStyle(t) }}>
            {/* Workspaces section */}
            <div style={{ marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 8px 6px', marginBottom: '2px' }}>
                <span style={{ fontSize: '10px', fontWeight: '600', color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                  Workspaces
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                {workspaces.map((ws) => {
                  const isActive = ws.id === activeId;
                  const editing = editingId === ws.id;
                  const liveCount = ws.panes?.filter((p) => p.tty).length || 0;

                  return (
                    <div key={ws.id}>
                      <div
                        style={{
                          display: 'flex', alignItems: 'center', gap: '9px',
                          padding: '8px 9px',
                          background: isActive ? t.colors.bg.active : 'transparent',
                          cursor: 'pointer',
                          borderRadius: '6px',
                          border: isActive ? `1px solid ${t.colors.border.primary}` : '1px solid transparent',
                          transition: 'all 0.12s ease',
                        }}
                        onClick={() => !editing && onSelectWorkspace(ws.id)}
                      >
                        {/* Avatar */}
                        <span style={{
                          width: '26px', height: '26px', borderRadius: '4px',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontSize: '9px', fontWeight: '700',
                          background: isActive ? `rgba(99, 102, 241, 0.1)` : t.colors.bg.elevated,
                          color: isActive ? '#6366f1' : t.colors.text.muted,
                          border: `1px solid ${isActive ? 'rgba(99, 102, 241, 0.3)' : t.colors.border.primary}`,
                          flexShrink: 0,
                        }}>
                          {ws.name.split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('')}
                        </span>

                        {editing ? (
                          <input
                            autoFocus
                            value={nameDraft}
                            onChange={(e) => setNameDraft(e.target.value)}
                            onBlur={() => commitRename(ws.id)}
                            onKeyDown={(e) => { if (e.key === 'Enter') commitRename(ws.id); if (e.key === 'Escape') setEditingId(null); }}
                            onClick={(e) => e.stopPropagation()}
                            style={{ ...inputBase(t), flex: 1, height: '24px', fontSize: t.fontSize.xs }}
                          />
                        ) : (
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: '12px', color: isActive ? t.colors.text.primary : t.colors.text.secondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: '500' }}>
                              {ws.name}
                            </div>
                            <div style={{ fontSize: '10px', color: t.colors.text.muted, display: 'flex', alignItems: 'center', gap: '5px', marginTop: '1px' }}>
                              <span style={{ fontSize: '9px', padding: '1px 5px', background: t.colors.bg.elevated, border: `1px solid ${t.colors.border.primary}`, borderRadius: '3px' }}>
                                {templateLabel(ws.template as TemplateKey)}
                              </span>
                              {liveCount > 0 && (
                                <span style={{ display: 'flex', alignItems: 'center', gap: '3px', color: '#22c55e' }}>
                                  <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: 'currentColor' }} />
                                  {liveCount}
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Action buttons */}
                        <div style={{ display: 'flex', gap: '1px', opacity: isActive ? 1 : 0, transition: 'opacity 0.12s ease' }}>
                          <button
                            style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), width: '17px', height: '17px', padding: 0, fontSize: '10px' }}
                            onClick={(e) => { e.stopPropagation(); if (editing) commitRename(ws.id); else startRename(ws); }}
                            title="Rename"
                          >
                            ✏
                          </button>
                          <button
                            style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), width: '17px', height: '17px', padding: 0, fontSize: '10px', color: t.colors.text.muted }}
                            onClick={(e) => { e.stopPropagation(); onCloseWorkspace(ws.id); }}
                            title="Close"
                          >
                            ×
                          </button>
                        </div>
                      </div>

                      {/* Project path row */}
                      {isActive && ws.projectPath && (
                        <div
                          style={{
                            display: 'flex', alignItems: 'center', gap: '6px',
                            padding: '4px 9px 4px 41px',
                            fontSize: '11px', color: t.colors.text.muted,
                            cursor: 'pointer',
                          }}
                          onClick={() => handlePickFolder(ws.id)}
                          title={ws.projectPath}
                        >
                          <FolderOpen size={12} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {baseName(ws.projectPath)}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* New workspace button */}
              <button
                style={{
                  display: 'flex', alignItems: 'center', gap: '7px',
                  padding: '8px 10px',
                  border: '1px dashed ' + t.colors.border.primary,
                  borderRadius: '6px',
                  color: t.colors.text.muted,
                  fontSize: '11.5px',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  width: '100%',
                  background: 'transparent',
                  marginTop: '4px',
                }}
                onClick={onNewWorkspace}
              >
                <span style={{ fontSize: '13px' }}>+</span>
                <span>Create new workspace</span>
              </button>
            </div>

            <div style={dividerHorizontal(t)} />

            {/* Layout section */}
            <div style={{ marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 8px 6px', marginBottom: '2px' }}>
                <span style={{ fontSize: '10px', fontWeight: '600', color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                  Layout
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 9px', borderRadius: '6px', transition: 'background 0.12s ease' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                    <div style={{ fontSize: '11.5px', color: t.colors.text.primary, fontWeight: '500' }}>Grid Mode</div>
                    <div style={{ fontSize: '10px', color: t.colors.text.muted }}>Terminal sizing</div>
                  </div>
                  <select
                    value={gridMode}
                    onChange={(e) => onSetGridMode(e.target.value as GridMode)}
                    style={{
                      appearance: 'none' as const,
                      background: t.colors.bg.elevated,
                      border: `1px solid ${t.colors.border.primary}`,
                      borderRadius: '4px',
                      color: t.colors.text.primary,
                      fontSize: '11px',
                      padding: '4px 20px 4px 8px',
                      cursor: 'pointer',
                      backgroundImage: `url("data:image/svg+xml,%3Csvg width='8' height='5' viewBox='0 0 8 5' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1l3 3 3-3' stroke='%2371717a' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E")`,
                      backgroundRepeat: 'no-repeat',
                      backgroundPosition: 'right 5px center',
                      minWidth: '82px',
                    }}
                  >
                    {GRID_MODES.map((m) => (
                      <option key={m.key} value={m.key}>{m.label}</option>
                    ))}
                  </select>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 9px', borderRadius: '6px', transition: 'background 0.12s ease' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                    <div style={{ fontSize: '11.5px', color: t.colors.text.primary, fontWeight: '500' }}>Template</div>
                    <div style={{ fontSize: '10px', color: t.colors.text.muted }}>Pane count</div>
                  </div>
                  <select
                    value={activeWorkspace?.template || 4}
                    onChange={(e) => {
                      const tpl = parseInt(e.target.value) as TemplateKey;
                      // Trigger template change via a custom event or prop
                      window.dispatchEvent(new CustomEvent('tto:set-template', { detail: tpl }));
                    }}
                    style={{
                      appearance: 'none' as const,
                      background: t.colors.bg.elevated,
                      border: `1px solid ${t.colors.border.primary}`,
                      borderRadius: '4px',
                      color: t.colors.text.primary,
                      fontSize: '11px',
                      padding: '4px 20px 4px 8px',
                      cursor: 'pointer',
                      backgroundImage: `url("data:image/svg+xml,%3Csvg width='8' height='5' viewBox='0 0 8 5' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1l3 3 3-3' stroke='%2371717a' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E")`,
                      backgroundRepeat: 'no-repeat',
                      backgroundPosition: 'right 5px center',
                      minWidth: '82px',
                    }}
                  >
                    {Object.entries(TEMPLATES).map(([key, info]) => (
                      <option key={key} value={key}>{info.label} ({key})</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div style={dividerHorizontal(t)} />

            {/* Appearance section */}
            <div style={{ marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 8px 6px', marginBottom: '2px' }}>
                <span style={{ fontSize: '10px', fontWeight: '600', color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                  Appearance
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 9px', borderRadius: '6px', transition: 'background 0.12s ease' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                    <div style={{ fontSize: '11.5px', color: t.colors.text.primary, fontWeight: '500' }}>Theme</div>
                    <div style={{ fontSize: '10px', color: t.colors.text.muted }}>Color scheme</div>
                  </div>
                  <select
                    value={t.name}
                    onChange={(e) => setTheme(e.target.value)}
                    style={{
                      appearance: 'none' as const,
                      background: t.colors.bg.elevated,
                      border: `1px solid ${t.colors.border.primary}`,
                      borderRadius: '4px',
                      color: t.colors.text.primary,
                      fontSize: '11px',
                      padding: '4px 20px 4px 8px',
                      cursor: 'pointer',
                      backgroundImage: `url("data:image/svg+xml,%3Csvg width='8' height='5' viewBox='0 0 8 5' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1l3 3 3-3' stroke='%2371717a' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E")`,
                      backgroundRepeat: 'no-repeat',
                      backgroundPosition: 'right 5px center',
                      minWidth: '82px',
                    }}
                  >
                    {THEMES.map((th) => (
                      <option key={th.name} value={th.name}>{th.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div style={dividerHorizontal(t)} />

            {/* Files section */}
            <div>
              <div
                style={{
                  display: 'flex', alignItems: 'center', gap: '6px',
                  padding: '7px 9px',
                  fontSize: '10.5px', fontWeight: '600', color: t.colors.text.muted,
                  textTransform: 'uppercase', letterSpacing: '0.5px',
                  cursor: 'pointer', borderRadius: '6px',
                }}
                onClick={() => setFilesOpen((o) => !o)}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
                <span>Project Files</span>
                {activeWorkspace?.projectPath && (
                  <span style={{ marginLeft: 'auto', fontSize: '9px', color: t.colors.text.muted }}>
                    {baseName(activeWorkspace.projectPath)}
                  </span>
                )}
              </div>

              {filesOpen && (
                <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                  {/* Up one level — only when we have navigated below the root */}
                  {fileTreePath && fileTreePath !== rootPathRef.current && (
                    <button
                      onClick={goUp}
                      title={fileTreePath}
                      style={{
                        display: 'flex', alignItems: 'center', gap: '6px', width: '100%',
                        padding: '4px 9px 4px 10px', background: 'transparent', border: 'none',
                        fontSize: '11.5px', color: t.colors.text.secondary, cursor: 'pointer',
                        textAlign: 'left', borderRadius: '4px',
                      }}
                    >
                      <span style={{ fontSize: '11px' }}>↑</span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {baseName(fileTreePath)}
                      </span>
                    </button>
                  )}
                  {fileTree.length === 0 && (
                    <div style={{ padding: '4px 9px 4px 18px', fontSize: '11px', color: t.colors.text.muted, fontStyle: 'italic' }}>
                      {activeWorkspace?.projectPath ? 'Loading...' : 'No project path set'}
                    </div>
                  )}
                  {fileTree
                    .sort((a, b) => (b.is_dir ? 1 : 0) - (a.is_dir ? 1 : 0) || a.name.localeCompare(b.name))
                    .map((entry) => (
                      <div
                        key={entry.name}
                        style={{
                          display: 'flex', alignItems: 'center', gap: '6px',
                          padding: '4px 9px 4px 18px',
                          fontSize: '11.5px',
                          color: entry.is_dir ? t.colors.text.secondary : t.colors.text.muted,
                          cursor: 'pointer',
                          borderRadius: '4px',
                          transition: 'all 0.12s ease',
                        }}
                        onClick={() => {
                          if (entry.is_dir) {
                            const fullPath = fileTreePath ? `${fileTreePath}/${entry.name}` : entry.name;
                            toggleDir(fullPath);
                          } else {
                            const fullPath = fileTreePath ? `${fileTreePath}/${entry.name}` : entry.name;
                            onOpenFile(fullPath, entry.name);
                          }
                        }}
                      >
                        <span style={{ fontSize: '11px' }}>{entry.is_dir ? '📁' : '📄'}</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</span>
                      </div>
                    ))
                  }
                </div>
              )}
            </div>

            {/* Footer */}
            <div style={{ display: 'flex', gap: '4px', padding: '8px 6px 6px' }}>
              <button
                style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), flex: 1, fontSize: t.fontSize.xxs, height: '28px' }}
                onClick={() => setSettingsOpen(true)}
              >
                Settings
              </button>
            </div>
          </div>

          {/* Settings Modal */}
          {settingsOpen && (
            <div
              style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0,0,0,0.6)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 1000,
              }}
              onClick={(e) => { if (e.target === e.currentTarget) setSettingsOpen(false); }}
            >
              <div style={{
                background: t.colors.bg.secondary,
                border: `1px solid ${t.colors.border.primary}`,
                borderRadius: t.borderRadius.lg,
                width: '400px',
                maxHeight: '80vh',
                overflow: 'auto',
                boxShadow: t.shadow.xl,
              }}>
                {/* Header */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '16px 20px',
                  borderBottom: `1px solid ${t.colors.border.primary}`,
                }}>
                  <h2 style={{ margin: 0, fontSize: t.fontSize.lg, fontWeight: t.fontWeight.semibold, color: t.colors.text.primary }}>
                    Settings
                  </h2>
                  <button
                    onClick={() => setSettingsOpen(false)}
                    style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), width: '24px', height: '24px', padding: 0, fontSize: '16px' }}
                    aria-label="Close"
                  >
                    ×
                  </button>
                </div>

                {/* Content */}
                <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  {/* Theme */}
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: '600', color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.6px', marginBottom: '10px' }}>
                      Theme
                    </div>
                    <select
                      value={t.name}
                      onChange={(e) => setTheme(e.target.value)}
                      style={{
                        width: '100%',
                        appearance: 'none' as const,
                        background: t.colors.bg.elevated,
                        border: `1px solid ${t.colors.border.primary}`,
                        borderRadius: '6px',
                        color: t.colors.text.primary,
                        fontSize: '13px',
                        padding: '8px 32px 8px 12px',
                        cursor: 'pointer',
                        backgroundImage: `url("data:image/svg+xml,%3Csvg width='8' height='5' viewBox='0 0 8 5' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1l3 3 3-3' stroke='%2371717a' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E")`,
                        backgroundRepeat: 'no-repeat',
                        backgroundPosition: 'right 10px center',
                      }}
                    >
                      {THEMES.map((th) => (
                        <option key={th.name} value={th.name}>{th.label}</option>
                      ))}
                    </select>
                  </div>

                  {/* Layout */}
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: '600', color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.6px', marginBottom: '10px' }}>
                      Layout
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '13px', color: t.colors.text.primary }}>Grid Mode</span>
                        <select
                          value={gridMode}
                          onChange={(e) => onSetGridMode(e.target.value as GridMode)}
                          style={{
                            appearance: 'none' as const,
                            background: t.colors.bg.elevated,
                            border: `1px solid ${t.colors.border.primary}`,
                            borderRadius: '4px',
                            color: t.colors.text.primary,
                            fontSize: '12px',
                            padding: '4px 28px 4px 8px',
                            cursor: 'pointer',
                            backgroundImage: `url("data:image/svg+xml,%3Csvg width='8' height='5' viewBox='0 0 8 5' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1l3 3 3-3' stroke='%2371717a' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E")`,
                            backgroundRepeat: 'no-repeat',
                            backgroundPosition: 'right 6px center',
                            minWidth: '80px',
                          }}
                        >
                          {GRID_MODES.map((m) => (
                            <option key={m.key} value={m.key}>{m.label}</option>
                          ))}
                        </select>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '13px', color: t.colors.text.primary }}>Template</span>
                        <select
                          value={activeWorkspace?.template || 4}
                          onChange={(e) => {
                            const tpl = parseInt(e.target.value) as TemplateKey;
                            window.dispatchEvent(new CustomEvent('tto:set-template', { detail: tpl }));
                          }}
                          style={{
                            appearance: 'none' as const,
                            background: t.colors.bg.elevated,
                            border: `1px solid ${t.colors.border.primary}`,
                            borderRadius: '4px',
                            color: t.colors.text.primary,
                            fontSize: '12px',
                            padding: '4px 28px 4px 8px',
                            cursor: 'pointer',
                            backgroundImage: `url("data:image/svg+xml,%3Csvg width='8' height='5' viewBox='0 0 8 5' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1l3 3 3-3' stroke='%2371717a' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E")`,
                            backgroundRepeat: 'no-repeat',
                            backgroundPosition: 'right 6px center',
                            minWidth: '80px',
                          }}
                        >
                          {Object.entries(TEMPLATES).map(([key, info]) => (
                            <option key={key} value={key}>{info.label} ({key})</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Info */}
                  <div style={{
                    padding: '12px',
                    background: t.colors.bg.elevated,
                    borderRadius: '6px',
                    fontSize: '11px',
                    color: t.colors.text.muted,
                    lineHeight: '1.5',
                  }}>
                    <strong style={{ color: t.colors.text.primary }}>Version:</strong> v0.9<br />
                    <strong style={{ color: t.colors.text.primary }}>Connect:</strong> {connected ? 'Connected' : 'Disconnected'}
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
