import { useEffect, useState } from 'react';
import type { TerminalEntry, TokenUsage } from '../types';
import { getTerminals } from '../api/client';
import { wsBaseAsync } from '../api/base';
import { watchForCompletedTask } from '../lib/screenshot';

/** Expose the last WebSocket close info for debugging (inspect via devtools).
 *  window.__tto_ws_debug → { code, reason, url, ts, attempt } */
if (typeof window !== 'undefined') {
  (window as any).__tto_ws_debug = { code: null, reason: '', url: '', ts: 0, attempt: 0 };
}

export function useTerminals() {
  const [terminals, setTerminals] = useState<Record<string, TerminalEntry>>({});
  const [tokenUsage, setTokenUsage] = useState<TokenUsage | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(0);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry: number | undefined;
    let closed = false;
    let lastHash = '';
    let attempt = 0;
    // Task completion → screenshot proof capture (Workstream B).
    const screenshotSeen = new Set<string>();

    const connect = async () => {
      if (closed) return;
      attempt++;
      const url = await wsBaseAsync();
      const wsUrl = `${url}/ws`;
      (window as any).__tto_ws_debug = {
        ...(window as any).__tto_ws_debug,
        url: wsUrl,
        attempt,
        ts: Date.now(),
      };
      ws = new WebSocket(wsUrl);
      ws.onopen = () => {
        setConnected(true);
        (window as any).__tto_ws_debug.opened = true;
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
if (msg && msg.type === 'state' && msg.terminals) {
            const h = JSON.stringify(msg.terminals);
            lastHash = h;
            setTerminals(msg.terminals);
            if (msg.token_usage) setTokenUsage(msg.token_usage);
            // Screenshot proof: any terminal whose history gained a done task.
            for (const [tt, entry] of Object.entries(msg.terminals as Record<string, TerminalEntry>)) {
              watchForCompletedTask(tt, entry, screenshotSeen);
            }
          }
        } catch {
          /* ignore malformed messages */
        }
      };
      ws.onclose = (e) => {
        setConnected(false);
        ws = null;
        // Store close info for debugging: inspect window.__tto_ws_debug
        (window as any).__tto_ws_debug = {
          ...(window as any).__tto_ws_debug,
          code: e.code,
          reason: e.reason || '',
          wasClean: e.wasClean,
          opened: false,
          ts: Date.now(),
        };
        if (!closed) retry = window.setTimeout(connect, 3000);
      };
      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          /* noop */
        }
      };
    };
    connect();

    // The WebSocket is the authoritative live source. Only fall back to HTTP
    // polling while the socket is NOT connected, so we never double-fetch and
    // never fight the WS for updates in the same interval.
    const poll = window.setInterval(async () => {
      if (ws && ws.readyState === WebSocket.OPEN) return; // WS is live — skip
      try {
        const data = await getTerminals();
        const h = JSON.stringify(data.terminals);
        if (h !== lastHash) {
          lastHash = h;
          setTerminals(data.terminals);
          setLastUpdate(Date.now());
        }
        if (data.token_usage) setTokenUsage(data.token_usage);
      } catch {
        /* silent — WebSocket will cover it */
      }
    }, 3000);

    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      clearInterval(poll);
      try {
        ws?.close();
      } catch {
        /* noop */
      }
    };
  }, []);

  return { terminals, tokenUsage, connected, lastUpdate };
}
