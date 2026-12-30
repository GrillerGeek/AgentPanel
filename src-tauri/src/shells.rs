//! Detect the interactive shells installed on this machine so Settings can offer
//! them by friendly name (e.g. "PowerShell 7" vs "Windows PowerShell") instead of
//! making the user remember executable names.
//!
//! Each entry carries the resolved absolute path, which is what gets handed to
//! `pty_spawn` — so picking "PowerShell 7" launches pwsh even when it isn't on
//! PATH, and there's no ambiguity between the two PowerShells.

use std::collections::HashMap;
use std::ffi::OsStr;
use std::io::ErrorKind;
use std::path::Path;
#[cfg(windows)]
use std::path::PathBuf;

use portable_pty::CommandBuilder;
use serde::Serialize;

use crate::herdr_executable::executable_file;

#[derive(Serialize, Clone)]
pub struct ShellInfo {
    /// Human-friendly name shown in Settings.
    pub label: String,
    /// Absolute path (or bare command) handed to the PTY.
    pub path: String,
}

#[cfg(windows)]
fn push_unique(out: &mut Vec<ShellInfo>, label: &str, path: PathBuf) {
    let p = path.to_string_lossy().to_string();
    if !out.iter().any(|s| s.path.eq_ignore_ascii_case(&p)) {
        out.push(ShellInfo {
            label: label.to_string(),
            path: p,
        });
    }
}

/// First existing file among `candidates`.
#[cfg(windows)]
fn first_existing(candidates: &[PathBuf]) -> Option<PathBuf> {
    candidates.iter().find(|p| p.is_file()).cloned()
}

/// Resolve an executable name against PATH (exact filename match).
#[cfg(windows)]
fn which(exe: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(exe))
        .find(|p| p.is_file())
}

#[cfg(windows)]
fn detect() -> Vec<ShellInfo> {
    let mut out: Vec<ShellInfo> = Vec::new();

    let sysroot = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
    let pf = std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".to_string());
    let pf86 =
        std::env::var("ProgramFiles(x86)").unwrap_or_else(|_| r"C:\Program Files (x86)".to_string());

    // PowerShell 7+ (pwsh) — the modern, cross-platform PowerShell. Listed first
    // so it's the obvious pick over the legacy Windows PowerShell below.
    if let Some(p) = which("pwsh.exe").or_else(|| {
        first_existing(&[
            PathBuf::from(format!(r"{pf}\PowerShell\7\pwsh.exe")),
            PathBuf::from(format!(r"{pf86}\PowerShell\7\pwsh.exe")),
        ])
    }) {
        push_unique(&mut out, "PowerShell 7", p);
    }

    // Windows PowerShell 5.1 (ships with Windows).
    let winps = PathBuf::from(format!(
        r"{sysroot}\System32\WindowsPowerShell\v1.0\powershell.exe"
    ));
    if winps.is_file() {
        push_unique(&mut out, "Windows PowerShell", winps);
    }

    // Command Prompt.
    let cmd = PathBuf::from(format!(r"{sysroot}\System32\cmd.exe"));
    if cmd.is_file() {
        push_unique(&mut out, "Command Prompt", cmd);
    }

    // Git Bash (from Git for Windows). NB: do NOT use a bare `which("bash.exe")`:
    // C:\Windows\System32\bash.exe is the WSL launcher, not Git Bash (WSL is its
    // own entry below). Resolve from the Git install dir instead — either a known
    // location or derived from git.exe on PATH (<git>\{cmd,bin}\git.exe →
    // <git>\bin\bash.exe).
    let git_bash = first_existing(&[
        PathBuf::from(format!(r"{pf}\Git\bin\bash.exe")),
        PathBuf::from(format!(r"{pf86}\Git\bin\bash.exe")),
    ])
    .or_else(|| {
        let git = which("git.exe")?;
        let root = git.parent()?.parent()?;
        let candidate = root.join("bin").join("bash.exe");
        candidate.is_file().then_some(candidate)
    });
    if let Some(p) = git_bash {
        push_unique(&mut out, "Git Bash", p);
    }

    // WSL (default distribution).
    let wsl = PathBuf::from(format!(r"{sysroot}\System32\wsl.exe"));
    if wsl.is_file() {
        push_unique(&mut out, "WSL", wsl);
    }

    // Nushell, if installed.
    if let Some(p) = which("nu.exe") {
        push_unique(&mut out, "Nushell", p);
    }

    out
}

