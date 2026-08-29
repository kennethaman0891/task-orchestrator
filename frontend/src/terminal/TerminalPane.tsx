import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import '@xterm/xterm/css/xterm.css';
import { TerminalManager } from './TerminalManager';
import { isTauri } from './channels';

// ── Terminal sizing targets ──────────────────────────────────────────────
const TARGET_COLS = 80;
const TARGET_ROWS = 24;
const MAX_FONT = 14;
const MIN_FONT = 8;

/** Measure the pixel dimensions of a single character cell at `fontSize`. */
const MONO_FONT = '"SF Mono", Menlo, Monaco, "Cascadia Mono", Consolas, "Liberation Mono", monospace';

const measureCell = (fontSize: number): { w: number; h: number } => {
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return { w: 8, h: 16 };
    ctx.font = `${fontSize}px ${MONO_FONT}`;
    const m = ctx.measureText('M');
    return { w: Math.ceil(m.width), h: Math.ceil(fontSize * 1.2) };
  } catch { return { w: 8, h: 16 }; }
};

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
      fontSize: 13,
      lineHeight: 1.2,
      scrollback: 50000,
      allowProposedApi: true,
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

    let tuiActive = false;
    const fitTerm = (force = false) => {
      if (tuiActive && !force) return;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w < 20 || h < 20) return;

      // Use xterm's internal CharSizeService for accurate cell dimensions
      // rather than canvas approximation, which can mismatch xterm's rendering.
      const getCharSize = (): { w: number; h: number } => {
        try {
          const core = (term as any)._core;
          const css = core?._charSizeService;
          if (css && css.width > 0 && css.height > 0) {
            return { w: css.width, h: css.height };
          }
        } catch { /* noop */ }
        return measureCell(term.options.fontSize as number);
      };

      let bestSize = term.options.fontSize as number;
      let bestCells = 0;
      for (let size = MAX_FONT; size >= MIN_FONT; size -= 1) {
        // Temporarily set font size to measure at that size
        const prevSize = term.options.fontSize;
        if (prevSize !== size) {
          term.options.fontSize = size;
          try {
            const core = (term as any)._core;
            core?._charSizeService?.measure();
          } catch { /* noop */ }
        }
        const m = getCharSize();
        if (prevSize !== size) {
          term.options.fontSize = prevSize;
        }
        const cols = Math.floor(w / m.w);
        const rows = Math.floor(h / m.h);
        if (cols >= TARGET_COLS && rows >= TARGET_ROWS) {
          bestSize = size;
          break;
        }
        const cells = cols * rows;
        if (cells > bestCells) {
          bestCells = cells;
          bestSize = size;
        }
      }
      const fontChanged = term.options.fontSize !== bestSize;
      if (fontChanged) {
        term.options.fontSize = bestSize;
      }
      // Re-measure with the final font size
      try {
        const core = (term as any)._core;
        core?._charSizeService?.measure();
      } catch { /* noop */ }
      const prevCols = term.cols;
      const prevRows = term.rows;
      try { fit.fit(); } catch { /* noop */ }
      if (term.rows > 0) {
        try { term.refresh(0, term.rows - 1); } catch { /* noop */ }
      }
      if (!fontChanged && term.cols === prevCols && term.rows === prevRows) return;
    };

    let fitAttempts = 0;
    const fitTimer = window.setInterval(() => {
      try { fitTerm(); } catch { /* noop */ }
      fitAttempts += 1;
      if (term.rows > 2 && term.cols > 20) {
        window.clearInterval(fitTimer);
        try { term.focus(); } catch { /* noop */ }
        return;
      }
      if (fitAttempts >= 20) window.clearInterval(fitTimer);
    }, 100);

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

    window.setTimeout(() => {
      if (term.cols > 2 && term.rows > 2) {
        TerminalManager.resize(sessionId, term.cols, term.rows);
      }
    }, 200);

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
    let lastW = host.clientWidth;
    let lastH = host.clientHeight;
    const scheduleFit = () => {
      if (fitFrame) return;
      fitFrame = window.requestAnimationFrame(() => {
        fitFrame = 0;
        try { fitTerm(); } catch { /* noop */ }
        pushSize();
      });
    };
    const refit = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w === lastW && h === lastH) return;
      lastW = w;
      lastH = h;
      scheduleFit();
    };
    const ro = new ResizeObserver(refit);
    ro.observe(host);
    window.addEventListener('resize', refit);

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
          if (!active) {
            try { term.refresh(0, term.rows - 1); } catch { /* noop */ }
            // Force a resize after TUI exit — the viewport dimensions may be
            // wrong because fitTerm() was blocked during TUI mode. Use force=true
            // to bypass the tuiActive guard. A small delay lets xterm finish
            // switching back to the normal buffer before we measure.
            window.setTimeout(() => {
              try { fitTerm(true); } catch { /* noop */ }
              pushSize();
            }, 50);
          }
        }
      } catch { /* disposed */ }
    }, 300);

    return () => {
      window.clearInterval(fitTimer);
      window.clearInterval(pollTui);
      host.classList.remove(TUI_CLASS);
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

  useEffect(() => {
    if (!visible || !isTauri()) return;
    const host = hostRef.current;
    if (!host) return;
    const timer = window.setTimeout(() => {
      // Re-measure char size with xterm's internal service
      const handle = (host as unknown as { _tto?: { term?: Terminal } })._tto?.term;
      if (handle) {
        try {
          const core = (handle as any)._core;
          core?._charSizeService?.measure();
        } catch { /* noop */ }
      }
      // Trigger a forced refit via the stored ref
      fitRef.current?.(true);
      pushSizeRef.current?.();
    }, 80);
    return () => window.clearTimeout(timer);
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
