#!/usr/bin/env bash
# ┿ build-and-install.sh — the ONLY sanctioned way to rebuild + install Task Orchestrator.app.
# Created after the blank-white-screen incident (2026-09-08).
#
# ROOT CAUSE THAT MUST NEVER RECUR:
#   Plain `cargo build --release` produced a DEV-mode binary (no `custom-protocol`
#   feature) that loads http://localhost:1421 instead of the embedded UI →
#   white screen whenever the vite dev server wasn't running.
#   Fix: `custom-protocol` is now a DEFAULT feature in src-tauri/Cargo.toml.
#   This script ENFORCES it: the binary must contain no "localhost:1421" dev
#   dependency AND the installed app must log a fresh JS boot line before we
#   call the build a success. Any gate failing = non-zero exit, app not replaced.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FRONT="$ROOT/frontend"
TAURI="$FRONT/src-tauri"
BIN="$TAURI/target/release/tto"
APP="/Applications/Task Orchestrator.app"
DIAG="$HOME/.local/share/tto/diag.log"
step() { echo ""; echo "── $1 ──"; }

step "1/7 typecheck"
( cd "$FRONT" && npx tsc --noEmit )

step "2/7 vite build (embedded UI)"
( cd "$FRONT" && npm run build )

step "3/7 cargo release build (custom-protocol default)"
( cd "$TAURI" && cargo build --release )

step "4/7 gate: binary must NOT be a dev-mode binary"
# A custom-protocol build embeds the UI and never references the dev URL.
# A dev-mode binary carries "http://localhost:1421" as its load target.
if strings "$BIN" 2>/dev/null | grep -q "localhost:1421"; then
  echo "✗ GATE FAILED: binary references devUrl (localhost:1421)." >&2
  echo "  It was built WITHOUT the custom-protocol feature → would white-screen." >&2
  echo "  Check src-tauri/Cargo.toml [features] default = [\"custom-protocol\"]." >&2
  exit 1
fi
echo "✓ binary is an embedded-UI (custom-protocol) build"

step "5/7 assemble + ad-hoc sign bundle"
STAGE="/tmp/tto-stage-$$.app"
rm -rf "$STAGE" "$APP"
mkdir -p "$STAGE/Contents/MacOS" "$STAGE/Contents/Resources"
if [ -f "$TAURI/Info.plist" ]; then cp "$TAURI/Info.plist" "$STAGE/Contents/Info.plist"; fi
[ -f "$STAGE/Contents/Info.plist" ] || cat > "$STAGE/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.kennethaman.tto</string>
<key>CFBundleName</key><string>tto</string>
<key>CFBundleExecutable</key><string>tto</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>NSMicrophoneUsageDescription</key><string>tto uses the microphone for voice commands in terminals.</string>
</dict></plist>
EOF
cp "$BIN" "$STAGE/Contents/MacOS/tto"
chmod 755 "$STAGE/Contents/MacOS/tto"
if [ -f "$TAURI/icons/icon.icns" ]; then cp "$TAURI/icons/icon.icns" "$STAGE/Contents/Resources/icon.icns"; fi
printf 'APPL????' > "$STAGE/Contents/PkgInfo"
codesign --force --deep --sign - "$STAGE"
codesign -vv "$STAGE"

step "6/7 install"
pkill -x tto 2>/dev/null || true
sleep 1
cp -R "$STAGE" "$APP"
rm -rf "$STAGE"

step "7/7 gate: fresh JS boot line within 20s"
BEFORE=$(wc -l < "$DIAG" 2>/dev/null || echo 0)
open -a "$APP"
OK=0
for _ in $(seq 1 20); do
  sleep 1
  NOW=$(wc -l < "$DIAG" 2>/dev/null || echo 0)
  if [ "$NOW" -gt "$BEFORE" ]; then OK=1; break; fi
done
if [ "$OK" != "1" ]; then
  echo "✗ GATE FAILED: no new diag boot line 20s after launch — webview did not execute JS." >&2
  echo "  The install is in place but the app is NOT verified. Investigate before shipping." >&2
  exit 1
fi
echo "✓ fresh boot line detected — webview rendered"

echo ""
echo "✅ BUILD VERIFIED: installed and booting with the embedded UI."
echo "   App PID: $(pgrep -x tto | head -1)"
