//! Phase 0 terminal spike: a minimal cross-platform PTY session manager.
//!
//! On Windows `portable-pty` resolves to ConPTY; on Unix to `openpty`. The same
//! code therefore works everywhere, which is what lets the Rust core stay
//! platform-agnostic (per the AgentPanel plan).
//!
//! Each session spawns a shell, streams its output to the frontend over a Tauri
//! `Channel`, and accepts keystrokes / resizes back via commands. Output bytes
//! are base64-framed so partial UTF-8 / ANSI sequences can't be corrupted in
//! transit; xterm.js reassembles and decodes the byte stream itself.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::thread;

use base64::Engine;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, State};

/// Emitted to the frontend when a PTY's child exits on its own (not via
/// `pty_close`). Drives the "agent finished" status + notification.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyExit {
    session_id: u32,
    code: Option<u32>,
}

/// One live terminal session: the master side (for resize), a writer (for
/// keystrokes), the child handle, and its pid (to kill the whole process tree
/// on close — agents spawn subprocesses that `child.kill()` alone would leak).
struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
    pid: Option<u32>,
}

/// Kill a process and all its descendants. On Windows `child.kill()` only
/// terminates the direct shell, so we use `taskkill /T` to take the tree.
#[cfg(windows)]
fn kill_process_tree(pid: u32) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut cmd = std::process::Command::new("taskkill");
    cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.output();
}
/// On Unix the PTY child is a session leader (portable-pty calls `setsid`), so
/// its pid IS its process-group id. Negating it sends the signal to the whole
/// group — every subprocess the agent spawned — in a single call.
#[cfg(unix)]
fn kill_process_tree(pid: u32) {
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
    }
}

/// App-wide PTY state, registered via `.manage()`.
#[derive(Default)]
pub struct PtyManager {
    /// Serializes spawns: ConPTY can stall an output pipe on concurrent spawn.
    spawn_lock: Mutex<()>,
    /// `Arc` so the per-session reader thread can claim the session on EOF to
    /// report the child's exit (see `pty_spawn`).
    sessions: Arc<Mutex<HashMap<u32, PtySession>>>,
    next_id: Mutex<u32>,
}

/// Pick the default shell. This is the real default for fresh installs: the
/// frontend stores "" ("System default") until the user picks a shell, and
/// passes null here.
fn default_shell() -> CommandBuilder {
    #[cfg(windows)]
    {
        CommandBuilder::new("powershell.exe")
    }
    #[cfg(not(windows))]
    {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "bash".to_string());
        CommandBuilder::new(shell)
    }
}

/// Build the environment for the spawned shell: colour-capability defaults with
/// any user-provided vars taking precedence.
///
/// xterm.js is a 256-colour / truecolor terminal on every platform, but a GUI
/// app launched from Finder/Dock on macOS inherits no `TERM`. Programs that gate
/// colour on `TERM`/`COLORTERM` (Node CLIs like Claude Code, via the
/// `supports-color` library) then detect "no colour" and render monochrome, even
/// though simpler `isatty()`-only tools still colour. Seed `TERM`/`COLORTERM`
/// here so those programs advertise colour; a value the user set in Settings
/// (terminal env) overrides the default.
fn build_spawn_env(user: Option<HashMap<String, String>>) -> HashMap<String, String> {
    let mut env = HashMap::from([
        ("TERM".to_string(), "xterm-256color".to_string()),
        ("COLORTERM".to_string(), "truecolor".to_string()),
    ]);
    if let Some(vars) = user {
        for (k, v) in vars {
            if !k.trim().is_empty() {
                env.insert(k, v);
            }
        }
    }
    env
}

