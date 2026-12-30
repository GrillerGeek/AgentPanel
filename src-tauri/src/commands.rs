//! Tauri command surface for repositories and worktrees (the frontend's API
//! into the Rust core).

use std::collections::HashMap;
use std::path::Path;
use std::process::Command;

use tauri::{AppHandle, State};

use crate::diff;
use crate::git;
use crate::gh;
use crate::model::{DiffBase, DiffFile, PrInfo, PushTarget, RemovalCheck, Repository, Uncommitted, UncommittedFile, Worktree, WorktreeStatus};
use crate::publish;
use crate::store::{self, AppStore};

/// On Windows, prevent a console window from flashing for the editor subprocess.
#[cfg(windows)]
fn configure_no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}
#[cfg(not(windows))]
fn configure_no_window(_cmd: &mut Command) {}

/// Launch an external editor CLI (e.g. `code`, `cursor`) on `path`. Spawns and
/// returns immediately — never waits on the child, so a slow-starting editor
/// (or one that stays open) can't block the UI.
///
/// Windows spawns `command` directly (with a `.cmd`/`.bat` fallback) instead of
/// going through `cmd /C`: hand-rolled `cmd /C` requires manual escaping, and
/// `cmd.exe`'s parsing of `&`/`|`/etc. differs from `CommandLineToArgvW`, so a
/// space-free path containing a shell metacharacter (e.g. `...\main&calc`) could
/// reach `cmd` unquoted and run the suffix as a second command. A direct spawn
/// also fails immediately when the editor CLI is missing or misspelled — with
/// `cmd /C`, `cmd.exe` itself always spawns successfully, so a typo'd command
/// silently did nothing (no toast, no editor, no signal). Rust >= 1.77 spawns
/// `.cmd`/`.bat` shims (like `code.cmd`) with safe, automatic argument escaping,
/// so this still covers npm-style CLI shims without shelling out.
#[tauri::command]
pub fn open_in_editor(command: String, path: String) -> Result<(), String> {
    if command.trim().is_empty() {
        return Err("editor command is empty".into());
    }

    #[cfg(windows)]
    {
        let mut cmd = Command::new(&command);
        cmd.arg(&path);
        configure_no_window(&mut cmd);
        let mut last_err = match cmd.spawn() {
            Ok(_) => return Ok(()),
            Err(e) => e,
        };

        // Fallback: retry as a `.cmd`/`.bat` shim, but only when `command`
        // doesn't already carry an extension on its final segment (so we don't
        // turn `code.exe` into `code.exe.cmd`, or misfire on a path-qualified
        // command that simply couldn't be found).
        let final_segment = command.rsplit(['\\', '/']).next().unwrap_or(&command);
        let has_extension = final_segment.rsplit_once('.').is_some();
        if !has_extension {
            let mut fallback = Command::new(format!("{command}.cmd"));
            fallback.arg(&path);
            configure_no_window(&mut fallback);
            match fallback.spawn() {
                Ok(_) => return Ok(()),
                Err(e) => last_err = e,
            }
        }

        Err(format!("failed to launch \"{command}\": {last_err}"))
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new(&command);
        cmd.arg(&path);
        cmd.spawn().map_err(|e| format!("failed to launch \"{command}\": {e}"))?;
        Ok(())
    }
}

/// Add a folder as a repository: detect git vs plain folder, dedupe by path,
/// and persist.
#[tauri::command]
pub fn add_repository(
    app: AppHandle,
    store: State<'_, AppStore>,
    path: String,
) -> Result<Repository, String> {
    let p = Path::new(&path);
    if !p.is_dir() {
        return Err(format!("not a directory: {path}"));
    }
    let name = p
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());
    let repo = Repository {
        id: path.clone(),
        path: path.clone(),
        name,
        is_git: git::is_git_repository(p),
        default_branch: None,
        remote: None,
    };

    let mut repos = store.repos.lock().map_err(|e| e.to_string())?;
    if !repos.iter().any(|r| r.id == repo.id) {
        repos.push(repo.clone());
        store::save(&app, &repos)?;
    }
    Ok(repo)
}

#[tauri::command]
pub fn list_repositories(store: State<'_, AppStore>) -> Result<Vec<Repository>, String> {
    Ok(store.repos.lock().map_err(|e| e.to_string())?.clone())
}

#[tauri::command]
pub fn remove_repository(
    app: AppHandle,
    store: State<'_, AppStore>,
    id: String,
) -> Result<(), String> {
    let mut repos = store.repos.lock().map_err(|e| e.to_string())?;
    repos.retain(|r| r.id != id);
    store::save(&app, &repos)
}

