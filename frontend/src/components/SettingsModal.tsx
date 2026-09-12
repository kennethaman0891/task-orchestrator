import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { apiBase } from '../api/base';
import { loadPerms, savePerms, type PermKey, type PermState } from '../lib/permissions';
import { isTauri, tauri } from '../terminal/channels';

// ── Types ────────────────────────────────────────────────────────────────────

interface SettingsState {
  editorFontSize: number;
  editorFontFamily: string;
  editorTabSize: number;
  editorWordWrap: boolean;
  minimapEnabled: boolean;
  autoSave: boolean;
  cursorBlink: boolean;
  smoothScrolling: boolean;
  theme: string;
  accentColor: string;
  uiDensity: 'comfortable' | 'compact';
  terminalFontSize: number;
  terminalFontFamily: string;
  terminalCursor: 'block' | 'line' | 'underline';
  terminalScrollback: number;
  terminalBgColor: string;
  terminalOpacity: number;
  language: string;
  githubUsername: string;
  apikey: string;
  displayName: string;
  opencodeUrl: string;
  sttUrl: string;
  sttModel: string;
  telemetryEnabled: boolean;
  shortcuts: Record<string, string>;
  buildInfo: string;
}

const DEFAULT_SHORTCUTS: Record<string, string> = {
  'Open Settings': 'Ctrl+,',
  'Command Palette': 'Ctrl+Shift+P',
  'Toggle Terminal': 'Ctrl+`',
  'Split Terminal': 'Ctrl+\\',
  'New Terminal': 'Ctrl+Shift+C',
  'Close Terminal': 'Ctrl+W',
  'Find in Files': 'Ctrl+Shift+F',
  'Go to File': 'Ctrl+P',
  'Save File': 'Ctrl+S',
  'Toggle Word Wrap': 'Alt+Z',
  'Minimap Toggle': 'Ctrl+M',
  'Zoom In / Out': 'Ctrl++ / Ctrl+-',
};

const THEMES = [
  { id: 'void', name: 'Void', desc: 'Pure dark' },
  { id: 'neon', name: 'Neon Tokyo', desc: 'Cyberpunk neon' },
  { id: 'synthwave', name: 'Synthwave', desc: 'Retro purple/pink' },
  { id: 'dracula', name: 'Dracula', desc: 'Classic Dracula' },
  { id: 'carbon', name: 'Carbon', desc: 'IBM Carbon dark' },
  { id: 'obsidian', name: 'Obsidian', desc: 'Deep blue-black' },
  { id: 'paper', name: 'Paper', desc: 'Light theme' },
];

const ACCENTS = [
  { id: '#4f8cff', name: 'Blue' },
  { id: '#f27863', name: 'Coral' },
  { id: '#4ade80', name: 'Green' },
  { id: '#a78bfa', name: 'Violet' },
  { id: '#fbbf24', name: 'Amber' },
  { id: '#22d3ee', name: 'Cyan' },
];

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी (Hindi)' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'zh', label: '中文（简体）' },
  { code: 'ar', label: 'العربية' },
  { code: 'pt', label: 'Português' },
];

const FONT_FAMILIES = [
  'SF Mono',
  'Menlo',
  'Monaco',
  'Cascadia Mono',
  'Consolas',
  'Liberation Mono',
  'JetBrains Mono',
  'Fira Code',
  'Hack',
  'Source Code Pro',
];

type CategoryId =
  | 'editor'
  | 'terminal'
  | 'appearance'
  | 'language'
  | 'account'
  | 'permissions'
  | 'integrations'
  | 'shortcuts'
  | 'about';

interface Category {
  id: CategoryId;
  label: string;
  icon: string;
  searchTags: string[];
}

const CATEGORIES: Category[] = [
  {
    id: 'editor',
    label: 'Editor',
    icon: 'kbd',
    searchTags: ['font', 'size', 'tab', 'wrap', 'minimap', 'indent', 'cursor', 'save'],
  },
  {
    id: 'terminal',
    label: 'Terminal',
    icon: 'term',
    searchTags: ['term', 'tty', 'console', 'shell', 'command', 'font', 'cursor', 'scroll'],
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: 'moon',
    searchTags: ['theme', 'color', 'accent', 'density', 'dark', 'light', 'ui'],
  },
  {
    id: 'language',
    label: 'Language',
    icon: 'globe',
    searchTags: ['lang', 'locale', 'translation', 'hindi', 'english'],
  },
  {
    id: 'account',
    label: 'Account',
    icon: 'user',
    searchTags: ['user', 'profile', 'github', 'login', 'apikey', 'auth', 'name'],
  },
  {
    id: 'permissions',
    label: 'Permissions',
    icon: 'shield',
    searchTags: [
      'permission',
      'mic',
      'microphone',
      'voice',
      'folder',
      'files',
      'access',
      'privacy',
      'security',
      'clipboard',
      'network',
      'exec',
    ],
  },
  {
    id: 'integrations',
    label: 'Integrations',
    icon: 'plug',
    searchTags: ['opencode', 'server', 'agent', 'api', 'connect', 'health'],
  },
  {
    id: 'shortcuts',
    label: 'Keyboard',
    icon: 'keys',
    searchTags: ['shortcut', 'keybind', 'hotkey', 'command', 'key'],
  },
  {
    id: 'about',
    label: 'About',
    icon: 'info',
    searchTags: ['version', 'info', 'build', 'docs', 'help', 'privacy'],
  },
];

// ── Inline SVG icons (stroke-based, matches the app icon system) ─────────────

