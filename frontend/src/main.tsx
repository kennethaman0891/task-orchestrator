import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';
// Dedicated OpenCode CLI stylesheet — scoped to [data-agent="opencode"] only;
// imported SEPARATELY from styles.css (per requirement: never touch styles.css
// for OpenCode fixes).
import './opencode.css';

// ---- Diagnostic: capture errors so we can see why the page is blank ----
try {
  const origError = console.error;
  (console as any).error = (...args: any[]) => {
    try {
      fetch('http://127.0.0.1:8765/api/diag-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'console.error', args: args.map(String) }),
      }).catch(() => {});
    } catch {}
    origError.apply(console, args);
  };
  window.addEventListener('error', (e) => {
    try {
      fetch('http://127.0.0.1:8765/api/diag-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'window.error',
          message: e.message,
          stack: e.error?.stack || '',
        }),
      }).catch(() => {});
    } catch {}
  });
  window.addEventListener('unhandledrejection', (e) => {
    try {
      fetch('http://127.0.0.1:8765/api/diag-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'unhandledrejection', reason: String(e.reason) }),
      }).catch(() => {});
    } catch {}
  });
  // Also log successful boot (retry a few times — the sidecar may still be
  // starting when the page first loads, and the boot line is our key signal
  // that the webview rendered instead of showing a blank screen).
  const postBoot = (attempt: number) => {
    fetch('http://127.0.0.1:8765/api/diag-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'boot', message: 'main.tsx loaded, mounting React' }),
    }).catch(() => {
      if (attempt < 5) setTimeout(() => postBoot(attempt + 1), 800 * (attempt + 1));
    });
  };
  postBoot(0);
} catch {}

// Nuke any legacy PWA service worker (removed in v1.5): it served stale cached
// CSS/JS that made the dashboard look broken after updates.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => {
      regs.forEach((r) => r.unregister());
    })
    .catch(() => {});
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
