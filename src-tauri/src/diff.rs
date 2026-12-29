//! Diff computation for the review panel.
//!
//! Shells out to `git` like `git.rs` does, for the same reason: porcelain
//! output is stable across git versions, and worktree semantics are exact.
//!
//! The diff is always `git diff <merge-base>` with no second revision, so a
//! single command covers committed *and* uncommitted work — an agent that
//! commits mid-task must not make its own changes disappear from the panel.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};

use crate::model::{DiffBase, DiffFile};

/// On Windows, prevent a console window from flashing for each git subprocess.
/// The panel refreshes on every file-watcher event, so an unwrapped Command
/// here would strobe the screen while an agent writes files.
#[cfg(windows)]
pub(crate) fn configure_no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}
#[cfg(not(windows))]
pub(crate) fn configure_no_window(_cmd: &mut Command) {}

/// Why a git command gave no output to use.
pub(crate) struct GitError {
    /// git's exit code, or `None` if it didn't run or was killed.
    pub(crate) code: Option<i32>,
    pub(crate) message: String,
}

impl From<GitError> for String {
    fn from(e: GitError) -> String {
        e.message
    }
}

/// `git -C <repo> <args...>`, ready to run.
///
/// `-c core.quotepath=false` disables git's default of quoting non-ASCII
/// filenames in output (e.g. `café.ts` -> `"caf\303\251.ts"`, literal quotes
/// and all) — everything from `--numstat` to `ls-files --others` goes through
/// here, and the reported path is exactly what the UI shows and what a later
/// `diff_file_patch` call is asked to look up. `--literal-pathspecs` takes a path
/// such as `[id].ts` as it is, not as a pattern. `LC_ALL=C` keeps messages in
/// English, since `is_work_tree` reads one.
///
/// `GIT_OPTIONAL_LOCKS=0` and, for `git diff`, `diff.autoRefreshIndex=false` stop
/// git from saving file times in the index, whose lock could make a git command that
/// an agent runs at that moment fail.
fn git_command(repo: &str, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    cmd.args(["--literal-pathspecs", "-c", "core.quotepath=false", "-c", "diff.autoRefreshIndex=false", "-C", repo])
        .args(args)
        .env("LC_ALL", "C")
        .env("GIT_OPTIONAL_LOCKS", "0");
    configure_no_window(&mut cmd);
    cmd
}

fn cannot_run(e: std::io::Error) -> GitError {
    GitError { code: None, message: format!("cannot run git: {e}") }
}

/// Run git to completion, whatever its exit code.
fn git_output(repo: &str, args: &[&str]) -> Result<Output, GitError> {
    git_command(repo, args).output().map_err(cannot_run)
}

/// stdout exactly as git wrote it, since a patch can end in a blank line that
/// belongs to it.
fn stdout_of(out: &Output) -> String {
    String::from_utf8_lossy(&out.stdout).into_owned()
}

fn git_error(out: &Output, args: &[&str]) -> GitError {
    let said = String::from_utf8_lossy(&out.stderr).trim().to_string();
    let message = if said.is_empty() { format!("git {} failed", args[0]) } else { said };
    GitError { code: out.status.code(), message }
}

/// The stdout of a command that must have succeeded.
fn checked(out: Output, args: &[&str]) -> Result<String, GitError> {
    if out.status.success() { Ok(stdout_of(&out)) } else { Err(git_error(&out, args)) }
}

/// `git_output` for a command that must succeed, returning its stdout.
pub(crate) fn run_git(repo: &str, args: &[&str]) -> Result<String, GitError> {
    checked(git_output(repo, args)?, args)
}

/// `run_git` for questions where "git said no" is an answer: trimmed stdout, or
/// `None` on any failure.
pub(crate) fn try_git(repo: &str, args: &[&str]) -> Option<String> {
    run_git(repo, args).ok().map(|out| out.trim().to_string())
}

/// Whether `repo` is inside a git working tree. A plain folder is not, which is
/// no error; one whose repository can't be read is.
pub(crate) fn is_work_tree(repo: &str) -> Result<bool, String> {
    match run_git(repo, &["rev-parse", "--is-inside-work-tree"]) {
        Ok(out) => Ok(out.trim() == "true"),
        // Without "(or any ...", git followed a link to a repository that is gone.
        Err(e) if e.message.contains("not a git repository (or any") => Ok(false),
        Err(e) => Err(e.message),
    }
}

/// Whether the repository has a commit to compare with.
pub(crate) fn has_commits(repo: &str) -> Result<bool, String> {
    match run_git(repo, &["rev-parse", "--verify", "--quiet", "HEAD"]) {
        Ok(_) => Ok(true),
        Err(e) if e.code == Some(1) => Ok(false),
        Err(e) => Err(e.message),
    }
}

/// Where the work in a worktree started.
struct Base {
    /// The repository's default branch, as git names it: `origin/main`.
    branch: String,
    /// The merge-base of HEAD and that branch.
    rev: String,
}

