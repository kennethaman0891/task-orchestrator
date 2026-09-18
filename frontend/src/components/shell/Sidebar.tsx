'use client';

import { useState, useEffect, useRef } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { buttonBase, buttonSize, buttonVariant, inputBase, scrollbarStyle, dividerHorizontal } from '@/lib/theme';
import type { Workspace } from '@/lib/workspace';
import { templateLabel, TEMPLATES, type TemplateKey } from '@/lib/workspace';
import { baseName } from '@/lib/format';
import { FolderOpen, ChevronRight, ChevronDown, Plus } from 'lucide-react';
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
}

export function Sidebar({
  workspaces, activeId, activeWorkspace,
  onSelectWorkspace, onRenameWorkspace, onSetProjectPath,
  onCloseWorkspace, onNewWorkspace, onOpenFile,
}: Props) {
  const { theme: t } = useTheme();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [filesOpen, setFilesOpen] = useState(true);
  const [fileTree, setFileTree] = useState<FileEntry[]>([]);
  const [fileTreePath, setFileTreePath] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());

  // Load file tree when project path changes
  useEffect(() => {
    if (!activeWorkspace?.projectPath) { setFileTree([]); return; }
    listFiles(activeWorkspace.projectPath).then((r) => {
      setFileTree(r.files || []);
      setFileTreePath(activeWorkspace.projectPath || '');
    }).catch(() => {});
  }, [activeWorkspace?.projectPath]);

  const startRename = (ws: Workspace) => { setEditingId(ws.id); setNameDraft(ws.name); };
  const commitRename = (id: string) => {
    const name = nameDraft.trim();
    if (name) onRenameWorkspace(id, name);
    setEditingId(null);
  };

  const toggleDir = (path: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  };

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
      width: t.layout.sidebarWidth,
      minWidth: t.layout.sidebarWidth,
      background: t.colors.bg.secondary,
      borderRight: `1px solid ${t.colors.border.primary}`,
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      flexShrink: 0,
    }}>
      {/* ── Workspaces section ── */}
      <div style={{ padding: `${t.spacing.md} 0`, flexShrink: 0 }}>
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: `0 ${t.spacing.md} ${t.spacing.sm}`,
        }}>
          <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
            Workspaces
          </span>
          <span style={{ fontSize: t.fontSize.xxs, color: t.colors.accent.primary, background: t.colors.accent.light, border: `1px solid ${t.colors.accent.primary}33`, borderRadius: t.borderRadius.full, padding: '1px 6px' }}>
            {workspaces.length}
          </span>
        </div>

        <div style={{ ...scrollbarStyle(t) }}>
          {workspaces.map((ws) => {
            const isActive = ws.id === activeId;
            const editing = editingId === ws.id;
            const liveCount = ws.panes?.filter((p) => p.tty).length || 0;

            return (
              <div key={ws.id}>
                <div
                  style={{
                    display: 'flex', alignItems: 'center', gap: t.spacing.sm,
                    padding: `${t.spacing.xs} ${t.spacing.md}`,
                    background: isActive ? t.colors.bg.hover : 'transparent',
                    cursor: 'pointer',
                    borderLeft: isActive ? `2px solid ${ws.color || t.colors.accent.primary}` : '2px solid transparent',
                    transition: `background ${t.transition.fast}`,
                  }}
                  onClick={() => !editing && onSelectWorkspace(ws.id)}
                  role="button"
                  tabIndex={0}
                >
                  {/* Avatar */}
                  <span style={{
                    width: 26, height: 26, borderRadius: t.borderRadius.md,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: t.fontSize.xxs, fontWeight: t.fontWeight.bold,
                    background: isActive ? `linear-gradient(135deg, ${ws.color || t.colors.accent.primary}66, ${ws.color || t.colors.accent.primary}22)` : t.colors.bg.tertiary,
                    color: isActive ? t.colors.text.primary : t.colors.text.muted,
                    border: `1px solid ${isActive ? (ws.color || t.colors.accent.primary) + '44' : t.colors.border.primary}`,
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
                      <div style={{ fontSize: t.fontSize.sm, color: isActive ? t.colors.text.primary : t.colors.text.secondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {ws.name}
                      </div>
                      <div style={{ fontSize: t.fontSize.xxs, color: t.colors.text.muted, display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span>{templateLabel(ws.template as TemplateKey)}</span>
                        {liveCount > 0 && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 3, color: t.colors.success.primary }}>
                            <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'currentColor' }} />
                            {liveCount}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Action buttons */}
                  <button
                    style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), width: '22px', height: '22px', padding: 0, fontSize: t.fontSize.xs }}
                    onClick={(e) => { e.stopPropagation(); editing ? commitRename(ws.id) : startRename(ws); }}
                    title="Rename"
                  >
                    ✏
                  </button>
                  <button
                    style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), width: '22px', height: '22px', padding: 0, fontSize: t.fontSize.xs, color: t.colors.text.muted }}
                    onClick={(e) => { e.stopPropagation(); onCloseWorkspace(ws.id); }}
                    title="Close"
                  >
                    ×
                  </button>
                </div>

                {/* Project path row (active workspace only) */}
                {isActive && (
                  <div
                    style={{
                      display: 'flex', alignItems: 'center', gap: t.spacing.xs,
                      padding: `${t.spacing.xs} ${t.spacing.md} ${t.spacing.xs} ${t.spacing.xxl}`,
                      fontSize: t.fontSize.xs, color: t.colors.text.muted,
                      cursor: 'pointer',
                    }}
                    onClick={() => handlePickFolder(ws.id)}
                    title={ws.projectPath || 'Click to set project folder'}
                  >
                    <FolderOpen size={12} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ws.projectPath ? baseName(ws.projectPath) : 'Set project path…'}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ padding: `${t.spacing.sm} ${t.spacing.md}` }}>
          <button
            style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), width: '100%', justifyContent: 'flex-start', gap: t.spacing.sm, fontSize: t.fontSize.sm, color: t.colors.text.muted }}
            onClick={onNewWorkspace}
          >
            <Plus size={12} /> New workspace
          </button>
        </div>
      </div>

      <div style={dividerHorizontal(t)} />

      {/* ── Files section ── */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: t.spacing.xs,
            padding: `${t.spacing.sm} ${t.spacing.md}`,
            cursor: 'pointer', userSelect: 'none',
            fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted,
            textTransform: 'uppercase', letterSpacing: '0.5px',
          }}
          onClick={() => setFilesOpen((o) => !o)}
        >
          {filesOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span>Files</span>
          {activeWorkspace?.projectPath && (
            <span style={{ fontSize: t.fontSize.xxs, color: t.colors.text.muted, marginLeft: 'auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100px' }}>
              {baseName(activeWorkspace.projectPath)}
            </span>
          )}
        </div>

        {filesOpen && (
          <div style={{ flex: 1, overflow: 'auto', ...scrollbarStyle(t) }}>
            {fileTree.length === 0 && (
              <div style={{ padding: `0 ${t.spacing.lg}`, fontSize: t.fontSize.xs, color: t.colors.text.muted, fontStyle: 'italic' }}>
                {activeWorkspace?.projectPath ? 'Loading...' : 'No project path set'}
              </div>
            )}
            {fileTree
              .sort((a, b) => (b.is_dir ? 1 : 0) - (a.is_dir ? 1 : 0) || a.name.localeCompare(b.name))
              .map((entry) => (
                <div
                  key={entry.name}
                  style={{
                    display: 'flex', alignItems: 'center', gap: t.spacing.xs,
                    padding: `3px ${t.spacing.md} 3px ${t.spacing.lg}`,
                    fontSize: t.fontSize.xs,
                    color: entry.is_dir ? t.colors.text.secondary : t.colors.text.muted,
                    cursor: 'pointer',
                    transition: `background ${t.transition.fast}`,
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
                  <span style={{ fontSize: t.fontSize.sm }}>{entry.is_dir ? '📁' : '📄'}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</span>
                </div>
              ))
            }
          </div>
        )}
      </div>
    </aside>
  );
}
