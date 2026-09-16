import { useEffect, useRef, useState } from 'react';
import type { Workspace, TemplateKey, GridMode } from '../workspace';
import { TEMPLATES, THEMES, GRID_MODES, templateLabel } from '../workspace';
import { modifierLabel } from '../lib/format';
import { isTauri, tauri } from '../terminal/channels';

/** Gateway connection chip — 🟢/🟡/🔴 connection state at a glance; click
 *  opens the Devices page. Non-Tauri (web dev) renders nothing. */
function GatewayChip({ onOpenDevices }: { onOpenDevices: () => void }) {
  const [state, setState] = useState<string>('');
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const tick = () => {
      tauri
        .gatewayStatus()
        .then((s) => {
          if (alive) setState(String(s).replace(/"/g, ''));
        })
        .catch(() => {});
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  if (!state || state === 'OFFLINE') {
    // Still show the entry point when offline — the user needs a path to pair.
    return (
      <button className="ws-btn gw-chip gw-offline" onClick={onOpenDevices} title="Remote access — offline (click to set up)">
        🔴
      </button>
    );
  }
  const icon = state === 'CONNECTED' ? '🟢' : '🟡';
  return (
    <button
      className={`ws-btn gw-chip ${state === 'CONNECTED' ? 'gw-connected' : 'gw-connecting'}`}
      onClick={onOpenDevices}
      title={`Remote access: ${state.toLowerCase()} (click for Devices)`}
    >
      {icon}
    </button>
  );
}

export type View =
  | 'workspace'
  | 'grid'
  | 'kanban'
  | 'cards'
  | 'memory'
  | 'ceo'
  | 'planner'
  | 'wizard'
  | 'ide'
  | 'django-reviewer'
  | 'agent'
  | 'devices';

interface Props {
  workspaces: Workspace[];
  activeId: string;
  theme: string;
  sidebarOpen: boolean;
  view: View;
  onSelect: (id: string) => void;
  onNew: () => void;
  onClose: (id: string) => void;
  onTemplate: (ws: Workspace, tpl: TemplateKey) => void;
  onTheme: (name: string) => void;
  onToggleAutoExpand: (id: string, enabled: boolean) => void;
  onSetLayoutMode: (id: string, mode: GridMode) => void;
  onAddTerminal: () => void;
  onToggleSidebar: () => void;
  onToggleGridFocus: (id: string) => void;
  gridFocusMode?: boolean;
  onView: (v: View) => void;
}

export function WorkspaceBar({
  workspaces,
  activeId,
  theme,
  sidebarOpen,
  view,
  onSelect,
  onNew,
  onClose,
  onTemplate,
  onTheme,
  onToggleAutoExpand,
  onSetLayoutMode,
  onAddTerminal,
  onToggleSidebar,
  onToggleGridFocus,
  gridFocusMode,
  onView,
}: Props) {
  const active = workspaces.find((w) => w.id === activeId) || workspaces[0];
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  // Close the ⋯ More menu on outside click.
  useEffect(() => {
    if (!moreOpen) return;
    const handler = (e: MouseEvent) => {
      const el = moreRef.current;
      if (el && !el.contains(e.target as Node)) setMoreOpen(false);
    };
    window.addEventListener('mousedown', handler);
    return () => window.removeEventListener('mousedown', handler);
  }, [moreOpen]);

  // Secondary controls — shown inline on wide screens, inside ⋯ on narrow ones.
  const cliToggle = active && (
    <label
      key="cli"
      className="ws-cli-toggle"
      title="Auto-expand a pane to the full workspace when a full-screen CLI (opencode, vim, htop…) starts; restores when it exits"
    >
      <input
        type="checkbox"
        checked={active.autoExpandTui !== false}
        onChange={(e) => onToggleAutoExpand(active.id, e.target.checked)}
      />
      <span>CLI ⤢</span>
    </label>
  );
  const templateSelect = active && (
    <select
      key="tpl"
      className="ws-select"
      value={active.template}
      onChange={(e) => onTemplate(active, Number(e.target.value) as TemplateKey)}
      title="Workspace template — how many terminal panes"
    >
      {(Object.keys(TEMPLATES) as unknown as TemplateKey[]).map((k) => (
        <option key={k} value={k}>
          {TEMPLATES[k].label} ({k})
        </option>
      ))}
    </select>
  );
  const themeSelect = (
    <select
      key="theme"
      className="ws-select"
      value={theme}
      onChange={(e) => onTheme(e.target.value)}
      title="Theme"
    >
      {THEMES.map((t) => (
        <option key={t.name} value={t.name}>
          {t.name}
        </option>
      ))}
    </select>
  );

  return (
    <div className="wsbar">
      <button
        className={`ws-btn ${sidebarOpen ? 'active' : ''}`}
        onClick={onToggleSidebar}
        title="Toggle file sidebar"
      >
        ☰
      </button>
      <div className="ws-tabs">
        {workspaces.map((w) => (
          <div
            key={w.id}
            className={`ws-tab ${w.id === active?.id ? 'active' : ''}`}
            onClick={() => onSelect(w.id)}
            title={`${w.name} — ${templateLabel(w.template)} template`}
          >
            <span className="ws-dot" style={{ background: w.color }} />
            <span className="ws-name">{w.name}</span>
            <button
              className="ws-close"
              onClick={(e) => {
                e.stopPropagation();
                onClose(w.id);
              }}
              title="Close workspace"
            >
              ×
            </button>
          </div>
        ))}
        <button className="ws-new" onClick={onNew} title={`New workspace (${modifierLabel()}+T)`}>
          +
        </button>
      </div>
      <div className="ws-controls">
        <button className="ws-add" onClick={onAddTerminal} title="Create terminal">
          +
        </button>
        {active && (
          <>
            <select
              className="ws-select"
              value={active.layoutMode ?? 'auto'}
              onChange={(e) => onSetLayoutMode(active.id, e.target.value as GridMode)}
              title="Grid layout mode — Auto adapts columns to the window, Grid uses the template design, Compact fits more terminals, Large shows fewer bigger ones"
            >
              {GRID_MODES.map((m) => (
                <option key={m.key} value={m.key} title={m.hint}>
                  ▦ {m.label}
                </option>
              ))}
            </select>
            <button
              className={`ws-btn ws-grid-focus${gridFocusMode ? ' active' : ''}`}
              onClick={() => onToggleGridFocus(active.id)}
              title={gridFocusMode ? 'Exit Grid Focus (Esc) — restore sidebar, 1x zoom' : 'Enter Grid Focus — hide sidebar, zoom grid for readability'}
            >
              {gridFocusMode ? '🔍⤡' : '🔍⤢'}
            </button>
          </>
        )}
        <div className="ws-secondary">
          {cliToggle}
          {templateSelect}
          {themeSelect}
          <GatewayChip onOpenDevices={() => onView('devices')} />
        </div>
        <div className="ws-more-wrap" ref={moreRef}>
          <button
            className={`ws-btn ws-more-btn${moreOpen ? ' active' : ''}`}
            onClick={() => setMoreOpen((o) => !o)}
            title="More controls"
          >
            ⋯
          </button>
          {moreOpen && (
            <div className="ws-more-menu">
              {cliToggle}
              {templateSelect}
              {themeSelect}
            </div>
          )}
        </div>
        <div className="ws-view">
          <button
            className={`ws-btn ${view === 'workspace' ? 'active' : ''}`}
            onClick={() => onView('workspace')}
            title="Editor + Terminal (Cmd+P for command palette)"
            aria-label="Editor and Terminal"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M3 9h18M9 9v11" />
            </svg>
          </button>
          <button
            className={`ws-btn ${view === 'grid' ? 'active' : ''}`}
            onClick={() => onView('grid')}
            title="Card grid layout"
            aria-label="Card grid"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="8" height="8" rx="1.5" />
              <rect x="13" y="3" width="8" height="8" rx="1.5" />
              <rect x="3" y="13" width="8" height="8" rx="1.5" />
              <rect x="13" y="13" width="8" height="8" rx="1.5" />
            </svg>
          </button>
          <button
            className={`ws-btn ${view === 'kanban' ? 'active' : ''}`}
            onClick={() => onView('kanban')}
            title="Orchestrator board"
            aria-label="Orchestrator board"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="5" height="18" rx="1.2" />
              <rect x="9.5" y="3" width="5" height="12" rx="1.2" />
              <rect x="16" y="3" width="5" height="15" rx="1.2" />
            </svg>
          </button>
          <button
            className={`ws-btn ${view === 'cards' ? 'active' : ''}`}
            onClick={() => onView('cards')}
            title="Task center"
            aria-label="Task center"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="17" rx="2" />
              <path d="M3 9h18M7 14h6M7 17h4" />
            </svg>
          </button>
          <button
            className={`ws-btn ${view === 'planner' || view === 'memory' || view === 'ceo' ? 'active' : ''}`}
            onClick={() => onView('planner')}
            title="Planner (CEO Scheduler + Memory)"
            aria-label="Planner"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="5" width="18" height="16" rx="2" />
              <path d="M3 10h18M8 3v4M16 3v4M8 15l2.5 2.5L16 13" />
            </svg>
          </button>
          <button
            className={`ws-btn ${view === 'ide' ? 'active' : ''}`}
            onClick={() => onView('ide')}
            title="IDE (VS Code layout)"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
              <path d="M6 3v14" />
              <path d="M10 3v14" />
              <path d="M14 3v14" />
              <path d="M18 3v14" />
            </svg>
          </button>
          <button
            className={`ws-btn ${view === 'django-reviewer' ? 'active' : ''}`}
            onClick={() => onView('django-reviewer')}
            title="Django Project Reviewer"
            aria-label="Django Project Reviewer"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3l2.1 4.9L19 9l-3.5 3.4.9 5.1L12 15l-4.4 2.5.9-5.1L5 9l4.9-1.1z" />
            </svg>
          </button>
          <button
            className={`ws-btn ${view === 'agent' ? 'active' : ''}`}
            onClick={() => onView('agent')}
            title="Agent Workspace (OpenCode)"
            aria-label="Agent Workspace"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="5" y="8" width="14" height="11" rx="2.5" />
              <circle cx="9.5" cy="13" r="1" fill="currentColor" stroke="none" />
              <circle cx="14.5" cy="13" r="1" fill="currentColor" stroke="none" />
              <path d="M12 8V5M9 5h6" />
            </svg>
          </button>
          <button
            className={`ws-btn ${view === 'devices' ? 'active' : ''}`}
            onClick={() => onView('devices')}
            title="Devices — remote access & pairing"
            aria-label="Devices"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="7" y="2.5" width="10" height="19" rx="2.2" />
              <path d="M11 18.5h2" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
