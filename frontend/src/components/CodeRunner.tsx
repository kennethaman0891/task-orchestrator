import { useState, useCallback } from 'react';
import { apiBase } from '../api/base';
import { isTauri } from '../terminal/channels';

interface Props {
  /** Current active file path */
  activeFile?: string | null;
  /** Current active file name */
  activeFileName?: string;
  /** Unified terminals keyed by tty */
  terminals?: Record<string, any>;
  /** Callback to send command to a terminal */
  onSendCommand?: (tty: string, command: string) => void;
}

/** Map file extensions to their run commands. */
const RUN_COMMANDS: Record<string, (file: string) => string> = {
  // Python
  py: (f) => `python3 "${f}"`,
  pyi: (f) => `python3 "${f}"`,
  // JavaScript / TypeScript
  js: (f) => `node "${f}"`,
  mjs: (f) => `node --experimental-modules "${f}"`,
  cjs: (f) => `node "${f}"`,
  ts: (f) => `npx tsx "${f}"`,
  tsx: (f) => `npx tsx "${f}"`,
  jsx: (f) => `npx tsx "${f}"`,
  // Go
  go: (f) => `go run "${f}"`,
  // Rust
  rs: (f) => `rustc "${f}" -o /tmp/tto-run && /tmp/tto-run`,
  // Shell
  sh: (f) => `bash "${f}"`,
  bash: (f) => `bash "${f}"`,
  zsh: (f) => `zsh "${f}"`,
  // Ruby
  rb: (f) => `ruby "${f}"`,
  // HTML (open in browser)
  html: (f) => `open "${f}"`,
  htm: (f) => `open "${f}"`,
  // PHP
  php: (f) => `php "${f}"`,
};

/** Detect language from filename. */
function detectLanguage(filename: string): { lang: string; cmd: ((f: string) => string) | null } {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  const langMap: Record<string, string> = {
    py: 'Python', pyi: 'Python',
    js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
    ts: 'TypeScript', tsx: 'TypeScript', jsx: 'TypeScript',
    go: 'Go', rs: 'Rust',
    sh: 'Shell', bash: 'Shell', zsh: 'Shell',
    rb: 'Ruby', php: 'PHP',
    html: 'HTML', htm: 'HTML',
    css: 'CSS', json: 'JSON',
  };
  return {
    lang: langMap[ext] || ext.toUpperCase() || 'Unknown',
    cmd: RUN_COMMANDS[ext] || null,
  };
}

interface OutputLine {
  type: 'stdout' | 'stderr' | 'info';
  text: string;
}

export function CodeRunner({ activeFile, activeFileName, terminals, onSendCommand }: Props) {
  const [output, setOutput] = useState<OutputLine[]>([]);
  const [running, setRunning] = useState(false);
  const [exitCode, setExitCode] = useState<number | null>(null);

  const fileName = activeFileName || activeFile?.split('/').pop() || '';
  const { lang, cmd } = detectLanguage(fileName);
  const canRun = !!cmd && !!activeFile;

  const handleRun = useCallback(async () => {
    if (!cmd || !activeFile) return;
    setRunning(true);
    setOutput([{ type: 'info', text: `▶ Running ${fileName} (${lang})...` }]);
    setExitCode(null);

    const command = cmd(activeFile);

    try {
      if (isTauri()) {
        // Send to the first available terminal
        const ttys = terminals ? Object.keys(terminals) : [];
        if (ttys.length > 0 && onSendCommand) {
          onSendCommand(ttys[0], command);
          setOutput((prev) => [
            ...prev,
            { type: 'info', text: `Sent to terminal: ${ttys[0]}` },
            { type: 'stdout', text: `$ ${command}` },
          ]);
          // We can't capture output when sending to terminal — just show what we sent
          setRunning(false);
          setExitCode(0);
        } else {
          setOutput((prev) => [...prev, { type: 'stderr', text: 'No terminal available. Create a terminal first.' }]);
          setRunning(false);
        }
      } else {
        // Web mode: use the backend API
        const res = await fetch(`${apiBase()}/api/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command, cwd: activeFile.split('/').slice(0, -1).join('/') }),
        });
        const data = await res.json();
        const lines: OutputLine[] = [];
        if (data.stdout) lines.push({ type: 'stdout', text: data.stdout });
        if (data.stderr) lines.push({ type: 'stderr', text: data.stderr });
        if (!data.stdout && !data.stderr) lines.push({ type: 'info', text: '(no output)' });
        setOutput((prev) => [...prev, ...lines]);
        setExitCode(data.exit_code ?? 0);
        setRunning(false);
      }
    } catch (e: any) {
      setOutput((prev) => [...prev, { type: 'stderr', text: e?.message || 'Run failed' }]);
      setRunning(false);
      setExitCode(1);
    }
  }, [activeFile, cmd, lang, fileName, terminals, onSendCommand]);

  const handleClear = useCallback(() => {
    setOutput([]);
    setExitCode(null);
  }, []);

  return (
    <div className="code-runner-panel">
      <div className="code-runner-header">
        <span className="code-runner-title">Run / Compile</span>
        {canRun && <span className="code-runner-lang">{lang}</span>}
        {running ? (
          <button className="code-runner-run" disabled>
            <span className="spinner" /> Running...
          </button>
        ) : (
          <button className="code-runner-run" onClick={handleRun} disabled={!canRun} title={canRun ? `Run ${fileName}` : 'No runnable file selected'}>
            ▶ Run
          </button>
        )}
      </div>
      {!canRun && activeFile && (
        <div style={{ fontSize: 11, color: 'var(--muted)', padding: '4px 0' }}>
          Cannot run {fileName} — no run command configured for .{fileName.split('.').pop()}
        </div>
      )}
      {!activeFile && (
        <div style={{ fontSize: 11, color: 'var(--muted)', padding: '4px 0' }}>
          Open a file to see run options
        </div>
      )}
      {output.length > 0 && (
        <>
          <div className="code-runner-output">
            {output.map((line, i) => (
              <div key={i} className={line.type}>{line.text}</div>
            ))}
          </div>
          <div className="code-runner-status">
            {exitCode !== null && (
              <>
                {exitCode === 0 ? (
                  <span className="exit-ok">✓ Exit 0</span>
                ) : (
                  <span className="exit-err">✗ Exit {exitCode}</span>
                )}
              </>
            )}
            <div style={{ flex: 1 }} />
            <button className="go-live-refresh" onClick={handleClear} style={{ fontSize: 10, padding: '2px 6px' }}>
              Clear
            </button>
          </div>
        </>
      )}
    </div>
  );
}
