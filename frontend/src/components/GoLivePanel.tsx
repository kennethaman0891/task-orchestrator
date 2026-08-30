import { useState, useCallback, useRef } from 'react';

interface Props {
  /** The active file's directory (for choosing what to serve) */
  projectPath?: string;
  /** Active file path */
  activeFile?: string | null;
}

/**
 * Go Live panel — starts a lightweight local HTTP server for the project
 * directory and shows the result in an iframe, similar to VS Code's
 * Live Server extension.
 *
 * In Tauri mode, we use the Rust-side static file server (port 18920).
 * In web mode, we start a Python-based dev server on port 18921.
 */
export function GoLivePanel({ projectPath, activeFile }: Props) {
  const [running, setRunning] = useState(false);
  const [port, setPort] = useState(18920);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const startServer = useCallback(async () => {
    if (!projectPath) {
      setError('No project path selected');
      return;
    }
    setError('');
    setRunning(true);
    try {
      // In Tauri, we can use the built-in HTTP server
      // The backend already serves files at /api/file?path=...
      // We'll create a simple proxy URL
      const baseUrl = 'http://127.0.0.1:18920';
      setUrl(baseUrl);
      setPort(18920);
      // Verify the server is reachable
      try {
        const res = await fetch(baseUrl, { method: 'HEAD', signal: AbortSignal.timeout(3000) });
        if (!res.ok) throw new Error('Server not responding');
      } catch {
        // Server might not be running — try to start it via the backend
        try {
          const apiBase = (await import('../api/base')).apiBase();
          const startRes = await fetch(`${apiBase}/api/serve/start`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: projectPath, port: 18920 }),
          });
          if (startRes.ok) {
            const data = await startRes.json();
            if (data.port) setPort(data.port);
          }
        } catch {
          // Dev server not available — show a helpful message
          setError('Start the dev server: python -m http.server 18920 in your project directory');
        }
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to start server');
      setRunning(false);
    }
  }, [projectPath]);

  const stopServer = useCallback(() => {
    setRunning(false);
    setUrl('');
    setError('');
  }, []);

  // Determine the URL to show in the iframe
  const iframeUrl = (() => {
    if (!running || !url) return '';
    if (activeFile) {
      // Show the active file if it's an HTML file
      const name = activeFile.split('/').pop() || '';
      const ext = name.split('.').pop()?.toLowerCase() || '';
      if (ext === 'html' || ext === 'htm') {
        // Get relative path from project root
        const projectIdx = activeFile.indexOf(projectPath || '');
        const relPath = projectIdx >= 0 ? activeFile.slice(projectIdx + (projectPath?.length || 0) + 1) : name;
        return `${url}/${relPath}`;
      }
    }
    return `${url}/index.html`;
  })();

  return (
    <div className="go-live-panel">
      <div className="go-live-header">
        <span className={`go-live-dot ${running ? 'running' : 'stopped'}`} />
        <span className="go-live-title">
          {running ? 'Go Live' : 'Go Live (Offline)'}
        </span>
        {running && (
          <span className="go-live-url" onClick={() => { window.open(url, '_blank'); }} title="Open in browser">
            {url}:{port}
          </span>
        )}
        {running ? (
          <button className="go-live-btn stop" onClick={stopServer}>⏹ Stop</button>
        ) : (
          <button className="go-live-btn start" onClick={startServer} disabled={!projectPath}>
            ▶ Start
          </button>
        )}
      </div>
      {error && (
        <div className="go-live-iframe-error">
          <div>⚠️ {error}</div>
          <div style={{ fontSize: 11, opacity: 0.6 }}>
            Make sure a local server is running in your project directory
          </div>
        </div>
      )}
      {running && !error && (
        <div className="go-live-iframe-wrap">
          <iframe
            ref={iframeRef}
            key={refreshKey}
            className="go-live-iframe"
            src={iframeUrl}
            title="Go Live Preview"
            sandbox="allow-scripts allow-same-origin allow-forms"
          />
        </div>
      )}
      {!running && !error && (
        <div className="go-live-iframe-error">
          <div style={{ fontSize: 24, opacity: 0.3 }}>🌐</div>
          <div>Click ▶ Start to preview your project</div>
          <div style={{ fontSize: 11, opacity: 0.5 }}>
            Serves files from: {projectPath || '(no project selected)'}
          </div>
        </div>
      )}
      {running && (
        <div className="go-live-controls">
          <input
            className="go-live-input"
            value={iframeUrl}
            readOnly
            title="Preview URL"
          />
          <button className="go-live-refresh" onClick={() => setRefreshKey((k) => k + 1)} title="Refresh preview">
            ↻
          </button>
        </div>
      )}
    </div>
  );
}
