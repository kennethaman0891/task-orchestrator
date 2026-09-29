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
import { TerminalSquare, Columns, Plus, X } from 'lucide-react';
import { TaskInput } from '@/components/ui/TaskInput';
import { TokenUsageView } from '@/components/ui/TokenUsage';
import { CodeEditor } from '@/components/editor/CodeEditor';

type SidePanelTab = 'details' | 'editor';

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
}

export function WorkspaceView({
  activeWorkspace, terminals, tokenUsage, focusedTerminal, viewMode,
  openFiles, activeFile,
  onSelectTerminal, onSetViewMode, onOpenFile, onCloseFile,
  onAddPane, onRemovePane,
  onToast,
  onSaveFile,
}: Props) {
  const { theme: t } = useTheme();
  const [tick, setTick] = useState(0);
  const [activeTab, setActiveTab] = useState<SidePanelTab>('details');
  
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

  const focusedEntry = focusedTerminal ? terminals[focusedTerminal] : null;
  const focusedStatus = focusedTerminal
    ? deriveTaskStatus(focusedTerminal, focusedEntry ?? undefined, isClosed(focusedEntry ?? minTerminal(focusedTerminal)))
    : null;

  // Task stats across all terminals
  const taskStats = useMemo(() => {
    let inProgress = 0, completed = 0, failed = 0;
    for (const entry of Object.values(terminals)) {
      if (entry.current_task) {
        const st = entry.current_task.status;
        if (st === 'running' || st === 'pending') inProgress++;
        else if (st === 'done') completed++;
        else if (st === 'blocked') failed++;
      }
      completed += entry.history?.filter((h) => h.status === 'done').length || 0;
    }
    return { inProgress, completed, failed };
  }, [terminals]);

  const handleSaveFile = async (content: string) => {
    if (!activeFile || !onSaveFile) return;
    try {
      await onSaveFile(activeFile, content);
      onToast('File saved', false);
    } catch (error) {
      onToast(`Save failed: ${error instanceof Error ? error.message : String(error)}`, true);
    }
  };

  const handleEditorChange = (content: string) => {
    setEditorContent(content);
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
        {/* Terminal area — no toolbar above the terminal. A 36px "Terminal"
            toolbar used to sit here and read as a stray box directly above the
            shell prompt. The focus/split toggle now lives in the tab strip
            below the terminal, and pane selection is done by clicking a tab,
            so nothing was lost by removing it. */}
        {focusedTerminal ? (
          <>
            <div style={{
              flex: 1, position: 'relative', background: t.colors.bg.primary,
              minHeight: 0, minWidth: 0,
              display: 'flex', flexDirection: 'column',
            }}>
              <TerminalAnchor sessionId={focusedTerminal} />
            </div>
          </>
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

          {/* Focus/split toggle — relocated here from the toolbar that used to
              sit above the terminal. Lives below the prompt so it can't be
              mistaken for terminal chrome. */}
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
                title={mode === 'focus' ? 'Focus: single terminal' : 'Split: terminals side-by-side'}
              >
                {mode === 'focus' ? <TerminalSquare size={10} /> : <Columns size={10} />}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Right: Control panel (split mode) ── */}
      {viewMode === 'split' && (
        <div style={{
          flex: '1 1 50%', display: 'flex', flexDirection: 'column',
          overflow: 'hidden', minWidth: 0,
        }}>
          {/* Tabs: Details + Editor */}
          <div style={{
            display: 'flex', gap: '1px',
            borderBottom: `1px solid ${t.colors.border.subtle}`,
            background: t.colors.bg.secondary,
            height: '36px', flexShrink: 0,
          }}>
            {(['details', 'editor'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                style={{
                  padding: `0 ${t.spacing.md}`,
                  display: 'flex', alignItems: 'center',
                  fontSize: t.fontSize.xs,
                  color: activeTab === tab ? t.colors.text.primary : t.colors.text.muted,
                  borderBottom: activeTab === tab ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  textTransform: 'capitalize',
                }}
              >
                {tab}
              </button>
            ))}
          </div>

          {/* Right panel content */}
          <div style={{ flex: 1, overflow: 'auto', ...scrollbarStyle(t), padding: t.spacing.md }}>
            {activeTab === 'details' && focusedEntry && focusedStatus && (
              <>
                {/* Terminal details */}
                <div style={{ marginBottom: t.spacing.lg }}>
                  <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: t.spacing.sm }}>
                    Terminal Details
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: t.spacing.xs }}>
                    <DetailRow label="Status" value={statusLabel(focusedStatus).text} color={statusLabel(focusedStatus).color} />
                    {focusedEntry.agent && <DetailRow label="Agent" value={focusedEntry.agent} />}
                    {focusedEntry.cli && <DetailRow label="CLI" value={focusedEntry.cli} />}
                    {focusedEntry.cwd && <DetailRow label="Directory" value={focusedEntry.cwd} mono />}
                    {focusedEntry.current_task && (
                      <DetailRow label="Current Task" value={focusedEntry.current_task.description} />
                    )}
                    {focusedEntry.suggested_task && (
                      <DetailRow label="Suggested" value={focusedEntry.suggested_task} color={t.colors.accent.primary} />
                    )}
                  </div>
                </div>

                {/* Task summary */}
                <div style={{ marginBottom: t.spacing.lg }}>
                  <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: t.spacing.sm }}>
                    Task Summary
                  </div>
                  <div style={{ display: 'flex', gap: t.spacing.md }}>
                    <StatChip num={taskStats.inProgress} label="Active" color={t.colors.warning.primary} />
                    <StatChip num={taskStats.completed} label="Done" color={t.colors.success.primary} />
                    {taskStats.failed > 0 && <StatChip num={taskStats.failed} label="Failed" color={t.colors.danger.primary} />}
                  </div>
                </div>

                {/* Tasks */}
                <div style={{ marginBottom: t.spacing.lg }}>
                  <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: t.spacing.sm }}>
                    Tasks
                  </div>
                  <TaskInput
                    tty={focusedTerminal}
                    currentTask={focusedEntry?.current_task}
                    suggestedTask={focusedEntry?.suggested_task}
                    queue={focusedEntry?.queue}
                    history={focusedEntry?.history}
                    onToast={onToast}
                  />
                </div>

                {/* Token usage */}
                <div style={{ marginBottom: t.spacing.lg }}>
                  <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: t.spacing.sm }}>
                    Token Usage
                  </div>
                  <TokenUsageView usage={tokenUsage ?? null} />
                </div>

                {/* File tabs */}
                {openFiles.length > 0 && (
                  <div>
                    <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: t.spacing.sm }}>
                      Open Files
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                      {openFiles.map((f) => (
                        <button
                          key={f.path}
                          style={{
                            ...buttonBase(t),
                            display: 'flex', alignItems: 'center', gap: t.spacing.xs,
                            background: f.path === activeFile ? t.colors.bg.hover : 'transparent',
                            color: f.path === activeFile ? t.colors.text.primary : t.colors.text.muted,
                            border: 'none',
                            padding: `${t.spacing.xs} ${t.spacing.sm}`,
                            fontSize: t.fontSize.xxs,
                            textAlign: 'left',
                          }}
                          onClick={() => onOpenFile(f.path, f.name)}
                        >
                          {f.dirty && <span style={{ color: t.colors.warning.primary }}>●</span>}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                          <span
                            role="button"
                            onClick={(e) => { e.stopPropagation(); onCloseFile(f.path); }}
                            style={{ marginLeft: 'auto', color: t.colors.text.muted, cursor: 'pointer' }}
                          >
                            ×
                          </span>
                        </button>
                      ))}
                    </div>
                    <FilePreview path={activeFile} />
                  </div>
                )}
              </>
            )}

            {activeTab === 'editor' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: t.spacing.sm, minHeight: 0, flex: 1 }}>
                {activeFile ? (
                  <CodeEditor
                    path={activeFile}
                    initialContent={editorContent ?? ''}
                    onSave={handleSaveFile}
                    onChange={handleEditorChange}
                    loading={editorLoading}
                    error={editorError}
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: t.spacing.sm, flex: 1, color: t.colors.text.muted }}>
                    <span style={{ fontSize: t.fontSize.xs }}>No file open</span>
                    <span style={{ fontSize: t.fontSize.xxs }}>Open a file from the project browser or click a file in the Details tab</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Helper components ──