/// Persist a new sidebar order. `ids` is the full order the frontend shows;
/// see `apply_order` for how stale or partial lists are handled.
#[tauri::command]
pub fn reorder_repositories(
    app: AppHandle,
    store: State<'_, AppStore>,
    ids: Vec<String>,
) -> Result<(), String> {
    let mut repos = store.repos.lock().map_err(|e| e.to_string())?;
    *repos = apply_order(std::mem::take(&mut *repos), &ids);
    store::save(&app, &repos)
}

/// Reorder `repos` to follow `ids`. Unknown ids are ignored, and repos missing
/// from `ids` keep their relative order at the end — so a stale list from the
/// frontend can never drop a repository.
fn apply_order(mut repos: Vec<Repository>, ids: &[String]) -> Vec<Repository> {
    let mut ordered = Vec::with_capacity(repos.len());
    for id in ids {
        if let Some(i) = repos.iter().position(|r| &r.id == id) {
            ordered.push(repos.remove(i));
        }
    }
    ordered.extend(repos);
    ordered
}

/// List a repository's worktrees. Plain folders get one synthesized "main"
/// worktree so the UI treats them uniformly with git repos.
#[tauri::command]
pub async fn list_worktrees(
    store: State<'_, AppStore>,
    repo_id: String,
) -> Result<Vec<Worktree>, String> {
    let repo = crate::remote_projects::repository(&store, &repo_id)?;
    if repo.remote.is_some() { return crate::remote_projects::worktrees(&repo).await; }
    let (path, id, is_git) = repo_handle(&store, &repo_id)?;
    if is_git {
        // git subprocess — keep it off the main/UI thread (see worktree_status).
        let (p, i) = (path.clone(), id.clone());
        tauri::async_runtime::spawn_blocking(move || git::list_worktrees(&p, &i))
            .await
            .map_err(|e| e.to_string())?
    } else {
        Ok(vec![Worktree {
            id: format!("folder:{path}"),
            repo_id: id,
            path,
            name: "main".to_string(),
            branch: None,
            is_primary: true,
            remote: None,
        }])
    }
}

/// Look up a repository's (path, id, is_git) without holding the store lock
/// across the git subprocess call.
fn repo_handle(store: &State<'_, AppStore>, repo_id: &str) -> Result<(String, String, bool), String> {
    let repos = store.repos.lock().map_err(|e| e.to_string())?;
    let repo = repos.iter().find(|r| r.id == repo_id).ok_or("repository not found")?;
    require_local(repo)?;
    Ok((repo.path.clone(), repo.id.clone(), repo.is_git))
}

pub(crate) fn require_local(repo: &Repository) -> Result<(), String> {
    if repo.remote.is_some() || repo.id.starts_with("remote:") { return Err("This operation is not enabled for remote repositories".into()); }
    Ok(())
}

/// Which local branch a new worktree starts from: the explicitly requested
/// one, else the repo's saved default, else `None` (= primary checkout HEAD).
fn resolve_base_branch(requested: Option<&str>, saved: Option<&str>) -> Option<String> {
    requested
        .map(str::trim)
        .filter(|b| !b.is_empty())
        .or(saved)
        .map(String::from)
}

/// Local branch names of a repository (for the "based on" picker).
#[tauri::command]
pub fn list_branches(store: State<'_, AppStore>, repo_id: String) -> Result<Vec<String>, String> {
    let (repo_path, _, is_git) = repo_handle(&store, &repo_id)?;
    if !is_git {
        return Ok(Vec::new());
    }
    git::list_branches(&repo_path)
}

/// Create a new worktree on a new branch, started from `base` (or the repo's
/// saved default branch, or HEAD when neither is set). A given `base` is
/// remembered as the repo's default for next time. The worktree is placed in
/// a sibling `<repo>-worktrees/<branch>` directory so it stays out of the
/// main tree. Returns the refreshed worktree list.
///
/// An existing branch is refused with `git::BRANCH_EXISTS` unless `use_existing`
/// is set, which opens it as it is and leaves the saved default branch alone.
///
/// Like `worktree_status`, this stays off the main thread: a checkout can be slow.
#[tauri::command]
pub async fn create_worktree(
    app: AppHandle,
    store: State<'_, AppStore>,
    repo_id: String,
    branch: String,
    base: Option<String>,
    use_existing: Option<bool>,
) -> Result<Vec<Worktree>, String> {
    let use_existing = use_existing.unwrap_or(false);
    let (repo_path, id, is_git) = repo_handle(&store, &repo_id)?;
    if !is_git {
        return Err("not a git repository".into());
    }
    let branch = branch.trim().to_string();
    if branch.is_empty() {
        return Err("branch name is required".into());
    }
    let saved = {
        let repos = store.repos.lock().map_err(|e| e.to_string())?;
        repos.iter().find(|r| r.id == id).and_then(|r| r.default_branch.clone())
    };
    let base = resolve_base_branch(base.as_deref(), saved.as_deref());

    let repo = Path::new(&repo_path);
    let parent = repo.parent().ok_or("repository has no parent directory")?;
    let repo_name = repo
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "repo".to_string());
    let safe_branch = branch.replace(['/', '\\', ':'], "-");
    let wt_dir = parent.join(format!("{repo_name}-worktrees")).join(&safe_branch);

    let (start, repo_id) = (base.clone(), id.clone());
    let worktrees = tauri::async_runtime::spawn_blocking(move || {
        git::add_worktree(&repo_path, &wt_dir.to_string_lossy(), &branch, start.as_deref(), use_existing)?;
        git::list_worktrees(&repo_path, &repo_id)
    })
    .await
    .map_err(|e| e.to_string())??;

    if !use_existing && base != saved {
        let mut repos = store.repos.lock().map_err(|e| e.to_string())?;
        if let Some(repo) = repos.iter_mut().find(|r| r.id == id) {
            repo.default_branch = base;
        }
        store::save(&app, &repos)?;
    }
    Ok(worktrees)
}

