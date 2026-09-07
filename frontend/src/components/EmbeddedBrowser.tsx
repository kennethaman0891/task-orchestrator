import { useState, useRef, useEffect, useCallback } from 'react';
import './EmbeddedBrowser.css';

interface EmbeddedBrowserProps {
  /** The URL to navigate to. Controlled by parent (IDEView). */
  url: string;
  /** Callback when URL changes (user typed + Go, or back/forward, or link click inside iframe). */
  onUrlChange: (url: string) => void;
  /** Callback when navigation happens inside iframe (link click, form submit). */
  onNavigate?: (url: string) => void;
  /** Optional: initial history array for persistence. */
  initialHistory?: string[];
  /** Optional: initial history index. */
  initialHistoryIndex?: number;
}

interface EmbeddedBrowserState {
  /** Current URL in the input bar. */
  urlBarValue: string;
  /** Whether a navigation is in progress. */
  loading: boolean;
  /** Load progress 0-100 (approximate). */
  progress: number;
  /** Page title from iframe (same-origin only). */
  title: string;
  /** Navigation history. */
  history: string[];
  /** Current index in history. */
  historyIndex: number;
  /** Whether the iframe failed to load (X-Frame-Options, CSP, etc.) */
  iframeLoadError: boolean;
}

const DEFAULT_HOME = 'https://duckduckgo.com';
const SANDBOX_ATTRS = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-top-navigation-by-user-activation allow-downloads allow-presentation';

