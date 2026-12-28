//! Diff computation for the review panel.
//!
//! Shells out to `git` like `git.rs` does, for the same reason: porcelain
//! output is stable across git versions, and worktree semantics are exact.
//!
//! The diff is always `git diff <merge-base>` with no second revision, so a
//! single command covers committed *and* uncommitted work — an agent that
//! commits mid-task must not make its own changes disappear from the panel.

use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::process::Command;

use crate::model::DiffFile;

/// On Windows, prevent a console window from flashing for each git subprocess.
/// The panel refreshes on every file-watcher event, so an unwrapped Command
/// here would strobe the screen while an agent writes files.
#[cfg(windows)]
fn configure_no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}
#[cfg(not(windows))]
fn configure_no_window(_cmd: &mut Command) {}

/// Why a git command gave no output to use.
struct GitError {
    /// git's exit code, or `None` if it didn't run or was killed.
    code: Option<i32>,
    message: String,
}

impl From<GitError> for String {
    fn from(e: GitError) -> String {
        e.message
    }
}

/// Run `git -C <repo> <args...>`, returning stdout exactly as git wrote it: a
/// patch can end in a blank line that belongs to it.
///
/// `-c core.quotepath=false` disables git's default of quoting non-ASCII
/// filenames in output (e.g. `café.ts` -> `"caf\303\251.ts"`, literal quotes
/// and all) — everything from `--numstat` to `ls-files --others` goes through
/// here, and the reported path is exactly what the UI shows and what a later
/// `diff_file_patch` call is asked to look up. `LC_ALL=C` keeps messages in
/// English, since `is_work_tree` reads one.
fn run_git(repo: &str, args: &[&str]) -> Result<String, GitError> {
    let mut cmd = Command::new("git");
    cmd.args(["-c", "core.quotepath=false", "-C", repo]).args(args).env("LC_ALL", "C");
    configure_no_window(&mut cmd);
    let out = cmd.output().map_err(|e| GitError { code: None, message: format!("cannot run git: {e}") })?;
    if !out.status.success() {
        let said = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let message = if said.is_empty() { format!("git {} failed", args[0]) } else { said };
        return Err(GitError { code: out.status.code(), message });
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// `run_git` for questions where "git said no" is an answer: trimmed stdout, or
/// `None` on any failure.
fn try_git(repo: &str, args: &[&str]) -> Option<String> {
    run_git(repo, args).ok().map(|out| out.trim().to_string())
}

/// Whether `repo` is inside a git working tree. A plain folder is not, which is
/// no error; one whose repository can't be read is.
fn is_work_tree(repo: &str) -> Result<bool, String> {
    match run_git(repo, &["rev-parse", "--is-inside-work-tree"]) {
        Ok(out) => Ok(out.trim() == "true"),
        // Without "(or any ...", git followed a link to a repository that is gone.
        Err(e) if e.message.contains("not a git repository (or any") => Ok(false),
        Err(e) => Err(e.message),
    }
}

/// Whether the repository has a commit to compare with.
fn has_commits(repo: &str) -> Result<bool, String> {
    match run_git(repo, &["rev-parse", "--verify", "--quiet", "HEAD"]) {
        Ok(_) => Ok(true),
        Err(e) if e.code == Some(1) => Ok(false),
        Err(e) => Err(e.message),
    }
}

/// The revision the review diff is taken against: the merge-base of HEAD and
/// the repository's default branch.
///
/// Resolution order is `origin/HEAD` -> the first existing of
/// `origin/main`, `origin/master`, `main`, `master` -> give up. Giving up
/// returns `"HEAD"`, which degrades the panel to uncommitted changes only
/// rather than failing.
pub fn detect_base_rev(worktree_path: &str) -> String {
    let candidate = try_git(
        worktree_path,
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    )
    .filter(|s| !s.is_empty())
    .or_else(|| {
        ["origin/main", "origin/master", "main", "master"]
            .into_iter()
            .find(|r| {
                try_git(worktree_path, &["rev-parse", "--verify", "--quiet", r])
                    .is_some_and(|s| !s.is_empty())
            })
            .map(str::to_string)
    });

    if let Some(base) = candidate {
        if let Some(mb) = try_git(worktree_path, &["merge-base", "HEAD", &base]) {
            if !mb.is_empty() {
                return mb;
            }
        }
    }
    "HEAD".to_string()
}

/// A file is treated as binary if a NUL byte appears in its first 8 KiB —
/// the same heuristic git itself uses.
fn looks_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8000).any(|b| *b == 0)
}