/// Open a new PTY, spawn a shell, and stream its output over `on_output`.
/// Returns an opaque session id used by the other commands.
#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    state: State<'_, PtyManager>,
    cwd: Option<String>,
    rows: u16,
    cols: u16,
    shell: Option<String>,
    env: Option<HashMap<String, String>>,
    on_output: Channel<String>,
) -> Result<u32, String> {
    // Hold the spawn lock across openpty + spawn (ConPTY race mitigation).
    let _guard = state.spawn_lock.lock().map_err(|e| e.to_string())?;

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("openpty failed: {e}"))?;

    let mut cmd = match shell {
        Some(s) if !s.trim().is_empty() => CommandBuilder::new(s),
        _ => default_shell(),
    };
    if let Some(dir) = cwd.filter(|d| !d.is_empty()) {
        cmd.cwd(dir);
    }
    for (k, v) in build_spawn_env(env) {
        cmd.env(k, v);
    }

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("spawn failed: {e}"))?;
    let pid = child.process_id();
    // Drop the slave so the only handle keeping the pty open is the master;
    // otherwise the reader never sees EOF when the child exits.
    drop(pair.slave);

    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("clone reader failed: {e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("take writer failed: {e}"))?;

    let id = {
        let mut n = state.next_id.lock().map_err(|e| e.to_string())?;
        *n += 1;
        *n
    };

    // Insert the session BEFORE starting the reader, so a fast-exiting child
    // can't race the reader's EOF cleanup ahead of the session existing.
    state.sessions.lock().map_err(|e| e.to_string())?.insert(
        id,
        PtySession {
            master: pair.master,
            writer,
            child,
            pid,
        },
    );

    // Reader thread: pump bytes -> base64 -> frontend until EOF, then report the
    // child's exit. On EOF we claim the session and `wait()` for its code; if it
    // was already removed (pty_close took it) the close was intentional, so we
    // stay silent — "agent finished" only fires on a natural exit.
    let channel = on_output.clone();
    let sessions = Arc::clone(&state.sessions);
    thread::spawn(move || {
        let mut reader = reader;
        let mut buf = [0u8; 8192];
        let engine = base64::engine::general_purpose::STANDARD;
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break, // EOF: child exited
                Ok(n) => {
                    if channel.send(engine.encode(&buf[..n])).is_err() {
                        break; // frontend channel gone
                    }
                }
                Err(_) => break,
            }
        }
        let exited = sessions.lock().ok().and_then(|mut s| s.remove(&id));
        if let Some(mut session) = exited {
            let code = session.child.wait().ok().map(|s| s.exit_code());
            let _ = app.emit("pty-exit", PtyExit { session_id: id, code });
        }
    });

    Ok(id)
}

/// Resolve PATH from a login shell (useful on macOS GUI launches where PATH is
/// often minimal compared to Terminal.app).
///
/// Off the main thread: a login shell can take seconds to start, or wait for something.
#[tauri::command]
pub async fn detect_login_path(shell: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || login_path(shell))
        .await
        .map_err(|e| e.to_string())?
}

fn login_path(shell: Option<String>) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let shell_path = shell
            .filter(|s| !s.trim().is_empty())
            .or_else(|| std::env::var("SHELL").ok())
            .unwrap_or_else(|| "/bin/zsh".to_string());
        let output = Command::new(shell_path)
            .args(["-l", "-c", "printf %s \"$PATH\""])
            .output()
            .map_err(|e| format!("failed to run login shell: {e}"))?;
        if !output.status.success() {
            return Err("login shell returned a non-zero exit status".to_string());
        }
        let path = String::from_utf8(output.stdout)
            .map_err(|e| format!("login PATH output was not valid UTF-8: {e}"))?;
        let path = path.trim().to_string();
        if path.is_empty() {
            return Err("login shell PATH was empty".to_string());
        }
        Ok(path)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = shell;
        Err("login PATH detection is only supported on macOS".to_string())
    }
}