/** Read-only preview of the active file. Keeps the "Open Files" list
 *  actionable — clicking a file actually shows what is in it. */
function FilePreview({ path }: { path: string | null }) {
  const { theme: t } = useTheme();
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!path) { setContent(null); setError(null); return; }
    let cancelled = false;
    setLoading(true);
    setError(null);
    getFile(path)
      .then((r) => { if (!cancelled) setContent(r.content ?? ''); })
      .catch((e) => { if (!cancelled) setError(String(e?.message || e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [path]);

  if (!path) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: t.spacing.xs, minHeight: 0, flex: 1 }}>
      <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: t.colors.text.muted, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
        Preview
      </div>
      {loading && <div style={{ fontSize: t.fontSize.xs, color: t.colors.text.muted }}>Loading...</div>}
      {error && <div style={{ fontSize: t.fontSize.xs, color: t.colors.danger.primary }}>{error}</div>}
      {content !== null && !loading && (
        <pre style={{
          margin: 0, flex: 1, minHeight: '120px', overflow: 'auto',
          fontFamily: t.fontFamily.mono, fontSize: t.fontSize.xxs,
          color: t.colors.text.secondary, background: t.colors.bg.primary,
          border: `1px solid ${t.colors.border.subtle}`, borderRadius: '4px',
          padding: t.spacing.sm, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        }}>
          {content || '(empty file)'}
        </pre>
      )}
    </div>
  );
}

function DetailRow({ label, value, color, mono }: { label: string; value: string; color?: string; mono?: boolean }) {
  const { theme: t } = useTheme();
  return (
    <div style={{ display: 'flex', gap: t.spacing.sm, fontSize: t.fontSize.xs }}>
      <span style={{ color: t.colors.text.muted, minWidth: '80px', flexShrink: 0 }}>{label}</span>
      <span style={{ color: color || t.colors.text.secondary, fontFamily: mono ? t.fontFamily.mono : undefined, overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {value}
      </span>
    </div>
  );
}

function StatChip({ num, label, color }: { num: number; label: string; color?: string }) {
  const { theme: t } = useTheme();
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.xs }}>
      <span style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: color || t.colors.text.primary }}>{num}</span>
      <span style={{ fontSize: t.fontSize.xxs, color: t.colors.text.muted }}>{label}</span>
    </div>
  );
}
