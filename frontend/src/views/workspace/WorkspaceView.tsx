'use client';

import { useState, useEffect, useMemo } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { scrollbarStyle, buttonBase, buttonSize, buttonVariant } from '@/lib/theme';
import type { UnifiedTerminal, TokenUsage } from '@/types';
import type { Workspace } from '@/lib/workspace';
import { TerminalAnchor } from '@/components/terminal/TerminalPool';
import { isClosed, termName } from '@/lib/format';
import { getFile } from '@/lib/api';
import { deriveTaskStatus, statusLabel, minTerminal } from '@/lib/status';
import { TerminalSquare, Columns, Plus, X, FileCode, Code2 } from 'lucide-react';
import { CodeEditor } from '@/components/editor/CodeEditor';

interface Props {
  activeWorkspace?: Workspace;
  workspaces: Workspace[];
  terminals: Record<string, UnifiedTerminal>;
  tokenUsage?: TokenUsage | null;
  focusedTerminal: string | null;
  viewMode: 'focus' | 'split' | 'grid';
  openFiles: { path: string; name: string; dirty?: boolean }[];
  activeFile: string | null;
  gotoNonce: number;
  onSelectTerminal: (id: string | null) => void;
  onSetViewMode: (mode: 'focus' | 'split' | 'grid') => void;
  onOpenFile: (path: string, name: string) => void;
  onCloseFile: (path: string) => void;
  onSetGotoNonce: (n: number) => void;
  onToast: (msg: string, error?: boolean) => void;
  onSetProjectPath: (id: string, path: string) => void;
  onAddPane: () => void;
  onRemovePane: (paneId: string) => void;
  onSaveFile?: (path: string, content: string) => Promise<void>;
  onMarkDirty?: (path: string, dirty: boolean) => void;
}

