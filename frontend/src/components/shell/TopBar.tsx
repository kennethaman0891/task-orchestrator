'use client';

import { useState, useEffect, useRef } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { buttonBase, buttonSize, buttonVariant, scrollbarStyle } from '@/lib/theme';
import type { Workspace, View } from '@/lib/workspace';
import { templateLabel, THEMES } from '@/lib/workspace';
import { getThemeByName } from '@/lib/theme';
import { isTauri } from '@/lib/tauri';
import {
  PanelLeftClose, PanelLeftOpen, Plus, TerminalSquare, LayoutGrid,
  Kanban, ListChecks, CalendarDays, Code2, Bot, Smartphone,
  FlaskConical, Clock,
} from 'lucide-react';

interface Props {
  workspaces: Workspace[];
  activeId: string;
  view: View;
  sidebarOpen: boolean;
  connected: boolean;
  onToggleSidebar: () => void;
  onSelectWorkspace: (id: string) => void;
  onNewWorkspace: () => void;
  onCloseWorkspace: (id: string) => void;
  onView: (v: View) => void;
}

const VIEW_TABS: { key: View; label: string; icon: React.ReactNode }[] = [
  { key: 'workspace', label: 'Workspace', icon: <TerminalSquare size={14} /> },
  { key: 'grid', label: 'Grid', icon: <LayoutGrid size={14} /> },
  { key: 'kanban', label: 'Kanban', icon: <Kanban size={14} /> },
  { key: 'cards', label: 'Tasks', icon: <ListChecks size={14} /> },
  { key: 'planner', label: 'Planner', icon: <CalendarDays size={14} /> },
  { key: 'ide', label: 'IDE', icon: <Code2 size={14} /> },
  { key: 'agent', label: 'Agent', icon: <Bot size={14} /> },
  { key: 'devices', label: 'Devices', icon: <Smartphone size={14} /> },
  { key: 'django-reviewer', label: 'Django', icon: <FlaskConical size={14} /> },
];

export function TopBar({
  workspaces, activeId, view, sidebarOpen, connected,
  onToggleSidebar, onSelectWorkspace, onNewWorkspace, onCloseWorkspace, onView,
}: Props) {
  const { theme } = useTheme();
  const [clock, setClock] = useState('');

  useEffect(() => {
    const tick = () => setClock(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    tick();
    const interval = setInterval(tick, 10000);
    return () => clearInterval(interval);
  }, []);

  const t = theme;

  return (
    <>
      {/* ── Main topbar ────────────────────────────────────────── */}
      <div style={{
        height: t.layout.topbarHeight,
        background: t.colors.bg.secondary,
        borderBottom: `1px solid ${t.colors.border.primary}`,
        display: 'flex',
        alignItems: 'center',
        gap: t.spacing.sm,
        padding: `0 ${t.spacing.md}`,
        flexShrink: 0,
        zIndex: 20,
      }}>
        {/* Sidebar toggle */}
        <button
          style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), width: '28px', height: '28px', padding: 0 }}
          onClick={onToggleSidebar}
          title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
        >
          {sidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
        </button>

        {/* Workspace tabs */}
        <div style={{ display: 'flex', gap: '2px', overflow: 'auto', flex: '0 1 auto', ...scrollbarStyle(t, false) }}>
          {workspaces.map((ws) => (
            <button
              key={ws.id}
              style={{
                display: 'flex', alignItems: 'center', gap: t.spacing.xs,
                padding: `4px ${t.spacing.md}`,
                background: ws.id === activeId ? t.colors.bg.tertiary : 'transparent',
                color: ws.id === activeId ? t.colors.text.primary : t.colors.text.secondary,
                border: `1px solid ${ws.id === activeId ? t.colors.border.primary : 'transparent'}`,
                borderRadius: t.borderRadius.md,
                cursor: 'pointer', fontSize: t.fontSize.sm, fontFamily: t.fontFamily.sans,
                whiteSpace: 'nowrap', transition: `all ${t.transition.fast}`,
              }}
              onClick={() => onSelectWorkspace(ws.id)}
              title={ws.name}
            >
              <span style={{
                width: 8, height: 8, borderRadius: '50%',
                background: ws.color || t.colors.accent.primary,
                flexShrink: 0,
              }} />
              <span>{ws.name}</span>
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => { e.stopPropagation(); onCloseWorkspace(ws.id); }}
                style={{ color: t.colors.text.muted, fontSize: t.fontSize.xs, cursor: 'pointer', padding: '0 2px' }}
                title="Close"
              >
                ×
              </span>
            </button>
          ))}
          <button
            style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), fontSize: t.fontSize.lg, padding: '0 8px' }}
            onClick={onNewWorkspace}
            title="New workspace (Cmd+T)"
          >
            +
          </button>
        </div>

        {/* Spacer */}
        <div style={{ flex: 1 }} />

        {/* Connection status */}
        <span style={{ display: 'flex', alignItems: 'center', gap: t.spacing.xs, fontSize: t.fontSize.xs, color: connected ? t.colors.success.primary : t.colors.danger.primary }}>
          <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor' }} />
          {connected ? 'connected' : 'connecting...'}
        </span>

        {/* Clock */}
        <span style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted, fontFamily: t.fontFamily.mono }}>
          {clock}
        </span>
      </div>

      {/* ── View tabs bar ──────────────────────────────────────── */}
      <div style={{
        height: '34px',
        background: t.colors.bg.primary,
        borderBottom: `1px solid ${t.colors.border.subtle}`,
        display: 'flex',
        alignItems: 'center',
        gap: '1px',
        padding: `0 ${t.spacing.md}`,
        flexShrink: 0,
      }}>
        {VIEW_TABS.map((tab) => (
          <button
            key={tab.key}
            style={{
              display: 'flex', alignItems: 'center', gap: t.spacing.xs,
              padding: `4px ${t.spacing.md}`,
              background: view === tab.key ? t.colors.bg.tertiary : 'transparent',
              color: view === tab.key ? t.colors.text.primary : t.colors.text.muted,
              border: 'none',
              borderBottom: view === tab.key ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
              borderRadius: `${t.borderRadius.sm} ${t.borderRadius.sm} 0 0`,
              cursor: 'pointer', fontSize: t.fontSize.xs, fontFamily: t.fontFamily.sans,
              fontWeight: view === tab.key ? t.fontWeight.semibold : t.fontWeight.normal,
              transition: `all ${t.transition.fast}`,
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
    </>
  );
}
