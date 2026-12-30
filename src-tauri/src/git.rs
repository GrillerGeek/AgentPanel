//! Git worktree operations, implemented by shelling out to `git.exe`.
//!
//! `git` is a hard runtime requirement (worktrees need it), and the porcelain
//! output of `git worktree list` gives exact semantics that are stable across
//! git versions — more reliable here than libgit2's partial worktree API.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use crate::model::{Blocker, Worktree, WorktreeStatus};
use crate::publish;

/// On Windows, prevent a console window from flashing for each git subprocess.
#[cfg(windows)]
fn configure_no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}
#[cfg(not(windows))]
fn configure_no_window(_cmd: &mut Command) {}

fn git_command(repo: &str, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(repo).args(args);
    configure_no_window(&mut cmd);
    cmd
}

/// Run a command to completion, whatever its exit status.
fn output_of(mut cmd: Command) -> Result<Output, String> {
    cmd.output().map_err(|e| format!("failed to run git (is it on PATH?): {e}"))
}

/// stdout, or stderr as the error.
fn stdout_of(cmd: Command) -> Result<String, String> {
    let output = output_of(cmd)?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// Run `git -C <repo> <args...>` and return stdout, or stderr as the error.
fn run_git(repo: &str, args: &[&str]) -> Result<String, String> {
    stdout_of(git_command(repo, args))
}

/// `run_git` for what a refresh runs in the background. Git then doesn't save file
/// times in the index, whose lock could make a git command that an agent runs at
/// that moment fail.
fn run_git_unlocked(repo: &str, args: &[&str]) -> Result<String, String> {
    let mut cmd = git_command(repo, args);
    cmd.env("GIT_OPTIONAL_LOCKS", "0");
    stdout_of(cmd)
}

/// Repo-detection heuristic: a working tree has a `.git` entry
/// (dir, or a file for linked worktrees/submodules); a bare repo has the
/// HEAD/objects/refs trio at the top level.
pub fn is_git_repository(path: &Path) -> bool {
    if path.join(".git").exists() {
        return true;
    }
    path.join("HEAD").exists() && path.join("objects").exists() && path.join("refs").exists()
}

/// The git directory shared by all worktrees of the repository that `path` is in.
pub fn common_dir(path: &str) -> Option<PathBuf> {
    let out = run_git(path, &["rev-parse", "--git-common-dir"]).ok()?;
    // Relative to `path` in the main worktree.
    Some(Path::new(path).join(out.trim_end_matches(['\r', '\n'])))
}

fn make_worktree(repo_id: &str, path: String, branch: Option<String>, is_primary: bool) -> Worktree {
    let name = branch.clone().unwrap_or_else(|| {
        Path::new(&path)
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| path.clone())
    });
    Worktree {
        id: path.clone(),
        repo_id: repo_id.to_string(),
        path,
        name,
        branch,
        is_primary,
        remote: None,
    }
}

/// List a repository's worktrees. The first entry is always the primary
/// (main) working tree.
pub fn list_worktrees(repo_path: &str, repo_id: &str) -> Result<Vec<Worktree>, String> {
    let out = run_git(repo_path, &["worktree", "list", "--porcelain"])?;

    let mut worktrees = Vec::new();
    let mut cur_path: Option<String> = None;
    let mut cur_branch: Option<String> = None;
    let mut first = true;

    // Porcelain format: blocks separated by blank lines, each with a
    // `worktree <path>` line and optionally a `branch refs/heads/<name>` line
    // (absent when detached).
    let flush = |path: &mut Option<String>, branch: &mut Option<String>, first: &mut bool, out: &mut Vec<Worktree>| {
        if let Some(p) = path.take() {
            out.push(make_worktree(repo_id, p, branch.take(), *first));
            *first = false;
        }
    };

    for line in out.lines() {
        if line.is_empty() {
            flush(&mut cur_path, &mut cur_branch, &mut first, &mut worktrees);
        } else if let Some(rest) = line.strip_prefix("worktree ") {
            cur_path = Some(rest.to_string());
        } else if let Some(rest) = line.strip_prefix("branch ") {
            cur_branch = Some(rest.trim_start_matches("refs/heads/").to_string());
        }
    }
    // Final block may not be followed by a blank line.
    flush(&mut cur_path, &mut cur_branch, &mut first, &mut worktrees);

    Ok(worktrees)
}