export function WorkspaceView({
  activeWorkspace, terminals, focusedTerminal, viewMode,
  openFiles, activeFile,
  onSelectTerminal, onSetViewMode, onOpenFile, onCloseFile,
  onAddPane, onRemovePane,
  onToast,
  onSaveFile,
  onMarkDirty,
}: Props) {
  const { theme: t } = useTheme();
  const [tick, setTick] = useState(0);
  
  // Editor state for the active file
  const [editorContent, setEditorContent] = useState<string | null>(null);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  // Poll status every 500ms so status dots stay current
  useEffect(() => {
    const id = window.setInterval(() => setTick((v) => v + 1), 500);
    return () => window.clearInterval(id);
  }, []);

  // Fetch file content when active file changes
  useEffect(() => {
    if (!activeFile) {
      setEditorContent(null);
      setEditorError(null);
      return;
    }
    
    let cancelled = false;
    setEditorLoading(true);
    setEditorError(null);
    
    getFile(activeFile)
      .then((r) => {
        if (!cancelled) {
          setEditorContent(r.content ?? '');
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setEditorError(String(e?.message || e));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setEditorLoading(false);
        }
      });
    
    return () => { cancelled = true; };
  }, [activeFile]);

  const terminalList = useMemo(() => {
    if (!activeWorkspace) return [];
    return activeWorkspace.panes
      .filter((p) => p.tty)
      .map((p) => {
        const entry = terminals[p.tty!];
        const closed = isClosed(entry || minTerminal(p.tty!));
        const status = deriveTaskStatus(p.tty!, entry, closed);
        return { paneId: p.id, tty: p.tty!, entry, status };
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspace, terminals, tick]);

  const handleSaveFile = async (content: string) => {
    if (!activeFile || !onSaveFile) return;
    try {
      await onSaveFile(activeFile, content);
      onToast('File saved', false);
    } catch (error) {
      onToast(`Save failed: ${error instanceof Error ? error.message : String(error)}`, true);
    }
  };

  return (
    <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
      {/* ── Left: Terminal panel ── */}
      <div style={{
        flex: viewMode === 'split' ? '1 1 50%' : '1 1 100%',
        display: 'flex', flexDirection: 'column',
        borderRight: viewMode === 'split' ? `1px solid ${t.colors.border.primary}` : 'none',
        minWidth: 0,
      }}>
        {/* Terminal area */}
        {focusedTerminal ? (
          <div style={{
            flex: 1, position: 'relative', background: t.colors.bg.primary,
            minHeight: 0, minWidth: 0,
            display: 'flex', flexDirection: 'column',
          }}>
            <TerminalAnchor sessionId={focusedTerminal} />
          </div>
        ) : (
          <div style={{
            flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            gap: t.spacing.md, color: t.colors.text.muted,
          }}>
            <TerminalSquare size={48} strokeWidth={1} />
            <div style={{ fontSize: t.fontSize.md }}>No terminal selected</div>
            <div style={{ fontSize: t.fontSize.xs }}>Create a workspace or select a terminal</div>
          </div>
        )}

        {/* Terminal list bar with status dots */}
        <div style={{
          display: 'flex', gap: '1px',
          borderTop: `1px solid ${t.colors.border.subtle}`,
          background: t.colors.bg.tertiary,
          overflow: 'auto', ...scrollbarStyle(t, false),
          height: '32px', flexShrink: 0,
        }}>
          {terminalList.map(({ paneId, tty, entry, status }) => {
            const { color } = statusLabel(status);
            return (
              <button
                key={tty}
                style={{
                  ...buttonBase(t),
                  display: 'flex', alignItems: 'center', gap: '4px',
                  background: tty === focusedTerminal ? t.colors.bg.hover : 'transparent',
                  color: tty === focusedTerminal ? t.colors.text.primary : t.colors.text.muted,
                  border: 'none',
                  borderBottom: tty === focusedTerminal ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
                  borderRadius: 0,
                  padding: `0 ${t.spacing.sm} 0 ${t.spacing.md}`,
                  fontSize: t.fontSize.xxs,
                  whiteSpace: 'nowrap',
                  minWidth: 0,
                  maxWidth: '160px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
                onClick={() => onSelectTerminal(tty)}
                title={`${termName(entry || { tty, agent: '', cli: '', session_name: tty } as any)} — ${statusLabel(status).text}`}
              >
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, flexShrink: 0 }} />
                {termName(entry || { tty, agent: '', cli: '', session_name: tty } as any)}
                {terminalList.length > 1 && (
                  <span
                    role="button"
                    onClick={(e) => { e.stopPropagation(); onRemovePane(paneId); }}
                    title="Close pane"
                    style={{ marginLeft: '4px', flexShrink: 0, color: t.colors.text.muted, cursor: 'pointer' }}
                  >
                    <X size={8} />
                  </span>
                )}
              </button>
            );
          })}
          <button
            onClick={onAddPane}
            title="Add terminal"
            style={{
              ...buttonBase(t), ...buttonSize(t, 'sm'),
              display: 'flex', alignItems: 'center', gap: '2px',
              padding: '0 6px', fontSize: t.fontSize.xxs,
              color: t.colors.text.muted, borderRadius: 0,
              borderBottom: '2px solid transparent',
              flexShrink: 0,
            }}
          >
            <Plus size={10} />
          </button>

          {/* Focus/split toggle */}
          <div style={{ display: 'flex', gap: '1px', marginLeft: 'auto', flexShrink: 0 }}>
            {(['focus', 'split'] as const).map((mode) => (
              <button
                key={mode}
                style={{
                  ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, viewMode === mode ? 'secondary' : 'ghost'),
                  fontSize: t.fontSize.xxs, padding: '0 6px', height: '24px',
                  borderRadius: 0,
                }}
                onClick={() => onSetViewMode(mode)}
                title={mode === 'focus' ? 'Focus: terminal only' : 'Split: terminal + editor side-by-side'}
              >
                {mode === 'focus' ? <TerminalSquare size={10} /> : <Columns size={10} />}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Right: Editor panel (split mode) ── */}
      {viewMode === 'split' && (
        <div style={{
          flex: '1 1 50%', display: 'flex', flexDirection: 'column',
          overflow: 'hidden', minWidth: 0,
          background: t.colors.bg.primary,
        }}>
          {/* File Tabs Strip */}
          <div style={{
            display: 'flex', alignItems: 'center',
            borderBottom: `1px solid ${t.colors.border.subtle}`,
            background: t.colors.bg.secondary,
            height: '34px', flexShrink: 0,
            overflowX: 'auto', ...scrollbarStyle(t, false),
          }}>
            {openFiles.length > 0 ? (
              openFiles.map((f) => {
                const isActive = f.path === activeFile;
                return (
                  <div
                    key={f.path}
                    onClick={() => onOpenFile(f.path, f.name)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '6px',
                      padding: `0 ${t.spacing.sm} 0 ${t.spacing.md}`,
                      height: '100%',
                      fontSize: t.fontSize.xs,
                      cursor: 'pointer',
                      userSelect: 'none',
                      borderRight: `1px solid ${t.colors.border.subtle}`,
                      borderBottom: isActive ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
                      background: isActive ? t.colors.bg.primary : 'transparent',
                      color: isActive ? t.colors.text.primary : t.colors.text.muted,
                      transition: 'all 0.12s ease',
                      maxWidth: '180px',
                      minWidth: '80px',
                    }}
                    title={f.path}
                  >
                    {f.dirty ? (
                      <span style={{ color: t.colors.warning.primary, fontSize: '10px' }}>●</span>
                    ) : (
                      <FileCode size={13} style={{ flexShrink: 0, color: isActive ? t.colors.accent.primary : t.colors.text.muted }} />
                    )}
                    <span style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontWeight: isActive ? 500 : 400,
                    }}>
                      {f.name}
                    </span>
                    <span
                      role="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseFile(f.path);
                      }}
                      style={{
                        marginLeft: 'auto',
                        padding: '2px',
                        borderRadius: '3px',
                        display: 'flex',
                        alignItems: 'center',
                        color: t.colors.text.muted,
                        cursor: 'pointer',
                      }}
                      title="Close tab"
                    >
                      <X size={12} />
                    </span>
                  </div>
                );
              })
            ) : (
              <div style={{
                padding: `0 ${t.spacing.md}`,
                fontSize: t.fontSize.xs,
                fontWeight: t.fontWeight.medium,
                color: t.colors.text.muted,
                display: 'flex', alignItems: 'center', gap: '6px',
              }}>
                <FileCode size={13} />
                <span>Editor</span>
              </div>
            )}

            {/* Split collapse button */}
            <div style={{ marginLeft: 'auto', paddingRight: '8px', display: 'flex', alignItems: 'center' }}>
              <button
                onClick={() => onSetViewMode('focus')}
                style={{
                  ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'),
                  height: '24px', width: '24px', padding: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: t.colors.text.muted,
                }}
                title="Hide editor (Focus mode)"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          {/* Editor Body */}
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {activeFile ? (
              <CodeEditor
                key={activeFile}
                path={activeFile}
                initialContent={editorContent ?? ''}
                onSave={handleSaveFile}
                onDirtyChange={(dirty) => onMarkDirty?.(activeFile, dirty)}
                loading={editorLoading}
                error={editorError}
              />
            ) : (
              <div style={{
                display: 'flex', flexDirection: 'column',
                alignItems: 'center', justifyContent: 'center',
                flex: 1, height: '100%',
                color: t.colors.text.muted,
                gap: t.spacing.md,
                padding: t.spacing.xl,
                textAlign: 'center',
              }}>
                <div style={{
                  width: '54px', height: '54px',
                  borderRadius: '12px',
                  background: t.colors.bg.secondary,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: t.colors.accent.primary,
                  border: `1px solid ${t.colors.border.subtle}`,
                }}>
                  <Code2 size={28} />
                </div>
                <div>
                  <div style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium, color: t.colors.text.primary, marginBottom: '4px' }}>
                    No File Open
                  </div>
                  <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted, maxWidth: '280px', lineHeight: 1.5 }}>
                    Click any file under <strong style={{ color: t.colors.text.secondary }}>Project Files</strong> in the sidebar to open it in this editor.
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
