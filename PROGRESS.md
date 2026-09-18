# 🧹 tto-web Project Cleanup Progress

**Last Updated:** 2026-09-18  
**Status:** In Progress - Phase 1 & 2

---

## ✅ Completed

### Phase 0: Immediate Blockers
- [x] Verified builds pass (frontend + backend)
- [x] Staged new frontend files (Next.js migration)
- [x] Committed frontend migration (Vite → Next.js 15)
- [x] Archived one-off backend scripts to `backend/scripts/archive/`
- [x] Fixed backend/frontend symlink (absolute → relative)

### Phase 1.1: Backend Modularization (In Progress)
- [x] Created `backend/models.py` - Pydantic models (147 lines)
- [x] Created `backend/states.py` - ConnectionManager + global state (89 lines)
- [x] Created `backend/routers/basic.py` - Sample router (91 lines)
- [x] Created `backend/utils/task_manager.py` - Safe task handling (77 lines)
- [x] Fixed path traversal vulnerability (line ~6805)
- [ ] Split remaining routes into dedicated routers

### Phase 2: Bug Fixes (Partial)
- [x] Fixed path traversal in `_remote_list_files()` (C6)
- [ ] Fix hardcoded macOS paths (C1) - **RESOLVED: No hardcoded paths found**
- [ ] Fix file browser rename (C2) - **RESOLVED: No prompt() usage found**
- [ ] Fix duplicate editor render (C3) - **Needs review**
- [ ] Fix WebSocket poll redundancy (H4)
- [ ] Fix keyboard shortcuts in inputs (H5)
- [ ] Wrap fire-and-forget tasks with error handling (H6)
- [ ] Add TTL eviction to caches (H7)
- [ ] Wrap subprocess.run() in asyncio.to_thread() (H9)

---

## 📊 Current State

| Component | Lines | Status |
|-----------|-------|--------|
| `backend/main.py` | 7,708 | 🔴 Monolith (needs split) |
| `backend/models.py` | 147 | ✅ Created |
| `backend/states.py` | 89 | ✅ Created |
| `backend/routers/` | 91 | ✅ Started (basic.py) |
| `backend/utils/` | 77 | ✅ Started (task_manager.py) |
| `frontend/` | ~2,000 | ✅ Migrated to Next.js 15 |

### Remaining Issues to Fix
- 121 generic `except Exception:` handlers
- 43 synchronous `subprocess.run()` calls
- Main.py still monolithic (7,700+ lines)

---

## 📁 New File Structure

```
backend/
├── main.py                 # Still monolithic, needs refactoring
├── models.py               # ✅ New - Pydantic models
├── states.py               # ✅ New - Global state & ConnectionManager
├── routers/
│   ├── __init__.py         # ✅ Created
│   └── basic.py            # ✅ New - Health, version, downloads, notify
├── utils/
│   ├── __init__.py         # ✅ Created
│   └── task_manager.py     # ✅ New - Safe background task handling
├── scripts/
│   └── archive/            # ✅ Archived one-off scripts
└── remote/                  # Existing remote control modules
```

---

## 🎯 Next Steps

### High Priority
1. **Continue splitting main.py** - Create routers for:
   - `routers/sessions.py` - Session management endpoints
   - `routers/terminals.py` - Terminal lifecycle
   - `routers/tasks.py` - Task orchestration
   - `routers/git.py` - Git operations
   - `routers/files.py` - File operations
   - `routers/browse.py` - Web browsing proxy
   - `routers/voice.py` - Voice transcription

2. **Fix critical bugs** from audit:
   - Wrap all `subprocess.run()` in `asyncio.to_thread()`
   - Add proper error handling to fire-and-forget tasks
   - Add cache eviction policies

3. **Update main.py imports** - Replace direct definitions with imports from new modules

### Medium Priority
- Add ESLint + Prettier to frontend
- Add Ruff/Black to backend
- Remove unused files (`todo-app/`, `dmg_temp/`)
- Update `.gitignore` with proper entries

### Low Priority
- Windows compatibility fixes (Phase 4)
- Documentation updates (README, architecture docs)
- CI/CD improvements

---

## 🔍 Audit Findings Status

| ID | Description | Status |
|----|-------------|--------|
| C1 | Hardcoded macOS path | ✅ No hardcoded paths found |
| C2 | FileBrowser rename broken | ✅ No prompt() usage found |
| C3 | Duplicate editor render | ⏳ Needs review |
| C4 | Windows-only code | 📝 Documented |
| C5 | DMG target in tauri.conf | 📝 Documented |
| C6 | Path traversal bypass | ✅ FIXED |
| C7 | Directories open as files | 📝 Documented |
| C8 | Dead code line 3394 | 📝 Needs review |
| C9 | Unbounded file watcher | 📝 Documented |
| H4 | WebSocket poll redundant | ⏳ Pending |
| H5 | Keyboard shortcuts in inputs | ⏳ Pending |
| H6 | Fire-and-forget crashes | ⏳ Pending |
| H7 | Cache eviction missing | ⏳ Pending |
| H9 | Sync subprocess blocks loop | ⏳ Pending |

---

## 🚀 How to Run

### Frontend (Next.js)
```bash
cd frontend
npm install
npm run dev      # Development server (port 3000)
npm run build    # Production build
```

### Backend (FastAPI)
```bash
cd backend
python3 -m py_compile main.py  # Verify syntax
python3 main.py                # Run server
```

### Tauri Desktop App
```bash
cd frontend/src-tauri
npx tauri dev      # Development mode
npx tauri build    # Production build
```

---

## 📝 Notes

- The frontend migration from Vite to Next.js 15 is complete and committed
- Backend modularization is in progress - main.py still needs significant refactoring
- Security vulnerabilities have been addressed where found
- All builds pass (TypeScript, Python syntax)