/// Live status for a worktree path (branch/dirty/ahead/behind/last-commit),
/// polled by the UI.
///
/// `async` + `spawn_blocking` is load-bearing: this shells out to several `git`
/// subprocesses, and a *synchronous* Tauri command runs on the main (UI) thread,
/// which would freeze the window during a status poll. Running the blocking work
/// on a background thread keeps window move/resize smooth.
#[tauri::command]
pub async fn worktree_status(path: String) -> Result<WorktreeStatus, String> {
    tauri::async_runtime::spawn_blocking(move || git::worktree_status(&path))
        .await
        .map_err(|e| e.to_string())?
}

/// PR + CI status for the branch checked out at `path` (via gh). None if gh is
/// unavailable or there's no PR — the UI just shows nothing.
///
/// Like `worktree_status`, this MUST stay off the main thread: `gh` makes a
/// network round-trip (~1–2s), and blocking the UI thread on it freezes the
/// whole window (and, mid-drag, stalls desktop input behind it).
#[tauri::command]
pub async fn worktree_pr(path: String) -> Option<PrInfo> {
    tauri::async_runtime::spawn_blocking(move || gh::pr_info(&path))
        .await
        .unwrap_or(None)
}

/// Read-only preflight before asking permission to stop a checkout's terminals.
/// Lists the files that removal would lose.
#[tauri::command]
pub async fn check_worktree_removal(
    store: State<'_, AppStore>,
    repo_id: String,
    worktree_path: String,
) -> Result<RemovalCheck, String> {
    let (repo_path, _, _) = repo_handle(&store, &repo_id)?;
    tauri::async_runtime::spawn_blocking(move || publish::check_removal(&repo_path, &worktree_path))
        .await.map_err(|e| e.to_string())?
}

/// Remove a worktree (does not delete its branch). `accept_ignored` has the ignored
/// files that the user agreed to lose. Returns the refreshed list.
#[tauri::command]
pub async fn delete_worktree(
    store: State<'_, AppStore>,
    repo_id: String,
    worktree_path: String,
    accept_ignored: Vec<String>,
) -> Result<Vec<Worktree>, String> {
    let (repo_path, id, _) = repo_handle(&store, &repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        git::remove_worktree(&repo_path, &worktree_path, &accept_ignored)?;
        git::list_worktrees(&repo_path, &id)
    }).await.map_err(|e| e.to_string())?
}

