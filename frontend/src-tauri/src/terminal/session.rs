//! Per-terminal session model (spec §7).
//!
//! Every terminal has a stable id (`terminal-<n>`), owns ONE PTY, ONE renderer
//! channel, and is never rebuilt when other terminals are added/removed.
//! Interior mutability (parking_lot) lets the scheduler/manager mutate metadata
//! and even swap the PTY on restart while sessions are shared across threads.

use std::sync::atomic::{AtomicBool, AtomicU64};

use parking_lot::Mutex;
use serde::Serialize;
use tauri::ipc::Channel;

use super::output::OutputChunk;
use super::pty::PtyHandle;

/// Public metadata exposed to the frontend.
#[derive(Clone, Debug, Serialize)]
pub struct SessionMeta {
    pub id: String,
    pub workspace_id: String,
    pub shell: String,
    pub cwd: String,
    pub title: String,
    pub status: String, // running | exited | killed | restarting
    pub agent: String,  // detected agent CLI (claude, codex, opencode, ...)
    pub created_at: f64,
    pub last_activity: f64,
    pub cols: u16,
    pub rows: u16,
    pub tui_active: bool,
    pub pid: u32,
    /// Slave tty name (e.g. "ttys004") — links the session to the sidecar's
    /// terminal map so workspace panes and kanban/cards/table stay in sync.
    pub tty: String,
    /// Current grid layout mode for this session's workspace.
    /// Helps the scheduler and diagnostics know the presentation context.
    pub grid_mode: String, // auto | grid | compact | large
}

/// Diagnostics for one session (spec §49, surfaced via dev diagnostics).
#[derive(Clone, Debug, Serialize, Default)]
pub struct SessionDiag {
    pub id: String,
    pub queue_len: usize,
    pub dropped_bytes: u64,
    pub chunks_sent: u64,
    pub mode: String, // focused | visible | background
    pub grid_mode: String, // auto | grid | compact | large
}

pub struct TerminalSession {
    pub meta: Mutex<SessionMeta>,
    pub pty: Mutex<PtyHandle>,
    /// Output queue receiver. Wrapped in Option so `restart` can swap it.
    pub rx: Mutex<Option<tokio::sync::mpsc::Receiver<OutputChunk>>>,
    /// Attached frontend renderer channel. None while detached (recovery.rs).
    pub channel: Mutex<Option<Channel<Vec<u8>>>>,
    /// Attached exit-notify channel.
    pub exit_channel: Mutex<Option<Channel<()>>>,
    /// Secondary read-only mirror subscribers (the Space view's renderers).
    /// They receive a COPY of every chunk via fan-out in recovery::send_chunk,
    /// so the Space view can watch a PTY without owning the primary channel.
    /// Keyed by a frontend-chosen u64 id for idempotent subscribe/unsubscribe.
    pub subscribers: Mutex<Vec<(u64, Channel<Vec<u8>>)>>,
    pub focused: AtomicBool,
    pub visible: AtomicBool,
    pub chunks_sent: AtomicU64,
    pub dropped: AtomicU64,
}

impl TerminalSession {
    pub fn new(meta: SessionMeta, pty: PtyHandle, rx: tokio::sync::mpsc::Receiver<OutputChunk>) -> Self {
        Self {
            meta: Mutex::new(meta),
            pty: Mutex::new(pty),
            rx: Mutex::new(Some(rx)),
            channel: Mutex::new(None),
            exit_channel: Mutex::new(None),
            subscribers: Mutex::new(Vec::new()),
            focused: AtomicBool::new(false),
            visible: AtomicBool::new(true),
            chunks_sent: AtomicU64::new(0),
            dropped: AtomicU64::new(0),
        }
    }

    pub fn meta(&self) -> SessionMeta {
        self.meta.lock().clone()
    }

    /// Write bytes to the PTY master (serialized via the pty lock, spec §9).
    pub fn write(&self, data: &[u8]) -> Result<(), String> {
        use std::io::Write;
        let mut pty = self.pty.lock();
        pty.writer.write_all(data).map_err(|e| e.to_string())?;
        pty.writer.flush().map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Write a full command line (text + Enter) into the PTY.
    pub fn send_command(&self, command: &str) -> Result<(), String> {
        let mut data = command.as_bytes().to_vec();
        data.push(b'\r');
        self.write(&data)
    }

    /// Compute the scheduler mode for this session.
    pub fn mode(&self) -> &'static str {
        if self.focused.load(std::sync::atomic::Ordering::Relaxed) {
            "focused"
        } else if self.visible.load(std::sync::atomic::Ordering::Relaxed) {
            "visible"
        } else {
            "background"
        }
    }

    pub fn diag(&self) -> SessionDiag {
        let m = self.meta();
        SessionDiag {
            id: m.id,
            queue_len: self.rx.lock().as_ref().map(|r| r.len()).unwrap_or(0),
            dropped_bytes: self.dropped.load(std::sync::atomic::Ordering::Relaxed),
            chunks_sent: self.chunks_sent.load(std::sync::atomic::Ordering::Relaxed),
            mode: self.mode().to_string(),
            grid_mode: m.grid_mode,
        }
    }
}
