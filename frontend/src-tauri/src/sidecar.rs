//! Python sidecar lifecycle (auto-start / auto-stop).
//!
//! The FastAPI backend (tasks, token usage, file browser, LLM suggestions) is
//! spawned automatically on app launch when nothing is already serving on
//! 127.0.0.1:8765, and stopped on app exit — but ONLY when WE spawned it. An
//! externally-started server (e.g. `./start_server.sh`) is left alone.
//!
//! The frontend already retries its WebSocket every 3 s, so a freshly-spawned
//! sidecar (binds in ~1 s) is picked up automatically without any extra code.

use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU16, Ordering};
use std::time::Duration;

/// The port the sidecar is actually serving on. Normally 8765; when something
/// else refuses to vacate the port, the sidecar falls back to 8766 and this
/// is updated so every consumer (relay, IPC health, frontend via the
/// `sidecar_port` command) follows. Reset to the default at each launch so a
/// one-off fallback never sticks across app restarts.
pub static SIDECAR_PORT: AtomicU16 = AtomicU16::new(8765);

/// Current sidecar address as `host:port` (re-read each call).
pub fn sidecar_addr() -> String {
    format!("127.0.0.1:{}", SIDECAR_PORT.load(Ordering::Relaxed))
}

/// Check whether the process listening on `addr` is OUR FastAPI sidecar.
///
/// A plain TCP connect is NOT enough: any unrelated program can squat the
/// port (we once saw an orphaned `python -m http.server 8765` own it, which
/// made the whole UI — browser proxy, files, tasks — render that impostor's
/// 404 pages). The real sidecar answers `GET /api/health` with a JSON body
/// containing `"status":"ok"`; we require that before trusting the port.
pub fn is_real_sidecar(addr: &str) -> bool {
    let Ok(mut stream) = TcpStream::connect(addr) else {
        return false;
    };
    use std::io::{Read, Write};
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    if stream.write_all(b"GET /api/health HTTP/1.0\r\nHost: localhost\r\n\r\n").is_err() {
        return false;
    }
    // Read in a loop: uvicorn writes headers and body separately, so a single
    // read can return only the headers and miss the JSON health signature.
    // With HTTP/1.0 the server closes the connection after the response, so
    // the loop terminates quickly in every case.
    let mut body: Vec<u8> = Vec::with_capacity(256);
    let mut buf = [0u8; 512];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                body.extend_from_slice(&buf[..n]);
                if body.len() > 4096 || body.windows(8).any(|w| w == b"\"status\"") {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let text = String::from_utf8_lossy(&body);
    // Signature: HTTP OK + the health JSON marks it as the TTO sidecar.
    text.starts_with("HTTP/1.") && text.contains("\"status\"") && text.contains("ok")
}

/// True when the REAL sidecar (not an impostor) already answers on the port.
pub fn already_running() -> bool {
    is_real_sidecar(&format!("127.0.0.1:{}", SIDECAR_PORT.load(Ordering::Relaxed)))
}

/// Minimal HTTP GET against the sidecar (plain TCP, HTTP/1.0, body returned).
fn http_get(port: u16, path: &str) -> Option<String> {
    let mut stream = TcpStream::connect(format!("127.0.0.1:{port}")).ok()?;
    use std::io::{Read, Write};
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let req = format!("GET {path} HTTP/1.0\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).ok()?;
    let mut bytes: Vec<u8> = Vec::with_capacity(512);
    let mut buf = [0u8; 2048];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                bytes.extend_from_slice(&buf[..n]);
                if bytes.len() > 65536 {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    String::from_utf8_lossy(&bytes).into_owned().into()
}

/// macOS-TCC-protected path class: ~/Documents, ~/Desktop, ~/Downloads.
fn tcc_protected(path: &str) -> bool {
    ["/Documents/", "/Desktop/", "/Downloads/"]
        .iter()
        .any(|d| path.contains(d))
}

/// Minimal query-string escaping (paths sent to /api/files).
fn escape_query(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for b in path.bytes() {
        match b {
            b'%' => out.push_str("%25"),
            b' ' => out.push_str("%20"),
            b'#' => out.push_str("%23"),
            b'&' => out.push_str("%26"),
            b'?' => out.push_str("%3F"),
            b'+' => out.push_str("%2B"),
            _ => out.push(b as char),
        }
    }
    out
}

/// True when every workspace folder under a macOS-TCC-protected root is still
/// listable by the sidecar. A REAL sidecar that answers `/api/health` but
/// fails this is TCC-broken: it is usually an orphaned sidecar from a
/// previous app run carrying a stale macOS permission attribution, so macOS
/// answers "Permission denied" for ~/Documents / ~/Desktop / ~/Downloads.
/// Such a sidecar must be replaced by a fresh child spawned by the CURRENT
/// app instance (which re-attributes everything to this app/binary).
pub fn workspaces_listable() -> bool {
    let port = SIDECAR_PORT.load(Ordering::Relaxed);
    let Some(body) = http_get(port, "/api/workspaces") else {
        return false;
    };
    let mut ok = true;
    let mut rest = body.as_str();
    let marker = "\"projectPath\"";
    while let Some(idx) = rest.find(marker) {
        let after = &rest[idx + marker.len()..];
        let Some(colon) = after.find(':') else { break };
        let Some(open) = after[colon..].find('"') else { break };
        let val_start = colon + open + 1;
        let Some(close) = after[val_start..].find('"') else { break };
        let path = &after[val_start..val_start + close];
        if tcc_protected(path) {
            let probe = http_get(port, &format!("/api/files?path={}", escape_query(path)));
            match probe {
                Some(b) if !b.contains("Permission denied") => {}
                _ => ok = false,
            }
        }
        rest = &after[val_start + close..];
    }
    ok
}

/// Periodic supervisor tick: verify the sidecar answers health AND can still
/// list every TCC-protected workspace folder. When the sidecar is missing, an
/// impostor, or TCC-broken, reclaim the port and respawn a fresh child
/// attributed to THIS app instance. Returns the new child when one was
/// spawned (the caller stores it so it is stopped on app exit).
pub fn supervisor_tick() -> Option<Child> {
    if already_running() && workspaces_listable() {
        return None;
    }
    if already_running() {
        log("supervisor: sidecar answers health but workspace folders are permission-blocked — reclaiming");
    } else {
        log("supervisor: sidecar not healthy — reclaiming");
    }
    kill_stale_sidecars();
    let child = spawn_if_needed();
    if child.is_some() {
        log("supervisor: fresh sidecar respawned");
    } else {
        log("supervisor: respawn failed — will retry next tick");
    }
    child
}

/// Start the Python backend if it isn't running.
/// Returns `Some(child)` when we spawned it (the caller should kill it on app
/// exit), `None` when it was already running or spawn failed.
pub fn spawn_if_needed() -> Option<Child> {
    // Reset the fallback: a port override from a previous run must never
    // leak into this launch (state lives only for this process).
    SIDECAR_PORT.store(8765, Ordering::Relaxed);

    if already_running() {
        if workspaces_listable() {
            log("sidecar already running and workspaces listable — not spawning");
            return None;
        }
        log("sidecar answers health but workspace folders are permission-blocked — reclaiming port and respawning fresh");
        // Fall through: kill_stale_sidecars() below evicts the TCC-broken
        // orphan so we can spawn a child attributed to THIS app instance.
    }
    // Kill any orphaned sidecar processes from a previous crashed run. This
    // also evicts impostors: anything listening on the port that does not
    // pass the health identity check (the spawn path below then verifies the
    // REAL sidecar came up, falling back to 8766 if the port stays blocked).
    kill_stale_sidecars();

    let home = crate::home_dir();
    // Allow an override for non-default install locations.
    let base = PathBuf::from(
        std::env::var("TTO_WEB_HOME").unwrap_or_else(|_| format!("{}/tto-web", home.display())),
    );
    let backend_dir = base.join("backend");
    let script = backend_dir.join("main.py");

    // Locate the Python interpreter.
    // Unix: venv/bin/python or python3 on PATH.
    // Windows: venv\Scripts\python.exe or python / py on PATH.
    let python_unix = base.join("venv/bin/python");
    #[cfg(target_os = "windows")]
    let python_windows = base.join("venv\\Scripts\\python.exe");
    let python = {
        #[cfg(not(target_os = "windows"))]
        {
            if python_unix.exists() {
                python_unix
            } else {
                log("venv python not found — falling back to python3 on PATH");
                PathBuf::from("python3")
            }
        }
        #[cfg(target_os = "windows")]
        {
            if python_windows.exists() {
                python_windows
            } else if python_unix.exists() {
                python_unix // handle Unix-style paths if present
            } else {
                log("venv python not found — falling back to python/py on PATH");
                // Try both `python` and `py` launcher; pick whichever resolves.
                if Command::new("python").arg("--version").output().is_ok() {
                    PathBuf::from("python")
                } else if Command::new("py").arg("--version").output().is_ok() {
                    PathBuf::from("py")
                } else {
                    PathBuf::from("python") // will likely fail later with a clear error
                }
            }
        }
    };

    // Log sidecar stdout/stderr so failures are diagnosable. Re-opened per
    // spawn (default port + fallback) so no handle is moved twice.
    let log_path = home.join(".local/share/tto/sidecar.log");
    if let Some(parent) = log_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let open_log = || {
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
    };

    // Spawn the sidecar on `port` and wait up to 10 s for it to pass the
    // health identity check. Returns the child only on success, so the caller
    // stops exactly the process we verified. A child that dies during startup
    // (e.g. the port was still squatted) or never becomes healthy is killed.
    fn spawn_and_await(
        python: &PathBuf,
        script: &PathBuf,
        backend_dir: &PathBuf,
        port: &str,
        log_file: std::fs::File,
    ) -> Option<Child> {
        let mut child = match Command::new(python)
            .arg(script)
            .current_dir(backend_dir)
            .env("TTO_PORT", port)
            .stdout(Stdio::from(
                log_file
                    .try_clone()
                    .expect("clone sidecar.log handle"),
            ))
            .stderr(Stdio::from(log_file))
            .spawn()
        {
            Ok(c) => c,
            Err(e) => {
                log(&format!("failed to spawn sidecar on :{port}: {e}"));
                return None;
            }
        };
        for _ in 0..40 {
            if child.try_wait().map(|s| s.is_some()).unwrap_or(false) {
                log(&format!("sidecar process exited during startup on :{port}"));
                return None;
            }
            if is_real_sidecar(&format!("127.0.0.1:{port}")) {
                return Some(child);
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        // Never became healthy — kill it so we never leak a half-started
        // process holding resources.
        let _ = child.kill();
        let _ = child.wait();
        None
    }

    match open_log() {
        Ok(lf) => match spawn_and_await(&python, &script, &backend_dir, "8765", lf) {
            Some(c) => {
                log("sidecar health-verified on 127.0.0.1:8765");
                Some(c)
            }
            None => {
                log("sidecar not healthy on 8765 — retrying on port 8766");
                match open_log() {
                    Ok(lf2) => match spawn_and_await(&python, &script, &backend_dir, "8766", lf2) {
                        Some(c) => {
                            SIDECAR_PORT.store(8766, Ordering::Relaxed);
                            log("sidecar health-verified on fallback 127.0.0.1:8766");
                            Some(c)
                        }
                        None => {
                            log("sidecar failed on fallback port too");
                            None
                        }
                    },
                    Err(_) => {
                        log("could not open sidecar.log");
                        None
                    }
                }
            }
        },
        Err(_) => {
            log("could not open sidecar.log");
            None
        }
    }
}

/// True when something answers on 8765 but it is NOT our sidecar.
/// Best-effort graceful stop (SIGTERM / taskkill) for a sidecar we spawned.
pub fn stop(child: &mut Child) {
    #[cfg(not(target_os = "windows"))]
    {
        // `kill(1)` sends SIGTERM so the FastAPI app can run its shutdown hooks
        // (state flush) instead of being SIGKILLed.
        let _ = Command::new("kill").arg(child.id().to_string()).status();
    }
    #[cfg(target_os = "windows")]
    {
        // Windows has no SIGTERM; ask the OS to terminate the process directly.
        let _ = child.kill();
    }
    let _ = child.wait();
}

/// Kill any orphaned sidecar processes from a previous crashed run.
///
/// Unix: `lsof -ti :8765 -sTCP:LISTEN` → PIDs → `kill -TERM <pid>`.
/// Windows: `netstat -ano` parsed for LISTENING on :8765 → PIDs → `taskkill /F /PID`.
fn kill_stale_sidecars() {
    #[cfg(target_os = "windows")]
    {
        // Windows: parse netstat for the sidecar port and kill those PIDs.
        // We read the raw output and do our own parsing rather than depending on
        // any third-party crate. If anything is unparseable we no-op safely —
        // leaking one stale sidecar is worse than accidentally killing another
        // process, so we only act on lines that clearly look like a listening PID.
        let Ok(output) = Command::new("netstat")
            .args(["-ano"])
            .output()
        else {
            return;
        };
        let text = String::from_utf8_lossy(&output.stdout);
        // Each listening entry looks like:
        //   TCP    127.0.0.1:8765         0.0.0.0:0              LISTENING       12345
        for line in text.lines() {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() < 5 || !parts[1].ends_with(":8765") || parts[3] != "LISTENING" {
                continue;
            }
            let pid = match parts[4].parse::<u32>() {
                Ok(p) => p,
                Err(_) => continue,
            };
            log(&format!("killing stale sidecar pid {pid}"));
            let _ = Command::new("taskkill")
                .args(["/F", "/PID", &pid.to_string()])
                .output();
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
        return;
    }

    // Unix path (macOS / Linux). Cover both the default and fallback ports
    // (multiple -i flags are OR'd together).
    let Ok(output) = Command::new("lsof")
        .args(["-t", "-i", ":8765", "-i", ":8766", "-sTCP:LISTEN"])
        .output()
    else {
        return;
    };
    let stdout = String::from_utf8_lossy(&output.stdout);
    for line in stdout.lines() {
        let pid = line.trim();
        if pid.is_empty() {
            continue;
        }
        log(&format!("killing stale sidecar pid {pid}"));
        let _ = Command::new("kill").arg("-TERM").arg(pid).status();
    }
    // Brief pause to let SIGTERM propagate
    std::thread::sleep(std::time::Duration::from_millis(500));
}

fn log(msg: &str) {
    eprintln!("[sidecar] {msg}");
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let path = crate::home_dir().join(".local/share/tto/rust-diag.log");
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{ts} | {msg}");
    }
}
