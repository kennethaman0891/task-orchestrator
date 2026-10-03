'use client';

import { useEffect, useRef, useState, useMemo } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import type { TemplateKey } from '@/lib/workspace';
import { TEMPLATES } from '@/lib/workspace';
import { tauri, isTauri } from '@/lib/tauri';
import {
  FolderOpen,
  Folder,
  Rocket,
  X,
  Check,
  Code2,
  Sparkles,
  Cpu,
  Terminal,
  Layers,
} from 'lucide-react';

interface Props {
  onCreate: (config: {
    name?: string;
    projectPath?: string;
    template: TemplateKey;
    command?: string;
    color?: string;
  }) => void;
  onClose: () => void;
}

const PALETTE = [
  { hex: '#3b82f6', label: 'Blue' },
  { hex: '#10b981', label: 'Emerald' },
  { hex: '#8b5cf6', label: 'Purple' },
  { hex: '#f59e0b', label: 'Amber' },
  { hex: '#ec4899', label: 'Rose' },
  { hex: '#06b6d4', label: 'Cyan' },
];

const CLI_PRESETS = [
  { id: 'opencode', label: 'OpenCode', cmd: 'opencode', icon: Code2, desc: 'AI Coding Agent' },
  { id: 'claude', label: 'Claude', cmd: 'claude', icon: Sparkles, desc: 'Claude Code CLI' },
  { id: 'gemini', label: 'Gemini', cmd: 'gemini', icon: Cpu, desc: 'Gemini CLI' },
  { id: 'shell', label: 'Shell', cmd: '', icon: Terminal, desc: 'Plain login shell' },
];

/* Miniature split-screen terminal window preview */
function MiniWindow({
  cols,
  rows,
  active,
  accent,
}: {
  cols: number;
  rows: number;
  active: boolean;
  accent: string;
}) {
  return (
    <div
      style={{
        width: '48px',
        height: '34px',
        borderRadius: '5px',
        background: active ? 'rgba(15, 23, 42, 0.95)' : 'rgba(0, 0, 0, 0.5)',
        border: `1px solid ${active ? accent : 'rgba(255, 255, 255, 0.12)'}`,
        boxShadow: active ? `0 0 14px ${accent}45` : '0 2px 4px rgba(0, 0, 0, 0.3)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        transition: 'all 0.18s cubic-bezier(0.16, 1, 0.3, 1)',
      }}
      aria-hidden
    >
      {/* Titlebar with traffic lights */}
      <div
        style={{
          height: '7px',
          background: active ? `${accent}25` : 'rgba(255, 255, 255, 0.05)',
          borderBottom: `1px solid ${active ? `${accent}40` : 'rgba(255, 255, 255, 0.06)'}`,
          display: 'flex',
          alignItems: 'center',
          gap: '2.5px',
          padding: '0 4px',
          flexShrink: 0,
        }}
      >
        <div style={{ width: 2.5, height: 2.5, borderRadius: '50%', background: active ? '#f87171' : 'rgba(255, 255, 255, 0.3)' }} />
        <div style={{ width: 2.5, height: 2.5, borderRadius: '50%', background: active ? '#fbbf24' : 'rgba(255, 255, 255, 0.3)' }} />
        <div style={{ width: 2.5, height: 2.5, borderRadius: '50%', background: active ? '#4ade80' : 'rgba(255, 255, 255, 0.3)' }} />
      </div>

      {/* Pane grid */}
      <div
        style={{
          flex: 1,
          padding: '2.5px',
          display: 'grid',
          gridTemplateColumns: `repeat(${cols}, 1fr)`,
          gridTemplateRows: `repeat(${rows}, 1fr)`,
          gap: '2px',
        }}
      >
        {Array.from({ length: cols * rows }).map((_, i) => (
          <div
            key={i}
            style={{
              borderRadius: '2px',
              background: active ? `${accent}35` : 'rgba(255, 255, 255, 0.09)',
              border: `1px solid ${active ? accent : 'rgba(255, 255, 255, 0.08)'}`,
              transition: 'all 0.18s ease',
            }}
          />
        ))}
      </div>
    </div>
  );
}

