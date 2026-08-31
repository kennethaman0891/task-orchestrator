import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import { TerminalManager } from './TerminalManager';
import { isTauri } from './channels';

/** Cross-platform monospace font stack. */
const MONO_FONT = '"SF Mono", Menlo, Monaco, "Cascadia Mono", Consolas, "Liberation Mono", monospace';

/** Default terminal font size (px). Configurable via SettingsModal. */
const DEFAULT_TERMINAL_FONT = 11;
const TERMINAL_FONT_KEY = 'terminalFontSize';

/** Read the user's chosen terminal font size (persisted), clamped 8–20. */
function readTerminalFontSize(): number {
  try {
    const v = parseInt(localStorage.getItem(TERMINAL_FONT_KEY) || '', 10);
    if (!Number.isNaN(v)) return Math.max(8, Math.min(20, v));
  } catch { /* ignore */ }
  return DEFAULT_TERMINAL_FONT;
}

interface Props {
  /** Rust session id (pane.tty). */
  sessionId: string;
  /** Stable pane id (React key / DOM identity). */
  paneId: string;
  onToast?: (msg: string, error?: boolean) => void;
  /** Fires when a full-screen TUI (alternate screen) starts/stops. Receives the
   *  pane id so parents can keep a STABLE callback identity (memo-friendly). */
  onTuiChange?: (active: boolean, paneId: string) => void;
  onRestart?: (sessionId: string) => void;
  onKill?: (sessionId: string) => void;
  onNewTerminal?: () => void;
  visible?: boolean;
  focused?: boolean;
  /** Called when terminal output contains a clickable file-path link. */
  onLinkClick?: (filePath: string, lineNumber?: number) => void;
  /** Handle files dragged into terminal */
  onDrop?: (files: string[]) => void;
}

interface MenuPos { x: number; y: number; }

// Regex matches Unix-style absolute paths and relative paths.
// Captures: group 1 = base path, group 2 = optional line number.
const PATH_LINK_RE = /((?:\/(?:home|Users)[^\s;|&]{2,}|(?:\.\/|\.\.\/)[^\s;|&]{2,}))[:\s]*(\d+)?(?=[\s;|&]|$)/g;

/**
 * A persistent native terminal renderer (spec §7, §36).
 */