/// Whether `branch` is a local branch. An error means git couldn't tell.
fn branch_exists(repo_path: &str, branch: &str) -> Result<bool, String> {
    let reference = format!("refs/heads/{branch}");
    let output = output_of(git_command(repo_path, &["show-ref", "--verify", "--quiet", &reference]))?;
    match output.status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err(String::from_utf8_lossy(&output.stderr).trim().to_string()),
    }
}

/// `add_worktree`'s error when the branch exists and that wasn't asked for. The
/// new-worktree form matches this exact text to offer opening the branch.
pub const BRANCH_EXISTS: &str = "branch-exists";

/// Create a new worktree at `new_path` on a new branch `branch`, started from
/// `base` (a local branch name) or, when `None`, from the primary checkout's
/// HEAD. With `use_existing`, check out the existing `branch` instead (its
/// history is what it is; `base` is ignored).
pub fn add_worktree(
    repo_path: &str,
    new_path: &str,
    branch: &str,
    base: Option<&str>,
    use_existing: bool,
) -> Result<(), String> {
    let mut args = vec!["worktree", "add"];
    match (branch_exists(repo_path, branch)?, use_existing) {
        (true, false) => return Err(BRANCH_EXISTS.into()),
        // Git would otherwise create it from a remote branch of the same name.
        (false, true) => return Err(format!("There is no local branch named \"{branch}\".")),
        (true, true) => args.extend(["--", new_path, branch]),
        (false, false) => {
            args.extend(["-b", branch, "--", new_path]);
            args.extend(base);
        }
    }
    run_git(repo_path, &args).map(|_| ())
}

/// Local branch names, sorted. Used to pick a base branch for new worktrees.
pub fn list_branches(repo_path: &str) -> Result<Vec<String>, String> {
    let out = run_git(
        repo_path,
        &["for-each-ref", "--sort=refname", "--format=%(refname:short)", "refs/heads"],
    )?;
    Ok(out.lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect())
}

/// The error when a worktree's folder is not there. The frontend matches this text.
pub const WORKTREE_GONE: &str = "worktree-gone";

/// Never trust a frontend-supplied path without verifying that it is a linked
/// checkout of this repository.
pub fn check_linked(repo_path: &str, worktree_path: &str) -> Result<(), String> {
    let target = std::fs::canonicalize(worktree_path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => WORKTREE_GONE.to_string(),
        _ => e.to_string(),
    })?;
    let worktrees = list_worktrees(repo_path, repo_path)?;
    let wt = worktrees.iter().find(|wt| {
        std::fs::canonicalize(&wt.path).ok().as_ref() == Some(&target)
    }).ok_or("This directory is not a registered worktree of this repository.")?;
    if wt.is_primary {
        return Err("The primary checkout cannot be removed.".into());
    }
    Ok(())
}