#[cfg(not(windows))]
fn detect() -> Vec<ShellInfo> {
    let mut out: Vec<ShellInfo> = Vec::new();
    let mut add = |label: &str, path: &str| {
        if Path::new(path).is_file() && !out.iter().any(|s| s.path == path) {
            out.push(ShellInfo {
                label: label.to_string(),
                path: path.to_string(),
            });
        }
    };
    add("Bash", "/bin/bash");
    add("Zsh", "/bin/zsh");
    add("Fish", "/usr/bin/fish");
    add("sh", "/bin/sh");
    if let Ok(s) = std::env::var("SHELL") {
        if Path::new(&s).is_file() && !out.iter().any(|x| x.path == s) {
            out.push(ShellInfo {
                label: "Default ($SHELL)".to_string(),
                path: s,
            });
        }
    }
    out
}

/// List the interactive shells available on this machine, best-first.
#[tauri::command]
pub fn list_shells() -> Vec<ShellInfo> {
    detect()
}

/// Why `shell` can't be started, or None. Only looks at files; it never runs `shell`.
/// Finds it as `pty_spawn` does, given the same `env` from Settings.
///
/// Off the main thread: the path can be on a disk that is slow to answer.
#[tauri::command]
pub async fn check_shell(shell: String, env: HashMap<String, String>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut command = CommandBuilder::new(&shell);
        for (key, value) in env {
            command.env(key, value);
        }
        let path = command.get_env("PATH").unwrap_or_default();
        let extensions = if cfg!(windows) { command.get_env("PATHEXT").unwrap_or(OsStr::new(".EXE")) } else { OsStr::new("") };
        shell_problem(&shell, path, extensions)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// `path` is a list of folders, and `extensions` the ones Windows adds to a name, such as ".COM;.EXE".
/// An error means that it could not be found out.
fn shell_problem(shell: &str, path: &OsStr, extensions: &OsStr) -> Result<Option<String>, String> {
    let problem = |text: &str| Ok(Some(text.to_string()));
    let extensions = extensions.to_string_lossy();
    // The name itself first, then with each extension in place of its own.
    let candidates = |file: &Path| {
        let extended = extensions.split(';').map(|ext| ext.trim_start_matches('.')).filter(|ext| !ext.is_empty());
        std::iter::once(file.to_path_buf()).chain(extended.map(|ext| file.with_extension(ext))).collect::<Vec<_>>()
    };

    let file = Path::new(shell);
    if file.is_absolute() {
        let mut found = false;
        for candidate in candidates(file) {
            match executable_file(&candidate) {
                Ok(true) => return Ok(None),
                Ok(false) => found = true,
                Err(e) => match e.kind() {
                    ErrorKind::NotFound | ErrorKind::NotADirectory => {}
                    ErrorKind::PermissionDenied => found = true,
                    _ => return Err(e.to_string()),
                },
            }
        }
        return problem(if found { "This isn't a program that can be started." } else { "There is no program at this path." });
    }
    // It would be looked for in the folder of each terminal.
    if file.components().count() != 1 {
        return problem("Enter a full path, or the name of a program on PATH.");
    }
    let on_path = std::env::split_paths(path)
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| candidates(&dir.join(file)))
        .any(|candidate| executable_file(&candidate).unwrap_or(false));
    if on_path { Ok(None) } else { problem("There is no program with this name on PATH.") }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    /// A script that would leave a file named "ran" next to it.
    fn program(dir: &Path, name: &str, mode: u32) -> PathBuf {
        std::fs::create_dir_all(dir).unwrap();
        let file = dir.join(name);
        std::fs::write(&file, format!("#!/bin/sh\ntouch '{}'\n", dir.join("ran").display())).unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(mode)).unwrap();
        file
    }
    fn problem(shell: &str, path: &[&Path]) -> Option<String> {
        shell_problem(shell, &std::env::join_paths(path).unwrap(), OsStr::new("")).unwrap()
    }
    fn text(path: &Path) -> &str {
        path.to_str().unwrap()
    }

    #[test]
    fn accepts_a_full_path_to_a_program_and_never_runs_it() {
        let tmp = tempfile::tempdir().unwrap();
        let shell = program(tmp.path(), "my shell", 0o755);
        assert_eq!(problem(text(&shell), &[]), None);
        let link = tmp.path().join("link");
        std::os::unix::fs::symlink(&shell, &link).unwrap();
        assert_eq!(problem(text(&link), &[]), None);
        assert!(!tmp.path().join("ran").exists());
    }

    #[test]
    fn refuses_a_path_that_is_missing_or_not_a_program() {
        let tmp = tempfile::tempdir().unwrap();
        let shell = program(tmp.path(), "fish", 0o755);
        let plain = program(tmp.path(), "notes", 0o644);
        let missing = Some("There is no program at this path.".to_string());
        assert_eq!(problem(text(&tmp.path().join("fi")), &[]), missing);
        assert_eq!(problem(text(&shell.join("fi")), &[]), missing);
        let unusable = Some("This isn't a program that can be started.".to_string());
        assert_eq!(problem(text(&plain), &[]), unusable);
        assert_eq!(problem(text(tmp.path()), &[]), unusable);
    }

    #[test]
    fn finds_a_name_on_path_past_files_that_are_not_programs() {
        let tmp = tempfile::tempdir().unwrap();
        let (first, second) = (tmp.path().join("first"), tmp.path().join("second"));
        program(&first, "fish", 0o644);
        let missing = Some("There is no program with this name on PATH.".to_string());
        assert_eq!(problem("fish", &[&first]), missing);
        program(&second, "fish", 0o755);
        assert_eq!(problem("fish", &[&first, &second]), None);
        assert_eq!(problem("fi", &[&first, &second]), missing);
        assert_eq!(problem("fish", &[]), missing);
    }

    #[test]
    fn refuses_a_path_that_depends_on_the_folder_of_the_terminal() {
        let tmp = tempfile::tempdir().unwrap();
        program(&tmp.path().join("bin"), "fish", 0o755);
        for shell in ["bin/fish", "./fish", "~/fish"] {
            assert_eq!(problem(shell, &[tmp.path()]), Some("Enter a full path, or the name of a program on PATH.".to_string()));
        }
    }

    #[test]
    fn tries_the_extensions_of_windows() {
        let tmp = tempfile::tempdir().unwrap();
        let shell = program(tmp.path(), "pwsh.exe", 0o755);
        let check = |shell: &str| shell_problem(shell, tmp.path().as_os_str(), OsStr::new(".com;.exe")).unwrap();
        assert_eq!(check("pwsh"), None);
        assert_eq!(check("pwsh.exe"), None);
        assert_eq!(check(text(&shell.with_extension(""))), None);
        assert!(check("cmd").is_some());
    }

    #[tokio::test]
    async fn looks_on_the_path_from_settings() {
        let tmp = tempfile::tempdir().unwrap();
        program(tmp.path(), "agentpanel-test-shell", 0o755);
        let check = |env| check_shell("agentpanel-test-shell".into(), env);
        assert!(check(HashMap::new()).await.unwrap().is_some());
        assert_eq!(check(HashMap::from([("PATH".into(), text(tmp.path()).into())])).await.unwrap(), None);
    }
}
