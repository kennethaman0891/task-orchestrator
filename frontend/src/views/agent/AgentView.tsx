'use client';

import { useTheme } from '@/contexts/ThemeContext';

interface Props {
  projectPath?: string;
  workspaces: { id: string; name: string; projectPath?: string }[];
  onToast: (msg: string, error?: boolean) => void;
}

export function AgentView({ projectPath, workspaces, onToast }: Props) {
  const { theme: t } = useTheme();
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: t.spacing.md, color: t.colors.text.muted }}>
      <div style={{ fontSize: '48px' }}>🤖</div>
      <h2 style={{ margin: 0, fontSize: t.fontSize.xxl, color: t.colors.text.primary }}>Agent Workspace</h2>
      <p style={{ margin: 0, fontSize: t.fontSize.sm }}>OpenCode integration — coming soon</p>
    </div>
  );
}
