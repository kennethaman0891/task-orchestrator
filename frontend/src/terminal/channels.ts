// Tauri IPC channel layer (spec §36).
// Terminal DATA flows through binary channels (never React state); metadata
// flows through cheap command invocations.
//
// Browser mode (no Tauri webview): terminal I/O is carried over the sidecar's
// real-PTY websocket (/ws/term/{pane_id}) instead of Rust IPC.  Every method
// below is mode-aware so the app runs unchanged in both the desktop app and a
// plain browser pointed at the sidecar (http://127.0.0.1:8765) or the Vite
// dev proxy.

import { invoke, Channel } from '@tauri-apps/api/core';
import type { SessionDiag, SessionMeta } from './types';

/** Gateway (remote access) types mirrored from src-tauri/src/gateway/ipc.rs. */
export interface GatewayIdentity {
  deviceId: string;
  deviceName: string;
  gatewayUrl: string;
  paired: boolean;
}
export interface GatewayPairStart {
  code: string;
  expires_at: number;
  device_id: string;
  device_name: string;
  public_key: string;
}
export interface GatewayPairStatus {
  status: string;
  device_id: string;
}
export interface GatewayPairClaim {
  ok: boolean;
  error: string | null;
  credential: string | null;
}

/** True when running inside the Tauri webview. */
export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

// ── Browser-mode terminal transport ──────────────────────────────────────
// Outside Tauri there is no Rust IPC.  Terminals run through the sidecar's
// real-PTY websocket (/ws/term/{pane_id}):
//   - PTY output arrives as BINARY frames  → forwarded to the output channel
//   - input leaves as  {"type":"input","data":"…"}
//   - resizes leave as {"type":"resize","cols":N,"rows":N}
// The session id handed to the app is the same id used on the wire.
const browserSockets = new Map<string, WebSocket>();
const browserCwd = new Map<string, string>();

function browserWsUrl(path: string): string {
  // Browser-mode only (not Tauri).  In Tauri the terminal uses IPC, not WS.
  // Derive the scheme from the page protocol; the Vite proxy handles the
  // ws://127.0.0.1:8765 backend.
  const proto = typeof location !== 'undefined' && location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}${path}`;
}

export const browserTerminal = {
  create(cwd?: string, _workspaceId?: string, _cols = 120, _rows = 30): Promise<SessionMeta> {
    // The PTY spawns lazily when the websocket connects (sidecar behavior).
    const id = `brt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    if (cwd) browserCwd.set(id, cwd);
    return Promise.resolve({ id } as SessionMeta);
  },
  attach(id: string, onOutput: (data: number[]) => void, onExit: () => void): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      try {
        const ws = new WebSocket(browserWsUrl(`/ws/term/${encodeURIComponent(id)}`));
        ws.binaryType = 'arraybuffer';
        browserSockets.set(id, ws);
        ws.onopen = () => {
          const cwd = browserCwd.get(id);
          if (cwd) ws.send(JSON.stringify({ type: 'input', data: `cd ${JSON.stringify(cwd)}\r` }));
          ws.send(JSON.stringify({ type: 'resize', cols: 120, rows: 30 }));
          resolve();
        };
        ws.onerror = () => reject(new Error('browser terminal websocket error'));
        ws.onmessage = (e) => {
          if (typeof e.data === 'string') {
            try {
              const msg = JSON.parse(e.data);
              if (msg && msg.type === 'exit') onExit();
              // "tui" control frames are ignored on the browser path.
            } catch {
              /* non-JSON control text — ignore */
            }
            return;
          }
          const bytes = new Uint8Array(e.data as ArrayBuffer);
          onOutput(Array.from(bytes));
        };
        ws.onclose = () => {
          browserSockets.delete(id);
          browserCwd.delete(id);
          onExit();
        };
      } catch (err) {
        reject(err as Error);
      }
    });
  },
  write(id: string, data: Uint8Array): Promise<void> {
    const ws = browserSockets.get(id);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', data: new TextDecoder().decode(data) }));
    }
    return Promise.resolve();
  },
  resize(id: string, cols: number, rows: number): Promise<void> {
    const ws = browserSockets.get(id);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'resize', cols, rows }));
    }
    return Promise.resolve();
  },
  detach(id: string): Promise<void> {
    const ws = browserSockets.get(id);
    if (ws) {
      ws.close();
      browserSockets.delete(id);
    }
    return Promise.resolve();
  },
  sendCommand(id: string, command: string): Promise<void> {
    return browserTerminal.write(id, new TextEncoder().encode(`${command}\r`));
  },
  close(id: string): Promise<void> {
    return browserTerminal.detach(id);
  },
  restart(_id: string): Promise<void> {
    // PTY is attached to the websocket; reconnecting restarts the pane side.
    return Promise.resolve();
  },
};

