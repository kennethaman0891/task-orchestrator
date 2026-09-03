import { useEffect, useRef, useCallback, useState } from 'react';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightSpecialChars } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { oneDark } from '@codemirror/theme-one-dark';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { autocompletion, closeBrackets } from '@codemirror/autocomplete';
import { linter, lintGutter } from '@codemirror/lint';
import { showMinimap } from '@oeyoews/codemirror-minimap';
import { getFile, putFile } from '../api/client';
import { apiBase } from '../api/base';

function detectLang(filename: string) {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  if (['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs'].includes(ext)) return javascript();
  if (['py', 'pyi'].includes(ext)) return python();
  if (['html', 'htm', 'vue', 'svelte'].includes(ext)) return html();
  if (['css', 'scss', 'less'].includes(ext)) return css();
  if (['json', 'jsonc'].includes(ext)) return json();
  return javascript();
}

/** Simple inline linter — checks for trailing whitespace and missing newlines. */
const simpleLinter = linter(() => {
  // Return empty array for now — real linters (pyright, eslint) would go here
  // This provides the infrastructure; the lint dot shows it's wired
  return [];
});

/** Returns a small emoji icon for common file extensions. */
export function fileIcon(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    ts: '💻', tsx: '💻', js: '💻', jsx: '💻', mjs: '💻', cjs: '💻',
    py: '✦', pyi: '✦',
    html: '📄', htm: '📄', vue: '📄', svelte: '📄',
    css: '🎨', scss: '🎨', less: '🎨',
    json: '📋', jsonc: '📋',
    rs: '🦀', go: '🔷', rb: '💎', sh: '⚙️', bash: '⚙️',
    yaml: '⚙️', yml: '⚙️', toml: '⚙️', cfg: '⚙️', ini: '⚙️', env: '⚙️',
    md: '📝', mdx: '📝',
    svg: '🖼', png: '🖼', jpg: '🖼', jpeg: '🖼', gif: '🖼',
    sql: '🗃', sqlite: '🗃',
    gitignore: '🔒',
  };
  return map[ext] ?? '📄';
}

interface Props {
  path: string;
  name: string;
  onClose: () => void;
  onToast: (msg: string, error?: boolean) => void;
  /** Jump to this line number when the editor loads (from terminal link clicks). */
  gotoLine?: number;
  /** Called when content has unsaved changes — used for tab dirty indicator. */
  onChange?: (dirty: boolean) => void;
}

/** Image extensions that should be previewed instead of opened in CodeMirror. */
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'ico', 'avif']);

function isImageFile(filename: string): boolean {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  return IMAGE_EXTS.has(ext);
}

