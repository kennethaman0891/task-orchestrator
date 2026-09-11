#!/usr/bin/env bash
# Rebuild + reinstall tto.app reliably.
#
# IMPORTANT: `cargo build --release` only refreshes `target/release/tto`.
# The `.app` bundle under `target/release/bundle/macos/` is a STALE artifact
# from the last `tauri build` — copying it straight to /Applications ships
# yesterday's binary. This script always pushes the FRESH binary into the
# bundle and into /Applications, re-signs ad-hoc, and relaunches the app.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"          # frontend/
TAURI="$ROOT/src-tauri"
APP=/Applications/tto.app

# 1. Frontend bundle (white-screen-safe: no terser, minify off).
echo "── vite build ──"
(cd "$ROOT" && npx vite build)

# 2. Rust release build (re-embeds `dist/` via tauri::generate_context!).
echo "── cargo build --release ──"
(cd "$TAURI" && cargo build --release)

BIN="$TAURI/target/release/tto"

# 3. Refresh the binary in BOTH the internal bundle and /Applications.
echo "── installing binary ──"
cp "$BIN" "$TAURI/target/release/bundle/macos/tto.app/Contents/MacOS/tto"
cp "$BIN" "$APP/Contents/MacOS/tto"

# 4. Re-sign (cp breaks the ad-hoc signature).
echo "── codesign ──"
codesign --force --deep --sign - "$APP"

# 5. Restart: kill old app + sidecar, relaunch fresh.
echo "── restarting tto ──"
pkill -f "tto.app/Contents/MacOS/tto" 2>/dev/null || true
pkill -f "backend/main.py" 2>/dev/null || true
sleep 2
open "$APP"

echo "── done. new pid: ──"
sleep 5
ps aux | grep "tto.app/Contents/MacOS/tto" | grep -v grep | awk '{print $2, $9}'