'use client';

import { useTheme } from '@/contexts/ThemeContext';
import { useWindowFullscreen } from '@/hooks/useWindowFullscreen';
import { isTauri } from '@/lib/tauri';
import type { View } from '@/lib/workspace';
import type { WorkspaceNotificationsState } from '@/hooks/useWorkspaceNotifications';
import { NotificationPopover } from '@/components/notifications/NotificationPopover';

const VIEW_LABELS: Record<View, string> = {
  workspace: 'Workspace',
  agent: 'Qwen Prime',
  grid: 'Grid',
  ide: 'IDE',
  city: 'Developer City',
  colab: 'Colab',
  dashboard: 'Dashboard',
  desks: 'Desks',
  kanban: 'Kanban',
  cards: 'Cards',
  planner: 'Planner',
  devices: 'Devices',
  'django-reviewer': 'Django Reviewer',
  wizard: 'New Workspace',
  settings: 'Settings',
};

const GLOBAL_VIEWS = new Set<View>(['wizard', 'settings', 'devices', 'colab', 'city']);

interface WindowTitleBarProps {
  view: View;
  workspaceName?: string;
  sidebarOpen: boolean;
  notificationsState?: WorkspaceNotificationsState;
}

export function WindowTitleBar({
  view,
  workspaceName,
  sidebarOpen,
  notificationsState,
}: WindowTitleBarProps) {
  const { theme: t } = useTheme();
  const { isFullscreen } = useWindowFullscreen();
  const viewLabel = VIEW_LABELS[view] || view;
  const showWorkspaceName = Boolean(workspaceName) && !GLOBAL_VIEWS.has(view);

  return (
    <div
      data-tauri-drag-region
      style={{
        height: '40px',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        paddingLeft: isTauri() && !sidebarOpen && !isFullscreen ? '36px' : '14px',
        paddingRight: '14px',
        background: t.colors.bg.secondary,
        borderBottom: `1px solid ${t.colors.border.subtle}`,
        transition: 'padding-left 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
        userSelect: 'none',
      }}
    >
      <span
        data-tauri-drag-region
        style={{
          fontSize: '12px',
          fontWeight: 600,
          color: t.colors.text.primary,
          letterSpacing: '-0.1px',
          whiteSpace: 'nowrap',
        }}
      >
        {viewLabel}
      </span>
      {showWorkspaceName && (
        <>
          <span
            data-tauri-drag-region
            style={{
              fontSize: '12px',
              color: t.colors.text.muted,
            }}
          >
            /
          </span>
          <span
            data-tauri-drag-region
            style={{
              fontSize: '12px',
              fontWeight: 400,
              color: t.colors.text.secondary,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0,
            }}
          >
            {workspaceName}
          </span>
        </>
      )}
      <div
        data-tauri-drag-region
        style={{
          flex: 1,
          minWidth: '24px',
          height: '100%',
        }}
      />
      {notificationsState && (
        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
          <NotificationPopover
            notifications={notificationsState.notifications}
            unreadCount={notificationsState.unreadCount}
            hasAsking={notificationsState.hasAsking}
            onClearAll={notificationsState.clearAll}
            onDismiss={notificationsState.dismissNotification}
            onNavigate={notificationsState.onNavigate}
          />
        </div>
      )}
    </div>
  );
}