/// Why a worktree can't be removed, whatever its files are. Git finds the first two by
/// itself, but only when terminals have been stopped for it.
pub fn removal_refusal(worktree_path: &str) -> Result<Option<String>, String> {
    let git_dir = run_git(worktree_path, &["rev-parse", "--absolute-git-dir"])?;
    let git_dir = Path::new(git_dir.trim_end_matches(['\r', '\n']));
    match std::fs::read(git_dir.join("locked")) {
        Ok(reason) => {
            let reason = String::from_utf8_lossy(&reason).trim().to_string();
            let because = if reason.is_empty() { String::new() } else { format!(", with the reason \"{reason}\"") };
            return Ok(Some(format!("This worktree is locked{because}. To remove it, run \"git worktree unlock\" in a terminal first.")));
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Couldn't check whether this worktree is locked: {e}")),
    }

    // As git does it: a submodule that was never set up here is no obstacle.
    let index = run_git(worktree_path, &["ls-files", "-s", "-z"])?;
    let mut links = index.split('\0').filter(|entry| entry.starts_with("160000 ")).filter_map(|entry| entry.split_once('\t'));
    if git_dir.join("modules").is_dir() || links.any(|(_, path)| Path::new(worktree_path).join(path).join(".git").exists()) {
        return Ok(Some("This worktree has submodules, so git refuses to remove it. Remove it in a terminal instead.".into()));
    }

    let head = output_of(git_command(worktree_path, &["symbolic-ref", "--quiet", "HEAD"]))?;
    match head.status.code() {
        Some(0) => return Ok(None),
        Some(1) => {}
        _ => return Err(String::from_utf8_lossy(&head.stderr).trim().to_string()),
    }
    let lost = run_git(worktree_path, &["rev-list", "--count", "HEAD", "--not", "--branches", "--tags", "--remotes"])?;
    Ok(match lost.trim() {
        "0" => None,
        lost => Some(format!(
            "No branch is checked out here, and removing the worktree would lose {lost} {} that no branch or tag has. Create a branch in a terminal first.",
            if lost == "1" { "commit" } else { "commits" }
        )),
    })
}

/// Recheck at execution, then let Git enforce safe removal. Only ignored files can be
/// lost, and only if `accept_ignored` has the path of every one as `check_removal`
/// lists it. A Git failure must never become permission to recursively delete the
/// checkout or prune it.
pub fn remove_worktree(repo_path: &str, worktree_path: &str, accept_ignored: &[String]) -> Result<(), String> {
    let accept: HashSet<&str> = accept_ignored.iter().map(String::as_str).collect();
    let accepted = |b: &Blocker| b.kind == Blocker::IGNORED && accept.contains(b.path.as_str());
    let now = publish::check_removal(repo_path, worktree_path)?;
    if let Some(why) = now.refused {
        return Err(why);
    }
    if !now.blockers.iter().all(accepted) {
        return Err("The files in this worktree have changed, so nothing was deleted. Check the list again.".into());
    }
    run_git(repo_path, &["worktree", "remove", "--", worktree_path]).map(|_| ())
}

/// Commits ahead/behind the branch's upstream. (0, 0) when there is no upstream.
fn ahead_behind(path: &str) -> (usize, usize) {
    match run_git_unlocked(path, &["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]) {
        Ok(out) => {
            // Output is "<behind>\t<ahead>" (left = upstream-only, right = HEAD-only).
            let mut it = out.split_whitespace();
            let behind = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            let ahead = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            (ahead, behind)
        }
        Err(_) => (0, 0),
    }
}

/// Full live status for a worktree: branch, dirty count, ahead/behind, last commit.
pub fn worktree_status(path: &str) -> Result<WorktreeStatus, String> {
    let branch = run_git_unlocked(path, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s != "HEAD");
    let status = run_git_unlocked(path, &["status", "--porcelain"])?;
    let dirty = status.lines().filter(|l| !l.trim().is_empty()).count();
    let (ahead, behind) = ahead_behind(path);
    let last_commit = run_git_unlocked(path, &["log", "-1", "--pretty=%h %s"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    Ok(WorktreeStatus {
        branch,
        dirty,
        ahead,
        behind,
        last_commit,
    })
}

/// Cap on how many paths a single worktree contributes to Quick Open.
///
/// Beyond this, per-keystroke fuzzy scoring in the palette gets janky no matter
/// what the UI does, so the honest move is to truncate here and say so.
pub const MAX_FILES: usize = 20_000;

/// Turns raw `git ls-files` output into a capped list of paths. Split out from
/// `list_files` so the cap can be tested against a synthetic listing instead
/// of writing tens of thousands of real files to disk.
fn parse_file_list(out: &str) -> Vec<String> {
    out.lines()
        .filter(|l| !l.is_empty())
        .take(MAX_FILES)
        .map(str::to_string)
        .collect()
}

/// Files in `repo_path` that git knows about: everything tracked, plus
/// untracked files that `.gitignore` does not exclude.
///
/// Returns an empty vector for a plain folder, a repo with no commits, or a
/// missing `git` — never an error. Quick Open having nothing to offer is a
/// normal state, not a failure to report.
pub fn list_files(repo_path: &str) -> Vec<String> {
    let Ok(out) = run_git(
        repo_path,
        &["ls-files", "--cached", "--others", "--exclude-standard"],
    ) else {
        return Vec::new();
    };
    parse_file_list(&out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;
    use std::process::Command;

    fn run_raw(dir: &Path, args: &[&str]) {
        let mut cmd = Command::new("git");
        cmd.arg("-C").arg(dir).args(args);
        configure_no_window(&mut cmd);
        let out = cmd.output().expect("git should be on PATH for tests");
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    }

    fn init_repo(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        run_raw(dir, &["init", "-b", "main"]);
        run_raw(dir, &["config", "user.email", "test@example.com"]);
        run_raw(dir, &["config", "user.name", "Test"]);
        fs::write(dir.join("README.md"), "hi").unwrap();
        run_raw(dir, &["add", "."]);
        run_raw(dir, &["commit", "-m", "init"]);
    }

    #[test]
    fn detects_git_repo() {
        let base = std::env::temp_dir().join(format!("agentpanel_isgit_{}", std::process::id()));
        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        assert!(!is_git_repository(&repo));
        init_repo(&repo);
        assert!(is_git_repository(&repo));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn status_reports_dirty_count() {
        let base = std::env::temp_dir().join(format!("agentpanel_status_{}", std::process::id()));
        let repo = base.join("repo");
        init_repo(&repo);
        let repo_str = repo.to_string_lossy().to_string();

        let st = worktree_status(&repo_str).unwrap();
        assert_eq!(st.branch.as_deref(), Some("main"));
        assert_eq!(st.dirty, 0, "clean repo");
        assert_eq!((st.ahead, st.behind), (0, 0), "no upstream");
        assert!(st.last_commit.is_some(), "has a commit");

        fs::write(repo.join("new.txt"), "x").unwrap();
        let st = worktree_status(&repo_str).unwrap();
        assert_eq!(st.dirty, 1, "one untracked file");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn lists_tracked_and_unignored_untracked_files() {
        let base = std::env::temp_dir().join(format!("agentpanel_lsfiles_{}", std::process::id()));
        let repo = base.join("repo");
        init_repo(&repo); // creates + commits README.md

        fs::write(repo.join("untracked.txt"), "hi").unwrap();
        fs::write(repo.join(".gitignore"), "ignored.txt\n").unwrap();
        fs::write(repo.join("ignored.txt"), "nope").unwrap();

        let files = list_files(&repo.to_string_lossy());
        assert!(files.contains(&"README.md".to_string()), "tracked: {files:?}");
        assert!(files.contains(&"untracked.txt".to_string()), "untracked: {files:?}");
        assert!(files.contains(&".gitignore".to_string()), "gitignore itself: {files:?}");
        assert!(!files.contains(&"ignored.txt".to_string()), "ignored must be excluded: {files:?}");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn a_plain_folder_lists_nothing_rather_than_erroring() {
        let base = std::env::temp_dir().join(format!("agentpanel_lsplain_{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        fs::write(base.join("loose.txt"), "hi").unwrap();
        assert!(list_files(&base.to_string_lossy()).is_empty());
        let _ = fs::remove_dir_all(&base);
    }

    // Rewritten per controller ruling: the brief's version wrote MAX_FILES + 5
    // real files to disk (20,005 writes) on every `cargo test` run. Instead,
    // the truncation is exercised directly against `parse_file_list`, the pure
    // helper `list_files` delegates to, using a synthetic in-memory listing.
    // This still fails if `.take(MAX_FILES)` were removed from that helper.
    #[test]
    fn caps_the_returned_list() {
        let synthetic: String = (0..(MAX_FILES + 5)).map(|i| format!("f{i}.txt\n")).collect();
        let files = parse_file_list(&synthetic);
        assert_eq!(files.len(), MAX_FILES, "must truncate to the cap");
    }

    #[test]
    fn removal_preserves_dirty_untracked_and_ignored_files() {
        for kind in ["modified", "staged", "untracked", "ignored"] {
            let base = std::env::temp_dir().join(format!("agentpanel_remove_{kind}_{}", std::process::id()));
            let repo = base.join("repo");
            init_repo(&repo);
            let wt = base.join("wt");
            add_worktree(&repo.to_string_lossy(), &wt.to_string_lossy(), "feature", None, false).unwrap();
            let file = if kind == "modified" || kind == "staged" { "README.md" } else { "precious.txt" };
            if kind == "ignored" {
                fs::write(repo.join(".git/info/exclude"), "precious.txt\n").unwrap();
            }
            fs::write(wt.join(file), "preserve this work").unwrap();
            if kind == "staged" { run_raw(&wt, &["add", file]); }
            assert!(remove_worktree(&repo.to_string_lossy(), &wt.to_string_lossy(), &[]).is_err(), "{kind} must block removal");
            assert_eq!(fs::read_to_string(wt.join(file)).unwrap(), "preserve this work");
            assert_eq!(list_worktrees(&repo.to_string_lossy(), "repo").unwrap().len(), 2);
            let _ = fs::remove_dir_all(base);
        }
    }

    #[test]
    fn removal_failure_never_recursively_deletes_a_directory() {
        let base = std::env::temp_dir().join(format!("agentpanel_remove_unknown_{}", std::process::id()));
        let repo = base.join("repo");
        init_repo(&repo);
        let unrelated = base.join("unrelated");
        fs::create_dir_all(&unrelated).unwrap();
        fs::write(unrelated.join("precious.txt"), "keep").unwrap();
        assert!(remove_worktree(&repo.to_string_lossy(), &unrelated.to_string_lossy(), &[]).is_err());
        assert_eq!(fs::read_to_string(unrelated.join("precious.txt")).unwrap(), "keep");
        assert!(remove_worktree(&repo.to_string_lossy(), &repo.to_string_lossy(), &[]).is_err());
        assert!(repo.join("README.md").exists());
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn locked_worktree_is_preserved_on_git_failure() {
        let base = std::env::temp_dir().join(format!("agentpanel_remove_locked_{}", std::process::id()));
        let repo = base.join("repo");
        init_repo(&repo);
        let wt = base.join("wt");
        add_worktree(&repo.to_string_lossy(), &wt.to_string_lossy(), "feature", None, false).unwrap();
        run_raw(&repo, &["worktree", "lock", &wt.to_string_lossy()]);
        assert!(remove_worktree(&repo.to_string_lossy(), &wt.to_string_lossy(), &[]).is_err());
        assert!(wt.join("README.md").exists());
        assert_eq!(list_worktrees(&repo.to_string_lossy(), "repo").unwrap().len(), 2);
        let _ = fs::remove_dir_all(base);
    }

    /// A repository that ignores `.env`, `*.log` and `node_modules/`, and a linked worktree.
    fn linked(tag: &str) -> (std::path::PathBuf, String, std::path::PathBuf) {
        let base = std::env::temp_dir().join(format!("agentpanel_{tag}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let repo = base.join("repo");
        init_repo(&repo);
        fs::write(repo.join(".gitignore"), ".env\n*.log\nnode_modules/\n").unwrap();
        run_raw(&repo, &["add", "."]);
        run_raw(&repo, &["commit", "-m", "ignore"]);
        let wt = base.join("wt");
        let repo = repo.to_string_lossy().to_string();
        add_worktree(&repo, &wt.to_string_lossy(), "feature", None, false).unwrap();
        (base, repo, wt)
    }

    fn listed(repo: &str, wt: &Path) -> Vec<(String, String)> {
        let mut found: Vec<_> =
            publish::check_removal(repo, &wt.to_string_lossy()).unwrap().blockers.into_iter().map(|b| (b.kind, b.path)).collect();
        found.sort();
        found
    }

    fn pairs(expected: &[(&str, &str)]) -> Vec<(String, String)> {
        expected.iter().map(|(kind, path)| (kind.to_string(), path.to_string())).collect()
    }

    #[test]
    fn ignored_files_need_an_exact_acceptance() {
        let (base, repo, wt) = linked("accept");
        fs::write(wt.join(".env"), "secret").unwrap();
        fs::create_dir_all(wt.join("node_modules/pkg")).unwrap();
        fs::write(wt.join("node_modules/pkg/index.js"), "x").unwrap();
        assert_eq!(listed(&repo, &wt), pairs(&[("ignored", ".env"), ("ignored", "node_modules/")]), "a folder is listed once");
        let path = wt.to_string_lossy().to_string();
        let remove = |accept: &[&str]| remove_worktree(&repo, &path, &accept.iter().map(|p| p.to_string()).collect::<Vec<_>>());
        for accept in [&[][..], &["node_modules/"], &[".env"], &[".env", "node_modules"], &[".ENV", "node_modules/"], &[".env ", "node_modules/"]] {
            assert!(remove(accept).is_err(), "{accept:?}");
            assert_eq!(fs::read_to_string(wt.join(".env")).unwrap(), "secret");
            assert!(wt.join("node_modules/pkg/index.js").exists());
        }
        remove(&[".env", "node_modules/"]).unwrap();
        assert!(!wt.exists());
        run_raw(Path::new(&repo), &["show-ref", "--verify", "refs/heads/feature"]);
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn changed_files_block_even_when_ignored_ones_are_accepted() {
        let (base, repo, wt) = linked("accept_changed");
        fs::write(wt.join(".env"), "secret").unwrap();
        for file in ["README.md", "new.txt"] {
            fs::write(wt.join(file), "edit").unwrap();
            // Naming the changed file gives no permission either.
            let accept = [".env".to_string(), file.to_string()];
            assert!(remove_worktree(&repo, &wt.to_string_lossy(), &accept).is_err());
            assert_eq!(fs::read_to_string(wt.join(file)).unwrap(), "edit");
            run_raw(&wt, &["add", "."]);
            run_raw(&wt, &["commit", "-m", file]);
        }
        remove_worktree(&repo, &wt.to_string_lossy(), &[".env".into()]).unwrap();
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn blockers_have_the_exact_path_of_every_file() {
        let (base, repo, wt) = linked("blockers");
        assert!(listed(&repo, &wt).is_empty());
        run_raw(&wt, &["mv", "README.md", "moved é.md"]);
        for dir in ["new/deep", "node_modules", "inner"] {
            fs::create_dir_all(wt.join(dir)).unwrap();
        }
        for file in ["new/a b.txt", "new/deep/x.log", "node_modules/y", "é.log", "inner/z.log"] {
            fs::write(wt.join(file), "x").unwrap();
        }
        run_raw(&wt.join("inner"), &["init"]);
        let mut expected = vec![
            ("changed", "README.md"), ("changed", "moved é.md"),
            ("ignored", "new/deep/x.log"), ("ignored", "node_modules/"), ("ignored", "é.log"),
            ("untracked", "inner/"), ("untracked", "new/a b.txt"),
        ];
        // Windows allows neither in a name.
        if cfg!(unix) {
            for file in ["say \"hi\".log", "two\nlines.log"] {
                fs::write(wt.join(file), "x").unwrap();
                expected.push(("ignored", file));
            }
        }
        expected.sort();
        assert_eq!(listed(&repo, &wt), pairs(&expected));
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn a_folder_that_is_gone_is_told_apart() {
        let (base, repo, wt) = linked("gone");
        fs::remove_dir_all(&wt).unwrap();
        let path = wt.to_string_lossy();
        assert_eq!(publish::check_removal(&repo, &path).unwrap_err(), WORKTREE_GONE);
        assert_eq!(remove_worktree(&repo, &path, &[]).unwrap_err(), WORKTREE_GONE);
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn worktree_lifecycle() {
        let base = std::env::temp_dir().join(format!("agentpanel_wt_{}", std::process::id()));
        let repo = base.join("repo");
        init_repo(&repo);
        let repo_str = repo.to_string_lossy().to_string();

        let wts = list_worktrees(&repo_str, &repo_str).unwrap();
        assert_eq!(wts.len(), 1, "fresh repo has one (primary) worktree");
        assert!(wts[0].is_primary);

        let wt_path = base.join("wt-feature");
        let wt_str = wt_path.to_string_lossy().to_string();
        add_worktree(&repo_str, &wt_str, "feature", None, false).unwrap();

        let wts = list_worktrees(&repo_str, &repo_str).unwrap();
        assert_eq!(wts.len(), 2, "added worktree should appear");
        assert!(wts.iter().any(|w| w.branch.as_deref() == Some("feature")));

        remove_worktree(&repo_str, &wt_str, &[]).unwrap();
        let wts = list_worktrees(&repo_str, &repo_str).unwrap();
        assert_eq!(wts.len(), 1, "removed worktree should be gone");
        run_raw(&repo, &["show-ref", "--verify", "refs/heads/feature"]);

        let _ = fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod base_branch_tests {
    use super::*;
    use std::fs;
    use std::path::Path;
    use std::process::Command;

    fn git(dir: &Path, args: &[&str]) -> String {
        let mut cmd = Command::new("git");
        cmd.arg("-C").arg(dir).args(args);
        configure_no_window(&mut cmd);
        let out = cmd.output().expect("git on PATH");
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// main + a second branch `other` with one extra commit, checked out.
    fn repo_on_other(tag: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let base = std::env::temp_dir().join(format!("agentpanel_{tag}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["config", "user.email", "t@example.com"]);
        git(&repo, &["config", "user.name", "T"]);
        fs::write(repo.join("a.txt"), "a").unwrap();
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-m", "init"]);
        git(&repo, &["checkout", "-b", "other"]);
        fs::write(repo.join("b.txt"), "b").unwrap();
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-m", "other"]);
        (base, repo)
    }

    #[test]
    fn reading_the_status_does_not_write_the_index() {
        let (base, repo) = repo_on_other("nolock");
        // Same text, other times: git would like to save them in the index.
        fs::write(repo.join("a.txt"), "a").unwrap();
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(100);
        fs::File::options().write(true).open(repo.join("a.txt")).unwrap().set_modified(old).unwrap();
        let index = || fs::read(repo.join(".git").join("index")).unwrap();
        let before = index();
        assert_eq!(worktree_status(&repo.to_string_lossy()).unwrap().dirty, 0);
        assert!(index() == before, "a lock on the index can make an agent's git command fail");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn add_worktree_starts_from_the_given_base_not_head() {
        let (base, repo) = repo_on_other("wtbase");
        let repo_str = repo.to_string_lossy().to_string();
        let main_sha = git(&repo, &["rev-parse", "main"]);
        let other_sha = git(&repo, &["rev-parse", "other"]);
        assert_ne!(main_sha, other_sha);

        let wt = base.join("wt-feature");
        add_worktree(&repo_str, &wt.to_string_lossy(), "feature", Some("main"), false).unwrap();

        assert_eq!(git(&wt, &["rev-parse", "HEAD"]), main_sha, "must branch from main, not HEAD (other)");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn add_worktree_without_base_keeps_using_head() {
        let (base, repo) = repo_on_other("wthead");
        let repo_str = repo.to_string_lossy().to_string();
        let other_sha = git(&repo, &["rev-parse", "other"]);

        let wt = base.join("wt-feature");
        add_worktree(&repo_str, &wt.to_string_lossy(), "feature", None, false).unwrap();

        assert_eq!(git(&wt, &["rev-parse", "HEAD"]), other_sha);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn existing_branch_is_refused_unless_requested() {
        let (base, repo) = repo_on_other("wtexisting");
        let repo_str = repo.to_string_lossy().to_string();
        let main_sha = git(&repo, &["rev-parse", "main"]);
        let wt = base.join("wt-main");
        let wt_str = wt.to_string_lossy().to_string();

        assert_eq!(add_worktree(&repo_str, &wt_str, "main", Some("other"), false).unwrap_err(), "branch-exists");
        assert!(!wt.exists());

        // The base is ignored: the branch keeps its own history.
        add_worktree(&repo_str, &wt_str, "main", Some("other"), true).unwrap();
        assert_eq!(git(&wt, &["rev-parse", "HEAD"]), main_sha);
        assert_eq!(git(&wt, &["symbolic-ref", "--short", "HEAD"]), "main");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn only_an_existing_branch_is_reported_as_one() {
        let (base, repo) = repo_on_other("wtnotbranch");
        let repo_str = repo.to_string_lossy().to_string();

        // A folder in the way: git also says "already exists" here.
        let taken = base.join("taken");
        fs::create_dir_all(&taken).unwrap();
        fs::write(taken.join("keep.txt"), "x").unwrap();
        let err = add_worktree(&repo_str, &taken.to_string_lossy(), "feature", None, false).unwrap_err();
        assert!(err.contains("already exists"), "{err}");

        // A tag of the same name is not a branch.
        git(&repo, &["tag", "v1"]);
        add_worktree(&repo_str, &base.join("wt-v1").to_string_lossy(), "v1", None, false).unwrap();

        // Not a repository: the check itself fails, and says why.
        let err = add_worktree(&taken.to_string_lossy(), &base.join("x").to_string_lossy(), "feature", None, false).unwrap_err();
        assert!(err.contains("not a git repository"), "{err}");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn opening_a_missing_branch_does_not_create_one() {
        let (base, repo) = repo_on_other("wtmissing");
        let wt = base.join("wt");
        // Without the check, git would create "gone" from the remote's branch.
        git(&repo, &["remote", "add", "origin", "."]);
        git(&repo, &["update-ref", "refs/remotes/origin/gone", "main"]);
        add_worktree(&repo.to_string_lossy(), &wt.to_string_lossy(), "gone", None, true).unwrap_err();
        assert!(!wt.exists());
        assert_eq!(list_branches(&repo.to_string_lossy()).unwrap(), vec!["main", "other"]);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn branch_name_is_never_read_as_an_option() {
        let (base, repo) = repo_on_other("wtdash");
        let wt = base.join("wt");
        for branch in ["--detach", "-f", "-"] {
            for use_existing in [false, true] {
                assert!(add_worktree(&repo.to_string_lossy(), &wt.to_string_lossy(), branch, None, use_existing).is_err());
                assert!(!wt.exists(), "{branch}");
            }
        }
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn list_branches_returns_local_branch_names_sorted() {
        let (base, repo) = repo_on_other("wtlist");
        let branches = list_branches(&repo.to_string_lossy()).unwrap();
        assert_eq!(branches, vec!["main".to_string(), "other".to_string()]);
        let _ = fs::remove_dir_all(&base);
    }
}