export function EmbeddedBrowser({
  url: controlledUrl,
  onUrlChange,
  onNavigate,
  initialHistory = [],
  initialHistoryIndex = -1,
}: EmbeddedBrowserProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<EmbeddedBrowserState>({
    urlBarValue: controlledUrl || DEFAULT_HOME,
    loading: false,
    progress: 0,
    title: '',
    history: initialHistory.length > 0 ? initialHistory : [DEFAULT_HOME],
    historyIndex: initialHistoryIndex >= 0 ? initialHistoryIndex : 0,
    iframeLoadError: false,
  });

  // Keep urlBarValue in sync with controlledUrl when parent changes it
  // (e.g., GoLivePanel calls onBrowserNavigate). But don't overwrite while user is typing.
  useEffect(() => {
    if (controlledUrl && controlledUrl !== state.urlBarValue) {
      setState((prev) => ({
        ...prev,
        urlBarValue: controlledUrl,
        // If this is a new navigation (not back/forward), push to history
        history:
          controlledUrl !== prev.history[prev.historyIndex]
            ? [...prev.history.slice(0, prev.historyIndex + 1), controlledUrl]
            : prev.history,
        historyIndex:
          controlledUrl !== prev.history[prev.historyIndex]
            ? prev.historyIndex + 1
            : prev.historyIndex,
      }));
    }
  }, [controlledUrl]);

  // Sync history props (for future persistence)
  useEffect(() => {
    if (initialHistory.length > 0) {
      setState((prev) => ({ ...prev, history: initialHistory, historyIndex: initialHistoryIndex }));
    }
  }, [initialHistory, initialHistoryIndex]);

  // Navigation functions
  const navigateTo = useCallback(
    (newUrl: string) => {
      let target = newUrl.trim();
      if (!target) return;
      // Add protocol if missing
      if (!/^[a-z]+:/i.test(target)) {
        target = 'https://' + target;
      }
      // Validate URL
      try {
        new URL(target);
      } catch {
        // If invalid, treat as search query
        target = 'https://duckduckgo.com/?q=' + encodeURIComponent(target);
      }
      setState((prev) => ({
        ...prev,
        urlBarValue: target,
        loading: true,
        progress: 0,
      }));
      onUrlChange(target);
    },
    [onUrlChange]
  );

  const goBack = useCallback(() => {
    setState((prev) => {
      if (prev.historyIndex > 0) {
        const newIndex = prev.historyIndex - 1;
        const targetUrl = prev.history[newIndex];
        iframeRef.current?.contentWindow?.history.back();
        onUrlChange(targetUrl);
        return { ...prev, historyIndex: newIndex, urlBarValue: targetUrl, loading: true, progress: 0 };
      }
      return prev;
    });
  }, [onUrlChange]);

  const goForward = useCallback(() => {
    setState((prev) => {
      if (prev.historyIndex < prev.history.length - 1) {
        const newIndex = prev.historyIndex + 1;
        const targetUrl = prev.history[newIndex];
        iframeRef.current?.contentWindow?.history.forward();
        onUrlChange(targetUrl);
        return { ...prev, historyIndex: newIndex, urlBarValue: targetUrl, loading: true, progress: 0 };
      }
      return prev;
    });
  }, [onUrlChange]);

  const refresh = useCallback(() => {
    iframeRef.current?.contentWindow?.location.reload();
    setState((prev) => ({ ...prev, loading: true, progress: 0 }));
  }, []);

  // Handle iframe load events
  const handleIframeLoad = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    setState((prev) => ({ ...prev, loading: false, progress: 100, iframeLoadError: false }));

    // Try to read the actual URL and title (same-origin only)
    try {
      const contentWindow = iframe.contentWindow;
      if (contentWindow) {
        const actualUrl = contentWindow.location.href;
        const pageTitle = contentWindow.document.title || '';

        // Update history if this is a new navigation
        setState((prev) => {
          // Only add to history if different from current
          if (actualUrl !== prev.history[prev.historyIndex]) {
            const newHistory = [...prev.history.slice(0, prev.historyIndex + 1), actualUrl];
            onNavigate?.(actualUrl);
            onUrlChange(actualUrl);
            return {
              ...prev,
              history: newHistory,
              historyIndex: newHistory.length - 1,
              urlBarValue: actualUrl,
              title: pageTitle,
            };
          }
          return { ...prev, title: pageTitle, urlBarValue: actualUrl };
        });
      }
    } catch {
      // Cross-origin: can't read location.href or document.title
      // Keep the requested URL in the bar
    }
  }, [onNavigate, onUrlChange]);

  const handleIframeError = useCallback(() => {
    setState((prev) => ({ ...prev, loading: false, progress: 0, iframeLoadError: true }));
  }, []);

  // Simulated progress (since iframe doesn't expose real progress)
  useEffect(() => {
    if (!state.loading) return;
    let prog = 10;
    const interval = setInterval(() => {
      prog = Math.min(prog + Math.random() * 15, 90);
      setState((prev) => (prev.loading ? { ...prev, progress: prog } : prev));
    }, 200);
    return () => clearInterval(interval);
  }, [state.loading]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl/Cmd + L: focus URL bar
      if ((e.metaKey || e.ctrlKey) && e.key === 'l') {
        e.preventDefault();
        urlInputRef.current?.focus();
        urlInputRef.current?.select();
      }
      // Escape: stop loading
      if (e.key === 'Escape') {
        iframeRef.current?.contentWindow?.stop?.();
        setState((prev) => ({ ...prev, loading: false, progress: 0 }));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const urlInputRef = useRef<HTMLInputElement>(null);

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigateTo(state.urlBarValue);
  };

  const handleUrlChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setState((prev) => ({ ...prev, urlBarValue: e.target.value }));
  };

  const canGoBack = state.historyIndex > 0;
  const canGoForward = state.historyIndex < state.history.length - 1;

  return (
    <div className="embedded-browser">
      {/* URL Bar */}
      <div className="browser-toolbar">
        <div className="browser-nav-buttons">
          <button
            className="browser-btn"
            onClick={goBack}
            disabled={!canGoBack}
            title="Back (Alt+Left)"
            aria-label="Back"
          >
            {"\u25C0"}
          </button>
          <button
            className="browser-btn"
            onClick={goForward}
            disabled={!canGoForward}
            title="Forward (Alt+Right)"
            aria-label="Forward"
          >
            {"\u25B6"}
          </button>
          <button
            className="browser-btn"
            onClick={refresh}
            title="Refresh (F5 / Ctrl+R)"
            aria-label="Refresh"
          >
            {"\u27F3"}
          </button>
        </div>

        <form onSubmit={handleUrlSubmit} className="browser-url-form">
          <input
            ref={urlInputRef}
            type="url"
            className="browser-url-input"
            value={state.urlBarValue}
            onChange={handleUrlChange}
            placeholder="Enter URL or search..."
            title="Address bar (Ctrl+L to focus)"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="browser-go-btn" title="Go (Enter)">
            {"\uD83D\uDD0D"}
          </button>
        </form>

        {/* Loading progress bar */}
        {state.loading && (
          <div className="browser-progress-container" title={"Loading: " + Math.round(state.progress) + "%"}>
            <div
              className="browser-progress-bar"
              style={{ width: state.progress + "%" }}
            />
          </div>
        )}
      </div>

      {/* Webview Area */}
      <div className="browser-webview-container">
        <iframe
          ref={iframeRef}
          className="browser-webview"
          src={state.urlBarValue}
          title={state.title || 'Embedded Browser'}
          sandbox={SANDBOX_ATTRS}
          referrerPolicy="origin"
          onLoad={handleIframeLoad}
          onError={handleIframeError}
          allow="clipboard-read; clipboard-write"
          style={{ display: state.iframeLoadError ? 'none' : 'block' }}
        />
        {state.iframeLoadError && (
          <div className="browser-error-fallback">
            <div className="browser-error-content">
              <span className="browser-error-icon" role="img" aria-label="Error">⚠️</span>
              <h3 className="browser-error-title">This site cannot be embedded</h3>
              <p className="browser-error-message">
                The site at <code>{state.urlBarValue}</code> blocks iframe embedding<br />
                (X-Frame-Options / Content-Security-Policy).
              </p>
              <div className="browser-error-actions">
                <input
                  type="url"
                  className="browser-error-input"
                  placeholder="Enter another URL (e.g., https://duckduckgo.com)"
                  value={state.urlBarValue}
                  onChange={handleUrlChange}
                  onKeyDown={(e) => e.key === 'Enter' && handleUrlSubmit(e as unknown as React.FormEvent)}
                  autoFocus
                />
                <button
                  type="button"
                  className="browser-error-btn browser-error-btn-primary"
                  onClick={handleUrlSubmit}
                >
                  Retry
                </button>
                <button
                  type="button"
                  className="browser-error-btn"
                  onClick={() => navigateTo(DEFAULT_HOME)}
                >
                  Go to DuckDuckGo
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Status / Title bar (optional - can be shown in panel header) */}
      {state.title && (
        <div className="browser-status-bar" title={state.title}>
          {state.title}
        </div>
      )}
    </div>
  );
}

// Export types for consumers
export type { EmbeddedBrowserProps, EmbeddedBrowserState };
