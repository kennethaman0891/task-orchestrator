//! Native macOS Skydive module — permissions, emergency kill switch,
//! guarded screen capture, and allowlisted GUI automation.
//!
//! Uses direct macOS framework FFI (`ApplicationServices`, `CoreGraphics`) and
//! `std::process::Command` so the crate builds 100% offline with zero extra
//! crate dependencies.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

/// Global emergency kill switch for Skydive automation and screen capture.
static KILL_SWITCH: AtomicBool = AtomicBool::new(false);

/// Sensitive apps that Skydive GUI actions are hard-blocked from targeting.
const BLOCKED_APPS: &[&str] = &[
    "keychain access",
    "1password",
    "bitwarden",
    "system settings",
    "system preferences",
];

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> u8;
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkydivePermissions {
    /// One of `"granted" | "not_determined" | "denied" | "unknown"`.
    pub microphone: String,
    pub accessibility: bool,
    pub screen_recording: bool,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenCaptureResult {
    pub active_app: String,
    pub width: u32,
    pub height: u32,
    pub thumbnail_b64: Option<String>,
    pub timestamp_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuiActionRequest {
    pub action: String,
    #[serde(default)]
    pub app: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub allowlist: Vec<String>,
}

/// Internal setter used by both Tauri IPC and the sidecar command relay.
pub fn set_kill_switch_internal(killed: bool) -> bool {
    KILL_SWITCH.store(killed, Ordering::SeqCst);
    killed
}

/// Internal reader for the global kill switch.
pub fn is_killed_internal() -> bool {
    KILL_SWITCH.load(Ordering::SeqCst)
}

#[tauri::command]
pub fn skydive_set_kill_switch(killed: bool) -> bool {
    set_kill_switch_internal(killed)
}

#[tauri::command]
pub fn skydive_is_killed() -> bool {
    is_killed_internal()
}

#[cfg(target_os = "macos")]
fn is_accessibility_trusted() -> bool {
    // SAFETY: AXIsProcessTrusted takes no arguments and returns a C Boolean (u8).
    unsafe { AXIsProcessTrusted() != 0 }
}

#[cfg(not(target_os = "macos"))]
fn is_accessibility_trusted() -> bool {
    false
}

#[cfg(target_os = "macos")]
fn has_screen_recording_permission() -> bool {
    // SAFETY: CGPreflightScreenCaptureAccess takes no arguments and returns C bool.
    unsafe { CGPreflightScreenCaptureAccess() }
}

#[cfg(not(target_os = "macos"))]
fn has_screen_recording_permission() -> bool {
    false
}

fn chime_sound_spec(kind: &str) -> Option<(&'static str, &'static str)> {
    match kind {
        "orbital" => Some(("/System/Library/Sounds/Glass.aiff", "0.65")),
        "terminal" => Some(("/System/Library/Sounds/Tink.aiff", "0.55")),
        "stealth" => Some(("/System/Library/Sounds/Pop.aiff", "0.35")),
        "approval" => Some(("/System/Library/Sounds/Funk.aiff", "0.65")),
        "success" => Some(("/System/Library/Sounds/Hero.aiff", "0.60")),
        "kill" => Some(("/System/Library/Sounds/Basso.aiff", "0.75")),
        "none" => None,
        _ => None,
    }
}

#[tauri::command]
pub async fn skydive_play_chime(kind: String) -> Result<bool, String> {
    let normalized = kind.trim().to_lowercase();
    if normalized == "none" {
        return Ok(false);
    }
    let Some((path, volume)) = chime_sound_spec(&normalized) else {
        return Err(format!("Unsupported chime kind: {normalized}"));
    };

    #[cfg(target_os = "macos")]
    {
        tokio::task::spawn_blocking(move || {
            use std::path::Path;
            use std::process::{Command, Stdio};

            if !Path::new(path).exists() {
                return Err(format!("Chime sound file not found: {path}"));
            }

            let output = Command::new("/usr/bin/afplay")
                .args(["-v", volume, path])
                .stdin(Stdio::null())
                .output()
                .map_err(|e| format!("Failed to play chime '{normalized}': {e}"))?;

            if output.status.success() {
                return Ok(true);
            }

            let msg = String::from_utf8_lossy(&output.stderr).trim().to_string();
            eprintln!("[skydive] afplay failed for '{normalized}': {msg}");
            Err(format!("afplay failed ({}): {}", output.status, msg))
        })
        .await
        .map_err(|e| format!("Chime task failed: {e}"))?
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (path, volume);
        Ok(false)
    }
}

#[tauri::command]
pub fn skydive_check_permissions() -> SkydivePermissions {
    SkydivePermissions {
        microphone: "unknown".to_string(),
        accessibility: is_accessibility_trusted(),
        screen_recording: has_screen_recording_permission(),
        platform: std::env::consts::OS.to_string(),
    }
}

#[tauri::command]
pub fn skydive_request_permission(kind: String) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        use std::process::Command;

        match kind.as_str() {
            "accessibility" => {
                let _ = Command::new("open")
                    .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
                    .status();
                Ok(is_accessibility_trusted())
            }
            "screen_recording" => {
                // SAFETY: CGRequestScreenCaptureAccess takes no arguments and returns C bool.
                let granted = unsafe { CGRequestScreenCaptureAccess() };
                let _ = Command::new("open")
                    .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
                    .status();
                Ok(granted)
            }
            "microphone" => {
                let _ = Command::new("open")
                    .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
                    .status();
                Ok(false)
            }
            other => Err(format!("Unsupported permission kind: {other}")),
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        match kind.as_str() {
            "accessibility" | "screen_recording" | "microphone" => Ok(false),
            other => Err(format!("Unsupported permission kind: {other}")),
        }
    }
}

#[cfg(target_os = "macos")]
fn get_frontmost_app() -> String {
    use std::process::Command;

    Command::new("osascript")
        .args([
            "-e",
            r#"tell application "System Events" to get name of first application process whose frontmost is true"#,
        ])
        .output()
        .ok()
        .filter(|out| out.status.success())
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
        .unwrap_or_default()
}

#[cfg(not(target_os = "macos"))]
fn get_frontmost_app() -> String {
    String::new()
}

#[cfg(target_os = "macos")]
fn read_sips_dimensions(path: &std::path::Path) -> (u32, u32) {
    use std::process::Command;

    let Ok(out) = Command::new("sips")
        .args(["-g", "pixelWidth", "-g", "pixelHeight"])
        .arg(path)
        .output()
    else {
        return (0, 0);
    };
    if !out.status.success() {
        return (0, 0);
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut width = 0u32;
    let mut height = 0u32;
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(val) = trimmed.strip_prefix("pixelWidth:") {
            width = val.trim().parse().unwrap_or(0);
        } else if let Some(val) = trimmed.strip_prefix("pixelHeight:") {
            height = val.trim().parse().unwrap_or(0);
        }
    }
    (width, height)
}

#[tauri::command]
pub async fn skydive_capture_screen() -> Result<ScreenCaptureResult, String> {
    if is_killed_internal() {
        return Err("Killed by emergency stop".to_string());
    }

    tokio::task::spawn_blocking(capture_screen_blocking)
        .await
        .map_err(|e| format!("Screen capture task failed: {e}"))?
}

fn capture_screen_blocking() -> Result<ScreenCaptureResult, String> {
    if is_killed_internal() {
        return Err("Killed by emergency stop".to_string());
    }

    let timestamp_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let active_app = get_frontmost_app();

    #[cfg(target_os = "macos")]
    {
        use base64::Engine as _;
        use std::process::Command;

        if !has_screen_recording_permission() {
            return Ok(ScreenCaptureResult {
                active_app,
                width: 0,
                height: 0,
                thumbnail_b64: None,
                timestamp_ms,
            });
        }

        let tmp_path = std::env::temp_dir().join(format!(
            "tto-skydive-{}.jpg",
            uuid::Uuid::new_v4()
        ));

        let capture_ok = Command::new("screencapture")
            .args(["-x", "-t", "jpg"])
            .arg(&tmp_path)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);

        if !capture_ok || !tmp_path.exists() {
            let _ = std::fs::remove_file(&tmp_path);
            return Ok(ScreenCaptureResult {
                active_app,
                width: 0,
                height: 0,
                thumbnail_b64: None,
                timestamp_ms,
            });
        }

        let resize_ok = Command::new("sips")
            .args(["-Z", "640"])
            .arg(&tmp_path)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);

        let (width, height) = read_sips_dimensions(&tmp_path);
        let thumbnail_b64 = if resize_ok {
            std::fs::read(&tmp_path)
                .ok()
                .map(|bytes| base64::engine::general_purpose::STANDARD.encode(bytes))
        } else {
            None
        };

        let _ = std::fs::remove_file(&tmp_path);

        Ok(ScreenCaptureResult {
            active_app,
            width,
            height,
            thumbnail_b64,
            timestamp_ms,
        })
    }

    #[cfg(not(target_os = "macos"))]
    {
        Ok(ScreenCaptureResult {
            active_app,
            width: 0,
            height: 0,
            thumbnail_b64: None,
            timestamp_ms,
        })
    }
}