export const tauri = {
  // --- terminal lifecycle (mode-aware) ---
  create(cwd?: string, workspaceId?: string, cols = 120, rows = 30): Promise<SessionMeta> {
    if (!isTauri()) return browserTerminal.create(cwd, workspaceId, cols, rows);
    return invoke<SessionMeta>('terminal_create', { cwd, workspaceId, cols, rows });
  },
  attach(id: string, onOutput: (data: number[]) => void, onExit: () => void): Promise<void> {
    if (!isTauri()) return browserTerminal.attach(id, onOutput, onExit);
    const outCh = new Channel<number[]>();
    outCh.onmessage = onOutput;
    const exCh = new Channel<unknown>();
    exCh.onmessage = onExit;
    return invoke<void>('terminal_attach', { id, onOutput: outCh, onExit: exCh });
  },
  detach(id: string): Promise<void> {
    if (!isTauri()) return browserTerminal.detach(id);
    return invoke<void>('terminal_detach', { id });
  },
  close(id: string): Promise<void> {
    if (!isTauri()) return browserTerminal.close(id);
    return invoke<void>('terminal_close', { id });
  },
  restart(id: string): Promise<void> {
    if (!isTauri()) return browserTerminal.restart(id);
    return invoke<void>('terminal_restart', { id });
  },
  /** Return the full persistent scrollback so a recreated renderer can replay it. */
  getScrollback(id: string): Promise<number[]> {
    if (!isTauri()) return Promise.resolve([]);
    return invoke<number[]>('terminal_get_scrollback', { id });
  },
  list(): Promise<SessionMeta[]> {
    if (!isTauri()) return Promise.resolve([]);
    return invoke<SessionMeta[]>('terminal_list');
  },

  // --- input / control (mode-aware) ---
  write(id: string, data: Uint8Array): Promise<void> {
    if (!isTauri()) return browserTerminal.write(id, data);
    return invoke<void>('terminal_write', { id, data: Array.from(data) });
  },
  sendCommand(id: string, command: string): Promise<void> {
    if (!isTauri()) return browserTerminal.sendCommand(id, command);
    return invoke<void>('terminal_send_command', { id, command });
  },
  /** Shell-escape and inject dropped file paths into the terminal PTY. */
  dropFiles(id: string, paths: string[]): Promise<void> {
    if (!isTauri()) return browserTerminal.sendCommand(id, paths.map((p) => `"${p}"`).join(' '));
    return invoke<void>('terminal_drop_files', { id, paths });
  },
  resize(id: string, cols: number, rows: number): Promise<void> {
    if (!isTauri()) return browserTerminal.resize(id, cols, rows);
    return invoke<void>('terminal_resize', { id, cols, rows });
  },

  // --- scheduler hints (spec §10) ---
  setTitle(id: string, title: string): Promise<void> {
    if (!isTauri()) return Promise.resolve();
    return invoke<void>('terminal_set_title', { id, title });
  },
  setTui(id: string, active: boolean): Promise<void> {
    if (!isTauri()) return Promise.resolve();
    return invoke<void>('terminal_set_tui', { id, active });
  },
  setFocus(id: string, focused: boolean): Promise<void> {
    if (!isTauri()) return Promise.resolve();
    return invoke<void>('terminal_set_focus', { id, focused });
  },
  setVisible(id: string, visible: boolean): Promise<void> {
    if (!isTauri()) return Promise.resolve();
    return invoke<void>('terminal_set_visible', { id, visible });
  },
  diagnostics(): Promise<SessionDiag[]> {
    if (!isTauri()) return Promise.resolve([]);
    return invoke<SessionDiag[]>('terminal_diagnostics');
  },

  // --- workspace index (spec §22/§29) ---
  indexSet(workspaceId: string, sessionIds: string[]): Promise<void> {
    if (!isTauri()) return Promise.resolve();
    return invoke<void>('workspace_index_set', { workspaceId, sessionIds });
  },
  indexGet(workspaceId: string): Promise<string[]> {
    if (!isTauri()) return Promise.resolve([]);
    return invoke<string[]>('workspace_index_get', { workspaceId });
  },

  // --- Python sidecar ---
  sidecarStatus(): Promise<boolean> {
    if (!isTauri()) return Promise.resolve(true);
    return invoke<boolean>('sidecar_status');
  },
  /** Port the sidecar is currently serving on (8765 default, 8766 fallback). */
  sidecarPort(): Promise<number> {
    if (!isTauri()) return Promise.resolve(8765);
    return invoke<number>('sidecar_port');
  },

  // --- workspace wizard ---
  pickFolder(): Promise<string | null> {
    if (!isTauri()) return Promise.resolve(null);
    return invoke<string | null>('pick_folder');
  },

  // --- launch CWD (the directory the user ran `tto` from) ---
  getLaunchCwd(): Promise<string | null> {
    if (!isTauri()) return Promise.resolve(null);
    return invoke<string | null>('get_launch_cwd');
  },

  // --- filesystem helpers ---
  /** True when a path exists on disk (guards `cd` injection into terminals). */
  pathExists(path: string): Promise<boolean> {
    if (!isTauri()) return Promise.resolve(true);
    return invoke<boolean>('path_exists', { path });
  },

  // --- ego-lite browser automation ---
  egoLiteStatus(): Promise<EgoLiteStatus> {
    if (!isTauri()) return Promise.resolve({ app_installed: false, skill_installed: false, skill_path: null });
    return invoke<EgoLiteStatus>('ego_lite_status');
  },

  // --- gateway (remote access) ---
  // Commands are registered by src-tauri/src/gateway/ipc.rs; they expose the
  // pairing + connection control plane. Never returns secrets to the UI.
  gatewayStatus(): Promise<string> {
    return invoke<string>('gateway_status');
  },
  /** Remote-access toggle state + raw connection state (Settings → Permissions). */
  gatewayEnabled(): Promise<{ enabled: boolean; status: string }> {
    return invoke<{ enabled: boolean; status: string }>('gateway_enabled');
  },
  /** Flip remote access on/off at runtime (worker reacts instantly). */
  gatewaySetEnabled(enabled: boolean): Promise<{ enabled: boolean; status: string }> {
    return invoke<{ enabled: boolean; status: string }>('gateway_set_enabled', { enabled });
  },
  gatewayIdentity(): Promise<GatewayIdentity> {
    return invoke<GatewayIdentity>('gateway_identity');
  },
  gatewayPair(gatewayUrl: string): Promise<GatewayPairStart> {
    return invoke<GatewayPairStart>('gateway_pair', { gatewayUrl });
  },
  gatewayPairStatus(gatewayUrl: string): Promise<GatewayPairStatus> {
    return invoke<GatewayPairStatus>('gateway_pair_status', { gatewayUrl });
  },
  gatewayPairClaim(gatewayUrl: string): Promise<GatewayPairClaim> {
    return invoke<GatewayPairClaim>('gateway_pair_claim', { gatewayUrl });
  },
  gatewaySetUrl(gatewayUrl: string): Promise<void> {
    return invoke<void>('gateway_set_url', { gatewayUrl });
  },
};

export interface EgoLiteStatus {
  app_installed: boolean;
  skill_installed: boolean;
  skill_path: string | null;
}

/** Create a binary output channel. Messages arrive as number[] (Vec<u8>). */
export function outputChannel(onMessage: (data: number[]) => void): Channel<number[]> {
  const ch = new Channel<number[]>();
  ch.onmessage = onMessage;
  return ch;
}

/** Create an exit-notify channel. */
export function exitChannel(onExit: () => void): Channel<unknown> {
  const ch = new Channel<unknown>();
  ch.onmessage = onExit;
  return ch;
}

/** Listen to a Rust-emitted event (e.g. terminal-updated). */
export function listenEvent<T>(name: string, cb: (payload: T) => void): Promise<() => void> {
  return import('@tauri-apps/api/event').then(({ listen }) =>
    listen<T>(name, (e) => cb(e.payload)),
  );
}