/// Forward keystrokes (already UTF-8) from xterm to the shell.
#[tauri::command]
pub fn pty_write(state: State<'_, PtyManager>, id: u32, data: String) -> Result<(), String> {
    let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    if let Some(session) = sessions.get_mut(&id) {
        session
            .writer
            .write_all(data.as_bytes())
            .map_err(|e| e.to_string())?;
        session.writer.flush().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Whether a program, rather than the shell itself, is in front in the terminal.
#[cfg(unix)]
fn foreground_busy(session: &PtySession) -> Option<bool> {
    // The shell is a session leader, so its pid is also its process group.
    let shell = i32::try_from(session.pid?).ok()?;
    Some(session.master.process_group_leader()? != shell)
}
/// ConPTY has no foreground process group.
#[cfg(not(unix))]
fn foreground_busy(_session: &PtySession) -> Option<bool> {
    None
}

/// `Some(false)` when only the shell is left in the terminal, `Some(true)` when it
/// runs a program, and `None` when the system can't say.
#[tauri::command]
pub fn pty_foreground_busy(state: State<'_, PtyManager>, id: u32) -> Option<bool> {
    foreground_busy(state.sessions.lock().ok()?.get(&id)?)
}

/// Resize the PTY when the xterm viewport changes.
#[tauri::command]
pub fn pty_resize(
    state: State<'_, PtyManager>,
    id: u32,
    rows: u16,
    cols: u16,
) -> Result<(), String> {
    let sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    if let Some(session) = sessions.get(&id) {
        session
            .master
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Close a session and kill its child process.
#[tauri::command]
pub fn pty_close(state: State<'_, PtyManager>, id: u32) -> Result<(), String> {
    if let Some(mut session) = state.sessions.lock().map_err(|e| e.to_string())?.remove(&id) {
        if let Some(pid) = session.pid {
            kill_process_tree(pid);
        }
        let _ = session.child.kill();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn looks_up_the_login_path_off_the_calling_thread() {
        use std::future::Future;
        use std::os::unix::fs::PermissionsExt;
        use std::task::{Context, Waker};
        let shell = std::env::temp_dir().join(format!("agentpanel_slow_shell_{}", std::process::id()));
        std::fs::write(&shell, "#!/bin/sh\nsleep 1\nprintf /slow/bin\n").unwrap();
        std::fs::set_permissions(&shell, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut lookup = Box::pin(detect_login_path(Some(shell.to_string_lossy().into_owned())));
        let first = lookup.as_mut().poll(&mut Context::from_waker(Waker::noop()));
        assert!(first.is_pending(), "it waited for the shell");
        assert_eq!(tauri::async_runtime::block_on(lookup), Ok("/slow/bin".to_string()));
        let _ = std::fs::remove_file(&shell);
    }

    #[test]
    fn seeds_color_env_when_user_env_absent() {
        let env = build_spawn_env(None);
        assert_eq!(env.get("TERM").map(String::as_str), Some("xterm-256color"));
        assert_eq!(env.get("COLORTERM").map(String::as_str), Some("truecolor"));
    }

    #[test]
    fn seeds_color_env_alongside_user_vars() {
        let user = HashMap::from([("PATH".to_string(), "/opt/bin".to_string())]);
        let env = build_spawn_env(Some(user));
        assert_eq!(env.get("TERM").map(String::as_str), Some("xterm-256color"));
        assert_eq!(env.get("COLORTERM").map(String::as_str), Some("truecolor"));
        assert_eq!(env.get("PATH").map(String::as_str), Some("/opt/bin"));
    }

    #[test]
    fn user_term_overrides_the_default() {
        let user = HashMap::from([
            ("TERM".to_string(), "screen-256color".to_string()),
            ("COLORTERM".to_string(), String::new()),
        ]);
        let env = build_spawn_env(Some(user));
        assert_eq!(env.get("TERM").map(String::as_str), Some("screen-256color"));
        // An explicit empty value still wins — the user chose to blank it.
        assert_eq!(env.get("COLORTERM").map(String::as_str), Some(""));
    }

    #[cfg(unix)]
    #[test]
    fn tells_the_shell_from_a_program_in_front() {
        use std::time::{Duration, Instant};

        let pair = native_pty_system().openpty(PtySize::default()).unwrap();
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.arg("-i");
        let child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        // Read the output, or the shell could block on a full terminal.
        let mut reader = pair.master.try_clone_reader().unwrap();
        thread::spawn(move || std::io::copy(&mut reader, &mut std::io::sink()));
        let mut session = PtySession {
            writer: pair.master.take_writer().unwrap(),
            master: pair.master,
            pid: child.process_id(),
            child,
        };
        let becomes = |session: &PtySession, busy: bool| {
            let deadline = Instant::now() + Duration::from_secs(20);
            while foreground_busy(session) != Some(busy) {
                assert!(Instant::now() < deadline, "never became {busy}");
                thread::sleep(Duration::from_millis(20));
            }
        };

        becomes(&session, false);
        // The shell drops what is typed while it is still starting, so type it again
        // until it runs. Each one ends by itself.
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut typed: Option<Instant> = None;
        while foreground_busy(&session) != Some(true) {
            assert!(Instant::now() < deadline, "sleep never ran");
            if typed.map_or(true, |at| at.elapsed() > Duration::from_secs(1)) {
                session.writer.write_all(b"sleep 0.5\n").unwrap();
                typed = Some(Instant::now());
            }
            thread::sleep(Duration::from_millis(20));
        }
        becomes(&session, false);
        kill_process_tree(session.pid.unwrap());
        let _ = session.child.wait();
    }
}
