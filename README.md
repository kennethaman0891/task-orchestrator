<div align="center">

# tto

### Terminal Task Orchestrator

**A native desktop command center for managing multiple AI agent terminals.**

[![macOS](https://img.shields.io/badge/macOS-ARM64-black?logo=apple)]()
[![Windows](https://img.shields.io/badge/Windows-x64-blue?logo=windows)]()
[![Tauri](https://img.shields.io/badge/Tauri-2-orange)]()
[![React](https://img.shields.io/badge/React-19-blue)]()
[![Rust](https://img.shields.io/badge/Rust-2024-orange)]()
[![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)]()
[![License](https://img.shields.io/badge/License-MIT-green)]()

<img src="frontend/public/desktop-icon.png" alt="tto icon" width="100" />

</div>

---

## What is tto?

tto solves one problem: **you have 30+ terminals open, each running an AI coding agent (opencode, Claude Code, Codex, Gemini CLI), and you can't remember which terminal is doing what.**

It gives you a **single native desktop window** that:

- Renders a **multi-terminal workspace** — every pane is a real PTY shell (no tmux, no browser tricks)
- **Launches any AI CLI** inside a pane and auto-expands it when the TUI starts
- Tracks **token usage** per model across all sessions
- Manages **tasks** per terminal — current, next, queue, history, AI-suggested next task
- Includes a **file browser** and **built-in code editor** (CodeMirror 6)
- Provides an **Orchestrator** — type one goal, it splits into sub-tasks dispatched to your terminals in parallel

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                   tto Desktop App                    │
│                                                     │
│  ┌──────────────┐  ┌────────────┐  ┌─────────────┐ │
│  │   Terminal    │  │   Code     │  │  Workspace   │ │
│  │   Workspace   │  │   Editor   │  │  Control     │ │
│  │   (xterm.js)  │  │ (CM6)      │  │  Panel       │ │
│  └──────┬───────┘  └────────────┘  └──────┬──────┘ │
│         │                                  │         │
│  ┌──────┴──────────────────────────────────┴──────┐ │
│  │              Rust PTY Engine (Tauri 2)         │ │
│  │          Real terminal sessions via            │ │
│  │              portable-pty                      │ │
│  └──────────────────────┬─────────────────────────┘ │
└─────────────────────────┼───────────────────────────┘
                          │ HTTP + WebSocket
┌─────────────────────────┴───────────────────────────┐
│            Python FastAPI Sidecar (port 8765)        │
│                                                     │
│  • Session discovery & management                   │
│  • Task lifecycle (create → assign → done)          │
│  • Token usage tracking (reads opencode.db)         │
│  • File browser & code editor API                   │
│  • Git status integration                           │
│  • Remote control (WhatsApp / Telegram)             │
│  • AI-powered task suggestions                      │
└─────────────────────────────────────────────────────┘
```

### Tech Stack

| Layer | Technology |
|-------|-----------|
| Desktop shell | Tauri 2 (Rust) |
| Terminal engine | portable-pty (Rust) |
| Frontend | React 19 + Vite 6 |
| Terminal rendering | xterm.js 6 |
| Code editor | CodeMirror 6 (minimap, lint, search) |
| Backend | Python 3.11+ / FastAPI / Uvicorn |
| State | JSON file (`~/.tto-web/state.json`) — no database |
| Styling | Hand-written CSS (dark theme, 7 built-in themes) |
| CI/CD | GitHub Actions (macOS, Windows, universal) |

---

## Features

### Terminal Workspace
- **Real PTY sessions** — not emulated. Your actual login shell with full TUI support.
- **Persistent panes** — switch tabs without losing scrollback or killing processes.
- **TUI auto-expand** — opencode, Claude Code, and other TUI apps get full-workspace canvas automatically.
- **Clickable file links** — click `file.py:42` in terminal output to open it in the editor.

### Code Editor
- **CodeMirror 6** with syntax highlighting for 50+ languages.
- **Minimap**, breadcrumb navigation, and auto-save toggle.
- **Lint gutter** for real-time diagnostics.
- **Multi-tab** — open multiple files with a VS Code-like tab bar.

### Command Palette
- Press `Cmd+P` to fuzzy-search all files in your workspace.
- Recent files, recursive search, keyboard navigation.

### File Browser
- Navigate your project tree with a sidebar file explorer.
- Right-click context menu: create, rename, delete files and folders.
- Inline rename on double-click.

### Workspace Control Panel
- **Terminal list** with live status (running, exited, agent, model).
- **View modes**: Focus (single terminal), Split (terminal + editor), Grid (card overview).
- **Token usage** dashboard with per-model breakdown.

### Orchestrator (Kanban View)
- Type one high-level goal.
- The orchestrator splits it into sub-tasks and dispatches them to your terminals.
- Live split cards update as agents work.

### Git Integration
- Branch name and dirty file count in the status bar.
- Auto-refreshes every 30 seconds.

### Remote Control (Optional)
- Control tto from **WhatsApp** (via OpenWA) or **Telegram**.
- Send terminal commands, check status, get task notifications.
- All remote vars are optional — tto works perfectly with nothing set.

---

## Quick Start

### Prerequisites

- **macOS** (ARM64 or x86_64) or **Windows** (x64)
- [Node.js](https://nodejs.org/) v18+
- [Rust](https://www.rust-lang.org/tools/install) (via rustup)
- [Python](https://www.python.org/) 3.11+
- Xcode Command Line Tools (macOS): `xcode-select --install`

### Install Dependencies

```bash
# Frontend
cd frontend && npm install && cd ..

# Backend
python3 -m venv venv
source venv/bin/activate
pip install fastapi uvicorn[standard] pydantic aiohttp websockets psutil
```

### Run in Development

```bash
# Terminal 1: Start the backend sidecar
cd backend && python3 main.py

# Terminal 2: Start the Tauri dev server
cd frontend && npm run tauri:dev
```

### Build for Production

```bash
cd frontend
npx tauri build
```

Output:
- **macOS**: `target/release/bundle/macos/tto.app` + `target/release/bundle/dmg/tto_0.1.0_aarch64.dmg`
- **Windows**: `target\release\bundle\msi\tto_0.1.0_x64-setup.exe`

> **Important:** Always use `npx tauri build` (not `cargo build`) to ensure frontend assets are embedded into the binary.

---

## Project Structure

```
tto-web/
├── frontend/               # React + Vite + Tauri desktop app
│   ├── src/
│   │   ├── App.tsx              # Main app layout & state management
│   │   ├── components/          # 27 React components
│   │   │   ├── TerminalWorkspace   # Terminal viewport (left panel)
│   │   │   ├── CodeEditor          # CodeMirror 6 editor with minimap
│   │   │   ├── CommandPalette      # Cmd+P fuzzy file search
│   │   │   ├── FileBrowser         # Sidebar file explorer
│   │   │   ├── SplitView           # Resizable split panels
│   │   │   ├── GitStatusBadge      # Branch + dirty count
│   │   │   ├── KanbanBoard         # Orchestrator board
│   │   │   ├── WorkspaceBar        # Top toolbar & view switcher
│   │   │   └── ...                 # StatsBar, TokenUsage, Toast, etc.
│   │   ├── terminal/           # Terminal engine (xterm.js, PTY bridge)
│   │   ├── api/                # Backend API client
│   │   ├── hooks/              # React hooks (useTerminals, etc.)
│   │   ├── styles.css          # Hand-written CSS (dark theme, 7 themes)
│   │   └── workspace.ts        # Workspace state & responsive grid
│   ├── src-tauri/             # Rust Tauri 2 engine
│   │   ├── src/
│   │   │   ├── lib.rs              # App setup, sidecar lifecycle
│   │   │   ├── ipc.rs              # Tauri commands (terminal CRUD)
│   │   │   ├── sidecar.rs          # Python backend auto-launcher
│   │   │   ├── relay.rs            # Command relay (backend → PTY)
│   │   │   └── terminal/           # PTY manager, scheduler, render
│   │   └── Cargo.toml
│   └── tauri.conf.json        # Tauri configuration
│
├── backend/                 # Python FastAPI sidecar
│   ├── main.py                  # API server (port 8765)
│   ├── config.py                # Environment configuration
│   ├── remote/                  # Remote control layer
│   │   ├── telegram.py          # Telegram bot transport
│   │   ├── openwa_client.py     # WhatsApp via OpenWA
│   │   ├── safety.py            # Command classification & blocking
│   │   ├── parser.py            # Natural language command parser
│   │   └── service.py           # Command execution engine
│   └── ...
│
├── agent/                   # WebSocket agent (optional)
├── scripts/                 # Utility scripts (OpenWA, etc.)
├── build-scripts/           # Platform-specific build helpers
├── .github/workflows/       # CI/CD (macOS, Windows, universal)
├── BUILD.md                 # Build guide for all platforms
├── INSTRUCTION_GUIDE.md     # Comprehensive usage documentation
└── SECURITY_REVIEW.md       # Security audit & remediation log
```

---

## API Endpoints

The FastAPI sidecar runs on `http://localhost:8765` and exposes:

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Server health check |
| GET | `/api/terminals` | List all active terminal sessions |
| GET | `/api/files` | Browse filesystem (with `?path=`) |
| GET | `/api/file` | Read file content |
| PUT | `/api/file` | Write/update file content |
| POST | `/api/file/create` | Create new file |
| POST | `/api/file/rename` | Rename or move file |
| DELETE | `/api/file/delete` | Delete file or empty directory |
| POST | `/api/dir/create` | Create directory (recursive) |
| DELETE | `/api/dir/delete` | Delete directory (recursive) |
| GET | `/api/git/status` | Git branch + changed files |
| GET | `/api/git/branch` | Current git branch name |
| POST | `/api/task` | Create or update task |
| GET | `/api/tasks` | List tasks for a session |
| GET | `/api/token-usage` | Token usage across sessions |
| WS | `/ws/terminal/{tty}` | Real-time terminal I/O stream |
| WS | `/ws/command-relay` | Backend → PTY command relay |

---

## CI/CD

GitHub Actions workflows are included for automated builds:

| Workflow | Trigger | Output |
|----------|---------|--------|
| `build-macos.yml` | Push to `main` | macOS `.app` + `.dmg` |
| `build-windows.yml` | Push to `main` | Windows `.msi` + `.exe` |
| `build-all.yml` | Manual dispatch | Build for all platforms |

### Building on Windows

Windows builds must run on a Windows machine (or CI). Cross-compilation from macOS is not supported due to Windows SDK requirements.

---

## Configuration

All configuration is via environment variables. See [`.env.example`](.env.example) for the full list.

| Variable | Default | Description |
|----------|---------|-------------|
| `TTO_REMOTE_ENABLED` | `false` | Enable remote control subsystem |
| `OPENWA_ENABLED` | `false` | Enable WhatsApp transport |
| `TTO_TELEGRAM_ENABLED` | `false` | Enable Telegram bot transport |
| `OPENWA_BASE_URL` | `http://127.0.0.1:2785` | OpenWA service URL |
| `OPENWA_API_KEY` | — | OpenWA authentication key |
| `TELEGRAM_BOT_TOKEN` | — | Telegram bot token from @BotFather |
| `TTO_REMOTE_RATE_LIMIT` | `30` | Max commands per sender per minute |

---

## Security

tto executes shell commands by design — that's the product. Security measures focus on **containing** that power:

- **CORS lockdown** — localhost/Tauri allowlist only (no `*`)
- **WebSocket Origin guards** — rejects cross-origin socket connections
- **Shell injection prevention** — all user input is validated and `shlex.quote()`-d
- **Path containment** — file operations restricted to `$HOME` with symlink resolution
- **Remote command classifier** — chain-aware safety analysis (BLOCKS `rm -rf`, `eval`, pipe-to-shell)

See [SECURITY_REVIEW.md](SECURITY_REVIEW.md) for the full audit.

---

## Themes

7 built-in themes, switchable at runtime:

| Theme | Style |
|-------|-------|
| Void | Pure dark (default) |
| Neon Tokyo | Cyberpunk neon accents |
| Synthwave | Retro purple/pink |
| Dracula | Classic Dracula palette |
| Carbon | IBM Carbon dark |
| Obsidian | Deep blue-black |
| Paper | Light theme |

All themes use CSS custom properties — change one value to restyle the entire app.

---

## Documentation

- [BUILD.md](BUILD.md) — Build guide for macOS and Windows
- [INSTRUCTION_GUIDE.md](INSTRUCTION_GUIDE.md) — Comprehensive usage documentation
- [SECURITY_REVIEW.md](SECURITY_REVIEW.md) — Security audit and remediation log
- [.env.example](.env.example) — Environment variable reference

---

## License

MIT License. See [LICENSE](LICENSE) for details.

---

<div align="center">

**Built by [kennethaman0891](https://github.com/kennethaman0891)**

*Stop tabbing between 30 terminals. Start orchestrating.*

</div>
