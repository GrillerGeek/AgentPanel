//! Filesystem watching for worktrees. On any change under a watched worktree, or
//! to the branches and HEADs of its repository,
//! we emit a throttled `worktrees-changed` event, which says which of the two it was;
//! the frontend debounces it into a status refresh. A slow poll on the frontend remains
//! as a safety net.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use notify::{recommended_watcher, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, Manager};

use crate::git;

/// The watcher in use. Setting one up takes a while and happens off the main
/// thread, so a later request can be ready first; each takes a number at the
/// start, and only the newest is kept. Generic for tests.
pub struct WatcherState<W = RecommendedWatcher> {
    newest: AtomicU64,
    watcher: Mutex<Option<W>>,
}

impl<W> Default for WatcherState<W> {
    fn default() -> Self {
        Self { newest: AtomicU64::new(0), watcher: Mutex::new(None) }
    }
}

impl<W> WatcherState<W> {
    fn begin(&self) -> u64 {
        self.newest.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Use `watcher`, unless another request began after `request`.
    fn finish(&self, request: u64, watcher: W) {
        let Ok(mut current) = self.watcher.lock() else { return };
        if self.newest.load(Ordering::SeqCst) == request {
            *current = Some(watcher);
        }
    }
}

/// Folders of derived files, which change a lot and aren't reviewed.
const IGNORED: [&str; 5] = ["node_modules", "target", "dist", ".next", "build"];

/// Ignore derived/noisy directories. Critically, ignoring `.git` breaks a
/// feedback loop: `git status` (run on every refresh) writes `.git/index`,
/// which would otherwise fire an event -> refresh -> write -> event -> ...
/// The exceptions are in `is_ref_path`.
fn is_ignored(path: &Path) -> bool {
    path.components().any(|c| c.as_os_str().to_str().is_some_and(|name| name == ".git" || IGNORED.contains(&name)))
}

/// Whether `path`, relative to a git directory, says where a branch, a remote's
/// branch or a worktree's HEAD is, or which remotes there are. Commits, resets,
/// checkouts, pushes and fetches write these; the commands that a refresh runs don't.
/// Folders count too: on Linux a new one is watched only after git has written the
/// first branch in it, so the folder is all that is noticed.
fn is_ref_path(path: &Path) -> bool {
    let parts: Vec<&str> = path.components().map(|c| c.as_os_str().to_str().unwrap_or_default()).collect();
    match parts.as_slice() {
        ["HEAD" | "packed-refs" | "config"] | ["worktrees", _, "HEAD"] => true,
        ["refs", "heads" | "remotes", rest @ ..] => !rest.last().is_some_and(|name| name.ends_with(".lock")),
        _ => false,
    }
}

/// `is_ref_path` for a full path, inside a directory named `.git`. One in an
/// ignored folder belongs to a dependency or a build, not to a worktree.
fn is_ref_change(path: &Path) -> bool {
    let mut parts = path.components();
    let found = parts.find_map(|c| c.as_os_str().to_str().filter(|name| *name == ".git" || IGNORED.contains(name)));
    found == Some(".git") && is_ref_path(parts.as_path())
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Change {
    Ref,
    File,
    Ignored,
}

struct Watched {
    worktrees: Vec<PathBuf>,
    /// Each repository's common git directory: `.git` in its main worktree, or
    /// the repository itself if it is bare.
    git_dirs: HashSet<PathBuf>,
}

impl Watched {
    /// Starts git, so keep it off the main thread.
    fn new(paths: &[String]) -> Self {
        Self {
            worktrees: paths.iter().map(PathBuf::from).collect(),
            git_dirs: paths.iter().filter_map(|p| git::common_dir(p)).collect(),
        }
    }

    fn classify(&self, path: &Path) -> Change {
        // A bare repository's directory needn't be called `.git`, and can have
        // worktrees inside it.
        let in_git_dir = self.git_dirs.iter().find_map(|dir| {
            let inside = path.strip_prefix(dir).ok()?;
            let in_worktree = self.worktrees.iter().any(|w| w != dir && w.starts_with(dir) && path.starts_with(w));
            (!in_worktree).then_some(inside)
        });
        if in_git_dir.map_or_else(|| is_ref_change(path), is_ref_path) {
            Change::Ref
        } else if in_git_dir.is_some() || is_ignored(path) {
            Change::Ignored
        } else {
            Change::File
        }
    }
}

/// Passes calls on to `emit`, at most one per `window`: the first at once, and those that
/// follow as one call at the end of the window, so that the last change of a burst is
/// noticed too.
fn throttled(window: Duration, emit: impl Fn() + Send + Sync + 'static) -> impl FnMut() + Send {
    let emit = Arc::new(emit);
    let mut last: Option<Instant> = None;
    // Set while a call waits for the end of the window.
    let waiting: Arc<Mutex<bool>> = Arc::default();
    move || {
        let mut is_waiting = waiting.lock().unwrap_or_else(PoisonError::into_inner);
        if *is_waiting {
            return;
        }
        let rest = last.map_or(Duration::ZERO, |at| window.saturating_sub(at.elapsed()));
        last = Some(Instant::now() + rest);
        if rest.is_zero() {
            drop(is_waiting);
            emit();
            return;
        }
        *is_waiting = true;
        let (emit, waiting) = (emit.clone(), waiting.clone());
        thread::spawn(move || {
            thread::sleep(rest);
            // First, so that a change from now on gets a call of its own.
            *waiting.lock().unwrap_or_else(PoisonError::into_inner) = false;
            emit();
        });
    }
}

/// Call `on_change` when files in the worktrees at `paths` change (`File`), or when
/// their branches do (`Ref`). Per-path watch errors are ignored (a path may have just been
/// removed).
fn watch(paths: &[String], on_change: impl Fn(Change) + Send + Sync + 'static) -> notify::Result<RecommendedWatcher> {
    let watched = Watched::new(paths);

    // The refs of a linked worktree are in the main repository, which needn't be
    // watched. Not all of it is: objects and logs change a lot.
    let mut targets: Vec<(PathBuf, RecursiveMode)> =
        watched.worktrees.iter().map(|w| (w.clone(), RecursiveMode::Recursive)).collect();
    for dir in &watched.git_dirs {
        targets.push((dir.clone(), RecursiveMode::NonRecursive));
        // All of it, as `refs/remotes` may not exist before the first push or fetch.
        targets.push((dir.join("refs"), RecursiveMode::Recursive));
        targets.push((dir.join("worktrees"), RecursiveMode::Recursive));
    }

    let on_change = Arc::new(on_change);
    let mut on_file = throttled(Duration::from_millis(400), {
        let on_change = on_change.clone();
        move || on_change(Change::File)
    });
    let mut watcher = recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        let changes: Vec<Change> = event.paths.iter().map(|p| watched.classify(p)).collect();
        if changes.contains(&Change::Ref) {
            // Never throttled: nothing may follow a commit, so skipping it would
            // leave the review out of date.
            on_change(Change::Ref);
        } else if changes.contains(&Change::File) {
            on_file();
        }
    })?;

