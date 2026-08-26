import { useState } from 'react';
import type { Workspace } from '../workspace';
import { TEMPLATES } from '../workspace';
import { FileBrowser } from './FileBrowser';
import { modifierLabel, baseName } from '../lib/format';

interface Props {
  workspaces: Workspace[];
  activeId: string;
  activeWorkspace?: Workspace;
  onSelectWorkspace: (id: string) => void;
  onRenameWorkspace: (id: string, name: string) => void;
  onCloseWorkspace: (id: string) => void;
  onNewWorkspace: () => void;
  onOpenFile: (path: string, name: string) => void;
}

export function Sidebar({
  workspaces, activeId, activeWorkspace, onSelectWorkspace, onRenameWorkspace,
  onCloseWorkspace, onNewWorkspace, onOpenFile,
}: Props) {
  const [filesOpen, setFilesOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');

  const startRename = (ws: Workspace) => {
    setEditingId(ws.id);
    setNameDraft(ws.name);
  };

  const commitRename = (id: string) => {
    const name = nameDraft.trim();
    if (name) onRenameWorkspace(id, name);
    setEditingId(null);
  };

  return (
    <aside className="sidebar">
      {/* ── Workspaces (primary view) ── */}
      <div className="sidebar-section sidebar-workspaces">
        <div className="sidebar-title">Workspaces ({workspaces.length})</div>
        <div className="sidebar-list">
          {workspaces.map((ws) => {
            const isActive = ws.id === activeId;
            const editing = editingId === ws.id;
            return (
              <div
                key={ws.id}
                className={`sidebar-item ${isActive ? 'active' : ''}`}
                onClick={() => !editing && onSelectWorkspace(ws.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !editing) onSelectWorkspace(ws.id);
                  if (e.key === 'Escape' && editing) setEditingId(null);
                }}
              >
                <span className="ws-dot" style={{ background: ws.color }} />
                {editing ? (
                  <input
                    className="sidebar-ws-rename"
                    autoFocus
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onBlur={() => commitRename(ws.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); commitRename(ws.id); }
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <span className="sidebar-ws-name" title={`${ws.name} — ${TEMPLATES[ws.template]?.label ?? ws.template} template`}>
                    {ws.name}
                  </span>
                )}
                <button
                  className="sidebar-item-action"
                  title="Rename workspace"
                  onClick={(e) => { e.stopPropagation(); editing ? commitRename(ws.id) : startRename(ws); }}
                >
                  ✎
                </button>
                <button
                  className="sidebar-item-close"
                  title="Close workspace"
                  onClick={(e) => { e.stopPropagation(); onCloseWorkspace(ws.id); }}
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
        <button className="btn small sidebar-ws-new" onClick={onNewWorkspace} title={`New workspace (${modifierLabel()}+T)`}>
          + New workspace
        </button>
      </div>

      {/* ── Files (collapsible, workspace-linked) ── */}
      <div className="sidebar-section">
        <div
          className="sidebar-title sidebar-title-toggle"
          onClick={() => setFilesOpen((o) => !o)}
          role="button"
          tabIndex={0}
        >
          <span className={`sidebar-chevron ${filesOpen ? 'open' : ''}`}>▸</span>
          Files
          {activeWorkspace?.projectPath && (
            <span className="sidebar-ws-path" title={activeWorkspace.projectPath}>
              {baseName(activeWorkspace.projectPath)}
            </span>
          )}
        </div>
        {filesOpen && (
          <div className="sidebar-files-body">
            <FileBrowser key={`${activeId}-${activeWorkspace?.projectPath || 'root'}`}
               initialPath={activeWorkspace?.projectPath || ''}
               onOpenFile={onOpenFile}
            />
          </div>
        )}
      </div>
    </aside>
  );
}
