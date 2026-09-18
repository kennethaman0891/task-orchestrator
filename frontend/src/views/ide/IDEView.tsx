'use client';

import { useTheme } from '@/contexts/ThemeContext';
import type { UnifiedTerminal } from '@/types';
import type { Workspace } from '@/lib/workspace';

interface Props {
  activeWorkspace?: Workspace;
  workspaces: Workspace[];
  terminals: Record<string, UnifiedTerminal>;
  openFiles: { path: string; name: string; dirty?: boolean }[];
  activeFile: string | null;
  gotoNonce: number;
  onSelectTerminal: (id: string | null) => void;
  onOpenFile: (path: string, name: string) => void;
  onCloseFile: (path: string) => void;
  onSetGotoNonce: (n: number) => void;
  onToast: (msg: string, error?: boolean) => void;
}

export function IDEView({ activeWorkspace, terminals, openFiles, activeFile, onToast }: Props) {
  const { theme: t } = useTheme();
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: t.spacing.md, color: t.colors.text.muted }}>
      <div style={{ fontSize: '48px' }}>💻</div>
      <h2 style={{ margin: 0, fontSize: t.fontSize.xxl, color: t.colors.text.primary }}>IDE View</h2>
      <p style={{ margin: 0, fontSize: t.fontSize.sm }}>Code editor with file tree — coming soon</p>
    </div>
  );
}
