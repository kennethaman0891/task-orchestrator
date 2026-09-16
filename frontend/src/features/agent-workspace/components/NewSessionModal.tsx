import { useEffect, useState } from 'react';
import { WorkspaceWizard, type WizardConfig } from '../../../components/WorkspaceWizard';
import type { WorkspaceRef } from '../pages/AgentWorkspace';
import { AgentIcon } from './AgentIcon';

interface AgentRef {
  id: string;
  name: string;
  icon: string;
}

interface Props {
  workspaces: WorkspaceRef[];
  projectDir?: string;
  agents: AgentRef[];
  onCreate: (agentId: string, dir: string | undefined, firstTask?: string) => Promise<void>;
  onCreateWorkspace?: (config: WizardConfig) => Promise<string | undefined> | string | undefined;
  onClose: () => void;
}

export { type WizardConfig };

/** Modal to start a new agent session — mirror of the New Workspace wizard.
 *  Tab 1 "Select": pick an existing workspace + agent (build/plan) + optional
 *  first task, then create the session in that directory.
 *  Tab 2 "Create workspace": the exact New Workspace wizard flow (path +
 *  command + terminal template). Creating only registers the workspace entry
 *  (no terminals spawned — agent sessions run there instead). */
export function NewSessionModal({ workspaces, projectDir, agents, onCreate, onCreateWorkspace, onClose }: Props) {
  const [tab, setTab] = useState<'select' | 'create'>('select');
  const [wsId, setWsId] = useState<string>('');
  const [agentId, setAgentId] = useState<string>(agents[0]?.id || 'build');
  const [task, setTask] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // When a workspace is created inside the modal we may not have its entry in
  // the prop list yet (parent re-renders) — track the new path separately.
  const [dirOverride, setDirOverride] = useState<string | undefined>(undefined);

  // Default the workspace selection to the current directory when possible.
  useEffect(() => {
    if (!wsId) {
      const match = workspaces.find(
        (w) => w.projectPath && w.projectPath === projectDir,
      );
      setWsId(match?.id || workspaces[0]?.id || '');
    }
  }, [wsId, workspaces, projectDir]);

  const selectedWs = workspaces.find((w) => w.id === wsId);
  const selectedDir = selectedWs?.projectPath || projectDir;

  // Esc closes (but not while a workspace wizard is embedded).
  useEffect(() => {
    if (tab !== 'create') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTab('select');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab]);

  const submit = async () => {
    if (!selectedDir && !selectedWs?.projectPath) {
      setError('Pick a workspace (or create one) — sessions need a project folder.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onCreate(agentId, selectedWs?.projectPath, task);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create session');
    } finally {
      setBusy(false);
    }
  };

  const handleWsCreated = async (config: WizardConfig) => {
    const dir = onCreateWorkspace ? await onCreateWorkspace(config) : config.projectPath;
    await new Promise((r) => setTimeout(r, 150)); // let the new workspace land in the list
    // Re-match the freshly created workspace by directory.
    const fresh = workspaces.find((w) => w.projectPath === dir);
    if (fresh) {
      setWsId(fresh.id);
    } else if (dir) {
      // Fall back — remember the path directly.
      setWsId('__custom__');
    }
    setDirOverride(dir);
    setTab('select');
    return dir;
  };

  const finalDir = dirOverride || selectedWs?.projectPath || projectDir;

  // "Create workspace" tab embeds the real New Workspace wizard (fullscreen
  // overlay). It covers this modal; on submit we pop back to Select.
  if (tab === 'create') {
    return (
      <WorkspaceWizard
        onCreate={(cfg) => {
          void handleWsCreated(cfg);
        }}
        onClose={() => setTab('select')}
      />
    );
  }

  return (
    <div
      className="nws-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="nws-modal" role="dialog" aria-modal="true" aria-label="New Session">
        <header className="nws-head">
          <div>
            <h2 className="nws-title">New Session</h2>
            <p className="nws-sub">Start an agent session in a workspace</p>
          </div>
          <button className="nws-close" onClick={onClose} title="Close" aria-label="Close">
            ×
          </button>
        </header>

        {/* Tabs */}
        <div className="nws-tabs" role="tablist" aria-label="Session source">
          <button
            className={`nws-tab ${tab === 'select' ? 'active' : ''}`}
            onClick={() => setTab('select')}
            role="tab"
            aria-selected={tab === 'select'}
          >
            Select workspace
          </button>
          <button
            className={`nws-tab ${tab !== 'select' ? 'active' : ''}`}
            onClick={() => setTab('create')}
            role="tab"
            aria-selected={tab !== 'select'}
          >
            + Create workspace
          </button>
        </div>

        <div className="nws-body">
          {/* Workspace picker */}
          <section className="nws-sec">
            <label className="nws-label" htmlFor="nws-ws">
              Workspace
            </label>
            <select
              id="nws-ws"
              className="nws-input nws-mono"
              value={wsId}
              onChange={(e) => {
                setWsId(e.target.value);
                if (e.target.value !== '__custom__') setDirOverride(undefined);
              }}
            >
              {workspaces.length === 0 && <option value="">No workspaces yet</option>}
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name || w.projectPath || w.id}
                  {w.projectPath ? `  ·  ${w.projectPath}` : ''}
                </option>
              ))}
              {dirOverride && wsId === '__custom__' && (
                <option value="__custom__">{dirOverride}</option>
              )}
            </select>
            {finalDir && (
              <div className="nws-chosen" title={finalDir}>
                <span className="nws-chosen-text">{finalDir}</span>
              </div>
            )}
          </section>

          {/* Agent picker (build / plan only) */}
          <section className="nws-sec">
            <span className="nws-label">Agent</span>
            <div className="nws-agents" role="radiogroup" aria-label="Agent">
              {agents.length === 0 && (
                <span className="nws-muted">No agents available</span>
              )}
              {agents.map((a) => (
                <button
                  key={a.id}
                  className={`nws-agent ${agentId === a.id ? 'active' : ''}`}
                  onClick={() => setAgentId(a.id)}
                  role="radio"
                  aria-checked={agentId === a.id}
                  title={a.name}
                >
                  <span className="nws-agent-icon"><AgentIcon agentId={a.id} size={12} /></span>
                  {a.name}
                </button>
              ))}
            </div>
          </section>

          {/* Optional first task */}
          <section className="nws-sec">
            <label className="nws-label" htmlFor="nws-task">
              First task <span className="nws-optional">(optional)</span>
            </label>
            <textarea
              id="nws-task"
              className="nws-input nws-textarea"
              placeholder="e.g. add a README, run the tests, fix the auth bug…"
              value={task}
              onChange={(e) => setTask(e.target.value)}
              rows={3}
              spellCheck={false}
            />
          </section>

          {error && <div className="nws-error">{error}</div>}
        </div>

        <footer className="nws-foot">
          <button className="nws-cancel" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="nws-create" onClick={submit} disabled={busy}>
            {busy ? 'Starting…' : 'Create Session'}
          </button>
        </footer>
      </div>
    </div>
  );
}