export function WizardView({ onCreate, onClose }: Props) {
  const { theme: t } = useTheme();
  const [name, setName] = useState('');
  const [projectPath, setProjectPath] = useState('');
  const [template, setTemplate] = useState<TemplateKey>(4);
  const [command, setCommand] = useState('opencode');
  const [selectedColor, setSelectedColor] = useState('#3b82f6');
  const [focused, setFocused] = useState<'name' | 'path' | 'cmd' | null>(null);
  const [hoveredPreset, setHoveredPreset] = useState<string | null>(null);
  const [hoveredTemplate, setHoveredTemplate] = useState<TemplateKey | null>(null);
  const pathRef = useRef<HTMLInputElement>(null);

  // Derived folder name for display
  const folderBasename = useMemo(() => {
    if (!projectPath) return '';
    return projectPath.split(/[/\\]/).filter(Boolean).pop() || projectPath;
  }, [projectPath]);

  // When a folder is picked, auto-fill workspace name if empty or matches old folder
  const handleFolderPicked = (path: string) => {
    const clean = path.trim().replace(/^["']|["']$/g, '');
    setProjectPath(clean);
    const base = clean.split(/[/\\]/).filter(Boolean).pop() || '';
    if (!name || name === folderBasename) {
      setName(base);
    }
  };

  const handleBrowseFolder = async () => {
    if (!isTauri()) return;
    try {
      const picked = await tauri.pickFolder();
      if (picked) handleFolderPicked(picked);
    } catch (err) {
      console.error('[WizardView] pickFolder error:', err);
    }
  };

  const submit = () => {
    const cleanPath = projectPath.trim().replace(/^["']|["']$/g, '');
    const cleanCmd = command.trim();
    onCreate({
      name: name.trim() || undefined,
      projectPath: cleanPath || undefined,
      template,
      command: cleanCmd || undefined,
      color: selectedColor,
    });
  };

  /* Auto-focus the Location field when the modal opens */
  useEffect(() => {
    pathRef.current?.focus();
  }, []);

  /* Escape closes, Cmd/Ctrl+Enter submits */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const sectionLabelStyle = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    fontSize: '11px',
    fontWeight: '600' as const,
    color: 'rgba(255, 255, 255, 0.5)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.8px',
    marginBottom: '8px',
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New Workspace"
      className="wz-backdrop"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(0, 0, 0, 0.72)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: t.spacing.lg,
      }}
    >
      <div
        className="wz-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '540px',
          maxWidth: '100%',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'linear-gradient(180deg, #17181c 0%, #101114 100%)',
          border: '1px solid rgba(255, 255, 255, 0.09)',
          borderRadius: '16px',
          boxShadow: '0 24px 64px -12px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(255, 255, 255, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {/* Subtle ambient light gradient at the top */}
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: '140px',
            background: `radial-gradient(ellipse at 50% 0%, ${selectedColor}22 0%, transparent 70%)`,
            pointerEvents: 'none',
            zIndex: 0,
            transition: 'background 0.3s ease',
          }}
        />

        {/* ── Header ── */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            display: 'flex',
            alignItems: 'center',
            gap: '14px',
            padding: '20px 24px 16px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.07)',
          }}
        >
          <div
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '10px',
              flexShrink: 0,
              background: `linear-gradient(135deg, ${selectedColor}30 0%, ${selectedColor}10 100%)`,
              border: `1px solid ${selectedColor}50`,
              boxShadow: `0 0 16px ${selectedColor}30`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: selectedColor,
              transition: 'all 0.3s ease',
            }}
          >
            <Rocket size={19} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: '16px', fontWeight: '600', color: '#f8fafc', letterSpacing: '-0.2px' }}>
              Create Workspace
            </div>
            <div style={{ fontSize: '12px', color: 'rgba(255, 255, 255, 0.5)', marginTop: '2px' }}>
              Configure environment directory, grid layout, and terminal CLI
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close"
            style={{
              width: '30px',
              height: '30px',
              padding: 0,
              flexShrink: 0,
              borderRadius: '8px',
              background: 'rgba(255, 255, 255, 0.04)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              color: 'rgba(255, 255, 255, 0.6)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)';
              e.currentTarget.style.color = '#ffffff';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'rgba(255, 255, 255, 0.04)';
              e.currentTarget.style.color = 'rgba(255, 255, 255, 0.6)';
            }}
          >
            <X size={15} />
          </button>
        </div>

        {/* ── Body ── */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            padding: '22px 24px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '20px',
            flex: 1,
          }}
        >
          {/* 1. Location & Identity */}
          <div>
            <div style={sectionLabelStyle}>
              <span>Project Directory</span>
              <span style={{ fontSize: '10px', textTransform: 'none', color: 'rgba(255,255,255,0.35)', fontWeight: 400 }}>
                Optional · Defaults to Home
              </span>
            </div>

            {projectPath ? (
              /* Selected Folder Card */
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  background: `${selectedColor}10`,
                  border: `1px solid ${selectedColor}35`,
                  boxShadow: `0 2px 8px ${selectedColor}15`,
                  transition: 'all 0.2s ease',
                }}
              >
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    background: `${selectedColor}25`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: selectedColor,
                    flexShrink: 0,
                  }}
                >
                  <FolderOpen size={16} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '13px', fontWeight: '600', color: '#ffffff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {folderBasename}
                  </div>
                  <div style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.5)', fontFamily: t.fontFamily.mono, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: '1px' }}>
                    {projectPath}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={handleBrowseFolder}
                    style={{
                      padding: '5px 10px',
                      borderRadius: '6px',
                      background: 'rgba(255, 255, 255, 0.08)',
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      color: '#f1f5f9',
                      fontSize: '11px',
                      fontWeight: 500,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255, 255, 255, 0.15)'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)'; }}
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    onClick={() => setProjectPath('')}
                    title="Clear selected folder"
                    style={{
                      width: '26px',
                      height: '26px',
                      borderRadius: '6px',
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      color: 'rgba(255, 255, 255, 0.5)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.color = '#ef4444'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.color = 'rgba(255, 255, 255, 0.5)'; }}
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>
            ) : (
              /* Unselected Folder Input */
              <div style={{ display: 'flex', gap: '8px' }}>
                <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
                  <Folder
                    size={14}
                    style={{
                      position: 'absolute',
                      left: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: focused === 'path' ? selectedColor : 'rgba(255, 255, 255, 0.35)',
                      pointerEvents: 'none',
                      transition: 'color 0.15s ease',
                    }}
                  />
                  <input
                    ref={pathRef}
                    value={projectPath}
                    onChange={(e) => setProjectPath(e.target.value)}
                    placeholder="/path/to/project (or browse folder)"
                    onFocus={() => setFocused('path')}
                    onBlur={() => setFocused(null)}
                    style={{
                      width: '100%',
                      height: '38px',
                      paddingLeft: '36px',
                      paddingRight: '12px',
                      borderRadius: '8px',
                      background: 'rgba(0, 0, 0, 0.35)',
                      border: `1px solid ${focused === 'path' ? selectedColor : 'rgba(255, 255, 255, 0.1)'}`,
                      boxShadow: focused === 'path' ? `0 0 0 2px ${selectedColor}25` : 'none',
                      color: '#f8fafc',
                      fontSize: '12.5px',
                      fontFamily: t.fontFamily.mono,
                      outline: 'none',
                      transition: 'all 0.15s ease',
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleBrowseFolder}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    height: '38px',
                    padding: '0 14px',
                    borderRadius: '8px',
                    background: 'rgba(255, 255, 255, 0.06)',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    color: '#f1f5f9',
                    fontSize: '12px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    transition: 'all 0.15s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.12)';
                    e.currentTarget.style.borderColor = selectedColor;
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.06)';
                    e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.12)';
                  }}
                  title="Browse local folders"
                >
                  <FolderOpen size={14} style={{ color: selectedColor }} />
                  Browse
                </button>
              </div>
            )}

            {/* Inline Workspace Name & Color Tag */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '10px' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={folderBasename ? `Name: ${folderBasename}` : 'Workspace Name (optional)'}
                  onFocus={() => setFocused('name')}
                  onBlur={() => setFocused(null)}
                  style={{
                    width: '100%',
                    height: '32px',
                    padding: '0 10px',
                    borderRadius: '6px',
                    background: 'rgba(0, 0, 0, 0.25)',
                    border: `1px solid ${focused === 'name' ? selectedColor : 'rgba(255, 255, 255, 0.07)'}`,
                    color: '#e2e8f0',
                    fontSize: '11.5px',
                    outline: 'none',
                    transition: 'all 0.15s ease',
                  }}
                />
              </div>

              {/* Color Swatches */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                {PALETTE.map((c) => {
                  const sel = selectedColor === c.hex;
                  return (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => setSelectedColor(c.hex)}
                      title={c.label}
                      style={{
                        width: '20px',
                        height: '20px',
                        borderRadius: '50%',
                        background: c.hex,
                        border: 'none',
                        cursor: 'pointer',
                        padding: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: sel ? `0 0 0 2px #101114, 0 0 0 4px ${c.hex}` : 'none',
                        transform: sel ? 'scale(1.15)' : 'scale(1)',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      {sel && <Check size={11} color="#ffffff" strokeWidth={3} />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 2. Grid Layout */}
          <div>
            <div style={sectionLabelStyle}>
              <span>Terminal Grid Layout</span>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 600,
                  color: selectedColor,
                  textTransform: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <Layers size={12} />
                {TEMPLATES[template].label} · {template} {template === 1 ? 'Terminal' : 'Terminals'}
              </span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '8px',
              }}
            >
              {(Object.keys(TEMPLATES) as unknown as TemplateKey[]).map((k) => {
                const sel = template === k;
                const hovered = hoveredTemplate === k;
                const info = TEMPLATES[k];

                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTemplate(k)}
                    onMouseEnter={() => setHoveredTemplate(k)}
                    onMouseLeave={() => setHoveredTemplate(null)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '8px 10px',
                      borderRadius: '10px',
                      background: sel
                        ? `${selectedColor}14`
                        : hovered
                        ? 'rgba(255, 255, 255, 0.05)'
                        : 'rgba(255, 255, 255, 0.025)',
                      border: `1.5px solid ${sel ? selectedColor : hovered ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.07)'}`,
                      boxShadow: sel ? `0 2px 12px ${selectedColor}22` : 'none',
                      cursor: 'pointer',
                      textAlign: 'left',
                      transition: 'all 0.15s ease',
                      position: 'relative',
                    }}
                  >
                    <MiniWindow
                      cols={info.cols}
                      rows={info.rows}
                      active={sel}
                      accent={selectedColor}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: '12px',
                          fontWeight: sel ? 600 : 500,
                          color: sel ? '#ffffff' : '#cbd5e1',
                          letterSpacing: '-0.1px',
                        }}
                      >
                        {info.label}
                      </div>
                      <div
                        style={{
                          fontSize: '10px',
                          color: sel ? selectedColor : 'rgba(255, 255, 255, 0.4)',
                          marginTop: '1px',
                          fontWeight: sel ? 500 : 400,
                        }}
                      >
                        {k} {k === 1 ? 'pane' : 'panes'}
                      </div>
                    </div>
                    {sel && (
                      <div
                        style={{
                          width: '15px',
                          height: '15px',
                          borderRadius: '50%',
                          background: selectedColor,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <Check size={10} color="#ffffff" strokeWidth={3} />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Launch Command & CLI Presets */}
          <div>
            <div style={sectionLabelStyle}>
              <span>Auto-Launch CLI Command</span>
              <span style={{ fontSize: '10px', textTransform: 'none', color: 'rgba(255,255,255,0.35)', fontWeight: 400 }}>
                Injected in each terminal on boot
              </span>
            </div>

            {/* Quick Presets Pills */}
            <div style={{ display: 'flex', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' }}>
              {CLI_PRESETS.map((p) => {
                const active = command.trim() === p.cmd;
                const Icon = p.icon;
                const hovered = hoveredPreset === p.id;

                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setCommand(p.cmd)}
                    onMouseEnter={() => setHoveredPreset(p.id)}
                    onMouseLeave={() => setHoveredPreset(null)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '4px 10px',
                      borderRadius: '6px',
                      background: active
                        ? `${selectedColor}22`
                        : hovered
                        ? 'rgba(255, 255, 255, 0.08)'
                        : 'rgba(255, 255, 255, 0.04)',
                      border: `1px solid ${active ? selectedColor : 'rgba(255, 255, 255, 0.08)'}`,
                      color: active ? '#ffffff' : 'rgba(255, 255, 255, 0.7)',
                      fontSize: '11px',
                      fontWeight: active ? 600 : 400,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                    title={p.desc}
                  >
                    <Icon size={12} style={{ color: active ? selectedColor : 'inherit' }} />
                    {p.label}
                  </button>
                );
              })}
            </div>

            {/* Command Input Box */}
            <div style={{ position: 'relative' }}>
              <div
                style={{
                  position: 'absolute',
                  left: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  fontFamily: t.fontFamily.mono,
                  fontSize: '12px',
                  fontWeight: 600,
                  color: focused === 'cmd' ? selectedColor : 'rgba(255, 255, 255, 0.4)',
                  pointerEvents: 'none',
                  transition: 'color 0.15s ease',
                }}
              >
                &gt;_
              </div>
              <input
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                onFocus={() => setFocused('cmd')}
                onBlur={() => setFocused(null)}
                placeholder="e.g. opencode, claude, or leave blank for shell"
                style={{
                  width: '100%',
                  height: '38px',
                  paddingLeft: '36px',
                  paddingRight: '12px',
                  borderRadius: '8px',
                  background: 'rgba(0, 0, 0, 0.35)',
                  border: `1px solid ${focused === 'cmd' ? selectedColor : 'rgba(255, 255, 255, 0.1)'}`,
                  boxShadow: focused === 'cmd' ? `0 0 0 2px ${selectedColor}25` : 'none',
                  color: '#f8fafc',
                  fontSize: '12.5px',
                  fontFamily: t.fontFamily.mono,
                  outline: 'none',
                  transition: 'all 0.15s ease',
                }}
              />
            </div>
          </div>
        </div>

        {/* ── Footer ── */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 24px',
            borderTop: '1px solid rgba(255, 255, 255, 0.07)',
            background: 'rgba(0, 0, 0, 0.2)',
          }}
        >
          {/* Keyboard shortcut guide */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '11px',
              color: 'rgba(255, 255, 255, 0.4)',
            }}
          >
            <kbd
              style={{
                padding: '2px 5px',
                borderRadius: '4px',
                background: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid rgba(255, 255, 255, 0.12)',
                color: 'rgba(255, 255, 255, 0.65)',
                fontFamily: t.fontFamily.mono,
                fontSize: '10px',
              }}
            >
              ⌘ ↵
            </kbd>
            <span>Create</span>
            <span style={{ opacity: 0.3, margin: '0 2px' }}>·</span>
            <kbd
              style={{
                padding: '2px 5px',
                borderRadius: '4px',
                background: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid rgba(255, 255, 255, 0.12)',
                color: 'rgba(255, 255, 255, 0.65)',
                fontFamily: t.fontFamily.mono,
                fontSize: '10px',
              }}
            >
              Esc
            </kbd>
            <span>Cancel</span>
          </div>

          {/* Action buttons */}
          <div style={{ display: 'flex', gap: '10px' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '8px 16px',
                borderRadius: '8px',
                background: 'transparent',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                color: 'rgba(255, 255, 255, 0.75)',
                fontSize: '12.5px',
                fontWeight: 500,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'rgba(255, 255, 255, 0.06)';
                e.currentTarget.style.color = '#ffffff';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'transparent';
                e.currentTarget.style.color = 'rgba(255, 255, 255, 0.75)';
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submit}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 18px',
                borderRadius: '8px',
                background: `linear-gradient(135deg, ${selectedColor} 0%, ${selectedColor}dd 100%)`,
                border: '1px solid rgba(255, 255, 255, 0.15)',
                boxShadow: `0 4px 16px ${selectedColor}40, inset 0 1px 0 rgba(255, 255, 255, 0.25)`,
                color: '#ffffff',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.filter = 'brightness(1.1)';
                e.currentTarget.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.filter = 'brightness(1.0)';
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              <Rocket size={14} />
              Create Workspace
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