export function TerminalPane({
  sessionId, paneId, onToast, onTuiChange,
  onRestart, onKill, onNewTerminal,
  visible = true, focused = false,
  onLinkClick,
  onDrop,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [recoveryTick, setRecoveryTick] = useState(0);
  const [menu, setMenu] = useState<MenuPos | null>(null);
  const [searchVisible, setSearchVisible] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const onTuiChangeRef = useRef(onTuiChange);
  onTuiChangeRef.current = onTuiChange;
  const onLinkClickRef = useRef(onLinkClick);
  onLinkClickRef.current = onLinkClick;
  // paneId is allowed to change WITHOUT remounting the xterm (it can differ per
  // view: `p-<ws>-<i>` in the grid vs `workspace-<sid>` in the split view). The
  // xterm instance is keyed by sessionId only; paneId is read fresh whenever a
  // TUI transition fires, so auto-expand still routes to the right grid pane.
  const paneIdRef = useRef(paneId);
  paneIdRef.current = paneId;

  const closeMenu = useCallback(() => setMenu(null), []);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // Accept both OS file drags and sidebar file-path drags
    const dt = e.dataTransfer;
    if (dt) dt.dropEffect = 'copy';
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const dt = e.dataTransfer;
    // 1) OS file drag
    const files = Array.from(dt.files);
    const filePaths = files.map((f: any) => f.path || f.name).filter(Boolean);
    if (filePaths.length > 0 && onDrop) {
      onDrop(filePaths as string[]);
      return;
    }
    // 2) Sidebar drag: file path in text data
    const textPath = dt.getData('text/plain') || dt.getData('application/x-tto-file');
    if (textPath && onDrop) {
      onDrop([textPath]);
    }
  }, [onDrop]);

  // Native DOM drag-and-drop listeners on the host element.
  // xterm.js renders a canvas that can intercept React synthetic events;
  // native listeners on the actual DOM node guarantee we catch every drop.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragOver(true);
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      setDragOver(false);
    };
    const onDropNative = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOver(false);
      const dt = e.dataTransfer;
      if (!dt) return;
      // 1) OS file drag: files are in dataTransfer.files
      const files = Array.from(dt.files);
      const filePaths = files.map((f: any) => f.path || f.name).filter(Boolean);
      if (filePaths.length > 0 && onDropRef.current) {
        onDropRef.current(filePaths as string[]);
        return;
      }
      // 2) Sidebar drag: file path is in text/plain data
      const textPath = dt.getData('text/plain') || dt.getData('application/x-tto-file');
      if (textPath && onDropRef.current) {
        onDropRef.current([textPath]);
      }
    };

    host.addEventListener('dragover', onDragOver, { capture: true });
    host.addEventListener('dragleave', onDragLeave, { capture: true });
    host.addEventListener('drop', onDropNative, { capture: true });

    // Fallback: also listen on the host's parent for events that xterm's
    // canvas might forward to a different target.
    const parent = host.parentElement;
    if (parent && parent !== host) {
      parent.addEventListener('dragover', onDragOver, { capture: true });
      parent.addEventListener('drop', onDropNative, { capture: true });
    }

    return () => {
      host.removeEventListener('dragover', onDragOver, { capture: true });
      host.removeEventListener('dragleave', onDragLeave, { capture: true });
      host.removeEventListener('drop', onDropNative, { capture: true });
      if (parent && parent !== host) {
        parent.removeEventListener('dragover', onDragOver, { capture: true });
        parent.removeEventListener('drop', onDropNative, { capture: true });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keyboard: Cmd+F → show search bar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
        const el = hostRef.current;
        if (el && el.contains(document.activeElement)) {
          e.preventDefault();
          setSearchVisible(true);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Close menu on outside click.
  useEffect(() => {
    if (!menu) return;
    const handler = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest('.tp-menu');
      if (!el) closeMenu();
    };
    window.addEventListener('mousedown', handler);
    return () => window.removeEventListener('mousedown', handler);
  }, [menu, closeMenu]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !isTauri()) return;

    const term = new Terminal({
      cursorBlink: true,
      fontFamily: MONO_FONT,
      // Terminal font size is user-configurable (see SettingsModal) and
      // persisted in localStorage, defaulting to a comfortably SMALL 11px so
      // full-screen CLIs (opencode, vim, htop…) fit many columns/rows in the
      // workspace cards instead of rendering huge/clipped. The code editor
      // uses a separate 'editorFontSize' setting.
      fontSize: readTerminalFontSize(),
      lineHeight: 1.25,
      // Large scrollback so ALL terminal history persists when scrolling —
      // matches native terminal behavior. Users expect to scroll back through
      // entire sessions without content disappearing.
      scrollback: 100000,
      allowProposedApi: true,
      // customGlyphs draws pixel-perfect box-drawing characters (╔═╗║╚╝ etc.)
      // instead of relying on the font. This only works with WebGL/Canvas
      // renderers — the DOM renderer renders everything via font glyphs.
      customGlyphs: true,
      // When a TUI clears the screen (ED2), push erased content to scrollback
      // instead of destroying it. This preserves OpenCode/vim/htop output
      // when the user scrolls up — critical for "native terminal" feel.
      scrollOnEraseInDisplay: true,
      theme: {
        background: '#000000',
        foreground: '#e8e8e8',
        cursor: '#4a9eff',
        selectionBackground: 'rgba(74,158,255,0.3)',
        black: '#000000', red: '#f87171', green: '#4ade80', yellow: '#facc15',
        blue: '#60a5fa', magenta: '#c084fc', cyan: '#22d3ee', white: '#e8e8e8',
        brightBlack: '#555555', brightRed: '#f87171', brightGreen: '#4ade80',
        brightYellow: '#facc15', brightBlue: '#93c5fd', brightMagenta: '#d8b4fe',
        brightCyan: '#67e8f9', brightWhite: '#ffffff',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    const search = new SearchAddon();
    term.loadAddon(search);
    term.open(host);
    (host as unknown as { _tto?: unknown })._tto = { term, search };

    // Enable WebGL renderer for pixel-perfect box-drawing characters.
    // The WebGL renderer draws custom pixel-perfect glyphs for box-drawing
    // characters (╔═╗║╚╝) instead of relying on font glyphs, which often
    // render as fragmented blocks at small sizes.
    // Falls back gracefully: tries WebGL first, then continues with DOM.
    const activateWebgl = () => {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => {
          webgl.dispose();
          host.classList.remove('webgl-active');
        });
        term.loadAddon(webgl);
        host.classList.add('webgl-active');
        console.log('[tto] WebGL renderer active — custom box-drawing glyphs enabled');
      } catch (e) {
        console.warn('[tto] WebGL unavailable, using DOM renderer:', e);
      }
    };
    // Delay WebGL activation slightly to ensure the terminal is fully
    // rendered and the GPU context is available.
    window.setTimeout(activateWebgl, 50);

    let tuiActive = false;
    // Measure the current container and re-size xterm to EXACTLY fit it.
    //
    // We deliberately compute cols/rows ourselves using xterm's measured cell
    // size (via the internal render service) instead of trusting FitAddon:
    // xterm 6.0's FitAddon subtracts a phantom 14px "scrollbar" width whenever
    // scrollback>0, but xterm 6 renders an *overlay* scrollbar that consumes no
    // layout width — so every fit loses 1-2 columns and full-screen CLIs (which
    // draw edge-to-edge) end up ~97% wide / right-clipped → "compressed".
    // During TUI the viewport scrollbar is hidden by CSS anyway, so we use 100%
    // of the width. This makes ALL TUIs (opencode, vim, htop, codex, tmux…)
    // fill the card exactly.
    const getCellSize = (): { w: number; h: number } | null => {
      try {
        const core = (term as any)._core;
        const dims = core?._renderService?.dimensions?.css;
        if (dims && dims.cell.width > 0 && dims.cell.height > 0) {
          return { w: dims.cell.width, h: dims.cell.height };
        }
      } catch { /* noop */ }
      try {
        const core = (term as any)._core;
        const css = core?._charSizeService;
        if (css && css.width > 0 && css.height > 0) {
          // _charSizeService.height is the RAW character height (ascent+descent)
          // WITHOUT the lineHeight multiplier. xterm's RenderService multiplies
          // this by lineHeight to get the actual DOM row height stored in
          // dimensions.css.cell.height. We must do the same here so fitTerm()
          // computes the correct row count instead of over-estimating and
          // clipping the bottom rows (the "compressed lines" bug).
          const lineHeight = term.options.lineHeight || 1;
          return { w: css.width, h: css.height * lineHeight };
        }
      } catch { /* noop */ }
      // Final fallback: measure directly from the rendered DOM. This catches
      // edge cases where xterm's internal services report stale/zero values
      // (e.g. immediately after WebGL addon activation or DPR change).
      try {
        const rowsEl = host.querySelector('.xterm-rows');
        const firstRow = rowsEl?.firstElementChild as HTMLElement;
        const firstCell = firstRow?.firstElementChild as HTMLElement;
        if (firstCell && firstCell.getBoundingClientRect().width > 0) {
          return { w: firstCell.getBoundingClientRect().width, h: firstRow?.getBoundingClientRect().height || 0 };
        }
      } catch { /* noop */ }
      return null;
    };

    const fitTerm = (_force = false): boolean => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      // Skip only genuinely-tiny transient states but remember we skipped, so
      // the watcher retries until a fit actually lands (never silently drop).
      if (w < 20 || h < 20) return false;
      const cell = getCellSize();
      if (!cell) return false; // not rendered yet → watcher retries
      // In TUI the CSS hides the viewport scrollbar, so 100% width is usable.
      const usableW = w; // no phantom scrollbar deduction
      // Round columns AND rows to the NEAREST whole cell instead of flooring:
      // flooring wastes up to a full cell of height (e.g. 232px / 14px = 16.57
      // -> 16 rows = 224px — an 8px black band at the bottom that full-screen
      // CLIs expose as "compressed"). Rounding fills the card; the <=0.5-cell
      // overhang (<=~7px) is clipped by .term-pane's overflow:hidden, same as
      // the border-radius edge clipping for columns. TUI status bars remain
      // fully visible because the overhang clips only the very bottom pixel
      // fringe of the last row, not an entire logical row.
      const cols = Math.max(2, Math.round(usableW / cell.w));
      const rows = Math.max(2, Math.round(h / cell.h));
      if (cols === term.cols && rows === term.rows) return true; // already correct
      try { term.resize(cols, rows); } catch { return false; }
      if (term.rows > 0) {
        try { term.refresh(0, term.rows - 1); } catch { /* noop */ }
      }
      return true;
    };

    // Persistent watcher: keep re-fitting (debounced on size change) for the
    // terminal's whole life. Unlike the old fitTimer it never early-clears at a
    // tiny 21×3 or after 2s — it only stops acting once the buffer matches the
    // container, so a slow-to-render or mid-expand terminal still converges.
    // The size cache is only stamped when a fit actually LANDED, so a transient
    // failure (null cell measurement) always retries on the next tick.
    let lastFitW = -1;
    let lastFitH = -1;
    const fitWatcher = window.setInterval(() => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w !== lastFitW || h !== lastFitH) {
        const landed = fitTerm();
        if (landed) {
          lastFitW = w;
          lastFitH = h;
        }
      }
    }, 250);

    TerminalManager.register({
      sessionId,
      term,
      host,
      onExit: () => onToast?.('Process exited — restart from the pane menu'),
      onStall: () => {
        onToast?.('Renderer stalled — recovering session', true);
        setRecoveryTick((t) => t + 1);
      },
      onTuiChange: (active) => onTuiChangeRef.current?.(active, paneIdRef.current),
    });

    // Input → PTY (bypasses React).
    const dataDispose = term.onData((d) => TerminalManager.write(sessionId, d));

    // ── Terminal link detection ──────────────────────────────────────────
    const scanForLinks = (text: string) => {
      if (!onLinkClickRef.current || !text) return;
      const re = new RegExp(PATH_LINK_RE.source, 'g');
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        const rawPath = m[1];
        const lineStr = m[2];
        const cleanPath = rawPath.replace(/:\d+$/, '');
        const lineNum = lineStr ? parseInt(lineStr, 10) : undefined;
        if (cleanPath.length >= 3) {
          onLinkClickRef.current(cleanPath, lineNum);
        }
      }
    };
    // Wrap term.write to intercept text before it hits xterm.
    const origWrite = term.write.bind(term);
    term.write = ((text: string, callback?: () => void) => {
      scanForLinks(text);
      origWrite(text, callback);
    }) as typeof term.write;

    // Resize → debounced → PTY.
    let resizeTimeout: number | undefined;
    const pushSize = () => {
      if (term.cols > 2 && term.rows > 2) {
        TerminalManager.resize(sessionId, term.cols, term.rows);
      }
    };
    const resizeDispose = term.onResize(() => {
      clearTimeout(resizeTimeout);
      resizeTimeout = window.setTimeout(pushSize, 120);
    });

    // Title (OSC 0/2) → Rust metadata.
    const titleDispose = term.onTitleChange((title) => {
      if (title) TerminalManager.setTitle(sessionId, title);
    });

    // Expose fitTerm/pushSize to the visibility-change effect via refs
    fitRef.current = fitTerm;
    pushSizeRef.current = pushSize;

    let fitFrame = 0;
    const scheduleFit = () => {
      if (fitFrame) return;
      fitFrame = window.requestAnimationFrame(() => {
        fitFrame = 0;
        try { fitTerm(); } catch { /* noop */ }
        pushSize();
        // Clear the watcher's cache so the next interval re-measures too.
        lastFitW = -1;
        lastFitH = -1;
      });
    };
    const refit = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      // Only cache when the size is genuinely usable (>=20px); a transient
      // collapse (grid reflow, expand transition) must NOT poison the "done"
      // cache or the fit is skipped forever.
      if (w !== lastSizeRef.current.w || h !== lastSizeRef.current.h) {
        lastSizeRef.current = { w, h };
        if (w >= 20 && h >= 20) scheduleFit();
      }
    };
    const ro = new ResizeObserver(refit);
    ro.observe(host);
    window.addEventListener('resize', refit);

    // Explicit initial-fit delay: the ResizeObserver may fire BEFORE the CSS
    // grid has finalized pane sizes (especially on first paint or after a
    // view switch). Wait 150ms then force a fit so the terminal always
    // converges to the actual card dimensions, preventing the "compressed /
    // wrapped banner" bug where the PTY stays at the default size while the
    // visual card is already laid out.
    const initialFitTimer = window.setTimeout(() => {
      try {
        const w = host.clientWidth;
        const h = host.clientHeight;
        if (w >= 20 && h >= 20) {
          lastSizeRef.current = { w: -1, h: -1 };
          lastFitW = -1;
          lastFitH = -1;
          scheduleFit();
        }
      } catch { /* noop */ }
    }, 150);

    let dprQuery: MediaQueryList | undefined;
    const watchDpr = () => {
      dprQuery?.removeEventListener('change', onDprChange);
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dprQuery.addEventListener('change', onDprChange);
    };
    const onDprChange = () => {
      try { term.clearTextureAtlas(); } catch { /* noop */ }
      watchDpr();
      scheduleFit();
    };
    watchDpr();

    TerminalManager.setVisible(sessionId, visible);
    TerminalManager.setFocus(sessionId, focused);

    const TUI_CLASS = 'tui-active';
    const pollTui = window.setInterval(() => {
      try {
        const active = term.buffer.active.type === 'alternate';
        if (active !== tuiActive) {
          tuiActive = active;
          host.classList.toggle(TUI_CLASS, active);
          // Refit whenever a TUI starts OR exits. On start (e.g. opencode
          // launching) the pane may be mid auto-expand, so schedule retries
          // until the buffer matches the (new) container — this is what makes
          // the CLI actually fill the card instead of staying compressed.
          window.setTimeout(() => {
            try { fitTerm(); } catch { /* noop */ }
            pushSize();
            lastFitW = -1;
            lastFitH = -1;
            lastSizeRef.current = { w: -1, h: -1 };
            // Keep converging while the buffer is stale (retry a few times).
            let k = 0;
            const settle = window.setInterval(() => {
              k += 1;
              if (k > 12) { window.clearInterval(settle); return; }
              try { fitTerm(); } catch { /* noop */ }
              pushSize();
            }, 100);
            window.setTimeout(() => window.clearInterval(settle), 1500);
          }, active ? 30 : 50);
        }
      } catch { /* disposed */ }
    }, 300);

    return () => {
      window.clearInterval(fitWatcher);
      window.clearInterval(pollTui);
      clearTimeout(initialFitTimer);
      host.classList.remove(TUI_CLASS);
      host.classList.remove('webgl-active');
      fitRef.current = null;
      pushSizeRef.current = null;
      clearTimeout(resizeTimeout);
      if (fitFrame) window.cancelAnimationFrame(fitFrame);
      ro.disconnect();
      window.removeEventListener('resize', refit);
      dprQuery?.removeEventListener('change', onDprChange);
      dataDispose.dispose();
      resizeDispose.dispose();
      titleDispose.dispose();
      TerminalManager.detach(sessionId).catch(() => {});
      TerminalManager.unregister(sessionId);
      try { term.dispose(); } catch { /* noop */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, recoveryTick]);

  // Push visibility/focus changes to Rust whenever they change.
  useEffect(() => {
    if (!isTauri()) return;
    TerminalManager.setVisible(sessionId, visible);
    TerminalManager.setFocus(sessionId, focused);
  }, [sessionId, visible, focused]);

  // Force a refit when the terminal becomes visible after being hidden.
  // Hidden terminals (parked at left:-99999px) have stale dimensions;
  // showing them without a refit causes the viewport to be wrong.
  // We store a ref to the latest fitTerm/pushSize so this effect can call
  // them without being in the main effect's closure.
  const fitRef = useRef<((force?: boolean) => void) | null>(null);
  const pushSizeRef = useRef<(() => void) | null>(null);
  // Tracks the last known host dimensions so the visible-effect refit can
  // force a re-measure even when the ResizeObserver hasn't fired yet.
  const lastSizeRef = useRef({ w: -1, h: -1 });

  useEffect(() => {
    if (!visible || !isTauri()) return;
    const host = hostRef.current;
    if (!host) return;
    // Use requestAnimationFrame (instead of a fixed setTimeout) so the
    // refit runs AFTER the browser has completed layout for the new grid
    // cell sizes. A fixed 80 ms timeout can fire before the CSS grid has
    // finalized column/row tracks — especially in auto / compact modes
    // where the pane width changes substantially (e.g. 331 px → 502 px).
    // Using rAF guarantees we read the LATEST layout dimensions, and we
    // clear the cache so the persistent fitWatcher also retries.
    let rafId = 0;
    const runFit = () => {
      rafId = 0;
      // Re-measure char size with xterm's internal service
      const handle = (host as unknown as { _tto?: { term?: Terminal } })._tto?.term;
      if (handle) {
        try {
          const core = (handle as any)._core;
          core?._charSizeService?.measure();
        } catch { /* noop */ }
      }
      // Clear the cache so the watcher retries even if dimensions haven't
      // changed from our perspective (they may have changed while we waited).
      lastSizeRef.current = { w: -1, h: -1 };
      // Trigger a forced refit via the stored ref
      fitRef.current?.(true);
      pushSizeRef.current?.();
    };
    rafId = window.requestAnimationFrame(runFit);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [visible, sessionId]);

  // TUI wheel gesture handling
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let wheelRemainder = 0;
    const onWheel = (e: WheelEvent) => {
      const term = (host as unknown as { _tto?: { term?: Terminal } })._tto?.term;
      const isTui = term?.buffer.active.type === 'alternate';
      if (!isTui) return;

      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? e.deltaY * 16
        : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? e.deltaY * host.clientHeight
          : e.deltaY;
      wheelRemainder += delta;
      const PAGE_DELTA = 40;
      while (Math.abs(wheelRemainder) >= PAGE_DELTA) {
        TerminalManager.write(sessionId, wheelRemainder < 0 ? '\x15' : '\x04');
        wheelRemainder += wheelRemainder < 0 ? PAGE_DELTA : -PAGE_DELTA;
      }
    };
    host.addEventListener('wheel', onWheel, { passive: false, capture: true });
    return () => host.removeEventListener('wheel', onWheel, { capture: true });
  }, [sessionId]);

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY });
  }, []);

  const term = (hostRef.current as unknown as { _tto?: { term?: Terminal } })?._tto?.term;
  const selectedText = term?.getSelection() || '';

  const runSearch = useCallback((query: string, prev = false) => {
    if (!query) return;
    const el = hostRef.current;
    const search = (el as unknown as { _tto?: { search?: SearchAddon } })?._tto?.search;
    if (search) {
      if (prev) search.findPrevious(query);
      else search.findNext(query);
    }
  }, []);

  return (
    <>
      <div className={`term-pane ${dragOver ? 'drag-over' : ''}`} ref={hostRef} onContextMenu={handleContextMenu} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
        {searchVisible && (
          <div className="tp-search-bar">
            <input
              autoFocus
              className="tp-search-input"
              placeholder="Find..."
              value={searchQuery}
              onChange={(e) => {
                const q = e.target.value;
                setSearchQuery(q);
                runSearch(q);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') runSearch(searchQuery, e.shiftKey);
                if (e.key === 'Escape') { setSearchVisible(false); setSearchQuery(''); }
              }}
            />
            <button className="tp-search-btn" onClick={() => runSearch(searchQuery, true)} title="Previous">↑</button>
            <button className="tp-search-btn" onClick={() => runSearch(searchQuery)} title="Next">↓</button>
            <button className="tp-search-btn" onClick={() => { setSearchVisible(false); setSearchQuery(''); }} title="Close (Esc)">✕</button>
          </div>
        )}
      </div>
      {menu && createPortal(
        <div className="tp-menu" style={{ left: menu.x, top: menu.y }}>
          <button className="tp-menu-item" onClick={() => { term?.focus(); navigator.clipboard.writeText(selectedText); closeMenu(); }} disabled={!selectedText}>Copy</button>
          <button className="tp-menu-item" onClick={() => { navigator.clipboard.readText().then((t) => TerminalManager.write(sessionId, t)).catch(() => {}); closeMenu(); }}>Paste</button>
          <button className="tp-menu-item" onClick={() => { term?.focus(); term?.clear(); closeMenu(); }}>Clear</button>
          <div className="tp-menu-sep" />
          <button className="tp-menu-item" onClick={() => { setSearchVisible(true); closeMenu(); }}>Search</button>
          <div className="tp-menu-sep" />
          <button className="tp-menu-item" onClick={() => { onRestart?.(sessionId); closeMenu(); }}>Restart</button>
          <button className="tp-menu-item danger" onClick={() => { onKill?.(sessionId); closeMenu(); }}>Kill</button>
          <div className="tp-menu-sep" />
          <button className="tp-menu-item" onClick={() => { onNewTerminal?.(); closeMenu(); }}>New Terminal</button>
        </div>,
        document.body,
      )}
    </>
  );
}