const ICON_PATHS: Record<string, string[]> = {
  kbd: ['M3 8h18v8H3z M6 10.5h.01 M9 10.5h.01 M12 10.5h.01 M7 14h10'],
  term: ['M4 8l4 4-4 4', 'M11 16h9'],
  moon: ['M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'],
  globe: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12h18', 'M12 3c2.5 2.5 3.8 5.7 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.7-3.8-9S9.5 5.5 12 3z'],
  user: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  shield: ['M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z', 'M9 12l2 2 4-4'],
  plug: ['M9 3v5', 'M15 3v5', 'M5 8h14v3a7 7 0 0 1-7 7 7 7 0 0 1-7-7z', 'M12 18v3'],
  keys: ['M7 9h4', 'M9 7v4', 'M4 7h3', 'M6 5v4', 'M17 7v.01 M21 7v.01', 'M14 7h2'],
  info: ['M12 11v5', 'M12 7.5h.01', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z'],
  gear: ['M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.03z'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.35-4.35'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  refresh: ['M21 12a9 9 0 1 1-2.64-6.36', 'M21 3v6h-6'],
  check: ['M4 12.5l5 5L20 6.5'],
};

function Icon({ name, size = 16 }: { name: string; size?: number }) {
  const paths = ICON_PATHS[name] ?? [];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="settings-ico"
    >
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function loadSetting<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveSetting(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function getBuildInfo(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const meta = import.meta as any;
    const pkgVersion = meta?.env?.VITE_APP_VERSION || '2.3.0';
    return `${pkgVersion}-${meta?.env?.MODE ?? 'dev'}`;
  } catch {
    return '2.3.0-dev';
  }
}

function loadAllSettings(): SettingsState {
  return {
    editorFontSize: loadSetting('editorFontSize', 14),
    editorFontFamily: loadSetting('editorFontFamily', 'SF Mono'),
    editorTabSize: loadSetting('editorTabSize', 2),
    editorWordWrap: loadSetting('editorWordWrap', true) as boolean,
    minimapEnabled: loadSetting('minimapEnabled', true) as boolean,
    autoSave: loadSetting('autoSave', true) as boolean,
    cursorBlink: loadSetting('cursorBlink', true) as boolean,
    smoothScrolling: loadSetting('smoothScrolling', true) as boolean,
    theme: loadSetting('tto-theme', 'void'),
    accentColor: loadSetting('accentColor', '#4f8cff'),
    uiDensity: loadSetting('uiDensity', 'comfortable') as SettingsState['uiDensity'],
    terminalFontSize: loadSetting('terminalFontSize', 11),
    terminalFontFamily: loadSetting('terminalFontFamily', 'SF Mono'),
    terminalCursor: loadSetting('terminalCursor', 'block') as SettingsState['terminalCursor'],
    terminalScrollback: loadSetting('terminalScrollback', 1000000),
    terminalBgColor: loadSetting('terminalBgColor', '#000000'),
    terminalOpacity: loadSetting('terminalOpacity', 1),
    language: loadSetting('tto-language', 'en'),
    githubUsername: loadSetting('github-username', ''),
    apikey: loadSetting('api-key', ''),
    displayName: loadSetting('display-name', ''),
    opencodeUrl: loadSetting('opencode-url', 'http://127.0.0.1:4096'),
    sttUrl: loadSetting('stt-url', ''),
    sttModel: loadSetting('stt-model', ''),
    telemetryEnabled: loadSetting('telemetry-enabled', false) as boolean,
    shortcuts: loadSetting('keybindings', DEFAULT_SHORTCUTS),
    buildInfo: getBuildInfo(),
  };
}

// ── Component ────────────────────────────────────────────────────────────────

export function SettingsModal({
  onClose,
  activeWorkspace = '',
}: {
  onClose: () => void;
  /** Active workspace project path (from the IDE/App) — the real folder-
   *  access probe target instead of a stale first-server entry. */
  activeWorkspace?: string;
}) {
  const [settings, setSettings] = useState<SettingsState>(loadAllSettings);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<CategoryId>('editor');
  const [saveToast, setSaveToast] = useState<{ show: boolean; msg: string }>({
    show: false,
    msg: '',
  });
  const [opencodeStatus, setOpencodeStatus] = useState<'idle' | 'checking' | 'ok' | 'error'>(
    'idle',
  );
  // ── Permissions (Privacy) — live statuses, probed on mount ─────────────
  // Each entry is re-probed after a grant action so the badge updates in place
  // and TTO never needs to re-prompt: grant once, stay granted.
  type MicState = 'granted' | 'denied' | 'prompt' | 'checking';
  const [micState, setMicState] = useState<MicState>('checking');
  const [clipState, setClipState] = useState<'granted' | 'denied' | 'checking'>('checking');
  // Folder access against the ACTIVE workspace root — real probe, so a macOS
  // TCC block (Permission denied) shows as Denied instead of a fake Granted.
  const [folderState, setFolderState] = useState<'checking' | 'granted' | 'denied' | 'none'>(
    'checking',
  );
  const [folderPath, setFolderPath] = useState<string>(activeWorkspace);
  const [opencodeFound, setOpencodeFound] = useState<'checking' | 'ok' | 'missing'>(
    'checking',
  );
  const [backendUp, setBackendUp] = useState<'checking' | 'ok' | 'down'>('checking');
  // Gateway (remote access) — live toggle + connection state (desktop IPC).
  const [gwEnabled, setGwEnabled] = useState<boolean | null>(null);
  const [gwStatus, setGwStatus] = useState<string>('');
  const [perms, setPerms] = useState<PermState>(loadPerms);
  const searchRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  // Probe every permission's live status once on mount. Re-run probePerms()
  // after any grant action so badges update in place — grant once, no re-prompt.
  const probePerms = useCallback(async () => {
    // Microphone: only READ the permission status — never auto-trigger
    // getUserMedia here (that pops the macOS mic prompt on every visit).
    // The "Enable mic" button does the actual request on explicit click.
    type MicName = 'granted' | 'denied' | 'prompt';
    const readMic = async (): Promise<MicName> => {
      try {
        const nm = navigator.permissions as
          | { query?: (d: { name: string }) => Promise<{ state: MicName }> }
          | undefined;
        if (nm?.query) {
          const st = await nm.query({ name: 'microphone' });
          return st.state;
        }
      } catch {
        /* WKWebView may not support the permissions API for mic */
      }
      return 'prompt';
    };
    setMicState(await readMic());

    // Clipboard: in the desktop app probe through the same Tauri
    // clipboard-manager plugin the app actually grants (the web
    // navigator.clipboard is a different, webview-local clipboard). In the
    // browser (tto-web via sidecar) fall back to the web API. The web API can
    // HANG indefinitely without clipboard permission, so race it against a
    // 2.5s timeout to keep the later probes (backend, opencode) from stalling.
    try {
      let ok = false;
      if (isTauri()) {
        const txt: string = await invoke('plugin:clipboard-manager|read_text');
        ok = typeof txt === 'string';
      } else {
        const settled = await Promise.race([
          navigator.clipboard
            .readText()
            .then(() => true)
            .catch(() => false),
          new Promise<boolean>((resolve) =>
            window.setTimeout(() => resolve(false), 2500),
          ),
        ]);
        ok = settled;
      }
      setClipState(ok ? 'granted' : 'denied');
    } catch {
      setClipState('denied');
    }

    // Backend sidecar (folder/terminal access runs through it).
    try {
      const r = await fetch(`${apiBase()}/api/health`, { signal: AbortSignal.timeout(4000) });
      setBackendUp(r.ok ? 'ok' : 'down');
    } catch {
      setBackendUp('down');
    }

    // OpenCode agent availability (NOT a permission — availability only).
    try {
      const r = await fetch(`${apiBase()}/api/opencode/health`, {
        signal: AbortSignal.timeout(4000),
      });
      setOpencodeFound(r.ok ? 'ok' : 'missing');
    } catch {
      setOpencodeFound('missing');
    }
  }, []);

  // Folder access — probe the ACTIVE workspace root through the backend, so a
  // macOS TCC block surfaces as Denied (not the old fake "Granted").
  const probeFolder = useCallback(async () => {
    if (!activeWorkspace) {
      setFolderPath('');
      setFolderState('none');
      return;
    }
    setFolderPath(activeWorkspace);
    setFolderState('checking');
    try {
      const res = await fetch(
        `${apiBase()}/api/files?path=${encodeURIComponent(activeWorkspace)}`,
        { signal: AbortSignal.timeout(4000) },
      );
      if (res.ok) {
        setFolderState('granted');
        return;
      }
      // Backend returns 403 + "Permission denied" on a TCC block.
      const body = await res.text().catch(() => '');
      setFolderState(body.toLowerCase().includes('permission denied') ? 'denied' : 'denied');
    } catch {
      setFolderState('denied');
    }
  }, [activeWorkspace]);

  // Gateway (remote access) — live toggle state from the desktop worker.
  const probeGateway = useCallback(async () => {
    if (isTauri()) {
      try {
        const g = await tauri.gatewayEnabled();
        setGwEnabled(g.enabled);
        setGwStatus(g.status);
        return;
      } catch {
        /* IPC not available — fall through to stored preference */
      }
    }
    try {
      setGwEnabled(localStorage.getItem('tto-gateway-enabled') !== 'false');
    } catch {
      setGwEnabled(true);
    }
    setGwStatus('');
  }, []);

  useEffect(() => {
    probePerms().catch(() => {});
    probeFolder().catch(() => {});
    probeGateway().catch(() => {});
  }, [probePerms, probeFolder, probeGateway]);

  // Re-probe live OS/capability status every time the Permissions tab is
  // opened, so toggles always reflect current reality (user may have granted
  // or revoked in macOS System Settings since the modal was mounted).
  useEffect(() => {
    if (activeCategory === 'permissions') {
      probePerms().catch(() => {});
      probeFolder().catch(() => {});
      probeGateway().catch(() => {});
    }
  }, [activeCategory, probePerms, probeFolder, probeGateway]);

  useEffect(() => {
    const t = window.setTimeout(() => searchRef.current?.focus(), 50);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const filteredCategories = useMemo(() => {
    if (!search.trim()) return CATEGORIES.map((c) => c.id);
    const q = search.toLowerCase();
    return CATEGORIES.filter(
      (cat) => cat.searchTags.some((t) => t.includes(q)) || cat.label.toLowerCase().includes(q),
    ).map((c) => c.id);
  }, [search]);

  const handleSave = useCallback(() => {
    try {
      saveSetting('editorFontSize', settings.editorFontSize);
      saveSetting('editorFontFamily', settings.editorFontFamily);
      saveSetting('editorTabSize', settings.editorTabSize);
      saveSetting('editorWordWrap', settings.editorWordWrap);
      saveSetting('minimapEnabled', settings.minimapEnabled);
      saveSetting('autoSave', settings.autoSave);
      saveSetting('cursorBlink', settings.cursorBlink);
      saveSetting('smoothScrolling', settings.smoothScrolling);
      saveSetting('tto-theme', settings.theme);
      saveSetting('accentColor', settings.accentColor);
      saveSetting('uiDensity', settings.uiDensity);
      saveSetting('terminalFontSize', settings.terminalFontSize);
      saveSetting('terminalFontFamily', settings.terminalFontFamily);
      saveSetting('terminalCursor', settings.terminalCursor);
      saveSetting('terminalScrollback', settings.terminalScrollback);
      saveSetting('terminalBgColor', settings.terminalBgColor);
      saveSetting('terminalOpacity', settings.terminalOpacity);
      saveSetting('tto-language', settings.language);
      saveSetting('github-username', settings.githubUsername);
      saveSetting('api-key', settings.apikey);
      saveSetting('display-name', settings.displayName);
      saveSetting('opencode-url', settings.opencodeUrl);
      saveSetting('stt-url', settings.sttUrl);
      saveSetting('stt-model', settings.sttModel);
      saveSetting('telemetry-enabled', settings.telemetryEnabled);
      saveSetting('keybindings', settings.shortcuts);
      savePerms(perms);
      // Live-apply: open views (e.g. CodeEditor) re-read their prefs when
      // this fires, so settings take effect without a restart.
      window.dispatchEvent(new CustomEvent('tto:settings-changed'));
    } catch {}

    setSaveToast({ show: true, msg: 'Settings saved' });
    setTimeout(() => setSaveToast({ show: false, msg: '' }), 2200);
    onClose();
  }, [settings, perms, onClose]);

  const update = <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const themeSwatchStyle = (id: string): React.CSSProperties => {
    const map: Record<string, string> = {
      void: 'linear-gradient(135deg,#090a09 0%,#1a1c1a 100%)',
      neon: 'linear-gradient(135deg,#0d0f1a 0%,#ff2a6d 100%)',
      synthwave: 'linear-gradient(135deg,#260033 0%,#ff71ce 50%,#01cdfe 100%)',
      dracula: 'linear-gradient(135deg,#282a36 0%,#44475a 100%)',
      carbon: 'linear-gradient(135deg,#1b1b1b 0%,#3a3a3a 100%)',
      obsidian: 'linear-gradient(135deg,#0a0e17 0%,#162032 100%)',
      paper: 'linear-gradient(135deg,#fafafa 0%,#e8e8e8 100%)',
    };
    return { background: map[id] ?? map.void };
  };

  /** Test the OpenCode server connection (used by Integrations tab). */
  const testOpencode = useCallback(async () => {
    setOpencodeStatus('checking');
    try {
      const res = await fetch(`${apiBase()}/api/opencode/health`, {
        signal: AbortSignal.timeout(5000),
      });
      const data = await res.json().catch(() => ({}));
      setOpencodeStatus(res.ok && (data?.healthy ?? true) ? 'ok' : 'error');
    } catch {
      setOpencodeStatus('error');
    }
  }, []);

  // ── Section renderers ────────────────────────────────────────────────────

  const renderEditor = () => (
    <>
      <div className="setting-group">
        <div className="setting-group-title">Typography</div>
        <div className="setting-row">
          <label htmlFor="editor-font-size">Font Size</label>
          <input
            id="editor-font-size"
            type="number"
            min={10}
            max={24}
            value={settings.editorFontSize}
            onChange={(e) => update('editorFontSize', parseInt(e.target.value) || 14)}
            className="setting-input"
          />
        </div>
        <div className="setting-row">
          <label htmlFor="editor-font-family">Font Family</label>
          <select
            id="editor-font-family"
            value={settings.editorFontFamily}
            onChange={(e) => update('editorFontFamily', e.target.value)}
            className="setting-select"
            style={{ fontFamily: `${settings.editorFontFamily}, monospace` }}
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </div>
        <div className="setting-row">
          <label htmlFor="editor-tab-size">Tab Size</label>
          <select
            id="editor-tab-size"
            value={settings.editorTabSize}
            onChange={(e) => update('editorTabSize', parseInt(e.target.value))}
            className="setting-select"
          >
            <option value={2}>2 spaces</option>
            <option value={4}>4 spaces</option>
            <option value={8}>8 spaces (tabs)</option>
          </select>
        </div>
      </div>

      <div className="setting-group">
        <div className="setting-group-title">Behavior</div>
        <div className="setting-row">
          <label htmlFor="editor-wordwrap">Word Wrap</label>
          <button
            id="editor-wordwrap"
            role="switch"
            aria-checked={settings.editorWordWrap}
            className={`setting-toggle${settings.editorWordWrap ? ' on' : ''}`}
            onClick={() => update('editorWordWrap', !settings.editorWordWrap)}
          >
            <span className="setting-toggle-knob" />
          </button>
        </div>
        <div className="setting-row">
          <label htmlFor="minimap-toggle">Minimap</label>
          <button
            id="minimap-toggle"
            role="switch"
            aria-checked={settings.minimapEnabled}
            className={`setting-toggle${settings.minimapEnabled ? ' on' : ''}`}
            onClick={() => update('minimapEnabled', !settings.minimapEnabled)}
          >
            <span className="setting-toggle-knob" />
          </button>
        </div>
        <div className="setting-row">
          <label htmlFor="autosave-toggle">Auto Save</label>
          <button
            id="autosave-toggle"
            role="switch"
            aria-checked={settings.autoSave}
            className={`setting-toggle${settings.autoSave ? ' on' : ''}`}
            onClick={() => update('autoSave', !settings.autoSave)}
          >
            <span className="setting-toggle-knob" />
          </button>
        </div>
        <div className="setting-row">
          <label htmlFor="cursor-blink">Cursor Blink</label>
          <button
            id="cursor-blink"
            role="switch"
            aria-checked={settings.cursorBlink}
            className={`setting-toggle${settings.cursorBlink ? ' on' : ''}`}
            onClick={() => update('cursorBlink', !settings.cursorBlink)}
          >
            <span className="setting-toggle-knob" />
          </button>
        </div>
        <div className="setting-row">
          <label htmlFor="smooth-scroll">Smooth Scrolling</label>
          <button
            id="smooth-scroll"
            role="switch"
            aria-checked={settings.smoothScrolling}
            className={`setting-toggle${settings.smoothScrolling ? ' on' : ''}`}
            onClick={() => update('smoothScrolling', !settings.smoothScrolling)}
          >
            <span className="setting-toggle-knob" />
          </button>
        </div>
      </div>
    </>
  );

  const renderTerminal = () => (
    <>
      <div className="setting-group">
        <div className="setting-group-title">Font</div>
        <div className="setting-row">
          <label htmlFor="term-font-size">Font Size</label>
          <input
            id="term-font-size"
            type="number"
            min={8}
            max={20}
            value={settings.terminalFontSize}
            onChange={(e) => update('terminalFontSize', parseInt(e.target.value) || 11)}
            className="setting-input"
          />
          <span className="setting-hint">Refresh terminals to apply</span>
        </div>
        <div className="setting-row">
          <label htmlFor="term-font-family">Font Family</label>
          <select
            id="term-font-family"
            value={settings.terminalFontFamily}
            onChange={(e) => update('terminalFontFamily', e.target.value)}
            className="setting-select"
            style={{ fontFamily: `${settings.terminalFontFamily}, monospace` }}
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="setting-group">
        <div className="setting-group-title">Cursor & History</div>
        <div className="setting-row">
          <label htmlFor="term-cursor">Cursor Style</label>
          <select
            id="term-cursor"
            value={settings.terminalCursor}
            onChange={(e) =>
              update('terminalCursor', e.target.value as SettingsState['terminalCursor'])
            }
            className="setting-select"
          >
            <option value="block">Block</option>
            <option value="line">Line</option>
            <option value="underline">Underline</option>
          </select>
        </div>
        <div className="setting-row">
          <label htmlFor="term-scrollback">Scrollback (lines)</label>
          <select
            id="term-scrollback"
            value={settings.terminalScrollback}
            onChange={(e) => update('terminalScrollback', parseInt(e.target.value))}
            className="setting-select"
          >
            <option value={1000}>1,000</option>
            <option value={5000}>5,000</option>
            <option value={10000}>10,000</option>
            <option value={50000}>50,000</option>
            <option value={1000000}>Unlimited</option>
          </select>
        </div>
      </div>

      <div className="setting-group">
        <div className="setting-group-title">Appearance</div>
        <div className="setting-row">
          <label htmlFor="term-bg-color">Background Color</label>
          <div className="color-picker-row">
            <input
              id="term-bg-color"
              type="color"
              value={settings.terminalBgColor}
              onChange={(e) => update('terminalBgColor', e.target.value)}
              className="color-input"
            />
            <span className="color-hex">{settings.terminalBgColor}</span>
          </div>
        </div>
        <div className="setting-row setting-row-slider">
          <label htmlFor="term-opacity">Opacity</label>
          <div className="slider-group">
            <input
              id="term-opacity"
              type="range"
              min={0.3}
              max={1}
              step={0.05}
              value={settings.terminalOpacity}
              onChange={(e) => update('terminalOpacity', parseFloat(e.target.value))}
              className="setting-range"
            />
            <span className="slider-value">{Math.round(settings.terminalOpacity * 100)}%</span>
          </div>
        </div>
      </div>

      {/* Live preview */}
      <div
        className="term-preview-card"
        style={{ backgroundColor: settings.terminalBgColor, opacity: settings.terminalOpacity }}
      >
        <div className="term-preview-titlebar">
          <span className="term-preview-dot term-preview-dot--red" aria-hidden="true" />
          <span className="term-preview-dot term-preview-dot--yellow" aria-hidden="true" />
          <span className="term-preview-dot term-preview-dot--green" aria-hidden="true" />
          <span className="term-preview-title">Terminal Preview</span>
        </div>
        <pre
          className="term-preview-content"
          style={{
            fontFamily: settings.terminalFontFamily,
            fontSize: settings.terminalFontSize,
            color: '#4ade80',
          }}
        >
          {`$ echo "hello from tto"\nhello from tto\n\n$ `}
        </pre>
      </div>
    </>
  );

  const renderAppearance = () => (
    <>
      <div className="setting-group">
        <div className="setting-group-title">Theme</div>
        <div className="theme-grid">
          {THEMES.map((t) => (
            <button
              key={t.id}
              className={`theme-btn ${settings.theme === t.id ? 'active' : ''}`}
              onClick={() => update('theme', t.id)}
              aria-pressed={settings.theme === t.id}
            >
              <div className="theme-swatch" style={themeSwatchStyle(t.id)} />
              <div className="theme-info">
                <div className="theme-name">{t.name}</div>
                <div className="theme-desc">{t.desc}</div>
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="setting-group">
        <div className="setting-group-title">Accent Color</div>
        <div className="accent-row">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              className={`accent-swatch${settings.accentColor === a.id ? ' active' : ''}`}
              style={{ background: a.id }}
              onClick={() => update('accentColor', a.id)}
              title={a.name}
              aria-label={`Accent color: ${a.name}`}
            />
          ))}
        </div>
      </div>

      <div className="setting-group">
        <div className="setting-group-title">Layout</div>
        <div className="setting-row">
          <label htmlFor="ui-density">Interface Density</label>
          <select
            id="ui-density"
            value={settings.uiDensity}
            onChange={(e) => update('uiDensity', e.target.value as SettingsState['uiDensity'])}
            className="setting-select"
          >
            <option value="comfortable">Comfortable</option>
            <option value="compact">Compact</option>
          </select>
        </div>
      </div>
    </>
  );

  const renderLanguage = () => (
    <>
      <div className="setting-row">
        <label htmlFor="lang-select">Interface Language</label>
        <select
          id="lang-select"
          value={settings.language}
          onChange={(e) => update('language', e.target.value)}
          className="setting-select"
        >
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
      </div>
      <p className="setting-note">
        Localization is applied after restart. English (en) is the default.
      </p>
    </>
  );

  const renderAccount = () => (
    <>
      <div className="account-profile-card">
        <div className="account-avatar">
          {(settings.displayName || settings.githubUsername || '?').charAt(0).toUpperCase()}
        </div>
        <div className="account-profile-info">
          <div className="account-profile-name">
            {settings.displayName || settings.githubUsername || 'Not signed in'}
          </div>
          <div className="account-profile-sub">
            {settings.githubUsername ? `@${settings.githubUsername}` : 'Sign in to sync settings'}
          </div>
        </div>
        <button
          className="btn btn-github"
          onClick={() => {
            const username = prompt('Enter your GitHub username (mock login):');
            if (username !== null) update('githubUsername', username.trim());
          }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-8.2 0 0 .56-.21 2.2.82.32.11.63.16.94.16z" />
          </svg>
          {settings.githubUsername ? 'Change Account' : 'Sign in with GitHub'}
        </button>
      </div>

      <div className="setting-group">
        <div className="setting-group-title">Profile</div>
        <div className="setting-row">
          <label htmlFor="display-name">Display Name</label>
          <input
            id="display-name"
            type="text"
            placeholder="How you appear in the IDE"
            value={settings.displayName}
            onChange={(e) => update('displayName', e.target.value)}
            className="setting-input"
          />
        </div>
      </div>

      <div className="setting-divider" />

      <div className="setting-row">
        <label htmlFor="api-key">API Key</label>
        <input
          id="api-key"
          type="password"
          placeholder="sk-… (stored locally only)"
          value={settings.apikey}
          onChange={(e) => update('apikey', e.target.value)}
          className="setting-input apikey-input"
        />
      </div>
      <p className="setting-note">
        API keys are stored in localStorage on your device. They are never transmitted to third
        parties.
      </p>
    </>
  );

  const renderIntegrations = () => (
    <>
      <div className="setting-group">
        <div className="setting-group-title">OpenCode Agent Server</div>
        <div className="setting-row">
          <label htmlFor="opencode-url">Server URL</label>
          <input
            id="opencode-url"
            type="text"
            placeholder="http://127.0.0.1:4096"
            value={settings.opencodeUrl}
            onChange={(e) => update('opencodeUrl', e.target.value)}
            className="setting-input"
          />
        </div>
        <div className="setting-row">
          <span className="setting-hint">
            Used by the Agent Workspace. The backend auto-discovers the server password from the
            running process when needed.
          </span>
        </div>
        <div className="setting-row">
          <button
            className="btn secondary"
            onClick={testOpencode}
            disabled={opencodeStatus === 'checking'}
          >
            {opencodeStatus === 'checking' ? 'Checking…' : <><Icon name="plug" size={13} /> Test Connection</>}
          </button>
          {opencodeStatus === 'ok' && <span className="conn-badge ok">● Connected</span>}
          {opencodeStatus === 'error' && <span className="conn-badge err">● Unreachable</span>}
        </div>
      </div>

      <div className="setting-divider" />

      <div className="setting-group">
        <div className="setting-group-title">Voice (Speech-to-Text)</div>
        <div className="voiceflow-banner">
          <img
            src="/voiceflow-logo.png"
            alt="VoiceFlow logo"
            className="voiceflow-logo"
            width="44"
            height="44"
          />
          <div className="voiceflow-banner-info">
            <div className="voiceflow-banner-title">
              VoiceFlow <span className="conn-badge ok">● Active</span>
            </div>
            <div className="perm-detail">
              The 🎤 button transcribes through VoiceFlow — free Groq Whisper
              (whisper-large-v3-turbo, ~14,400 min/month). Handled by the sidecar
              via <span className="mono">TTO_GROQ_API_KEY</span>.
            </div>
          </div>
        </div>
        <div className="setting-row">
          <label htmlFor="stt-url">Custom STT endpoint (advanced override)</label>
          <input
            id="stt-url"
            type="text"
            placeholder="Optional — auto-uses VoiceFlow (Groq Whisper)"
            value={settings.sttUrl}
            onChange={(e) => update('sttUrl', e.target.value)}
            className="setting-input"
          />
        </div>
        <div className="setting-row">
          <label htmlFor="stt-model">STT model (advanced override)</label>
          <input
            id="stt-model"
            type="text"
            placeholder="e.g. whisper-large-v3-turbo"
            value={settings.sttModel}
            onChange={(e) => update('sttModel', e.target.value)}
            className="setting-input"
          />
        </div>
        <div className="setting-row">
          <span className="setting-hint">
            Leave the endpoint empty to use VoiceFlow (Groq Whisper) automatically. Set a
            custom endpoint + model to route the 🎤 button to any Whisper-compatible service
            instead (TTO_STT_URL / TTO_STT_KEY).
          </span>
        </div>
      </div>

      <div className="setting-divider" />

      <div className="setting-group">
        <div className="setting-group-title">Privacy</div>
        <div className="setting-row">
          <label htmlFor="telemetry-toggle">Anonymous Telemetry</label>
          <button
            id="telemetry-toggle"
            role="switch"
            aria-checked={settings.telemetryEnabled}
            className={`setting-toggle${settings.telemetryEnabled ? ' on' : ''}`}
            onClick={() => update('telemetryEnabled', !settings.telemetryEnabled)}
          >
            <span className="setting-toggle-knob" />
          </button>
        </div>
        <p className="setting-note">No telemetry is collected today — this is off by default.</p>
      </div>
    </>
  );

  const renderShortcuts = () => {
    const entries = Object.entries(settings.shortcuts);
    return (
      <div className="shortcuts-table">
        {entries.map(([action, key]) => (
          <div key={action} className="shortcut-row">
            <span className="shortcut-action">{action}</span>
            <kbd className="shortcut-key">{key}</kbd>
          </div>
        ))}
      </div>
    );
  };

  const renderAbout = () => (
    <>
      <div className="about-card">
        <img src="/desktop-icon.png" alt="TTO IDE logo" className="about-logo-img" />
        <div className="about-title">tto IDE</div>
        <div className="about-tagline">AI-powered terminal orchestration</div>
      </div>
      <div className="about-meta">
        <div className="setting-row">
          <label>Version</label>
          <span className="about-badge">{settings.buildInfo}</span>
        </div>
        <div className="setting-row">
          <label>Build Date</label>
          <span className="about-date">
            {new Date().toLocaleDateString('en-US', {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
            })}
          </span>
        </div>
      </div>
      <div className="about-links">
        <a
          href="https://github.com/kennethaman/tto"
          className="about-link"
          onClick={(e) => {
            e.preventDefault();
            (window as any).__tto_external_navigate?.('https://github.com/kennethaman/tto');
          }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-8.2 0 0 .56-.21 2.2.82.32.11.63.16.94.16z" />
          </svg>
          GitHub Repository
        </a>
        <a
          href="#docs"
          className="about-link"
          onClick={(e) => {
            e.preventDefault();
          }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M2 2a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H2zm0 1h12a1 1 0 0 1 1 1v1H1V4a1 1 0 0 1 1-1zM1 13V6h12v7H1z" />
          </svg>
          Documentation
        </a>
      </div>
      <p className="setting-note" style={{ marginTop: 12 }}>
        tto is free and open-source software. Built with ❤️ by Kenneth Aman.
      </p>
    </>
  );

  const renderPermissions = () => {
    const badge = (st: string, ok: string[], warn: string[]) => {
      const cls = ok.includes(st) ? 'ok' : warn.includes(st) ? 'warn' : 'err';
      const label = ok.includes(st)
        ? '● Granted'
        : warn.includes(st)
          ? '● Waiting'
          : '● Denied';
      return <span className={`conn-badge ${cls}`}>{label}</span>;
    };
    /** Availability badge (is the capability present?), distinct from permission. */
    const availBadge = (st: string) =>
      st === 'ok' ? (
        <span className="conn-badge ok">● Available</span>
      ) : st === 'checking' ? (
        <span className="conn-badge warn">● Checking…</span>
      ) : (
        <span className="conn-badge warn">● Not found</span>
      );
    const requestMic = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
        setMicState('granted');
      } catch {
        setMicState('denied');
      }
    };
    const openMacPane = (pane: string) =>
      window.open(
        `x-apple.systempreferences:com.apple.preference.security?${pane}`,
        '_self',
      );
    /** One Enable/Disable radio pair for an enforceable permission. Label is
     *  wired to the Enable radio so clicking it actually toggles (htmlFor fix). */
    const permRadioRow = (
      key: PermKey,
      label: string,
      detail: string,
      status: React.ReactNode,
      onEnable?: () => void,
    ) => (
      <div className="setting-row perm-toggle-row">
        <div className="perm-toggle-info">
          <label htmlFor={`perm-${key}-on`}>{label}</label>
          <span className="perm-detail">{detail}</span>
        </div>
        <div className="perm-actions">
          {status}
          {!perms[key] && <span className="conn-badge warn">● Disabled in TTO</span>}
          <div
            className="perm-radio-group"
            role="radiogroup"
            aria-label={`${label} — enable or disable`}
          >
            <label className="perm-radio" htmlFor={`perm-${key}-on`}>
              <input
                type="radio"
                id={`perm-${key}-on`}
                name={`perm-${key}`}
                checked={perms[key]}
                onChange={() => {
                  setPerms((p) => ({ ...p, [key]: true }));
                  onEnable?.();
                }}
              />
              <span>Enable</span>
            </label>
            <label className="perm-radio" htmlFor={`perm-${key}-off`}>
              <input
                type="radio"
                id={`perm-${key}-off`}
                name={`perm-${key}`}
                checked={!perms[key]}
                onChange={() => setPerms((p) => ({ ...p, [key]: false }))}
              />
              <span>Disable</span>
            </label>
          </div>
        </div>
      </div>
    );
    const toggleGateway = async (next: boolean) => {
      setGwEnabled(next);
      try {
        localStorage.setItem('tto-gateway-enabled', String(next));
      } catch {}
      if (isTauri()) {
        try {
          const g = await tauri.gatewaySetEnabled(next);
          setGwEnabled(g.enabled);
          setGwStatus(g.status);
        } catch {
          /* IPC unavailable — stored preference still applies on next launch */
        }
      }
    };
    const gwBadge = () => {
      if (gwStatus === 'DISABLED') return <span className="conn-badge warn">● Disabled</span>;
      if (gwStatus === 'CONNECTED') return <span className="conn-badge ok">● Connected</span>;
      if (gwStatus === 'CONNECTING' || gwStatus === 'RECONNECTING')
        return <span className="conn-badge warn">● Connecting…</span>;
      if (gwStatus === 'OFFLINE') return <span className="conn-badge warn">● Offline</span>;
      if (gwEnabled !== null)
        return <span className="conn-badge warn">● Desktop only</span>;
      return <span className="conn-badge warn">● Checking…</span>;
    };
    return (
      <>
        <div className="perm-section-actions">
          <p className="setting-note">
            Grant each permission once — TTO remembers it and never asks again. The four system
            toggles apply after Save Settings; the Remote access toggle applies instantly. Turn a
            toggle ON to re-check its live status on this device.
          </p>
          <button
            className="btn small perm-refresh"
            onClick={() => {
              void probePerms().catch(() => {});
              void probeFolder().catch(() => {});
              void probeGateway().catch(() => {});
            }}
          >
            <Icon name="refresh" size={13} /> Refresh status
          </button>
        </div>
        <div className="setting-group">
          <div className="setting-group-title">System</div>
          {permRadioRow(
            'microphone',
            'Microphone (voice commands)',
            'Voice dictation in terminals and the IDE',
            <>
              {badge(micState, ['granted'], ['checking', 'prompt'])}
              {perms['microphone'] && micState !== 'granted' && (
                <>
                  <button className="btn small" id="perm-mic" onClick={requestMic}>
                    Enable mic
                  </button>
                  <button
                    className="btn small"
                    onClick={() => openMacPane('Privacy_Microphone')}
                    title="Grant tto microphone access in macOS"
                  >
                    Open System Settings
                  </button>
                </>
              )}
            </>,
            () => void probePerms().catch(() => {}),
          )}
          {/* Folder access — REAL probe of the active workspace root (a macOS
              TCC block reads as Denied here, with an actionable fix path). */}
          <div className="setting-row">
            <label>Folder access (File Explorer)</label>
            <div className="perm-actions">
              <span className="perm-detail mono">
                {folderPath ? `~/…/${folderPath.split('/').pop()}` : 'No workspace open'}
              </span>
              {badge(folderState, ['granted'], ['checking', 'none'])}
              {folderState === 'denied' && (
                <>
                  <button
                    className="btn small"
                    onClick={() => openMacPane('Privacy_AllFiles')}
                    title="Full Disk Access covers Documents, Desktop and Downloads"
                  >
                    Allow in Settings
                  </button>
                  <button className="btn small" onClick={() => void probeFolder().catch(() => {})}>
                    Retry
                  </button>
                </>
              )}
              {folderState === 'none' && (
                <span className="perm-detail">Open a workspace to grant folder access.</span>
              )}
            </div>
          </div>
          {permRadioRow(
            'clipboard',
            'Clipboard',
            'Copy / paste in terminals and copy buttons',
            <>{badge(clipState, ['granted'], ['checking'])}</>,
            () => void probePerms().catch(() => {}),
          )}
        </div>
        <div className="setting-group">
          <div className="setting-group-title">Exec &amp; Network</div>
          {permRadioRow(
            'terminalExec',
            'Terminal execution (OpenCode CLI)',
            'Launching and restarting the CLI agent in terminals',
            <>{availBadge(opencodeFound)}</>,
            () => void probePerms().catch(() => {}),
          )}
          <div className="setting-row">
            <label>Backend sidecar (folders, git, browser proxy)</label>
            <div className="perm-actions">
              {badge(backendUp, ['ok'], ['checking'])}
            </div>
          </div>
          {permRadioRow(
            'embeddedBrowser',
            'Embedded browser',
            'In-IDE browser panel and its pop-out window',
            <>
              {isTauri() ? (
                <span className="conn-badge ok">● Built-in</span>
              ) : (
                <span className="conn-badge warn">● n/a in browser</span>
              )}
            </>,
            () => void probePerms().catch(() => {}),
          )}
          {/* Remote access (Gateway) — applies INSTANTLY, not on Save. */}
          <div className="setting-row perm-toggle-row">
            <div className="perm-toggle-info">
              <label htmlFor="perm-gateway">Remote access (Gateway)</label>
              <span className="perm-detail">
                Lets the TTO gateway reach this device remotely (terminals, files). Disabling
                disconnects immediately and blocks all gateway traffic until re-enabled.
              </span>
            </div>
            <div className="perm-actions">
              {gwBadge()}
              <label className="perm-switch" htmlFor="perm-gateway" aria-label="Remote access">
                <input
                  type="checkbox"
                  id="perm-gateway"
                  checked={gwEnabled === true}
                  onChange={(e) => void toggleGateway(e.target.checked)}
                />
                <span className="perm-switch-track" aria-hidden="true" />
              </label>
            </div>
          </div>
        </div>
        <p className="setting-note">
          Microphone, clipboard and folder access are controlled by macOS under{' '}
          <span className="mono">System Settings → Privacy &amp; Security</span> — use the buttons
          on each row to jump to the right pane.
        </p>
      </>
    );
  };

  const renderContent = () => {
    switch (activeCategory) {
      case 'editor':
        return renderEditor();
      case 'terminal':
        return renderTerminal();
      case 'appearance':
        return renderAppearance();
      case 'language':
        return renderLanguage();
      case 'account':
        return renderAccount();
      case 'permissions':
        return renderPermissions();
      case 'integrations':
        return renderIntegrations();
      case 'shortcuts':
        return renderShortcuts();
      case 'about':
        return renderAbout();
      default:
        return null;
    }
  };

  const categoryIcon = (id: CategoryId) =>
    <Icon name={CATEGORIES.find((c) => c.id === id)!.icon} size={15} />;

  return (
    <div
      className="settings-overlay"
      ref={overlayRef}
      onClick={(e) => {
        if (e.target === overlayRef.current) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div className="settings-modal">
        {/* Header */}
        <div className="settings-header">
          <div className="settings-header-title">
            <span className="settings-header-icon" aria-hidden="true">
              <Icon name="gear" size={20} />
            </span>
            <h2>Settings</h2>
          </div>
          <button className="settings-close" onClick={onClose} aria-label="Close settings">
            <span aria-hidden="true">×</span>
          </button>
        </div>

        {/* Search bar */}
        <div className="settings-search-bar">
          <span className="settings-search-icon" aria-hidden="true">
            <Icon name="search" size={15} />
          </span>
          <input
            ref={searchRef}
            type="text"
            placeholder="Search settings…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="settings-search-input"
            aria-label="Search settings"
          />
          {search && (
            <button
              className="settings-search-clear"
              onClick={() => setSearch('')}
              aria-label="Clear search"
            >
              <span aria-hidden="true">
                <Icon name="close" size={13} />
              </span>
            </button>
          )}
        </div>

        <div className="settings-body">
          {/* Category navigation */}
          <nav className="settings-nav" aria-label="Settings sections">
            {CATEGORIES.filter((cat) => filteredCategories.includes(cat.id)).map((cat) => (
              <button
                key={cat.id}
                className={`settings-nav-item ${activeCategory === cat.id ? 'active' : ''}`}
                onClick={() => {
                  setActiveCategory(cat.id);
                  setSearch('');
                }}
                aria-current={activeCategory === cat.id ? 'page' : undefined}
              >
                <span className="settings-nav-icon" aria-hidden="true">
                  <Icon name={cat.icon} size={15} />
                </span>
                <span>{cat.label}</span>
              </button>
            ))}
            {filteredCategories.length === 0 && (
              <p className="settings-no-results">No matching settings found.</p>
            )}
          </nav>

          {/* Content panel */}
          <div className="settings-content-panel">
            <div className="settings-section">
              <h3>
                <span className="settings-section-icon" aria-hidden="true">
                  {categoryIcon(activeCategory)}
                </span>
                {CATEGORIES.find((c) => c.id === activeCategory)?.label}
              </h3>
              {renderContent()}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="settings-footer">
          <button className="btn secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={handleSave}>
            Save Settings
          </button>
        </div>

        {/* Save confirmation toast */}
        {saveToast.show && (
          <div className="settings-save-toast" role="status" aria-live="polite">
            <Icon name="check" size={14} /> {saveToast.msg}
          </div>
        )}
      </div>
    </div>
  );
}
