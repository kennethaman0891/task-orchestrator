// Terminal screenshot proof capture (Workstream B).
//
// When a task completes (detected via the dashboard state history), the
// frontend captures the terminal pane INCLUDING a header bar showing the real
// wall-clock time/date (the same values the app's LiveClock shows — both read
// `new Date()` at capture time, which is the visual timestamp evidence) and
// POSTs the PNG to the sidecar:
//     POST /api/terminals/{tty}/screenshot?task_id=<id>
// The sidecar saves tty_<task_id>.png; the remote notification loop attaches
// it to the Telegram completion message as photo proof.
//
// No Tauri permissions needed: xterm renders the terminal into a canvas, so we
// re-draw that canvas (real terminal pixels) into a composite PNG together
// with a timestamp header bar.  Works identically in the desktop webview and a
// plain browser.

import { getSlotNode } from '../terminal/TerminalPlacement';
import { apiBase } from '../api/base';

let inFlight = new Set<string>();

/** tty (backend/dashboard state key) → session id (frontend pane key).
 *  Populated from the session list (SessionMeta.id/tty) at load time. */
const ttyToSession = new Map<string, string>();

/** Register the id↔tty mapping from a session meta object. */
export function registerSession(session: { id: string; tty?: string }): void {
  if (session.id && session.tty) {
    ttyToSession.set(session.tty, session.id);
    console.log(`[screenshot] registerSession tty=${session.tty} → id=${session.id}`);
  }
}

/** Locate the DOM element for a terminal's pane by its backend tty. */
function findPaneElement(tty: string): HTMLElement | null {
  const sessionId = ttyToSession.get(tty) || tty;
  // slot registry (keyed by session id)
  const slot = getSlotNode(sessionId);
  if (slot) return slot;
  // DOM fallbacks: data-session (legacy) / data-session-id (TerminalHost slot)
  const q = document.querySelector<HTMLElement>(
    `[data-session="${sessionId}"], [data-session-id="${sessionId}"]`,
  );
  if (q) return q;
  return null;
}

/** Find the xterm canvas (real terminal pixels) inside a pane element. */
function findTerminalCanvas(pane: HTMLElement): HTMLCanvasElement | null {
  // xterm renders into canvases inside .xterm-screen.
  const nested = pane.querySelector<HTMLCanvasElement>('.xterm-screen canvas');
  if (nested) return nested;
  const anyCanvas = pane.querySelector<HTMLCanvasElement>('canvas');
  return anyCanvas;
}

/** Build the composite proof PNG: timestamp header bar + terminal canvas. */
async function capturePaneComposite(tty: string): Promise<Blob | null> {
  const pane = findPaneElement(tty);
  if (!pane) return null;
  const termCanvas = findTerminalCanvas(pane);
  if (!termCanvas) return null;

  const HDR_H = 30;
  const srcW = termCanvas.width;
  const srcH = termCanvas.height;
  if (!srcW || !srcH) return null;

  // Hardware-scale the terminal canvas (usually 2x DPI) down to CSS pixels so
  // the composite isn't stretched 2x.
  const cssW = termCanvas.clientWidth || Math.round(srcW / 2);
  const cssH = termCanvas.clientHeight || Math.round(srcH / 2);
  const outW = cssW;
  const outH = HDR_H + cssH;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Header bar (dark, mirroring the app top bar) with the REAL time/date —
  // identical values to the LiveClock in the app header at this moment.
  const now = new Date();
  ctx.fillStyle = '#181a1f';
  ctx.fillRect(0, 0, outW, HDR_H);
  ctx.fillStyle = '#ffd479'; // amber accent, like the app
  ctx.fillRect(0, HDR_H - 2, outW, 2);
  ctx.fillStyle = '#e8e8ea';
  ctx.font = '12px -apple-system, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dateStr = now.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  ctx.fillText(`TTO ${tty} — ${timeStr} · ${dateStr}`, 12, HDR_H / 2 + 1);

  // Terminal body (real captured pixels).
  ctx.drawImage(termCanvas, 0, HDR_H, cssW, cssH);

  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/**
 * Capture + upload the proof screenshot for a completed task.
 * Returns true when the sidecar accepted the PNG.
 */
export async function captureTerminalScreenshot(tty: string, taskId: string): Promise<boolean> {
  const key = `${tty}:${taskId}`;
  if (inFlight.has(key)) return false;
  inFlight.add(key);
  try {
    // Wait a beat so the final output has settled on the canvas.
    await new Promise((r) => setTimeout(r, 700));
    const sessionId = ttyToSession.get(tty);
    const pane = findPaneElement(tty);
    console.log(`[screenshot] capture tty=${tty} task=${taskId} sessionId=${sessionId ?? 'MISSING'} pane=${pane ? 'FOUND' : 'NULL'}`);
    if (!pane) {
      // Report the diagnostic to the sidecar so it appears in its log.
      try {
        const base = await apiBase();
        await fetch(`${base}/api/screenshot-diag`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tty, taskId, sessionId: sessionId ?? null, mapSize: ttyToSession.size, map: [...ttyToSession.entries()].slice(0, 20) }),
        });
      } catch { /* best effort */ }
    }
    const blob = await capturePaneComposite(tty);
    if (!blob || blob.size < 100) {
      console.warn(`[screenshot] blob missing/too-small tty=${tty} task=${taskId}`);
      return false;
    }
    const base = await apiBase();
    const url = `${base}/api/terminals/${encodeURIComponent(tty)}/screenshot?task_id=${encodeURIComponent(taskId)}`;
    console.log(`[screenshot] uploading ${blob.size} bytes to ${url}`);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: blob,
    });
    if (!res.ok) {
      console.warn(`[screenshot] upload failed ${res.status} tty=${tty} task=${taskId}`);
      return false;
    }
    const data = await res.json().catch(() => ({}));
    console.log(`[screenshot] uploaded OK tty=${tty} task=${taskId}`);
    return !!data.ok;
  } catch (err) {
    console.warn('[screenshot] capture failed', err);
    return false;
  } finally {
    inFlight.delete(key);
  }
}

/**
 * Watch a terminal entry's history for a newly-completed task and capture
 * its proof screenshot.  Call from useTerminals when a state update arrives.
 */
export function watchForCompletedTask(
  tty: string,
  terminal: { history?: Array<{ id: string; status: string }> },
  seen: Set<string>,
): void {
  for (const tk of terminal.history ?? []) {
    if ((tk.status === 'done' || tk.status === 'success') && !seen.has(tk.id)) {
      seen.add(tk.id);
      console.log(`[screenshot] watchForCompletedTask tty=${tty} task=${tk.id} status=${tk.status}`);
      setTimeout(() => { void captureTerminalScreenshot(tty, tk.id); }, 800);
    }
  }
}