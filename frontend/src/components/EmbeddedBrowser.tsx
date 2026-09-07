import { useState, useEffect, useCallback, useRef } from 'react';
import './EmbeddedBrowser.css';
import { isTauri } from '../terminal/channels';
import { formatErrorShort as formatError } from '../utils/errors';

interface EmbeddedBrowserProps {
  url: string;
  onUrlChange: (url: string) => void;
  onNavigate?: (url: string) => void;
  initialHistory?: string[];
  initialHistoryIndex?: number;
  onClose?: () => void;
}

const DEFAULT_HOME = 'https://duckduckgo.com';

/**
 * EmbeddedBrowser v2 — uses a native Tauri WebviewWindow instead of an iframe.
 *
 * Why: real websites (DuckDuckGo, Google, Bing, Wikipedia) send X-Frame-Options:
 * SAMEORIGIN and CSP frame-ancestors, which PREVENT them from rendering in any
 * iframe. Additionally, tauri://localhost (HTTPS-like) cannot load http:// URLs
 * in iframes due to mixed content blocking in WKWebView. No proxy can fix either
 * issue — the only reliable solution is a native webview.
 */
export function EmbeddedBrowser({
  url: controlledUrl,
  onUrlChange,
  onNavigate: _onNavigate,
  initialHistory = [],
  initialHistoryIndex = -1,
  onClose,
}: EmbeddedBrowserProps) {
  const [urlBarValue, setUrlBarValue] = useState(controlledUrl || DEFAULT_HOME);
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState('');
  const [history, setHistory] = useState<string[]>(
    initialHistory.length > 0 ? initialHistory : [controlledUrl || DEFAULT_HOME],
  );
  const [historyIndex, setHistoryIndex] = useState(
    initialHistoryIndex >= 0 ? initialHistoryIndex : 0,
  );
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [windowReady, setWindowReady] = useState(false);
  const [windowError, setWindowError] = useState<unknown>(null);
  const webviewLabelRef = useRef(`browser-${Date.now()}`);

  // Open or navigate the native webview window
  const openNativeBrowser = useCallback(async (targetUrl: string) => {
    if (!isTauri()) {
      // Fallback for dev mode: open in default browser
      window.open(targetUrl, '_blank');
      return;
    }

    setLoading(true);
    setWindowError(null);

    try {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const { getCurrentWindow } = await import('@tauri-apps/api/window');

      // Try to reuse existing window first. IMPORTANT: close must fully settle
      // before re-creating with the same label — recreating immediately after a
      // fire-and-forget close races the native teardown and fails with
      // "label already exists" (surfaced as tauri://error).
      const existing = await WebviewWindow.getByLabel(webviewLabelRef.current);
      if (existing) {
        try {
          await existing.close();
        } catch {
          // Window might already be closed
        }
        await new Promise((r) => setTimeout(r, 250));
      }

      const parent = getCurrentWindow();
      const mainSize = await parent.innerSize();
      const mainPos = await parent.innerPosition();

      // Create the browser window centered over the app, slightly smaller
      const bw = Math.min(1200, Math.round(mainSize.width * 0.85));
      const bh = Math.min(800, Math.round(mainSize.height * 0.85));
      const bx = Math.round(mainPos.x + (mainSize.width - bw) / 2);
      const by = Math.round(mainPos.y + (mainSize.height - bh) / 2);

      const wv = new WebviewWindow(webviewLabelRef.current, {
        url: targetUrl,
        title: 'tto Browser',
        width: bw,
        height: bh,
        x: bx,
        y: by,
        center: false,
        decorations: true,
        resizable: true,
        closable: true,
        minimizable: true,
        maximizable: true,
        parent,
        visible: true,
        dragDropEnabled: false,
      });

      // Listen for creation/error
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => resolve(), 8000); // Don't block forever

        wv.once('tauri://created', () => {
          clearTimeout(timeout);
          setWindowReady(true);
          setLoading(false);
          setTitle('');
          resolve();
        });

        wv.once('tauri://error', (e) => {
          clearTimeout(timeout);
          // `(e as any).payload.message` is frequently a JS object rather than a
          // string in some Tauri bridge versions — handing it straight to the UI
          // produced the `[object Object]` card. Normalize through formatError so
          // we always render readable text.
          setWindowError((e as any)?.payload?.message ?? e);
          setLoading(false);
          reject(new Error(formatError((e as any)?.payload?.message ?? e)));
        });
      }).catch(() => {
        // If creation event never fires, assume it worked (some Tauri versions)
        setWindowReady(true);
        setLoading(false);
      });
    } catch (err: any) {
      setWindowError(err?.message || 'Failed to open browser');
      setLoading(false);
    }
  }, []);

  // Navigate to a URL (with history management)
  const navigateTo = useCallback(
    (targetUrl: string, addToHistory = true) => {
      const normalized = targetUrl.startsWith('http') ? targetUrl : `https://${targetUrl}`;

      if (addToHistory) {
        const newHistory = history.slice(0, historyIndex + 1);
        newHistory.push(normalized);
        setHistory(newHistory);
        setHistoryIndex(newHistory.length - 1);
      }

      setUrlBarValue(normalized);
      onUrlChange(normalized);
      openNativeBrowser(normalized);
    },
    [history, historyIndex, onUrlChange, openNativeBrowser],
  );

  // Back/Forward
  const goBack = useCallback(() => {
    if (historyIndex > 0) {
      const newIndex = historyIndex - 1;
      setHistoryIndex(newIndex);
      const prevUrl = history[newIndex];
      setUrlBarValue(prevUrl);
      onUrlChange(prevUrl);
      openNativeBrowser(prevUrl);
    }
  }, [history, historyIndex, onUrlChange, openNativeBrowser]);

  const goForward = useCallback(() => {
    if (historyIndex < history.length - 1) {
      const newIndex = historyIndex + 1;
      setHistoryIndex(newIndex);
      const nextUrl = history[newIndex];
      setUrlBarValue(nextUrl);
      onUrlChange(nextUrl);
      openNativeBrowser(nextUrl);
    }
  }, [history, historyIndex, onUrlChange, openNativeBrowser]);

  // Refresh: close and reopen (settle the teardown first so the same-label
  // re-create never collides with a half-closed window).
  const refresh = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const existing = await WebviewWindow.getByLabel(webviewLabelRef.current);
      if (existing) {
        await existing.close();
        setWindowReady(false);
        await new Promise((r) => setTimeout(r, 250));
        await openNativeBrowser(urlBarValue);
      } else {
        await openNativeBrowser(urlBarValue);
      }
    } catch {
      openNativeBrowser(urlBarValue);
    }
  }, [urlBarValue, openNativeBrowser]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (isTauri()) {
        import('@tauri-apps/api/webviewWindow')
          .then(({ WebviewWindow }) => {
            WebviewWindow.getByLabel(webviewLabelRef.current).then((w) =>
              w?.close().catch(() => {}),
            );
          })
          .catch(() => {});
      }
    };
  }, []);

  // Open initial URL on mount
  useEffect(() => {
    const initialUrl = controlledUrl || DEFAULT_HOME;
    openNativeBrowser(initialUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handle URL bar submit
  const handleUrlSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (urlBarValue.trim()) {
        navigateTo(urlBarValue.trim());
      }
    },
    [urlBarValue, navigateTo],
  );

  return (
    <div className="embedded-browser">
      {/* ── Toolbar ── */}
      <div className="browser-toolbar">
        <div className="browser-nav-buttons">
          <button
            className="browser-btn"
            onClick={goBack}
            disabled={historyIndex <= 0}
            title="Back"
          >
            ◀
          </button>
          <button
            className="browser-btn"
            onClick={goForward}
            disabled={historyIndex >= history.length - 1}
            title="Forward"
          >
            ▶
          </button>
          <button className="browser-btn" onClick={refresh} disabled={loading} title="Refresh">
            ↻
          </button>
        </div>

        <form className="browser-url-form" onSubmit={handleUrlSubmit}>
          <input
            className="browser-url-input"
            type="text"
            value={urlBarValue}
            onChange={(e) => setUrlBarValue(e.target.value)}
            placeholder="Enter URL..."
            spellCheck={false}
            autoFocus
          />
        </form>

        {onClose && (
          <button className="browser-btn" onClick={onClose} title="Close browser">
            ✕
          </button>
        )}
      </div>

      {/* ── Content: native webview status ── */}
      <div className="browser-webview-container">
        {windowError ? (
          <div className="browser-error-fallback">
            <div className="browser-error-content">
              <div className="browser-error-icon">🌐</div>
              <h3 className="browser-error-title">Browser Error</h3>
              <p className="browser-error-message">
                <code>{formatError(windowError)}</code>
              </p>
              <button className="browser-error-btn" onClick={() => navigateTo(urlBarValue)}>
                Retry
              </button>
            </div>
          </div>
        ) : loading ? (
          <div className="browser-loading">
            <div className="browser-loading-spinner" />
            <span>Loading {urlBarValue}...</span>
          </div>
        ) : (
          <div className="browser-opened-hint">
            <div className="browser-error-icon">{windowReady ? '✅' : '🖥️'}</div>
            <h3 className="browser-error-title">Browser Opened</h3>
            <p className="browser-error-message">
              A native browser window is now showing <code>{urlBarValue}</code> — in a real webview
              window (not an iframe), so it can display sites that block embedding. Use the toolbar
              above to navigate to different sites.
            </p>
          </div>
        )}
      </div>

      {/* ── Status Bar ── */}
      <div className="browser-status-bar">{title || urlBarValue}</div>
    </div>
  );
}