fn is_blocked_app(app: &str) -> bool {
    let lower = app.trim().to_lowercase();
    if lower.is_empty() {
        return false;
    }
    BLOCKED_APPS
        .iter()
        .any(|blocked| lower == *blocked || lower.contains(blocked))
}

fn is_in_allowlist(app: &str, allowlist: &[String]) -> bool {
    let target = app.trim();
    if target.is_empty() || allowlist.is_empty() {
        return false;
    }
    allowlist
        .iter()
        .any(|allowed| allowed.trim().eq_ignore_ascii_case(target))
}

#[cfg(target_os = "macos")]
fn escape_applescript_string(input: &str) -> Result<String, String> {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\r' | '\n' | '\0' => {
                return Err("Keystroke text cannot contain control characters".to_string());
            }
            c if c.is_control() => {
                return Err("Keystroke text cannot contain control characters".to_string());
            }
            c => out.push(c),
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn skydive_gui_action(action: GuiActionRequest) -> Result<String, String> {
    if is_killed_internal() {
        return Err("Killed by emergency stop".to_string());
    }

    tokio::task::spawn_blocking(move || execute_gui_action_blocking(action))
        .await
        .map_err(|e| format!("GUI action task failed: {e}"))?
}

fn execute_gui_action_blocking(req: GuiActionRequest) -> Result<String, String> {
    if is_killed_internal() {
        return Err("Killed by emergency stop".to_string());
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = req;
        Err("Skydive GUI actions are only supported on macOS".to_string())
    }

    #[cfg(target_os = "macos")]
    {
        use std::process::Command;

        match req.action.as_str() {
            "focus_app" => {
                let app = req
                    .app
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "Missing 'app' for focus_app action".to_string())?;

                if is_blocked_app(app) {
                    return Err(format!("Blocked sensitive app: {app}"));
                }
                if !is_in_allowlist(app, &req.allowlist) {
                    return Err(format!("App '{app}' is not in allowlist"));
                }

                let status = Command::new("open")
                    .args(["-a", app])
                    .status()
                    .map_err(|e| format!("Failed to focus app '{app}': {e}"))?;
                if !status.success() {
                    return Err(format!("Failed to focus app '{app}' (exit {status})"));
                }
                Ok(format!("Focused app: {app}"))
            }
            "open_url" => {
                let url = req
                    .url
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "Missing 'url' for open_url action".to_string())?;

                if !url.starts_with("http://") && !url.starts_with("https://") {
                    return Err("open_url only permits http:// or https:// URLs".to_string());
                }

                let status = Command::new("open")
                    .arg(url)
                    .status()
                    .map_err(|e| format!("Failed to open URL: {e}"))?;
                if !status.success() {
                    return Err(format!("Failed to open URL (exit {status})"));
                }
                Ok(format!("Opened URL: {url}"))
            }
            "keystroke" => {
                let target_app = match req.app.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                    Some(a) => a.to_string(),
                    None => get_frontmost_app(),
                };
                if target_app.is_empty() {
                    return Err("Could not determine target app for keystroke".to_string());
                }
                if is_blocked_app(&target_app) {
                    return Err(format!("Blocked sensitive app: {target_app}"));
                }
                if !is_in_allowlist(&target_app, &req.allowlist) {
                    return Err(format!("App '{target_app}' is not in allowlist"));
                }

                let text = req
                    .text
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "Missing 'text' for keystroke action".to_string())?;
                let escaped_text = escape_applescript_string(text)?;
                let escaped_app = escape_applescript_string(&target_app)?;

                // Verify the frontmost application at send time inside AppleScript to prevent
                // TOCTOU window-focus races from typing into blocked or non-allowlisted apps.
                let script = format!(
                    r#"tell application "System Events"
set frontApp to name of first application process whose frontmost is true
if (frontApp is not "{escaped_app}") then
  error "Frontmost app changed to " & frontApp
end if
keystroke "{escaped_text}"
end tell"#
                );
                let out = Command::new("osascript")
                    .args(["-e", &script])
                    .output()
                    .map_err(|e| format!("Failed to send keystroke: {e}"))?;
                if !out.status.success() {
                    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    return Err(format!("Keystroke failed: {stderr}"));
                }
                Ok(format!("Sent keystroke to {target_app}"))
            }
            other => Err(format!("Unsupported GUI action: {other}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocked_apps_are_rejected() {
        assert!(is_blocked_app("Keychain Access"));
        assert!(is_blocked_app("1password"));
        assert!(is_blocked_app("Bitwarden"));
        assert!(is_blocked_app("System Settings"));
        assert!(is_blocked_app("System Preferences"));
        assert!(!is_blocked_app("Visual Studio Code"));
    }

    #[test]
    fn allowlist_matching_is_case_insensitive() {
        let list = vec!["Safari".to_string(), "Cursor".to_string()];
        assert!(is_in_allowlist("safari", &list));
        assert!(is_in_allowlist("Cursor", &list));
        assert!(!is_in_allowlist("Terminal", &list));
        assert!(!is_in_allowlist("Safari", &[]));
    }

    #[test]
    fn kill_switch_roundtrip() {
        assert!(!set_kill_switch_internal(false));
        assert!(!is_killed_internal());
        assert!(set_kill_switch_internal(true));
        assert!(is_killed_internal());
        assert!(!set_kill_switch_internal(false));
    }

    #[test]
    fn chime_sound_spec_maps_known_presets() {
        assert_eq!(
            chime_sound_spec("orbital"),
            Some(("/System/Library/Sounds/Glass.aiff", "0.65"))
        );
        assert_eq!(
            chime_sound_spec("terminal"),
            Some(("/System/Library/Sounds/Tink.aiff", "0.55"))
        );
        assert_eq!(
            chime_sound_spec("stealth"),
            Some(("/System/Library/Sounds/Pop.aiff", "0.35"))
        );
        assert_eq!(
            chime_sound_spec("approval"),
            Some(("/System/Library/Sounds/Funk.aiff", "0.65"))
        );
        assert_eq!(
            chime_sound_spec("success"),
            Some(("/System/Library/Sounds/Hero.aiff", "0.60"))
        );
        assert_eq!(
            chime_sound_spec("kill"),
            Some(("/System/Library/Sounds/Basso.aiff", "0.75"))
        );
        assert_eq!(chime_sound_spec("none"), None);
        assert_eq!(chime_sound_spec("unknown"), None);
    }
}