/// Bytes read from an untracked file just to sniff whether it's binary.
/// Bounded because `diff_files` runs on every file-watcher event (spec R7),
/// i.e. potentially once per file an agent touches — an uncapped `fs::read`
/// here would turn one un-ignored build directory into hundreds of MB of disk
/// I/O per event. `diff_file_patch` (one read per user click, not per event)
/// still reads untracked files whole; see its doc comment.
const BINARY_SNIFF_CAP: u64 = 8 * 1024;

/// Above this size, `diff_files` skips the line count for an untracked file
/// rather than reading it whole, reporting `added: 0` instead. Same
/// per-watcher-event reasoning as `BINARY_SNIFF_CAP`.
const LINE_COUNT_CAP: u64 = 1024 * 1024;

/// Whether `path` looks binary, reading at most `BINARY_SNIFF_CAP` bytes.
/// Any I/O failure (permissions, a file that vanished mid-scan) reads as
/// "not binary" — `diff_files` never errors on one bad untracked file.
fn sniff_binary(path: &Path) -> bool {
    let Ok(file) = fs::File::open(path) else {
        return false;
    };
    let mut buf = Vec::new();
    if file.take(BINARY_SNIFF_CAP).read_to_end(&mut buf).is_err() {
        return false;
    }
    looks_binary(&buf)
}

/// Count lines the way a diff does: a final line without a trailing newline
/// still counts as a line.
fn count_lines(bytes: &[u8]) -> usize {
    if bytes.is_empty() {
        return 0;
    }
    let mut n = bytes.iter().filter(|b| **b == b'\n').count();
    if !bytes.ends_with(b"\n") {
        n += 1;
    }
    n
}

/// Map git's `--name-status` letter to the word the frontend renders.
fn status_word(code: &str) -> &'static str {
    match code.chars().next() {
        Some('A') => "added",
        Some('D') => "deleted",
        _ => "modified",
    }
}

