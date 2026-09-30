'use client';

import { useEffect, useRef, useState } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { inputBase, inputFocus, buttonBase, buttonSize, buttonVariant } from '@/lib/theme';
import type { TemplateKey } from '@/lib/workspace';
import { TEMPLATES } from '@/lib/workspace';
import { tauri, isTauri } from '@/lib/tauri';
import { FolderOpen, Rocket, X } from 'lucide-react';

interface Props {
  onCreate: (config: { projectPath?: string; template: TemplateKey; command?: string }) => void;
  onClose: () => void;
}

/* Tiny cols×rows preview drawn inside each template button */
function MiniGrid({ cols, rows, active, accent, muted }: {
  cols: number; rows: number; active: boolean; accent: string; muted: string;
}) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${cols}, 4px)`,
        gridAutoRows: '4px',
        gap: '2px',
        width: 'fit-content',
      }}
      aria-hidden
    >
      {Array.from({ length: cols * rows }).map((_, i) => (
        <div key={i} style={{ width: 4, height: 4, borderRadius: 1, background: active ? accent : muted }} />
      ))}
    </div>
  );
}

export function WizardView({ onCreate, onClose }: Props) {
  const { theme: t } = useTheme();
  const [projectPath, setProjectPath] = useState('');
  const [template, setTemplate] = useState<TemplateKey>(4);
  const [command, setCommand] = useState('opencode');
  const [focused, setFocused] = useState<'path' | 'cmd' | null>(null);
  const pathRef = useRef<HTMLInputElement>(null);

  const submit = () =>
    onCreate({ projectPath: projectPath || undefined, template, command: command || undefined });

  /* Auto-focus the Location field when the modal opens */
  useEffect(() => {
    pathRef.current?.focus();
  }, []);

  /* Escape closes, Cmd/Ctrl+Enter submits (re-registered each render so state stays fresh) */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const labelStyle = {
    display: 'block',
    fontSize: '11px',
    fontWeight: '600',
    color: t.colors.text.muted,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.6px',
    marginBottom: t.spacing.xs,
  };

  const fieldStyle = (k: 'path' | 'cmd') => ({
    ...inputBase(t),
    ...(focused === k ? inputFocus(t) : {}),
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New Workspace"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(0, 0, 0, 0.6)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: t.spacing.lg,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '480px',
          maxWidth: '100%',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          background: t.colors.bg.secondary,
          border: `1px solid ${t.colors.border.primary}`,
          borderRadius: t.borderRadius.xl,
          boxShadow: t.shadow.xl,
        }}
      >
        {/* ── Header ── */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: t.spacing.md,
          padding: `${t.spacing.lg} ${t.spacing.lg} ${t.spacing.md}`,
          borderBottom: `1px solid ${t.colors.border.primary}`,
        }}>
          <div style={{
            width: '34px',
            height: '34px',
            borderRadius: '8px',
            flexShrink: 0,
            background: t.colors.accent.light,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: t.colors.accent.primary,
          }}>
            <Rocket size={16} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: '15px', fontWeight: t.fontWeight.bold, color: t.colors.text.primary }}>
              New Workspace
            </div>
            <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.secondary, marginTop: '2px' }}>
              Configure your terminal workspace
            </div>
          </div>
          <button
            style={{
              ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'),
              width: '28px', height: '28px', padding: 0, flexShrink: 0,
            }}
            onClick={onClose}
            title="Close"
          >
            <X size={14} />
          </button>
        </div>

        {/* ── Body ── */}
        <div style={{
          padding: t.spacing.lg,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: t.spacing.lg,
          flex: 1,
        }}>
          {/* Location */}
          <div>
            <span style={labelStyle}>Location</span>
            <div style={{ display: 'flex', gap: t.spacing.sm }}>
              <input
                ref={pathRef}
                value={projectPath}
                onChange={(e) => setProjectPath(e.target.value)}
                placeholder="/path/to/project (optional)"
                onFocus={() => setFocused('path')}
                onBlur={() => setFocused(null)}
                style={{ ...fieldStyle('path'), flex: 1, minWidth: 0 }}
              />
              <button
                style={{ ...buttonBase(t), ...buttonSize(t, 'md'), ...buttonVariant(t, 'secondary') }}
                onClick={async () => {
                  if (!isTauri()) return;
                  try {
                    const path = await tauri.pickFolder();
                    if (path) setProjectPath(path);
                  } catch {}
                }}
                title="Browse for a project folder"
              >
                <FolderOpen size={14} />
              </button>
            </div>
          </div>

          {/* Layout */}
          <div>
            <span style={labelStyle}>Layout</span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: t.spacing.sm }}>
              {(Object.keys(TEMPLATES) as unknown as TemplateKey[]).map((k) => {
                const sel = template === k;
                return (
                  <button
                    key={k}
                    onClick={() => setTemplate(k)}
                    style={{
                      ...buttonBase(t), ...buttonSize(t, 'sm'),
                      background: sel ? t.colors.accent.light : t.colors.bg.tertiary,
                      color: sel ? t.colors.accent.primary : t.colors.text.secondary,
                      border: `1px solid ${sel ? t.colors.accent.primary : t.colors.border.primary}`,
                      alignItems: 'center',
                      gap: '8px',
                      height: 'auto',
                      padding: `${t.spacing.md} ${t.spacing.sm}`,
                    }}
                  >
                    <MiniGrid
                      cols={TEMPLATES[k].cols}
                      rows={TEMPLATES[k].rows}
                      active={sel}
                      accent={t.colors.accent.primary}
                      muted={t.colors.text.muted}
                    />
                    <span style={{ fontSize: t.fontSize.xs, fontWeight: sel ? '600' : '400' }}>
                      {TEMPLATES[k].label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Launch */}
          <div>
            <span style={labelStyle}>Launch</span>
            <input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              onFocus={() => setFocused('cmd')}
              onBlur={() => setFocused(null)}
              placeholder="e.g. opencode, claude"
              style={fieldStyle('cmd')}
            />
            <span style={{
              display: 'block',
              fontSize: t.fontSize.xxs,
              color: t.colors.text.muted,
              marginTop: t.spacing.xs,
            }}>
              CLI command auto-launched in each terminal
            </span>
          </div>
        </div>

        {/* ── Footer ── */}
        <div style={{
          display: 'flex',
          justifyContent: 'flex-end',
          gap: t.spacing.sm,
          padding: `${t.spacing.md} ${t.spacing.lg}`,
          borderTop: `1px solid ${t.colors.border.primary}`,
        }}>
          <button
            style={{ ...buttonBase(t), ...buttonSize(t, 'md'), ...buttonVariant(t, 'ghost') }}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            style={{ ...buttonBase(t), ...buttonSize(t, 'md'), ...buttonVariant(t, 'primary') }}
            onClick={submit}
          >
            <Rocket size={14} /> Create Workspace
          </button>
        </div>
      </div>
    </div>
  );
}