/// Resolution order is `origin/HEAD` -> the first existing of
/// `origin/main`, `origin/master`, `main`, `master` -> give up.
fn detect_base(worktree_path: &str) -> Option<Base> {
    let branch = try_git(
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
    })?;
    let rev = try_git(worktree_path, &["merge-base", "HEAD", &branch]).filter(|s| !s.is_empty())?;
    Some(Base { branch, rev })
}

/// The revision the review diff is taken against. Without a base this is
/// `"HEAD"`, which degrades the panel to uncommitted changes only rather than
/// failing.
fn detect_base_rev(worktree_path: &str) -> String {
    detect_base(worktree_path).map_or_else(|| "HEAD".to_string(), |base| base.rev)
}

/// What `diff_files` compares with, in words for people. A plain folder is
/// compared with nothing, which is an error here.
pub fn diff_base(worktree_path: &str) -> Result<DiffBase, String> {
    if !is_work_tree(worktree_path)? {
        return Err(format!("not a git repository: {worktree_path}"));
    }
    let Some(base) = detect_base(worktree_path) else {
        return Ok(DiffBase { label: "HEAD".to_string(), commits: 0, rev: "HEAD".to_string() });
    };
    let range = format!("{}..HEAD", base.rev);
    let count = run_git(worktree_path, &["rev-list", "--count", &range, "--"])?;
    let commits = count.trim().parse().map_err(|_| format!("git rev-list gave no number: {count}"))?;
    Ok(DiffBase { label: base.branch, commits, rev: base.rev })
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
/// I/O per event. `diff_file_patch` has git read a whole file, but only for the
/// open file and those marked as viewed.
const BINARY_SNIFF_CAP: u64 = 8 * 1024;

/// Above this size, `diff_files` skips the line count for an untracked file
/// rather than reading it whole, reporting `added: 0` instead. Same
/// per-watcher-event reasoning as `BINARY_SNIFF_CAP`.
const LINE_COUNT_CAP: u64 = 1024 * 1024;

/// Above this size, the patch of a new text file says only that it is too large.
/// All of its lines would be in it, and the panel shows every one.
const NEW_FILE_PATCH_CAP: u64 = 1024 * 1024;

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

/// A temporary index with only some of the base's files. `git diff` with it compares
/// their version in the base with the disk, whatever the worktree's own index says.
struct BaseIndex {
    dir: PathBuf,
}

impl Drop for BaseIndex {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

impl BaseIndex {
    /// `None` if none of `files` is in the base.
    fn new(worktree_path: &str, base: &str, files: &HashSet<&str>) -> Result<Option<Self>, String> {
        // Asked for by name, since the whole tree can be large. It reads no names from its
        // input, and a command line can be too short for all.
        let mut tree = String::new();
        for names in files.iter().copied().collect::<Vec<_>>().chunks(100) {
            tree += &run_git(worktree_path, &[&["ls-tree", "-r", "-z", "--full-tree", base, "--"], names].concat())?;
        }
        // "<mode> <type> <id>\t<path>", which `update-index` reads too.
        let entries: String = tree
            .split('\0')
            .filter(|entry| entry.split_once('\t').is_some_and(|(_, path)| files.contains(path)))
            .map(|entry| format!("{entry}\0"))
            .collect();
        if entries.is_empty() {
            return Ok(None);
        }

        static NEXT: AtomicU32 = AtomicU32::new(0);
        let name = format!("agentpanel-index-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
        let dir = std::env::temp_dir().join(name);
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder.create(&dir).map_err(|e| format!("cannot create a temporary folder: {e}"))?;
        let index = Self { dir };

        let args = ["-c", "core.splitIndex=false", "update-index", "-z", "--index-info"];
        let mut child = index
            .command(worktree_path, &args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(cannot_run)?;
        // If git stops early, its exit code and message say why.
        let _ = child.stdin.take().map(|mut stdin| stdin.write_all(entries.as_bytes()));
        checked(child.wait_with_output().map_err(cannot_run)?, &args[2..])?;
        Ok(Some(index))
    }

    fn command(&self, worktree_path: &str, args: &[&str]) -> Command {
        let mut cmd = git_command(worktree_path, args);
        cmd.env("GIT_INDEX_FILE", self.dir.join("index"));
        cmd
    }

    /// Refreshing this index locks nobody out, and leaves out files that are the same.
    fn diff(&self, worktree_path: &str, format: &[&str]) -> Result<String, String> {
        let args = [&["-c", "diff.autoRefreshIndex=true", "-c", "core.splitIndex=false", "diff", "--no-renames"], format].concat();
        let out = self.command(worktree_path, &args).output().map_err(cannot_run)?;
        Ok(checked(out, &args[4..])?)
    }
}

/// The files in the output of `git diff --numstat -z`, as modified and uncommitted.
fn parse_numstat(numstat: &str) -> Vec<DiffFile> {
    let file = |entry: &str| {
        let mut parts = entry.splitn(3, '\t');
        let (added, removed, path) = (parts.next()?, parts.next()?, parts.next()?);
        Some(DiffFile {
            path: path.to_string(),
            status: "modified".to_string(),
            added: added.parse().unwrap_or(0),
            removed: removed.parse().unwrap_or(0),
            // git writes "-\t-\tpath" for a binary file.
            binary: added == "-" || removed == "-",
            uncommitted: true,
        })
    };
    numstat.split('\0').filter_map(file).collect()
}

/// Every file changed in `worktree_path` relative to the review base, plus
/// untracked files (which `git diff` never reports).
///
/// A non-git folder or a clean tree yields an empty list, and a repo with no
/// commits only its untracked files. A failing git is an error, so that it
/// doesn't look like "no changes".
///
/// `base` is the `rev` of `diff_base`; without it, the base is looked up.
pub fn diff_files(worktree_path: &str, base: Option<&str>) -> Result<Vec<DiffFile>, String> {
    if !Path::new(worktree_path).is_dir() {
        return Err(format!("not a directory: {worktree_path}"));
    }
    if !is_work_tree(worktree_path)? {
        return Ok(Vec::new());
    }

    // Two passes over the same diff: --numstat carries the counts,
    // --name-status carries the add/modify/delete letter. Joined on path. All
    // lists are read with -z, as git quotes some names otherwise.
    let has_commits = has_commits(worktree_path)?;
    let base = base.map_or_else(|| detect_base_rev(worktree_path), str::to_string);
    let (name_status, numstat, status) = if has_commits {
        let diff = |format| run_git(worktree_path, &["diff", "--no-renames", "-z", format, &base, "--"]);
        // Untracked files are listed below.
        let status = ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=no"];
        (diff("--name-status")?, diff("--numstat")?, run_git(worktree_path, &status)?)
    } else {
        Default::default()
    };
    let mut status_by_path: HashMap<&str, &'static str> = HashMap::new();
    let mut fields = name_status.split('\0');
    while let (Some(code), Some(path)) = (fields.next(), fields.next()) {
        status_by_path.insert(path, status_word(code));
    }
    // Two letters and a space come before each path.
    let uncommitted: HashSet<&str> = status.split('\0').filter_map(|entry| entry.get(3..)).collect();

    let mut out = parse_numstat(&numstat);
    for f in &mut out {
        f.status = status_by_path.get(f.path.as_str()).copied().unwrap_or("modified").to_string();
        f.uncommitted = uncommitted.contains(f.path.as_str());
    }

    // Without a refresh of the index, git also counts a binary file whose time
    // changed but whose content didn't.
    let unsure = |f: &DiffFile| f.binary && f.status == "modified" && !f.uncommitted;
    if out.iter().any(unsure) {
        let committed = run_git(worktree_path, &["diff", "--no-renames", "--name-only", "-z", &base, "HEAD", "--"])?;
        let committed: HashSet<&str> = committed.split('\0').collect();
        out.retain(|f| !unsure(f) || committed.contains(f.path.as_str()));
    }

    // Untracked files: an agent's brand-new file is exactly what you most want
    // to read, and `git diff` will not show it (spec D3).
    let untracked = run_git(worktree_path, &["ls-files", "-z", "--others", "--exclude-standard"])?;
    let mut untracked: HashSet<&str> = untracked.split('\0').filter(|l| !l.is_empty()).collect();

    // One that was removed from git, but is on the disk, is listed as deleted so far.
    // That is right while it is the same as in the base, since a commit would delete
    // it. Otherwise it has new text to review.
    let removed: HashSet<&str> = out.iter().filter_map(|f| untracked.take(f.path.as_str())).collect();
    if !removed.is_empty() {
        if let Some(index) = BaseIndex::new(worktree_path, &base, &removed)? {
            let edited = parse_numstat(&index.diff(worktree_path, &["--numstat", "-z"])?);
            let paths: HashSet<&str> = edited.iter().map(|f| f.path.as_str()).collect();
            out.retain(|f| !paths.contains(f.path.as_str()));
            out.extend(edited);
        }
    }

    for path in untracked {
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
            uncommitted: true,
        });
    }

    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// The mode git gives a new file when it is added: a repository can be set to ignore
/// that a file may be run.
#[cfg(unix)]
fn new_file_mode(worktree_path: &str, file: &fs::Metadata) -> &'static str {
    use std::os::unix::fs::PermissionsExt;
    let trusted = || try_git(worktree_path, &["config", "--type=bool", "core.fileMode"]).as_deref() != Some("false");
    if file.permissions().mode() & 0o100 != 0 && trusted() { "100755" } else { "100644" }
}
#[cfg(not(unix))]
fn new_file_mode(_worktree_path: &str, _file: &fs::Metadata) -> &'static str {
    "100644"
}

/// What to show for a file that isn't in the base, if it is too large for a patch. It
/// has the id of the content, so that a change is noticed.
fn large_file_patch(worktree_path: &str, file: &str) -> Result<Option<String>, String> {
    let full = Path::new(worktree_path).join(file);
    let Ok(meta) = full.symlink_metadata() else { return Ok(None) };
    // Git shows a binary file in one line.
    if !meta.is_file() || meta.len() <= NEW_FILE_PATCH_CAP || sniff_binary(&full) {
        return Ok(None);
    }
    let id = run_git(worktree_path, &["hash-object", "--", file])?;
    let mode = new_file_mode(worktree_path, &meta);
    Ok(Some(format!(
        "diff --git a/{file} b/{file}\nnew file mode {mode}\nindex {}..{}\nToo large to show\n",
        "0".repeat(id.trim().len()),
        id.trim()
    )))
}

/// Where a link leads, as git stores it: with "/" on Windows too.
pub(crate) fn link_target(path: &Path) -> Option<String> {
    let target = fs::read_link(path).ok()?;
    let target = target.to_string_lossy();
    Some(if cfg!(windows) { target.replace('\\', "/") } else { target.into_owned() })
}

/// The patch of a file that is neither tracked nor in the base, just as it will be
/// once the file is added: `patchHash` in the frontend relies on that. `git diff`
/// leaves such files out (spec D3), so this compares it with nothing.
fn untracked_patch(worktree_path: &str, file: &str) -> Result<String, String> {
    let full = Path::new(worktree_path).join(file);
    if full.is_dir() {
        // git lists a repository inside this one as a single untracked folder.
        let Some(target) = link_target(&full) else { return Ok(String::new()) };
        // For a link to a folder, `--no-index` would look inside the folder.
        return Ok(format!(
            "diff --git a/{file} b/{file}\nnew file mode 120000\n--- /dev/null\n+++ b/{file}\n@@ -0,0 +1 @@\n+{target}\n\\ No newline at end of file\n"
        ));
    }
    let args = ["diff", "--full-index", "--no-index", "--", "/dev/null", file];
    let out = git_output(worktree_path, &args)?;
    let patch = stdout_of(&out);
    // It exits with 1 when the files differ, but also when it can't read one.
    if patch.is_empty() {
        return Err(git_error(&out, &args).message);
    }
    // `--no-index` doesn't ask whether the repository ignores that a file may be run.
    let runnable = "\nnew file mode 100755\n";
    if patch.contains(runnable) && full.metadata().is_ok_and(|m| new_file_mode(worktree_path, &m) == "100644") {
        return Ok(patch.replacen(runnable, "\nnew file mode 100644\n", 1));
    }
    Ok(patch)
}

/// The unified patch for one file, relative to the review base. A file that is not
/// in the diff has an empty patch, and a large new text file one without its lines.
///
/// With `--full-index`, since that line is all that tells two versions of a binary
/// file apart, and the length of short ids changes as a repository grows.
///
/// `base` is as in `diff_files`.
pub fn diff_file_patch(worktree_path: &str, file: &str, base: Option<&str>) -> Result<String, String> {
    if !is_work_tree(worktree_path)? {
        return Ok(String::new());
    }
    let base = if has_commits(worktree_path)? {
        Some(base.map_or_else(|| detect_base_rev(worktree_path), str::to_string))
    } else {
        None
    };

    // The same question as in `diff_files`, so that the patch agrees with the list.
    let untracked = run_git(worktree_path, &["ls-files", "-z", "--others", "--exclude-standard", "--", file])?;
    if untracked.split('\0').any(|path| path == file) {
        if let Some(base) = &base {
            if let Some(index) = BaseIndex::new(worktree_path, base, &HashSet::from([file]))? {
                let edited = index.diff(worktree_path, &["--full-index"])?;
                if !edited.is_empty() {
                    return Ok(edited);
                }
                // The same as in the base, so what is left is that git no longer has it.
                return Ok(run_git(worktree_path, &["diff", "--no-renames", "--full-index", base, "--", file])?);
            }
        }
        return match large_file_patch(worktree_path, file)? {
            Some(patch) => Ok(patch),
            None => untracked_patch(worktree_path, file),
        };
    }

    let Some(base) = base else { return Ok(String::new()) };
    // A new file stays too large to show once it is added.
    if let Some(patch) = large_file_patch(worktree_path, file)? {
        if run_git(worktree_path, &["ls-tree", "--full-tree", &base, "--", file])?.is_empty() {
            return Ok(patch);
        }
    }
    Ok(run_git(worktree_path, &["diff", "--no-renames", "--full-index", &base, "--", file])?)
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
        run_raw(dir, &["config", "core.autocrlf", "false"]);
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

        let files = diff_files(&repo.to_string_lossy(), None).unwrap();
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
    fn a_base_that_was_looked_up_before_is_used_as_it_is() {
        let base_dir = scratch("givenbase");
        let repo = feature_repo(&base_dir);
        commit_file(&repo, "a.txt", "a\n");
        let path = repo.to_string_lossy();
        let main = diff_base(&path).unwrap().rev;
        assert_eq!(main, detect_base_rev(&path));
        let names = |base: &str| diff_files(&path, Some(base)).unwrap().into_iter().map(|f| f.path).collect::<Vec<_>>();
        assert_eq!(names(&main), ["a.txt"]);
        assert_eq!(diff_file_patch(&path, "a.txt", Some(&main)).unwrap(), patch_of(&repo, "a.txt"));
        assert_eq!(names(&head_sha(&repo)), [""; 0]);
        assert_eq!(diff_file_patch(&path, "a.txt", Some(&head_sha(&repo))).unwrap(), "");
        let _ = fs::remove_dir_all(&base_dir);
    }

    /// More than fit in one question to git.
    #[test]
    fn many_files_removed_from_git_are_compared_with_what_is_on_disk() {
        let base_dir = scratch("manyremoved");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        let folder = repo.join("some").join("folder");
        fs::create_dir_all(&folder).unwrap();
        let write = |text: &str| (0..250).for_each(|i| fs::write(folder.join(format!("[{i}].txt")), text).unwrap());
        write("one\n");
        run_raw(&repo, &["add", "."]);
        run_raw(&repo, &["commit", "-m", "many"]);
        run_raw(&repo, &["checkout", "-b", "feature"]);
        run_raw(&repo, &["rm", "-r", "--cached", "some"]);
        write("two\n");
        let files = listed(&repo);
        assert_eq!(files.len(), 250);
        assert!(files.iter().all(|(_, status, _)| status == "modified"), "{files:?}");
        let _ = fs::remove_dir_all(&base_dir);
    }

    /// `init_repo` with a branch `feature` checked out.
    fn feature_repo(base_dir: &Path) -> std::path::PathBuf {
        let repo = base_dir.join("repo");
        init_repo(&repo);
        run_raw(&repo, &["checkout", "-b", "feature"]);
        repo
    }

    fn commit_file(repo: &Path, name: &str, text: &str) {
        fs::write(repo.join(name), text).unwrap();
        run_raw(repo, &["add", "."]);
        run_raw(repo, &["commit", "-m", name]);
    }

    fn base_of(repo: &Path) -> (String, usize) {
        let base = diff_base(&repo.to_string_lossy()).unwrap();
        (base.label, base.commits)
    }

    #[test]
    fn separates_committed_from_uncommitted_files() {
        let base_dir = scratch("groups");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        commit_file(&repo, "b.ts", "b\n");
        run_raw(&repo, &["checkout", "-b", "feature"]);
        commit_file(&repo, "a.ts", "a\n");
        // Alone in the output of `git status`, whose first line then starts with a space.
        fs::write(repo.join("b.ts"), "b\nmore\n").unwrap();

        let files = diff_files(&repo.to_string_lossy(), None).unwrap();
        let by = |p: &str| files.iter().find(|f| f.path == p).unwrap().uncommitted;
        assert!(!by("a.ts"));
        assert!(by("b.ts"));
        assert_eq!(base_of(&repo), ("main".to_string(), 1));
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_file_with_any_uncommitted_change_is_uncommitted() {
        let base_dir = scratch("mixed");
        let repo = feature_repo(&base_dir);
        commit_file(&repo, "a-both.txt", "one\n");
        commit_file(&repo, "gone.txt", "x\n");
        fs::write(repo.join("a-both.txt"), "one\ntwo\n").unwrap();
        fs::write(repo.join("staged.txt"), "s\n").unwrap();
        run_raw(&repo, &["add", "staged.txt"]);
        run_raw(&repo, &["mv", "README.md", "renamed.md"]);
        fs::write(repo.join("untracked.txt"), "u\n").unwrap();
        run_raw(&repo, &["config", "status.renames", "copies"]);

        let files = diff_files(&repo.to_string_lossy(), None).unwrap();
        let uncommitted: Vec<_> = files.iter().filter(|f| f.uncommitted).map(|f| f.path.as_str()).collect();
        assert_eq!(uncommitted, ["README.md", "a-both.txt", "renamed.md", "staged.txt", "untracked.txt"]);
        assert_eq!(files.iter().filter(|f| !f.uncommitted).map(|f| f.path.as_str()).collect::<Vec<_>>(), ["gone.txt"]);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn handles_unusual_file_names() {
        let base_dir = scratch("names");
        let repo = feature_repo(&base_dir);
        // Windows allows no quotes in file names.
        let names: &[&str] = if cfg!(windows) { &["with space.txt", "caf\u{e9}.txt"] } else { &["with space.txt", "caf\u{e9}.txt", "a\"quote\".txt"] };
        for name in names {
            commit_file(&repo, name, "one\n");
        }
        let find = |name: &str| diff_files(&repo.to_string_lossy(), None).unwrap().into_iter().find(|f| f.path == name);
        for name in names {
            let file = find(name).unwrap_or_else(|| panic!("{name} is listed"));
            assert_eq!((file.status.as_str(), file.added, file.uncommitted), ("added", 1, false), "{name}");
            fs::write(repo.join(name), "one\ntwo\n").unwrap();
            assert!(find(name).unwrap().uncommitted, "{name}");
            let untracked = format!("new {name}");
            fs::write(repo.join(&untracked), "u\n").unwrap();
            assert_eq!(find(&untracked).unwrap().added, 1, "{untracked}");
        }
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn names_the_reference_that_is_really_used() {
        let base_dir = scratch("label");
        let repo = feature_repo(&base_dir);
        assert_eq!(base_of(&repo), ("main".to_string(), 0));
        run_raw(&repo, &["update-ref", "refs/remotes/origin/main", "main"]);
        assert_eq!(base_of(&repo), ("origin/main".to_string(), 0));
        run_raw(&repo, &["update-ref", "refs/remotes/origin/trunk", "main"]);
        run_raw(&repo, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk"]);
        commit_file(&repo, "a.txt", "a\n");
        commit_file(&repo, "b.txt", "b\n");
        assert_eq!(base_of(&repo), ("origin/trunk".to_string(), 2));
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn the_base_is_head_when_no_branch_is_found() {
        let base_dir = scratch("nobase");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        run_raw(&repo, &["branch", "-m", "work"]);
        assert_eq!(base_of(&repo), ("HEAD".to_string(), 0));
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_plain_folder_has_no_base() {
        let base_dir = scratch("plainbase");
        fs::create_dir_all(&base_dir).unwrap();
        assert!(diff_base(&base_dir.to_string_lossy()).is_err());
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn reports_deleted_files() {
        let base_dir = scratch("deleted");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        fs::remove_file(repo.join("README.md")).unwrap();

        let files = diff_files(&repo.to_string_lossy(), None).unwrap();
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
        assert_eq!(diff_files(&base_dir.to_string_lossy(), None).unwrap().len(), 0);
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
        let err = diff_files(&repo.to_string_lossy(), None).unwrap_err();
        assert!(err.contains("index"), "says what git said: {err}");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_failed_diff_is_an_error_not_an_empty_patch() {
        let base_dir = scratch("failedpatch");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        corrupt_index(&repo);
        assert!(diff_file_patch(&repo.to_string_lossy(), "README.md", None).is_err());
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_worktree_whose_repository_is_gone_is_an_error() {
        let base_dir = scratch("lostrepo");
        fs::create_dir_all(&base_dir).unwrap();
        fs::write(base_dir.join(".git"), "gitdir: /nowhere/.git/worktrees/x\n").unwrap();
        assert!(diff_files(&base_dir.to_string_lossy(), None).is_err());
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_repo_without_commits_lists_its_untracked_files() {
        let base_dir = scratch("nocommits");
        let repo = base_dir.join("repo");
        fs::create_dir_all(&repo).unwrap();
        run_raw(&repo, &["init", "-b", "main"]);
        run_raw(&repo, &["config", "core.autocrlf", "false"]);
        assert_eq!(diff_files(&repo.to_string_lossy(), None).unwrap().len(), 0);

        fs::write(repo.join("new.txt"), "a\n").unwrap();
        fs::write(repo.join("staged.txt"), "b\n").unwrap();
        run_raw(&repo, &["add", "staged.txt"]);
        let files = diff_files(&repo.to_string_lossy(), None).unwrap();
        assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["new.txt"]);
        assert!(diff_file_patch(&repo.to_string_lossy(), "new.txt", None).unwrap().contains("+a"));
        assert_eq!(diff_file_patch(&repo.to_string_lossy(), "staged.txt", None).unwrap(), "");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_file_named_like_the_base_does_not_confuse_git() {
        let base_dir = scratch("headfile");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        run_raw(&repo, &["branch", "-m", "work"]); // no main, so the base is HEAD
        fs::write(repo.join("HEAD"), "x\n").unwrap();
        assert_eq!(diff_files(&repo.to_string_lossy(), None).unwrap()[0].path, "HEAD");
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
        let patch = diff_file_patch(&repo.to_string_lossy(), "README.md", None).unwrap();
        assert!(patch.ends_with(" there\n \n"), "{patch:?}");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn patches_a_file_whose_deletion_is_staged() {
        let base_dir = scratch("stageddelete");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        run_raw(&repo, &["rm", "README.md"]);
        assert_eq!(diff_files(&repo.to_string_lossy(), None).unwrap()[0].status, "deleted");
        let patch = diff_file_patch(&repo.to_string_lossy(), "README.md", None).unwrap();
        assert!(patch.contains("-hi"), "{patch}");
        let _ = fs::remove_dir_all(&base_dir);
    }

    fn listed(repo: &Path) -> Vec<(String, String, bool)> {
        diff_files(&repo.to_string_lossy(), None).unwrap().into_iter().map(|f| (f.path, f.status, f.uncommitted)).collect()
    }

    fn patch_of(repo: &Path, name: &str) -> String {
        diff_file_patch(&repo.to_string_lossy(), name, None).unwrap()
    }

    #[test]
    fn a_file_removed_from_git_but_kept_as_it_is_on_disk_is_listed_as_deleted() {
        let base_dir = scratch("rmcached");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        run_raw(&repo, &["rm", "--cached", "README.md"]);
        // A commit would delete it, whether or not it is ignored.
        for ignored in ["", "README.md\n"] {
            fs::write(repo.join(".git").join("info").join("exclude"), ignored).unwrap();
            assert_eq!(listed(&repo), [("README.md".to_string(), "deleted".to_string(), true)], "{ignored}");
            let patch = patch_of(&repo, "README.md");
            assert!(patch.contains("deleted file mode") && patch.contains("-hi"), "{patch}");
        }
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_file_removed_from_git_is_compared_with_what_is_on_disk() {
        let base_dir = scratch("recreated");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        for name in ["[a].txt", "committed.txt", "blob.bin", "same.bin"] {
            commit_file(&repo, name, if name.ends_with("bin") { "a\0b" } else { "one\ntwo\n" });
        }
        run_raw(&repo, &["checkout", "-b", "feature"]);
        run_raw(&repo, &["rm", "committed.txt"]);
        run_raw(&repo, &["commit", "-m", "delete"]);
        run_raw(&repo, &["rm", "--cached", "[a].txt", "blob.bin", "same.bin"]);
        fs::write(repo.join("[a].txt"), "one\nedited\n").unwrap();
        fs::write(repo.join("committed.txt"), "written again").unwrap();
        fs::write(repo.join("blob.bin"), "a\0c").unwrap();

        let names = ["[a].txt", "blob.bin", "committed.txt"];
        let mut expected = names.map(|n| (n.to_string(), "modified".to_string(), true)).to_vec();
        expected.push(("same.bin".to_string(), "deleted".to_string(), true));
        assert_eq!(listed(&repo), expected);
        let files = diff_files(&repo.to_string_lossy(), None).unwrap();
        assert_eq!((files[0].added, files[0].removed, files[0].binary), (1, 1, false));
        assert!(files[1].binary);

        let patches = || names.map(|n| patch_of(&repo, n));
        let before = patches();
        assert!(before[0].contains(" one\n-two\n+edited\n"), "{}", before[0]);
        assert!(before[2].contains("+written again\n\\ No newline"), "{}", before[2]);
        fs::write(repo.join("[a].txt"), "one\nedited again\n").unwrap();
        assert_ne!(patches()[0], before[0]);
        fs::write(repo.join("[a].txt"), "one\nedited\n").unwrap();

        run_raw(&repo, &["add", "."]);
        assert_eq!(patches(), before, "staged");
        run_raw(&repo, &["commit", "-m", "again"]);
        assert_eq!(patches(), before, "committed");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[cfg(unix)]
    #[test]
    fn the_patch_of_a_new_file_says_whether_it_may_be_run() {
        use std::os::unix::fs::PermissionsExt;
        let base_dir = scratch("execbit");
        let repo = feature_repo(&base_dir);
        for git_trusts_modes in ["true", "false"] {
            run_raw(&repo, &["config", "core.fileMode", git_trusts_modes]);
            let name = format!("{git_trusts_modes}.sh");
            fs::write(repo.join(&name), "echo\n").unwrap();
            fs::set_permissions(repo.join(&name), fs::Permissions::from_mode(0o755)).unwrap();
            let before = patch_of(&repo, &name);
            assert_eq!(before.contains("new file mode 100755"), git_trusts_modes == "true", "{before}");
            run_raw(&repo, &["add", "."]);
            assert_eq!(patch_of(&repo, &name), before);
        }
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_large_new_file_is_not_shown_but_its_changes_are_noticed() {
        let base_dir = scratch("largepatch");
        let repo = feature_repo(&base_dir);
        let write = |first: &str| fs::write(repo.join("large.txt"), first.to_string() + &"line\n".repeat(300_000)).unwrap();
        write("a\n");
        let before = patch_of(&repo, "large.txt");
        assert!(before.len() < 1000 && before.ends_with("\nToo large to show\n"), "{} bytes", before.len());
        write("b\n");
        assert_ne!(patch_of(&repo, "large.txt"), before);
        write("a\n");
        run_raw(&repo, &["add", "."]);
        assert_eq!(patch_of(&repo, "large.txt"), before, "staged");
        run_raw(&repo, &["commit", "-m", "large"]);
        assert_eq!(patch_of(&repo, "large.txt"), before, "committed");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_binary_file_with_only_a_new_time_is_not_listed() {
        let base_dir = scratch("touchedbinary");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        for name in ["same.bin", "work.bin", "edit.bin"] {
            commit_file(&repo, name, "a\0b");
        }
        run_raw(&repo, &["checkout", "-b", "feature"]);
        commit_file(&repo, "work.bin", "a\0c");
        fs::write(repo.join("edit.bin"), "a\0d").unwrap();
        for name in ["same.bin", "work.bin"] {
            let old = std::time::SystemTime::now() - std::time::Duration::from_secs(100);
            fs::File::options().write(true).open(repo.join(name)).unwrap().set_modified(old).unwrap();
        }
        let files = diff_files(&repo.to_string_lossy(), None).unwrap();
        let listed: Vec<_> = files.iter().map(|f| (f.path.as_str(), f.uncommitted)).collect();
        assert_eq!(listed, [("edit.bin", true), ("work.bin", false)]);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn reading_a_diff_does_not_write_the_index() {
        let base_dir = scratch("nolock");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        // Same text, other times: git would like to save them in the index.
        fs::write(repo.join("README.md"), "hi\n").unwrap();
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(100);
        fs::File::options().write(true).open(repo.join("README.md")).unwrap().set_modified(old).unwrap();
        let index = || fs::read(repo.join(".git").join("index")).unwrap();
        let before = index();
        diff_files(&repo.to_string_lossy(), None).unwrap();
        diff_file_patch(&repo.to_string_lossy(), "README.md", None).unwrap();
        assert!(index() == before, "a lock on the index can make an agent's git command fail");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_clean_repo_yields_an_empty_list() {
        let base_dir = scratch("clean");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        assert_eq!(diff_files(&repo.to_string_lossy(), None).unwrap().len(), 0);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn flags_untracked_binary_files_without_counting_lines() {
        let base_dir = scratch("binary");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        fs::write(repo.join("blob.bin"), [0x00, 0x01, 0x02, 0x00]).unwrap();

        let files = diff_files(&repo.to_string_lossy(), None).unwrap();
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

        let files = diff_files(&repo.to_string_lossy(), None).unwrap();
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

        let files = diff_files(&repo.to_string_lossy(), None).unwrap();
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

        let patch = diff_file_patch(&repo.to_string_lossy(), "README.md", None).unwrap();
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

        let patch = diff_file_patch(&repo.to_string_lossy(), "new.txt", None).unwrap();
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

        let patch = diff_file_patch(&repo.to_string_lossy(), "blob.bin", None).unwrap();
        assert!(patch.contains("Binary file"));
        assert!(!patch.contains('\u{0}'), "must not dump raw bytes");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn committing_a_new_file_unchanged_does_not_change_its_patch() {
        // Windows' git converts line ends unless told otherwise.
        for autocrlf in ["false", "true"] {
            new_files_keep_their_patch(autocrlf);
        }
    }

    fn new_files_keep_their_patch(autocrlf: &str) {
        let base_dir = scratch("samepatch");
        let repo = feature_repo(&base_dir);
        run_raw(&repo, &["config", "core.autocrlf", autocrlf]);
        let mut names = vec!["text.txt", "one line.txt", "no newline.txt", "crlf.txt", "empty.txt", "blob.bin", "-dash.txt"];
        for (name, content) in names.iter().zip(["a\nb\n", "a\n", "a\nb", "a\r\nb\r\n", "", "a\0b", "a\n"]) {
            fs::write(repo.join(name), content).unwrap();
        }
        fs::create_dir(repo.join("folder")).unwrap();
        #[cfg(unix)]
        for (name, target) in [("link", "README.md"), ("folderlink", "folder"), ("broken link", "nowhere")] {
            std::os::unix::fs::symlink(target, repo.join(name)).unwrap();
            names.push(name);
        }
        // Without the "index" line, which only matters for binary files.
        let patches = || -> Vec<String> {
            names.iter().map(|name| {
                let patch = diff_file_patch(&repo.to_string_lossy(), name, None).unwrap();
                let binary = patch.contains("Binary files");
                patch.lines().filter(|l| binary || !l.starts_with("index ")).map(|l| format!("{l}\n")).collect()
            }).collect()
        };
        let untracked = patches();
        run_raw(&repo, &["add", "."]);
        assert_eq!(patches(), untracked, "staged, autocrlf={autocrlf}");
        run_raw(&repo, &["commit", "-m", "all"]);
        assert_eq!(patches(), untracked, "committed, autocrlf={autocrlf}");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_file_name_is_not_a_pattern() {
        let base_dir = scratch("pattern");
        let repo = feature_repo(&base_dir);
        commit_file(&repo, "[ab].txt", "mine\n");
        commit_file(&repo, "a.txt", "other\n");
        let patch = diff_file_patch(&repo.to_string_lossy(), "[ab].txt", None).unwrap();
        assert!(patch.contains("+mine") && !patch.contains("+other"), "{patch}");
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn the_patch_of_a_binary_file_changes_with_its_content() {
        let base_dir = scratch("binarypatch");
        let repo = base_dir.join("repo");
        init_repo(&repo);
        commit_file(&repo, "tracked.bin", "a\0a");
        for name in ["tracked.bin", "new.bin"] {
            let patch_with = |content: &str| {
                fs::write(repo.join(name), content).unwrap();
                diff_file_patch(&repo.to_string_lossy(), name, None).unwrap()
            };
            let first = patch_with("a\0b");
            assert_ne!(first, patch_with("a\0c"), "{name}");
            assert_eq!(first, patch_with("a\0b"), "{name}");
        }
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn a_plain_folder_yields_an_empty_patch_not_an_error() {
        let base_dir = scratch("patchplain");
        fs::create_dir_all(&base_dir).unwrap();
        fs::write(base_dir.join("loose.txt"), "hi\n").unwrap();
        assert_eq!(
            diff_file_patch(&base_dir.to_string_lossy(), "loose.txt", None).unwrap(),
            ""
        );
        let _ = fs::remove_dir_all(&base_dir);
    }
}
