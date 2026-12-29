'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  FileCode2,
  FolderGit2,
  GitBranch,
  GitMerge,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { isTauri, tauri } from '@/lib/tauri';
import type { Workspace } from '@/lib/workspace';

export interface WorktreeFileStat {
  path: string;
  status: string;
  added: number;
  removed: number;
}

export interface WorktreeDesk {
  id: string;
  repo_path: string;
  worktree_path: string;
  branch: string;
  base_branch: string;
  agent: string;
  task_label: string;
  head_sha: string;
  created_at: number;
  files_changed: number;
  added: number;
  removed: number;
  files: WorktreeFileStat[];
  overlaps: string[];
  overlapping_files: string[];
}

export interface GitRepoInfo {
  is_git_repo: boolean;
  repo_root: string | null;
  current_branch: string | null;
  has_commits: boolean;
  is_dirty: boolean;
}

interface Props {
  workspaces: Workspace[];
  activeWorkspace?: Workspace;
  onToast: (msg: string, error?: boolean) => void;
  onOpenDeskTerminal?: (desk: WorktreeDesk) => void;
}

const AGENT_PRESETS = ['claude', 'codex', 'gemini', 'opencode', 'qwen', 'aider'];

const BACKEND_BASE = 'http://127.0.0.1:8765';