/// Every file changed in a worktree relative to the review base.
///
/// Like `worktree_status`, this MUST stay off the main thread: it shells out to
/// `git` several times and reads every untracked file, and the review panel
/// refreshes on every file-watcher event, precisely while an agent is writing.
#[tauri::command]
pub async fn worktree_diff(path: String, base: Option<String>) -> Result<Vec<DiffFile>, String> {
    tauri::async_runtime::spawn_blocking(move || diff::diff_files(&path, base.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// What a worktree's review is compared with.
///
/// Off the main thread for the same reason as `worktree_diff`.
#[tauri::command]
pub async fn worktree_diff_base(path: String) -> Result<DiffBase, String> {
    tauri::async_runtime::spawn_blocking(move || diff::diff_base(&path))
        .await
        .map_err(|e| e.to_string())?
}

/// The unified patch for one file in a worktree.
///
/// Off the main thread for the same reason as `worktree_diff`.
#[tauri::command]
pub async fn worktree_file_patch(path: String, file: String, base: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || diff::diff_file_patch(&path, &file, base.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// The files that can be committed in a worktree.
///
/// Off the main thread for the same reason as `worktree_diff`.
#[tauri::command]
pub async fn worktree_uncommitted(path: String) -> Result<Uncommitted, String> {
    tauri::async_runtime::spawn_blocking(move || publish::uncommitted(&path))
        .await
        .map_err(|e| e.to_string())?
}

/// Commit some files of a worktree and return the short hash. `env` is what a terminal
/// gets, for the hooks.
///
/// Off the main thread, like `worktree_diff`: hooks can take minutes.
#[tauri::command]
pub async fn commit_files(
    path: String,
    files: Vec<String>,
    message: String,
    env: Option<HashMap<String, String>>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || publish::commit_files(&path, &files, &message, &env.unwrap_or_default()))
        .await
        .map_err(|e| e.to_string())?
}

/// `commit_files` for everything there is to commit, if that is still `listed` and
/// `branch` is still checked out.
#[tauri::command]
pub async fn commit_all_files(
    path: String,
    branch: String,
    listed: Vec<UncommittedFile>,
    message: String,
    env: Option<HashMap<String, String>>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || publish::commit_all(&path, &branch, &listed, &message, &env.unwrap_or_default()))
        .await
        .map_err(|e| e.to_string())?
}

/// Where `push_branch` would push a worktree's branch.
#[tauri::command]
pub async fn push_target(path: String) -> Result<PushTarget, String> {
    tauri::async_runtime::spawn_blocking(move || publish::push_target(&path))
        .await
        .map_err(|e| e.to_string())?
}

/// Push a worktree's branch to the target that the user confirmed.
///
/// Off the main thread, like `worktree_pr`, since it waits for the network.
#[tauri::command]
pub async fn push_branch(path: String, target: PushTarget, env: Option<HashMap<String, String>>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || publish::push_branch(&path, &target, &env.unwrap_or_default()))
        .await
        .map_err(|e| e.to_string())?
}

/// Every file git knows about in a worktree, for Quick Open.
///
/// Like `worktree_status`, this MUST stay off the main thread: it shells out to
/// `git` and a synchronous Tauri command would freeze the window while a large
/// repository is listed.
#[tauri::command]
pub async fn worktree_files(path: String) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || git::list_files(&path))
        .await
        .unwrap_or_default()
}

/// Whether an auto-update could actually be installed on this build.
///
/// Windows and macOS: always true. Linux: `tauri-plugin-updater` installs by
/// overwriting the file named by `$APPIMAGE`, which only an AppImage launch
/// sets. A `.deb` install can therefore download an update but never apply it,
/// so offering its users a "Restart now" button fails every time, forever.
#[tauri::command]
pub fn updater_supported() -> bool {
    #[cfg(target_os = "linux")]
    {
        std::env::var_os("APPIMAGE").is_some()
    }
    #[cfg(not(target_os = "linux"))]
    {
        true
    }
}

#[cfg(test)]
mod base_branch_tests {
    use super::resolve_base_branch;

    #[test]
    fn an_explicit_base_wins_over_the_saved_default() {
        assert_eq!(resolve_base_branch(Some(" develop "), Some("main")), Some("develop".into()));
    }

    #[test]
    fn falls_back_to_the_saved_default() {
        assert_eq!(resolve_base_branch(None, Some("main")), Some("main".into()));
        assert_eq!(resolve_base_branch(Some("  "), Some("main")), Some("main".into()));
    }

    #[test]
    fn nothing_set_means_head() {
        assert_eq!(resolve_base_branch(None, None), None);
    }
}

#[cfg(test)]
mod reorder_tests {
    use super::apply_order;
    use crate::model::Repository;

    fn repo(id: &str) -> Repository {
        Repository {
            id: id.into(),
            path: id.into(),
            name: id.into(),
            is_git: true,
            default_branch: None,
            remote: None,
        }
    }

    fn ids(repos: &[Repository]) -> Vec<&str> {
        repos.iter().map(|r| r.id.as_str()).collect()
    }

    fn order(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn follows_the_given_order() {
        let out = apply_order(vec![repo("a"), repo("b"), repo("c")], &order(&["c", "a", "b"]));
        assert_eq!(ids(&out), ["c", "a", "b"]);
    }

    #[test]
    fn unlisted_repos_are_kept_at_the_end() {
        let out = apply_order(vec![repo("a"), repo("b"), repo("c")], &order(&["b"]));
        assert_eq!(ids(&out), ["b", "a", "c"]);
    }

    #[test]
    fn unknown_and_duplicate_ids_are_ignored() {
        let out = apply_order(vec![repo("a"), repo("b")], &order(&["x", "b", "b", "a"]));
        assert_eq!(ids(&out), ["b", "a"]);
    }
}