/// Every file changed in `worktree_path` relative to the review base, plus
/// untracked files (which `git diff` never reports).
///
/// A non-git folder or a clean tree yields an empty list, and a repo with no
/// commits only its untracked files. A failing git is an error, so that it
/// doesn't look like "no changes".
pub fn diff_files(worktree_path: &str) -> Result<Vec<DiffFile>, String> {
    if !Path::new(worktree_path).is_dir() {
        return Err(format!("not a directory: {worktree_path}"));
    }
    if !is_work_tree(worktree_path)? {
        return Ok(Vec::new());
    }

    let mut out: Vec<DiffFile> = Vec::new();

    // Two passes over the same diff: --numstat carries the counts,
    // --name-status carries the add/modify/delete letter. Joined on path.
    let (name_status, numstat) = if has_commits(worktree_path)? {
        let base = detect_base_rev(worktree_path);
        let diff = |format| run_git(worktree_path, &["diff", "--no-renames", format, &base, "--"]);
        (diff("--name-status")?, diff("--numstat")?)
    } else {
        Default::default()
    };
    let mut status_by_path: HashMap<&str, &'static str> = HashMap::new();
    for line in name_status.lines() {
        let mut parts = line.splitn(2, '\t');
        if let (Some(code), Some(path)) = (parts.next(), parts.next()) {
            status_by_path.insert(path, status_word(code));
        }
    }

    for line in numstat.lines() {
        let mut parts = line.splitn(3, '\t');
        let (Some(a), Some(r), Some(path)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        // git writes "-\t-\tpath" for a binary file.
        let binary = a == "-" || r == "-";
        out.push(DiffFile {
            path: path.to_string(),
            status: status_by_path.get(path).copied().unwrap_or("modified").to_string(),
            added: a.parse().unwrap_or(0),
            removed: r.parse().unwrap_or(0),
            binary,
        });
    }

    // Untracked files: an agent's brand-new file is exactly what you most want
    // to read, and `git diff` will not show it (spec D3).
    let untracked = run_git(worktree_path, &["ls-files", "--others", "--exclude-standard"])?;
    for path in untracked.lines().filter(|l| !l.is_empty()) {
        let full = Path::new(worktree_path).join(path);
        let binary = sniff_binary(&full);
        let len = fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
        // Binary and oversized files both skip the whole-file read that a line
        // count needs — see BINARY_SNIFF_CAP / LINE_COUNT_CAP above.
        let added = if binary || len > LINE_COUNT_CAP {
            0
        } else {
            fs::read(&full).map(|b| count_lines(&b)).unwrap_or(0)
        };
        out.push(DiffFile {
            path: path.to_string(),
            status: "untracked".to_string(),
            added,
            removed: 0,
            binary,
        });
    }

    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// The unified patch for one file, relative to the review base.
///
/// Tracked files go through `git diff`. Untracked files are synthesized as a
/// single all-added hunk, because git will not diff a file it does not know
/// about (spec D3). A file that is not in the diff has an empty patch.
pub fn diff_file_patch(worktree_path: &str, file: &str) -> Result<String, String> {
    if !is_work_tree(worktree_path)? {
        return Ok(String::new());
    }

    // `ls-files --error-unmatch` exits with 1 for a path git isn't tracking.
    let tracked = match run_git(worktree_path, &["ls-files", "--error-unmatch", "--", file]) {
        Ok(_) => true,
        Err(e) if e.code == Some(1) => false,
        Err(e) => return Err(e.message),
    };
    let full = Path::new(worktree_path).join(file);
    // A file whose deletion is staged or committed is no longer tracked, and only
    // git still has its text.
    if tracked || full.symlink_metadata().is_err() {
        if !has_commits(worktree_path)? {
            return Ok(String::new());
        }
        let base = detect_base_rev(worktree_path);
        return Ok(run_git(worktree_path, &["diff", "--no-renames", &base, "--", file])?);
    }
    // git lists a repository inside this one as a single untracked folder.
    if full.is_dir() {
        return Ok(String::new());
    }

    let bytes = fs::read(&full).map_err(|e| format!("cannot read {file}: {e}"))?;
    if looks_binary(&bytes) {
        return Ok(format!(
            "diff --git a/{file} b/{file}\nnew file (untracked)\nBinary file — not shown\n"
        ));
    }

    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    let mut patch = format!(
        "diff --git a/{file} b/{file}\n--- /dev/null\n+++ b/{file}\n@@ -0,0 +1,{} @@\n",
        lines.len()
    );
    for l in lines {
        patch.push('+');
        patch.push_str(l);
        patch.push('\n');
    }
    Ok(patch)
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
        fs::write(dir.join("README.md"), "hi\n").unwrap();
        run_raw(dir, &["add", "."]);
        run_raw(dir, &["commit", "-m", "init"]);
    }

    fn head_sha(dir: &Path) -> String {
        let mut cmd = Command::new("git");
        cmd.arg("-C").arg(dir).args(["rev-parse", "HEAD"]);
        configure_no_window(&mut cmd);
        let out = cmd.output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn scratch(tag: &str) -> std::path::PathBuf {
        let base = std::env::temp_dir().join(format!(
            "agentpanel_diff_{tag}_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        base
    }

    #[test]
    fn base_is_the_fork_point_on_a_branch() {
        let base_dir = scratch("forkpoint");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        let fork = head_sha(&repo);

        run_raw(&repo, &["checkout", "-b", "feature"]);
        fs::write(repo.join("a.txt"), "one\n").unwrap();
        run_raw(&repo, &["add", "."]);
        run_raw(&repo, &["commit", "-m", "work"]);

        // Advance main past the fork point too, so main's tip and the fork
        // point genuinely differ -- otherwise an implementation that skips
        // merge-base entirely (just returning main's resolved SHA) would
        // still pass.
        run_raw(&repo, &["checkout", "main"]);
        fs::write(repo.join("b.txt"), "two\n").unwrap();
        run_raw(&repo, &["add", "."]);
        run_raw(&repo, &["commit", "-m", "main moved on"]);
        let main_tip = head_sha(&repo);

        run_raw(&repo, &["checkout", "feature"]);
        let got = detect_base_rev(&repo.to_string_lossy());
        assert_eq!(got, fork, "base must be where the branch left main");
        assert_ne!(got, main_tip, "must be the merge-base, not main's tip");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn base_is_head_on_the_default_branch_itself() {
        let base_dir = scratch("onmain");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        let head = head_sha(&repo);
        // On main, merge-base(HEAD, main) == HEAD, so the diff is
        // uncommitted-only. That is the correct behaviour, not a bug.
        assert_eq!(detect_base_rev(&repo.to_string_lossy()), head);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn base_falls_back_to_head_when_there_is_no_repo() {
        let base_dir = scratch("norepo");
        fs::create_dir_all(&base_dir).unwrap();
        assert_eq!(detect_base_rev(&base_dir.to_string_lossy()), "HEAD");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn counts_lines_with_and_without_a_trailing_newline() {
        assert_eq!(count_lines(b""), 0);
        assert_eq!(count_lines(b"a\n"), 1);
        assert_eq!(count_lines(b"a\nb\n"), 2);
        assert_eq!(count_lines(b"a\nb"), 2, "last line without a newline counts");
    }

    #[test]
    fn detects_binary_by_nul_byte() {
        assert!(!looks_binary(b"plain text\n"));
        assert!(looks_binary(b"pre\0post"));
    }

    #[test]
    fn lists_modified_committed_and_untracked_files_together() {
        let base_dir = scratch("filelist");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        run_raw(&repo, &["checkout", "-b", "feature"]);

        // (a) a committed change on the branch
        fs::write(repo.join("committed.txt"), "one\ntwo\n").unwrap();
        run_raw(&repo, &["add", "."]);
        run_raw(&repo, &["commit", "-m", "add committed.txt"]);

        // (b) an uncommitted edit to a tracked file
        fs::write(repo.join("README.md"), "hi\nthere\n").unwrap();

        // (c) an untracked new file
        fs::write(repo.join("brand-new.txt"), "x\ny\nz\n").unwrap();

        let files = diff_files(&repo.to_string_lossy()).unwrap();
        let by: std::collections::HashMap<_, _> =
            files.iter().map(|f| (f.path.as_str(), f)).collect();

        // The committed file must appear — an agent that commits mid-task
        // must not vanish from the panel.
        assert_eq!(by["committed.txt"].status, "added");
        assert_eq!(by["committed.txt"].added, 2);

        assert_eq!(by["README.md"].status, "modified");
        assert_eq!(by["README.md"].added, 1);

        assert_eq!(by["brand-new.txt"].status, "untracked");
        assert_eq!(by["brand-new.txt"].added, 3);

        assert!(files.windows(2).all(|w| w[0].path <= w[1].path), "sorted by path");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn reports_deleted_files() {
        let base_dir = scratch("deleted");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        fs::remove_file(repo.join("README.md")).unwrap();

        let files = diff_files(&repo.to_string_lossy()).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "README.md");
        assert_eq!(files[0].status, "deleted");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_plain_folder_yields_an_empty_list_not_an_error() {
        let base_dir = scratch("plainfolder");
        fs::create_dir_all(&base_dir).unwrap();
        fs::write(base_dir.join("loose.txt"), "hi\n").unwrap();
        assert_eq!(diff_files(&base_dir.to_string_lossy()).unwrap().len(), 0);
        let _ = fs::remove_dir_all(&base_dir);
    }

    /// Break the index, so that `git diff` fails while the folder is still a
    /// repository.
    fn corrupt_index(repo: &Path) {
        fs::write(repo.join(".git").join("index"), "not an index").unwrap();
    }

    #[test]
    fn a_failed_diff_is_an_error_not_an_empty_list() {
        let base_dir = scratch("failedlist");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        corrupt_index(&repo);
        let err = diff_files(&repo.to_string_lossy()).unwrap_err();
        assert!(err.contains("index"), "says what git said: {err}");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_failed_diff_is_an_error_not_an_empty_patch() {
        let base_dir = scratch("failedpatch");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        corrupt_index(&repo);
        assert!(diff_file_patch(&repo.to_string_lossy(), "README.md").is_err());
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_worktree_whose_repository_is_gone_is_an_error() {
        let base_dir = scratch("lostrepo");
        fs::create_dir_all(&base_dir).unwrap();
        fs::write(base_dir.join(".git"), "gitdir: /nowhere/.git/worktrees/x\n").unwrap();
        assert!(diff_files(&base_dir.to_string_lossy()).is_err());
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_repo_without_commits_lists_its_untracked_files() {
        let base_dir = scratch("nocommits");
        let repo = base_dir.join("repo");
        fs::create_dir_all(&repo).unwrap();
        run_raw(&repo, &["init", "-b", "main"]);
        assert_eq!(diff_files(&repo.to_string_lossy()).unwrap().len(), 0);

        fs::write(repo.join("new.txt"), "a\n").unwrap();
        fs::write(repo.join("staged.txt"), "b\n").unwrap();
        run_raw(&repo, &["add", "staged.txt"]);
        let files = diff_files(&repo.to_string_lossy()).unwrap();
        assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["new.txt"]);
        assert!(diff_file_patch(&repo.to_string_lossy(), "new.txt").unwrap().contains("+a"));
        assert_eq!(diff_file_patch(&repo.to_string_lossy(), "staged.txt").unwrap(), "");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_file_named_like_the_base_does_not_confuse_git() {
        let base_dir = scratch("headfile");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        run_raw(&repo, &["branch", "-m", "work"]); // no main, so the base is HEAD
        fs::write(repo.join("HEAD"), "x\n").unwrap();
        assert_eq!(diff_files(&repo.to_string_lossy()).unwrap()[0].path, "HEAD");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_patch_keeps_its_last_blank_line() {
        let base_dir = scratch("blankend");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        fs::write(repo.join("README.md"), "hi\nthere\n\n").unwrap();
        run_raw(&repo, &["commit", "-am", "more"]);
        fs::write(repo.join("README.md"), "hello\nthere\n\n").unwrap();
        let patch = diff_file_patch(&repo.to_string_lossy(), "README.md").unwrap();
        assert!(patch.ends_with(" there\n \n"), "{patch:?}");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn patches_a_file_whose_deletion_is_staged() {
        let base_dir = scratch("stageddelete");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        run_raw(&repo, &["rm", "README.md"]);
        assert_eq!(diff_files(&repo.to_string_lossy()).unwrap()[0].status, "deleted");
        let patch = diff_file_patch(&repo.to_string_lossy(), "README.md").unwrap();
        assert!(patch.contains("-hi"), "{patch}");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_clean_repo_yields_an_empty_list() {
        let base_dir = scratch("clean");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        assert_eq!(diff_files(&repo.to_string_lossy()).unwrap().len(), 0);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn flags_untracked_binary_files_without_counting_lines() {
        let base_dir = scratch("binary");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        fs::write(repo.join("blob.bin"), [0x00, 0x01, 0x02, 0x00]).unwrap();

        let files = diff_files(&repo.to_string_lossy()).unwrap();
        let blob = files.iter().find(|f| f.path == "blob.bin").unwrap();
        assert!(blob.binary);
        assert_eq!(blob.added, 0);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn skips_the_line_count_for_an_oversized_untracked_file() {
        let base_dir = scratch("oversized");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        // One byte past LINE_COUNT_CAP, all newlines so a naive full read
        // would report a huge (and slow-to-compute) line count.
        let huge = vec![b'\n'; (LINE_COUNT_CAP + 1) as usize];
        fs::write(repo.join("huge.txt"), &huge).unwrap();

        let files = diff_files(&repo.to_string_lossy()).unwrap();
        let huge_file = files.iter().find(|f| f.path == "huge.txt").unwrap();
        assert!(!huge_file.binary, "plain text, just large");
        assert_eq!(huge_file.added, 0, "line count must be skipped, not computed");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn sniffs_binary_from_only_the_first_bytes_of_a_large_file() {
        let base_dir = scratch("sniffcap");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        // A NUL well past BINARY_SNIFF_CAP must NOT be found — the point of
        // the cap is that it is never read.
        let mut bytes = vec![b'a'; (BINARY_SNIFF_CAP + 10) as usize];
        let last = bytes.len() - 1;
        bytes[last] = 0;
        fs::write(repo.join("mostly-text.dat"), &bytes).unwrap();

        let files = diff_files(&repo.to_string_lossy()).unwrap();
        let f = files.iter().find(|f| f.path == "mostly-text.dat").unwrap();
        assert!(!f.binary, "the NUL past the cap must not be seen");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn patches_a_tracked_modified_file() {
        let base_dir = scratch("patchtracked");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        fs::write(repo.join("README.md"), "hi\nthere\n").unwrap();

        let patch = diff_file_patch(&repo.to_string_lossy(), "README.md").unwrap();
        assert!(patch.contains("@@"), "has a hunk header: {patch}");
        assert!(patch.contains("+there"), "shows the added line: {patch}");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn synthesizes_an_all_added_patch_for_an_untracked_file() {
        let base_dir = scratch("patchuntracked");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        fs::write(repo.join("new.txt"), "alpha\nbeta\n").unwrap();

        let patch = diff_file_patch(&repo.to_string_lossy(), "new.txt").unwrap();
        assert!(patch.contains("--- /dev/null"));
        assert!(patch.contains("@@ -0,0 +1,2 @@"));
        assert!(patch.contains("+alpha"));
        assert!(patch.contains("+beta"));
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn reports_an_untracked_binary_file_without_dumping_bytes() {
        let base_dir = scratch("patchbinary");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        fs::write(repo.join("blob.bin"), [0x00, 0xFF, 0x00]).unwrap();

        let patch = diff_file_patch(&repo.to_string_lossy(), "blob.bin").unwrap();
        assert!(patch.contains("Binary file"));
        assert!(!patch.contains('\u{0}'), "must not dump raw bytes");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_plain_folder_yields_an_empty_patch_not_an_error() {
        let base_dir = scratch("patchplain");
        fs::create_dir_all(&base_dir).unwrap();
        fs::write(base_dir.join("loose.txt"), "hi\n").unwrap();
        assert_eq!(
            diff_file_patch(&base_dir.to_string_lossy(), "loose.txt").unwrap(),
            ""
        );
        let _ = fs::remove_dir_all(&base_dir);
    }
}