    for (path, mode) in &targets {
        let _ = watcher.watch(path, *mode);
    }
    Ok(watcher)
}

/// (Re)configure the set of watched worktree paths. Recreates the watcher so the
/// watched set always matches the current worktrees.
///
/// Async commands needn't start in the order they were called, so the frontend
/// calls this again only when the last call has ended. After the page reloads, a
/// call from before can still be running; `WatcherState` handles that. The work
/// starts git, so it runs off the main thread.
#[tauri::command]
pub async fn set_watched_paths(app: AppHandle, paths: Vec<String>) -> Result<(), String> {
    let request = app.state::<WatcherState>().begin();
    tauri::async_runtime::spawn_blocking(move || {
        let handle = app.clone();
        let watcher = watch(&paths, move |change| {
            let _ = handle.emit("worktrees-changed", if change == Change::Ref { "refs" } else { "files" });
        })
        .map_err(|e| format!("cannot watch the worktrees: {e}"))?;
        app.state::<WatcherState>().finish(request, watcher);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;
    use std::sync::mpsc;

    #[test]
    fn commits_trigger_a_refresh_but_the_index_does_not() {
        assert!(is_ref_change(Path::new("/r/.git/HEAD")));
        assert!(is_ref_change(Path::new("/r/.git/refs/heads/feat/a")));
        assert!(is_ref_change(Path::new("/r/.git/worktrees/a/HEAD")));
        assert!(is_ref_change(Path::new("/r/.git/packed-refs")));
        assert!(is_ref_change(Path::new("/r/.git/config")));
        assert!(!is_ref_change(Path::new("/r/.git/index")));
        assert!(!is_ref_change(Path::new("/r/.git/refs/heads/a.lock")));
        assert!(is_ref_change(Path::new("/r/.git/refs/remotes/origin/main")));
        assert!(!is_ref_change(Path::new("/r/.git/refs/remotes/origin/main.lock")));
        assert!(is_ref_change(Path::new("/r/.git/refs/remotes")));
        for other in ["", "refs/tags/v1", "HEAD.lock", "worktrees/a", "worktrees/a/index", "logs/HEAD", "logs/refs/heads/a", "objects/ab/cd"] {
            assert!(!is_ref_change(&Path::new("/r/.git").join(other)), "{other}");
        }
        assert!(!is_ref_change(Path::new("/r/refs/heads/a")));
        for ignored in ["node_modules", "target", "dist", ".next", "build"] {
            let path = Path::new("/r").join(ignored).join("pkg/.git/HEAD");
            assert!(!is_ref_change(&path), "{ignored}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn finds_ref_changes_in_windows_paths() {
        assert!(is_ref_change(Path::new(r"C:\r\.git\refs\heads\feat\a")));
        assert!(is_ref_change(Path::new(r"C:/r/.git\worktrees\a\HEAD")));
        assert!(!is_ref_change(Path::new(r"C:\r\.git\worktrees\a\index")));
    }

    #[test]
    fn tells_refs_from_files_and_noise() {
        // A normal repository, and a bare one with a worktree inside it.
        let watched = Watched {
            worktrees: ["/r", "/bare", "/bare/wt"].map(PathBuf::from).to_vec(),
            git_dirs: ["/r/.git", "/bare"].map(PathBuf::from).into(),
        };
        let kind = |p: &str| watched.classify(Path::new(p));
        assert_eq!(kind("/r/src/a.ts"), Change::File);
        assert_eq!(kind("/r/node_modules/a.js"), Change::Ignored);
        assert_eq!(kind("/r/.git/index"), Change::Ignored);
        assert_eq!(kind("/r/.git/refs/heads/build"), Change::Ref);
        assert_eq!(kind("/bare/refs/heads/a"), Change::Ref);
        assert_eq!(kind("/bare/worktrees/wt/index"), Change::Ignored);
        assert_eq!(kind("/bare/wt/src/a.ts"), Change::File);
    }

    #[test]
    fn the_last_event_of_a_burst_is_passed_on_at_its_end() {
        let (tx, rx) = mpsc::channel();
        let mut event = throttled(Duration::from_millis(400), move || { let _ = tx.send(()); });
        for _ in 0..3 {
            event();
        }
        assert!(rx.try_recv().is_ok(), "the first at once");
        assert!(rx.try_recv().is_err(), "the others not yet");
        assert!(rx.recv_timeout(Duration::from_secs(10)).is_ok(), "then those after it");
        assert!(rx.recv_timeout(Duration::from_secs(1)).is_err(), "together");
        event();
        assert!(rx.try_recv().is_ok(), "at once again after a pause");
    }

    #[test]
    fn an_older_call_that_ends_last_does_not_replace_a_newer_one() {
        let state = WatcherState::<&str>::default();
        let older = state.begin();
        let newer = state.begin();
        state.finish(newer, "newer");
        state.finish(older, "older");
        assert_eq!(*state.watcher.lock().unwrap(), Some("newer"));
    }

    #[test]
    fn a_commit_in_a_linked_worktree_is_noticed_and_an_index_write_is_not() {
        let base = std::env::temp_dir().join(format!("agentpanel_watch_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (repo, wt) = (base.join("repo"), base.join("wt"));
        std::fs::create_dir_all(&repo).unwrap();
        let git = |dir: &Path, args: &[&str]| {
            let out = Command::new("git").arg("-C").arg(dir)
                .args(["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "core.autocrlf=false"]).args(args).output().unwrap();
            assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        };
        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["commit", "--allow-empty", "-m", "init"]);
        git(&repo, &["worktree", "add", "-b", "feat/a", &wt.to_string_lossy()]);
        std::fs::write(wt.join("a.txt"), "a\n").unwrap();
        git(&wt, &["add", "."]);

        git(&repo, &["remote", "add", "origin", "."]);

        let (tx, rx) = mpsc::channel();
        let _watcher = watch(&[wt.to_string_lossy().into_owned()], move |change| { let _ = tx.send(change); }).unwrap();
        // Events from before can still arrive. They come in order, so wait for a new one
        // first; how long that takes depends on the computer.
        let settle = || {
            std::fs::write(wt.join("marker.txt"), "x").unwrap();
            assert!(rx.recv_timeout(Duration::from_secs(10)).is_ok(), "a file is noticed");
            while rx.recv_timeout(Duration::from_secs(1)).is_ok() {}
        };
        let notices_refs = || std::iter::from_fn(|| rx.recv_timeout(Duration::from_secs(10)).ok()).any(|change| change == Change::Ref);
        settle();

        let index = repo.join(".git/worktrees/wt/index");
        std::fs::write(&index, std::fs::read(&index).unwrap()).unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(1)).is_err(), "the index is ignored");

        git(&wt, &["commit", "-m", "work"]);
        assert!(notices_refs(), "the commit is noticed");
        settle();

        // What a push or a fetch does, here the first one.
        git(&repo, &["update-ref", "refs/remotes/origin/main", "main"]);
        assert!(notices_refs(), "the remote branch is noticed");
        settle();

        // Everything that a refresh reads. An event from this would refresh forever.
        let path = wt.to_string_lossy();
        crate::diff::diff_files(&path, None).unwrap();
        crate::diff::diff_base(&path).unwrap();
        crate::diff::diff_file_patch(&path, "a.txt", None).unwrap();
        crate::git::worktree_status(&path).unwrap();
        crate::publish::uncommitted(&path).unwrap();
        crate::publish::push_target(&path).unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(1)).is_err(), "a refresh causes no other");
        let _ = std::fs::remove_dir_all(&base);
    }
}