async function recordMergeInMemory(desk: WorktreeDesk, commitSha?: string | null): Promise<void> {
  try {
    await fetch(`${BACKEND_BASE}/api/worktrees/record-merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo_path: desk.repo_path,
        branch: desk.branch,
        agent: desk.agent,
        task_label: desk.task_label,
        commit_sha: commitSha || desk.branch,
        files_changed: desk.files_changed,
      }),
    });
  } catch {
    // Recording into NeuroCity memory is best-effort and never blocks merging.
  }
}

function statusMeta(code: string): { label: string; color: string; bg: string } {
  switch (code) {
    case 'A':
      return { label: 'Added', color: '#34d399', bg: 'rgba(16, 185, 129, 0.14)' };
    case 'D':
      return { label: 'Deleted', color: '#fb7185', bg: 'rgba(244, 63, 94, 0.14)' };
    case 'R':
      return { label: 'Renamed', color: '#fbbf24', bg: 'rgba(245, 158, 11, 0.14)' };
    default:
      return { label: 'Edited', color: '#60a5fa', bg: 'rgba(59, 130, 246, 0.14)' };
  }
}

export function DesksView({
  workspaces,
  activeWorkspace,
  onToast,
  onOpenDeskTerminal,
}: Props) {
  const projectWorkspaces = useMemo(
    () => workspaces.filter((w) => !!w.projectPath?.trim()),
    [workspaces],
  );

  const [selectedWsId, setSelectedWsId] = useState<string>(
    activeWorkspace?.id || projectWorkspaces[0]?.id || '',
  );

  useEffect(() => {
    if (activeWorkspace?.id && activeWorkspace.projectPath) {
      setSelectedWsId(activeWorkspace.id);
    }
  }, [activeWorkspace?.id, activeWorkspace?.projectPath]);

  const selectedWs = useMemo(
    () =>
      projectWorkspaces.find((w) => w.id === selectedWsId) ||
      activeWorkspace ||
      projectWorkspaces[0],
    [projectWorkspaces, selectedWsId, activeWorkspace],
  );

  const repoPath = selectedWs?.projectPath?.trim() || '';

  const [repoInfo, setRepoInfo] = useState<GitRepoInfo | null>(null);
  const [desks, setDesks] = useState<WorktreeDesk[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create form state
  const [showCreate, setShowCreate] = useState(false);
  const [agentName, setAgentName] = useState('claude');
  const [taskLabel, setTaskLabel] = useState('');
  const [creating, setCreating] = useState(false);

  // Selection / diff state
  const [selectedDeskId, setSelectedDeskId] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState<string>('');
  const [diffLoading, setDiffLoading] = useState(false);

  // Merge warning state
  const [conflictModal, setConflictModal] = useState<{
    desk: WorktreeDesk;
    message: string;
    files: string[];
  } | null>(null);

  const selectedDesk = useMemo(
    () => desks.find((d) => d.id === selectedDeskId) || desks[0] || null,
    [desks, selectedDeskId],
  );

  const loadDesks = useCallback(async () => {
    if (!repoPath) {
      setRepoInfo(null);
      setDesks([]);
      setErrorMsg(null);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      if (isTauri()) {
        const info = await tauri.worktreeIsGitRepo(repoPath);
        setRepoInfo(info);
        if (info.is_git_repo && info.has_commits) {
          const list = await tauri.worktreeList(repoPath);
          setDesks(list);
          if (list.length > 0 && !selectedDeskId) {
            setSelectedDeskId(list[0].id);
          }
        } else {
          setDesks([]);
        }
      } else {
        const infoRes = await fetch(
          `${BACKEND_BASE}/api/worktrees/info?repo_path=${encodeURIComponent(repoPath)}`,
        );
        const info: GitRepoInfo = await infoRes.json();
        setRepoInfo(info);
        if (info.is_git_repo && info.has_commits) {
          const listRes = await fetch(
            `${BACKEND_BASE}/api/worktrees/list?repo_path=${encodeURIComponent(repoPath)}`,
          );
          const data = await listRes.json();
          const list: WorktreeDesk[] = data.desks || [];
          setDesks(list);
          if (list.length > 0 && !selectedDeskId) {
            setSelectedDeskId(list[0].id);
          }
        } else {
          setDesks([]);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  }, [repoPath, selectedDeskId]);

  useEffect(() => {
    void loadDesks();
  }, [repoPath]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadFileDiff = useCallback(async (desk: WorktreeDesk, filePath: string) => {
    setSelectedDeskId(desk.id);
    setSelectedFile(filePath);
    setDiffLoading(true);
    try {
      if (isTauri()) {
        const res = await tauri.worktreeDiff(desk.worktree_path, desk.base_branch, filePath);
        setDiffText(res.diff || '');
      } else {
        const res = await fetch(
          `${BACKEND_BASE}/api/worktrees/diff?worktree_path=${encodeURIComponent(
            desk.worktree_path,
          )}&base_branch=${encodeURIComponent(desk.base_branch)}&file_path=${encodeURIComponent(
            filePath,
          )}`,
        );
        const data = await res.json();
        setDiffText(data.diff || '');
      }
    } catch (err) {
      setDiffText(`Could not load changes: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDiffLoading(false);
    }
  }, []);

  const handleCreateDesk = async () => {
    if (!repoPath) return;
    setCreating(true);
    try {
      const label = taskLabel.trim() || 'task';
      let desk: WorktreeDesk;
      if (isTauri()) {
        desk = await tauri.worktreeCreate(repoPath, agentName, label);
      } else {
        const res = await fetch(`${BACKEND_BASE}/api/worktrees/create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ repo_path: repoPath, agent_name: agentName, task_label: label }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({ detail: 'Create failed' }));
          throw new Error(err.detail || 'Create failed');
        }
        desk = await res.json();
      }
      setShowCreate(false);
      setTaskLabel('');
      setSelectedDeskId(desk.id);
      setSelectedFile(null);
      setDiffText('');
      onToast(`Created separate desk: ${desk.branch}`);
      await loadDesks();
      if (onOpenDeskTerminal) {
        onOpenDeskTerminal(desk);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setCreating(false);
    }
  };

  const handleMergeDesk = async (desk: WorktreeDesk) => {
    if (!isTauri()) {
      onToast('Keep & Combine runs in the native desktop app (Rust engine).', true);
      return;
    }
    setBusyId(desk.id);
    try {
      const res = await tauri.worktreeMerge(
        desk.repo_path,
        desk.worktree_path,
        desk.branch,
        `feat(desk): ${desk.agent} - ${desk.task_label}`,
      );
      if (!res.ok) {
        setConflictModal({
          desk,
          message: res.message,
          files: res.conflict_files || [],
        });
        onToast(res.message, true);
        return;
      }
      void recordMergeInMemory(desk, res.commit_sha);
      onToast(res.message);
      if (selectedDeskId === desk.id) {
        setSelectedDeskId(null);
        setSelectedFile(null);
        setDiffText('');
      }
      await loadDesks();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscardDesk = async (desk: WorktreeDesk) => {
    setBusyId(desk.id);
    try {
      if (isTauri()) {
        await tauri.worktreeRemove(desk.repo_path, desk.worktree_path, desk.branch);
      } else {
        await fetch(`${BACKEND_BASE}/api/worktrees/remove`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            repo_path: desk.repo_path,
            worktree_path: desk.worktree_path,
            branch: desk.branch,
          }),
        });
      }
      onToast(`Removed desk ${desk.branch}`);
      if (selectedDeskId === desk.id) {
        setSelectedDeskId(null);
        setSelectedFile(null);
        setDiffText('');
      }
      await loadDesks();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyId(null);
    }
  };

  const totalChanged = useMemo(
    () => desks.reduce((acc, d) => acc + d.files_changed, 0),
    [desks],
  );
  const totalOverlaps = useMemo(
    () => desks.filter((d) => d.overlaps.length > 0).length,
    [desks],
  );

  const canCreate = Boolean(repoInfo?.is_git_repo && repoInfo?.has_commits);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
        overflow: 'hidden',
        background: '#0d0e11',
        color: '#e5e7eb',
        fontFamily: 'inherit',
      }}
    >
      {/* Top Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '16px 22px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          background: '#111216',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 9,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(56, 189, 248, 0.14)',
              border: '1px solid rgba(56, 189, 248, 0.3)',
              color: '#38bdf8',
              flexShrink: 0,
            }}
          >
            <GitBranch size={17} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 600, color: '#f3f4f6' }}>
                Separate Desks
              </span>
              {repoInfo?.current_branch && (
                <span
                  style={{
                    fontSize: 11,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'rgba(255,255,255,0.06)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    color: '#9ca3af',
                  }}
                >
                  Main: {repoInfo.current_branch}
                </span>
              )}
              <span
                style={{
                  fontSize: 10,
                  padding: '2px 7px',
                  borderRadius: 999,
                  background: isTauri() ? 'rgba(249,115,22,0.14)' : 'rgba(59,130,246,0.14)',
                  border: isTauri()
                    ? '1px solid rgba(249,115,22,0.3)'
                    : '1px solid rgba(59,130,246,0.3)',
                  color: isTauri() ? '#fb923c' : '#60a5fa',
                  fontWeight: 500,
                }}
              >
                {isTauri() ? 'Rust Engine' : 'Python API'}
              </span>
            </div>
            <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 2 }}>
              Give each AI its own private copy of your project so they never overwrite each other.
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          {projectWorkspaces.length > 0 && (
            <select
              value={selectedWs?.id || ''}
              onChange={(e) => {
                setSelectedWsId(e.target.value);
                setSelectedDeskId(null);
                setSelectedFile(null);
                setDiffText('');
              }}
              style={{
                background: '#181a20',
                color: '#e5e7eb',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 7,
                padding: '6px 10px',
                fontSize: 12,
                outline: 'none',
              }}
            >
              {projectWorkspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => void loadDesks()}
            disabled={loading}
            title="Refresh desks"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 32,
              height: 32,
              borderRadius: 7,
              background: '#181a20',
              border: '1px solid rgba(255,255,255,0.1)',
              color: '#d1d5db',
              cursor: loading ? 'default' : 'pointer',
            }}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
          </button>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            disabled={!canCreate}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 13px',
              borderRadius: 7,
              background: canCreate ? '#0284c7' : 'rgba(255,255,255,0.06)',
              border: canCreate
                ? '1px solid rgba(56,189,248,0.45)'
                : '1px solid rgba(255,255,255,0.08)',
              color: canCreate ? '#ffffff' : '#6b7280',
              fontSize: 12,
              fontWeight: 600,
              cursor: canCreate ? 'pointer' : 'not-allowed',
            }}
          >
            <Plus size={14} />
            New Separate Desk
          </button>
        </div>
      </div>

      {/* Inline Create Panel */}
      {showCreate && canCreate && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            padding: '12px 22px',
            background: '#14171f',
            borderBottom: '1px solid rgba(56,189,248,0.2)',
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: 12, color: '#9ca3af', fontWeight: 500 }}>AI Agent:</span>
          <select
            value={agentName}
            onChange={(e) => setAgentName(e.target.value)}
            style={{
              background: '#0d0e11',
              color: '#f3f4f6',
              border: '1px solid rgba(255,255,255,0.14)',
              borderRadius: 6,
              padding: '6px 10px',
              fontSize: 12,
            }}
          >
            {AGENT_PRESETS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={taskLabel}
            onChange={(e) => setTaskLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreateDesk();
            }}
            placeholder="Short task name (e.g. fix login bug)"
            style={{
              flex: 1,
              minWidth: 220,
              background: '#0d0e11',
              color: '#f3f4f6',
              border: '1px solid rgba(255,255,255,0.14)',
              borderRadius: 6,
              padding: '6px 11px',
              fontSize: 12,
              outline: 'none',
            }}
          />
          <button
            type="button"
            onClick={() => void handleCreateDesk()}
            disabled={creating}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 14px',
              borderRadius: 6,
              background: '#059669',
              border: '1px solid rgba(52,211,153,0.4)',
              color: '#ffffff',
              fontSize: 12,
              fontWeight: 600,
              cursor: creating ? 'default' : 'pointer',
            }}
          >
            <Check size={13} />
            {creating ? 'Creating…' : 'Create & Open Terminal'}
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(false)}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#9ca3af',
              cursor: 'pointer',
              padding: 4,
            }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Quick Summary Strip */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 18,
          padding: '8px 22px',
          borderBottom: '1px solid rgba(255,255,255,0.06)',
          background: '#0f1014',
          fontSize: 12,
          color: '#9ca3af',
          flexShrink: 0,
        }}
      >
        <span>
          Active Desks: <strong style={{ color: '#f3f4f6' }}>{desks.length}</strong>
        </span>
        <span>
          Changed Files: <strong style={{ color: '#f3f4f6' }}>{totalChanged}</strong>
        </span>
        <span>
          Overlaps:{' '}
          <strong style={{ color: totalOverlaps > 0 ? '#fbbf24' : '#34d399' }}>
            {totalOverlaps > 0 ? `${totalOverlaps} desk(s)` : 'None'}
          </strong>
        </span>
        {repoInfo?.is_dirty && (
          <span style={{ color: '#fbbf24', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <AlertTriangle size={12} />
            Main folder has unsaved changes — save them before combining a desk.
          </span>
        )}
      </div>

      {/* Main Content */}
      <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
        {!repoPath ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              color: '#9ca3af',
              padding: 32,
              textAlign: 'center',
            }}
          >
            <FolderGit2 size={36} style={{ opacity: 0.4 }} />
            <div style={{ fontSize: 15, color: '#e5e7eb', fontWeight: 500 }}>
              Open a project folder first
            </div>
            <div style={{ fontSize: 12, maxWidth: 380 }}>
              Select a workspace with a project folder so Task Orchestrator can create private desks for each AI.
            </div>
          </div>
        ) : repoInfo && !repoInfo.is_git_repo ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              color: '#9ca3af',
              padding: 32,
              textAlign: 'center',
            }}
          >
            <FolderGit2 size={36} style={{ color: '#fbbf24', opacity: 0.7 }} />
            <div style={{ fontSize: 15, color: '#f3f4f6', fontWeight: 500 }}>
              This folder needs Git turned on first
            </div>
            <div style={{ fontSize: 12, maxWidth: 420 }}>
              Separate Desks use Git behind the scenes to keep each AI&apos;s changes safely separated. Initialize Git and make one commit in <code>{repoPath}</code> to unlock this page.
            </div>
          </div>
        ) : errorMsg ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fb7185',
              fontSize: 13,
              padding: 24,
            }}
          >
            {errorMsg}
          </div>
        ) : desks.length === 0 ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              color: '#9ca3af',
              padding: 32,
              textAlign: 'center',
            }}
          >
            <GitBranch size={38} style={{ color: '#38bdf8', opacity: 0.45 }} />
            <div style={{ fontSize: 15, color: '#f3f4f6', fontWeight: 600 }}>
              No separate desks yet
            </div>
            <div style={{ fontSize: 12, maxWidth: 420, lineHeight: 1.55 }}>
              Click <strong>New Separate Desk</strong> above to give an AI its own private copy of{' '}
              <strong style={{ color: '#e5e7eb' }}>{selectedWs?.name || 'this project'}</strong>. Your main folder stays completely safe until you click <strong>Keep &amp; Combine</strong>.
            </div>
          </div>
        ) : (
          <>
            {/* Left List: Desk Cards */}
            <div
              style={{
                width: 390,
                maxWidth: '46%',
                borderRight: '1px solid rgba(255,255,255,0.08)',
                overflowY: 'auto',
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                flexShrink: 0,
              }}
            >
              {desks.map((desk) => {
                const active = selectedDesk?.id === desk.id;
                const isBusy = busyId === desk.id;
                return (
                  <div
                    key={desk.id}
                    onClick={() => {
                      setSelectedDeskId(desk.id);
                      if (desk.files.length > 0) {
                        void loadFileDiff(desk, desk.files[0].path);
                      } else {
                        setSelectedFile(null);
                        setDiffText('');
                      }
                    }}
                    style={{
                      padding: 13,
                      borderRadius: 10,
                      background: active ? '#171b24' : '#121318',
                      border: active
                        ? '1px solid rgba(56,189,248,0.45)'
                        : '1px solid rgba(255,255,255,0.08)',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 9,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#f3f4f6', textTransform: 'capitalize' }}>
                          {desk.agent} · {desk.task_label}
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: '#7dd3fc',
                            marginTop: 2,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {desk.branch}
                        </div>
                      </div>
                      <div style={{ fontSize: 11, whiteSpace: 'nowrap', display: 'flex', gap: 6 }}>
                        <span style={{ color: '#34d399', fontWeight: 600 }}>+{desk.added}</span>
                        <span style={{ color: '#fb7185', fontWeight: 600 }}>-{desk.removed}</span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11 }}>
                      <span
                        style={{
                          padding: '2px 7px',
                          borderRadius: 999,
                          background: 'rgba(255,255,255,0.06)',
                          color: '#d1d5db',
                        }}
                      >
                        {desk.files_changed} file{desk.files_changed === 1 ? '' : 's'} changed
                      </span>
                      {desk.overlaps.length > 0 && (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '2px 7px',
                            borderRadius: 999,
                            background: 'rgba(245, 158, 11, 0.16)',
                            color: '#fbbf24',
                            border: '1px solid rgba(245, 158, 11, 0.35)',
                          }}
                        >
                          <AlertTriangle size={11} />
                          Overlap with {desk.overlaps.length} desk{desk.overlaps.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>

                    {/* Changed Files Mini List */}
                    {desk.files.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        {desk.files.slice(0, 6).map((f) => {
                          const meta = statusMeta(f.status);
                          const isOverlap = desk.overlapping_files.includes(f.path);
                          const isSelectedFile = active && selectedFile === f.path;
                          return (
                            <button
                              key={f.path}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void loadFileDiff(desk, f.path);
                              }}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 6,
                                padding: '4px 7px',
                                borderRadius: 5,
                                background: isSelectedFile ? 'rgba(56,189,248,0.14)' : 'rgba(255,255,255,0.02)',
                                border: isSelectedFile
                                  ? '1px solid rgba(56,189,248,0.35)'
                                  : '1px solid transparent',
                                color: isOverlap ? '#fbbf24' : '#d1d5db',
                                fontSize: 11,
                                textAlign: 'left',
                                cursor: 'pointer',
                              }}
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {f.path}
                              </span>
                              <span
                                style={{
                                  flexShrink: 0,
                                  fontSize: 10,
                                  padding: '1px 5px',
                                  borderRadius: 4,
                                  color: meta.color,
                                  background: meta.bg,
                                }}
                              >
                                {meta.label}
                              </span>
                            </button>
                          );
                        })}
                        {desk.files.length > 6 && (
                          <div style={{ fontSize: 10, color: '#6b7280', paddingLeft: 6 }}>
                            +{desk.files.length - 6} more files
                          </div>
                        )}
                      </div>
                    )}

                    {/* Action Buttons */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        paddingTop: 6,
                        borderTop: '1px solid rgba(255,255,255,0.06)',
                      }}
                    >
                      {onOpenDeskTerminal && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenDeskTerminal(desk);
                          }}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '5px 9px',
                            borderRadius: 6,
                            background: 'rgba(255,255,255,0.06)',
                            border: '1px solid rgba(255,255,255,0.1)',
                            color: '#e5e7eb',
                            fontSize: 11,
                            cursor: 'pointer',
                          }}
                        >
                          <Terminal size={12} />
                          Open Terminal
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleMergeDesk(desk);
                        }}
                        style={{
                          flex: 1,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 5,
                          padding: '5px 10px',
                          borderRadius: 6,
                          background: 'rgba(16, 185, 129, 0.16)',
                          border: '1px solid rgba(52, 211, 153, 0.4)',
                          color: '#34d399',
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: isBusy ? 'default' : 'pointer',
                        }}
                      >
                        <GitMerge size={12} />
                        Keep &amp; Combine
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        title="Throw away this desk"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDiscardDesk(desk);
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          padding: '5px 8px',
                          borderRadius: 6,
                          background: 'rgba(244, 63, 94, 0.12)',
                          border: '1px solid rgba(244, 63, 94, 0.3)',
                          color: '#fb7185',
                          cursor: isBusy ? 'default' : 'pointer',
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Right Inspector: Live Diff Viewer */}
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '10px 16px',
                  borderBottom: '1px solid rgba(255,255,255,0.08)',
                  background: '#111216',
                  fontSize: 12,
                  color: '#d1d5db',
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <FileCode2 size={14} style={{ color: '#38bdf8', flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {selectedFile ? selectedFile : 'Pick a changed file to inspect'}
                  </span>
                </div>
                {selectedDesk && (
                  <span style={{ fontSize: 11, color: '#6b7280', flexShrink: 0 }}>
                    {selectedDesk.worktree_path}
                  </span>
                )}
              </div>

              <div
                style={{
                  flex: 1,
                  overflow: 'auto',
                  padding: 16,
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                  fontSize: 12,
                  lineHeight: 1.55,
                  background: '#0a0b0e',
                }}
              >
                {diffLoading ? (
                  <div style={{ color: '#9ca3af' }}>Loading changes…</div>
                ) : !selectedFile ? (
                  <div style={{ color: '#6b7280', fontFamily: 'inherit' }}>
                    {selectedDesk && selectedDesk.files.length === 0
                      ? 'This desk is clean — no files changed yet. Open a terminal inside it and let an AI start working.'
                      : 'Click any file on the left to see exactly what this AI changed.'}
                  </div>
                ) : !diffText.trim() ? (
                  <div style={{ color: '#6b7280', fontFamily: 'inherit' }}>No visible line changes in this file.</div>
                ) : (
                  <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {diffText.split('\n').map((line, i) => {
                      let color = '#cbd5e1';
                      let bg = 'transparent';
                      if (line.startsWith('+') && !line.startsWith('+++')) {
                        color = '#86efac';
                        bg = 'rgba(16, 185, 129, 0.12)';
                      } else if (line.startsWith('-') && !line.startsWith('---')) {
                        color = '#fda4af';
                        bg = 'rgba(244, 63, 94, 0.12)';
                      } else if (line.startsWith('@@')) {
                        color = '#7dd3fc';
                      }
                      return (
                        <div key={i} style={{ color, background: bg, padding: '0 6px', borderRadius: 2 }}>
                          {line || ' '}
                        </div>
                      );
                    })}
                  </pre>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Safe Conflict Warning Modal */}
      {conflictModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: 20,
          }}
        >
          <div
            style={{
              width: 460,
              maxWidth: '100%',
              background: '#14161c',
              border: '1px solid rgba(245, 158, 11, 0.4)',
              borderRadius: 12,
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#fbbf24', fontWeight: 600, fontSize: 15 }}>
              <AlertTriangle size={18} />
              Stopped Safely — No Code Overwritten
            </div>
            <div style={{ fontSize: 13, color: '#d1d5db', lineHeight: 1.5 }}>
              {conflictModal.message}
            </div>
            {conflictModal.files.length > 0 && (
              <div
                style={{
                  background: '#0d0e11',
                  borderRadius: 7,
                  padding: '8px 10px',
                  fontSize: 12,
                  color: '#fbbf24',
                  fontFamily: 'ui-monospace, monospace',
                }}
              >
                {conflictModal.files.map((f) => (
                  <div key={f}>{f}</div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                onClick={() => setConflictModal(null)}
                style={{
                  padding: '7px 14px',
                  borderRadius: 7,
                  background: '#272a34',
                  border: '1px solid rgba(255,255,255,0.12)',
                  color: '#f3f4f6',
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
