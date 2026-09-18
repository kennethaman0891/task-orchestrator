'use client';

import { useState, useRef, useCallback } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { inputBase, selectBase, buttonBase, buttonSize, buttonVariant, cardBase, scrollbarStyle, dividerHorizontal } from '@/lib/theme';
import type { TemplateKey } from '@/lib/workspace';
import { TEMPLATES } from '@/lib/workspace';
import { isTauri } from '@/lib/tauri';
import { FolderOpen, Terminal, Rocket } from 'lucide-react';

interface Props {
  onCreate: (config: { projectPath?: string; template: TemplateKey; command?: string }) => void;
  onClose: () => void;
}

export function WizardView({ onCreate, onClose }: Props) {
  const { theme: t } = useTheme();
  const [projectPath, setProjectPath] = useState('');
  const [template, setTemplate] = useState<TemplateKey>(4);
  const [command, setCommand] = useState('opencode');

  return (
    <div style={{
      flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: t.colors.bg.primary,
    }}>
      <div style={{
        width: '460px',
        background: t.colors.bg.secondary,
        border: `1px solid ${t.colors.border.primary}`,
        borderRadius: t.borderRadius.xl,
        padding: t.spacing.xxl,
        boxShadow: t.shadow.xl,
      }}>
        {/* Header */}
        <div style={{ textAlign: 'center', marginBottom: t.spacing.xl }}>
          <div style={{ fontSize: '48px', marginBottom: t.spacing.md }}>🚀</div>
          <h1 style={{ margin: 0, fontSize: t.fontSize.xxl, fontWeight: t.fontWeight.bold, color: t.colors.text.primary }}>
            New Workspace
          </h1>
          <p style={{ margin: `${t.spacing.sm} 0 0`, fontSize: t.fontSize.sm, color: t.colors.text.secondary }}>
            Configure your terminal workspace
          </p>
        </div>

        {/* Project path */}
        <div style={{ marginBottom: t.spacing.lg }}>
          <label style={{ display: 'block', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.medium, color: t.colors.text.secondary, marginBottom: t.spacing.xs }}>
            Project Path (optional)
          </label>
          <div style={{ display: 'flex', gap: t.spacing.sm }}>
            <input
              value={projectPath}
              onChange={(e) => setProjectPath(e.target.value)}
              placeholder="/path/to/project"
              style={{ ...inputBase(t), flex: 1 }}
            />
            <button
              style={{ ...buttonBase(t), ...buttonSize(t, 'md'), ...buttonVariant(t, 'secondary') }}
              onClick={async () => {
                if (!isTauri()) return;
                try {
                  const { tauri } = await import('@/lib/tauri');
                  const path = await tauri.pickFolder();
                  if (path) setProjectPath(path);
                } catch {}
              }}
            >
              <FolderOpen size={14} />
            </button>
          </div>
        </div>

        {/* Template */}
        <div style={{ marginBottom: t.spacing.lg }}>
          <label style={{ display: 'block', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.medium, color: t.colors.text.secondary, marginBottom: t.spacing.xs }}>
            Layout Template
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: t.spacing.sm }}>
            {(Object.keys(TEMPLATES) as unknown as TemplateKey[]).map((k) => (
              <button
                key={k}
                style={{
                  ...buttonBase(t), ...buttonSize(t, 'sm'),
                  background: template === k ? t.colors.accent.light : t.colors.bg.tertiary,
                  color: template === k ? t.colors.accent.primary : t.colors.text.secondary,
                  border: `1px solid ${template === k ? t.colors.accent.primary : t.colors.border.primary}`,
                  flexDirection: 'column', height: 'auto', padding: `${t.spacing.md} ${t.spacing.sm}`,
                }}
                onClick={() => setTemplate(k)}
              >
                <span style={{ fontSize: t.fontSize.xl, fontWeight: t.fontWeight.bold }}>{k}</span>
                <span style={{ fontSize: t.fontSize.xxs }}>{TEMPLATES[k].label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Command */}
        <div style={{ marginBottom: t.spacing.xl }}>
          <label style={{ display: 'block', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.medium, color: t.colors.text.secondary, marginBottom: t.spacing.xs }}>
            CLI Command (auto-launch)
          </label>
          <input
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="e.g. opencode, claude"
            style={inputBase(t)}
          />
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', gap: t.spacing.sm, justifyContent: 'flex-end' }}>
          <button
            style={{ ...buttonBase(t), ...buttonSize(t, 'md'), ...buttonVariant(t, 'ghost') }}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            style={{ ...buttonBase(t), ...buttonSize(t, 'md'), ...buttonVariant(t, 'primary') }}
            onClick={() => onCreate({ projectPath: projectPath || undefined, template, command: command || undefined })}
          >
            <Rocket size={14} /> Create Workspace
          </button>
        </div>
      </div>
    </div>
  );
}