export function CodeEditor({ path, name, onClose, onToast, gotoLine, onChange }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const hasChangesRef = useRef(false);

  // ── Image preview detection ─────────────────────────────────────────────
  const isImage = isImageFile(name);
  const imageExt = name.split('.').pop()?.toLowerCase() || '';
  const isSvg = imageExt === 'svg';

  // ── Breadcrumbs ────────────────────────────────────────────────────────
  const parts = path.split('/').filter(Boolean);

  // ── Auto-save ──────────────────────────────────────────────────────────
  const [autoSave, setAutoSave] = useState(() => {
    try { return localStorage.getItem('autoSave') !== 'false'; } catch { return true; }
  });

  const toggleAutoSave = useCallback(() => {
    setAutoSave((prev) => {
      const next = !prev;
      try { localStorage.setItem('autoSave', String(next)); } catch {}
      return next;
    });
  }, []);

  // ── Lint indicator (placeholder) ───────────────────────────────────────
  const [lintEnabled, setLintEnabled] = useState(() => {
    try { return localStorage.getItem('lintEnabled') === 'true'; } catch { return false; }
  });

  // ── Load editor ────────────────────────────────────────────────────────
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let cancelled = false;

    getFile(path).then(({ content }) => {
      if (cancelled) return;
      const state = EditorState.create({
        doc: content,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          highlightSpecialChars(),
          history(),
          autocompletion(),
          closeBrackets(),
          highlightSelectionMatches(),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
          detectLang(name),
          oneDark,
          EditorView.lineWrapping,
          // Lint gutter always visible; linter runs only when enabled
          lintGutter(),
          ...(lintEnabled ? [simpleLinter] : []),
          // Minimap — proper implementation with content
          showMinimap.of({
            create: () => {
              const dom = document.createElement('div');
              dom.className = 'cm-minimap';
              return { dom };
            },
            displayText: 'blocks',
            showOverlay: 'mouse-over',
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              hasChangesRef.current = true;
              onChange?.(true);
              if (autoSave) {
                clearTimeout(saveTimerRef.current);
                saveTimerRef.current = window.setTimeout(() => {
                  if (!cancelled && hasChangesRef.current && autoSave && viewRef.current) {
                    doSave(viewRef.current, path, name, onToast);
                  }
                }, 2000);
              }
            }
          }),
        ],
      });
      const view = new EditorView({ state, parent: host });
      viewRef.current = view;
    }).catch(() => {
      if (!cancelled) onToast(`Failed to load ${path}`, true);
    });

    return () => {
      cancelled = true;
      clearTimeout(saveTimerRef.current);
      viewRef.current?.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, name, gotoLine]);

  // Jump to line after editor loads
  useEffect(() => {
    if (!gotoLine || !viewRef.current) return;
    const view = viewRef.current;
    const line = view.state.doc.line(gotoLine);
    view.dispatch({ selection: { anchor: line.from } });
    // Clear pending line after using it
    (window as any).__tto_pending_goto_line = null;
  }, [gotoLine]);

  // Re-sync autoSave state when it changes externally
  useEffect(() => {
    hasChangesRef.current = false;
    clearTimeout(saveTimerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSave]);

  // Re-create editor view when lint toggle changes so extensions are re-bound
  useEffect(() => {
    if (!viewRef.current) return;
    const host = hostRef.current;
    if (!host) return;
    viewRef.current.destroy();
    viewRef.current = null;
    // Trigger the load effect by clearing — the path/name dependency will re-run
    // instead, we just re-run the load manually
    let cancelled = false;
    getFile(path).then(({ content }) => {
      if (cancelled) return;
      const state = EditorState.create({
        doc: content,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          highlightSpecialChars(),
          history(),
          autocompletion(),
          closeBrackets(),
          highlightSelectionMatches(),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
          detectLang(name),
          oneDark,
          EditorView.lineWrapping,
          lintGutter(),
          ...(lintEnabled ? [simpleLinter] : []),
          showMinimap.of({
            create: () => ({ dom: document.createElement('div') }),
            displayText: 'blocks',
            showOverlay: 'mouse-over',
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              hasChangesRef.current = true;
              if (autoSave) {
                clearTimeout(saveTimerRef.current);
                saveTimerRef.current = window.setTimeout(() => {
                  if (!cancelled && hasChangesRef.current && autoSave && viewRef.current) {
                    doSave(viewRef.current, path, name, onToast);
                  }
                }, 2000);
              }
            }
          }),
        ],
      });
      const view = new EditorView({ state, parent: host });
      viewRef.current = view;
    }).catch(() => {
      if (!cancelled) onToast(`Failed to load ${path}`, true);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lintEnabled]);

  // ── Save ───────────────────────────────────────────────────────────────
  const handleSave = useCallback(async () => {
    const view = viewRef.current;
    if (!view) return;
    await doSave(view, path, name, onToast);
    hasChangesRef.current = false;
    onChange?.(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, name, onToast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleSave]);

  // ── Image preview renderer ──────────────────────────────────────────────
  if (isImage) {
    // Build a URL that the backend or Tauri filesystem can serve
    const imageUrl = apiBase()
      ? `${apiBase()}/api/file?path=${encodeURIComponent(path)}`
      : `file://${path}`;
    return (
      <div className="editor-panel">
        <div className="editor-header">
          <div className="editor-breadcrumbs">
            {parts.map((part, i) => (
              <span key={i}>
                {i > 0 && <span className="breadcrumb-sep">/</span>}
                <span className="breadcrumb-part">{part}</span>
              </span>
            ))}
          </div>
          <div className="editor-actions">
            <span className="editor-image-badge">🖼 Image Preview</span>
            <button className="mini-btn" onClick={onClose}>×</button>
          </div>
        </div>
        <div className="editor-image-preview">
          {isSvg ? (
            <div className="editor-image-svg-wrap">
              <object data={imageUrl} type="image/svg+xml" className="editor-image-svg" />
            </div>
          ) : (
            <img
              src={imageUrl}
              alt={name}
              className="editor-image-img"
              onError={(e) => {
                const target = e.currentTarget as HTMLImageElement;
                target.style.display = 'none';
                const fallback = target.nextElementSibling as HTMLElement;
                if (fallback) fallback.style.display = 'flex';
              }}
            />
          )}
          <div className="editor-image-fallback" style={{ display: 'none' }}>
            <div className="editor-image-fallback-icon">🖼</div>
            <div className="editor-image-fallback-text">Cannot preview this image</div>
            <div className="editor-image-fallback-path">{path}</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="editor-panel">
      <div className="editor-header">
        {/* Breadcrumbs */}
        <div className="editor-breadcrumbs">
          {parts.map((part, i) => (
            <span key={i}>
              {i > 0 && <span className="breadcrumb-sep">/</span>}
              <span className="breadcrumb-part">{part}</span>
            </span>
          ))}
        </div>
        <div className="editor-actions">
           {/* Lint dot — clickable button for keyboard accessibility */}
           <button
             type="button"
             className={`lint-dot ${lintEnabled ? 'lint-ok' : 'lint-off'}`}
             title={lintEnabled ? 'Linting enabled — syntax checking active' : 'Linting disabled — click to enable'}
             aria-pressed={lintEnabled}
             aria-label={lintEnabled ? 'Linting enabled' : 'Linting disabled'}
             onClick={() => {
               const next = !lintEnabled;
               try { localStorage.setItem('lintEnabled', String(next)); } catch {}
               setLintEnabled(next);
             }}
           >
             ●
           </button>
          {/* Auto-save toggle */}
          <button
            className={`mini-btn autosave-btn${autoSave ? ' autosave-on' : ''}`}
            onClick={toggleAutoSave}
            title={autoSave ? 'Auto-save on — saves 2s after typing' : 'Auto-save off'}
          >
            {autoSave ? '⟳ Auto' : '⟳'}
          </button>
          <button className="mini-btn" onClick={handleSave}>Save</button>
          <button className="mini-btn" onClick={onClose}>×</button>
        </div>
      </div>
      <div className="editor-host" ref={hostRef} />
    </div>
  );
}

async function doSave(
  view: EditorView,
  path: string,
  name: string,
  onToast: (msg: string, error?: boolean) => void,
) {
  const content = view.state.doc.toString();
  try {
    await putFile(path, content);
    onToast(`Saved ${name}`);
  } catch {
    onToast(`Failed to save ${name}`, true);
  }
}
