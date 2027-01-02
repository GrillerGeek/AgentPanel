//! Commits and pushes from the review panel.
//!
//! These run the user's hooks, so unlike the queries in `diff.rs` they get the
//! environment of a terminal, and no git options that a hook would inherit.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::UNIX_EPOCH;

use crate::diff;
use crate::git;
use crate::model::{Blocker, PushTarget, RemovalCheck, Uncommitted, UncommittedFile};

/// `push_target`'s errors when there is nowhere to push to, and `push_branch`'s when
/// the remote has commits that this branch lacks. The frontend matches these texts.
pub const NO_REMOTE: &str = "no-remote";
pub const DETACHED_HEAD: &str = "detached-head";
pub const PUSH_REJECTED: &str = "push-rejected";

/// Run a git command that may start hooks, filters or a credential helper, with `env`
/// as in a terminal. It gets `input` and nothing more, so it can't wait for typing.
fn run(path: &str, args: &[&str], env: &HashMap<String, String>, input: &str) -> Result<Output, String> {
    let mut cmd = Command::new("git");
    cmd.args(["-C", path]).args(args).envs(env).env("GIT_TERMINAL_PROMPT", "0");
    if args[0] == "push" {
        // `is_behind` reads its output.
        cmd.env("LC_ALL", "C");
    }
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    diff::configure_no_window(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("cannot run git: {e}"))?;
    // If git stops early, its exit code and message say why.
    let _ = child.stdin.take().map(|mut stdin| stdin.write_all(input.as_bytes()));
    child.wait_with_output().map_err(|e| format!("cannot run git: {e}"))
}

/// Everything git and the hooks said, unless the command succeeded. Git writes some
/// reasons, such as "nothing to commit", to stdout.
fn check(out: &Output, command: &str) -> Result<(), String> {
    if out.status.success() {
        return Ok(());
    }
    // On Windows git usually warns about the line ends of every file, which hides the reason.
    let is_reason = |line: &&str| !(line.starts_with("warning: in the working copy of ") && line.contains(" will be replaced by "));
    let said = [&out.stderr, &out.stdout]
        .map(|text| String::from_utf8_lossy(text).lines().filter(is_reason).collect::<Vec<_>>().join("\n").trim().to_string());
    let said = said.iter().filter(|text| !text.is_empty()).cloned().collect::<Vec<_>>().join("\n");
    Err(if said.is_empty() { format!("git {command} failed") } else { said })
}

/// The mode git gives a link to a commit of another repository, such as a submodule.
const LINK: &str = "160000";

/// The uncommitted changes as `git status` gives them: two letters, and a path that ends in
/// "/" if it is a repository of its own. A file can be in it twice, as removed and as new.
fn changes(path: &str) -> Result<Vec<(String, String)>, String> {
    // In a submodule, only another commit is something to commit here.
    let args = ["status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=dirty"];
    parse_changes(path, &diff::run_git(path, &args)?)
}

/// Reads `git status --porcelain=v2 -z`, without renames. Ignored files have the letters
/// `IGNORED`.
fn parse_changes(path: &str, out: &str) -> Result<Vec<(String, String)>, String> {
    let unexpected = || "git status gave an unexpected answer.".to_string();
    let mut submodules = None;
    let mut found = Vec::new();
    for entry in out.split('\0') {
        // How many fields there are before the path, and which of them are modes.
        let (fields, modes) = match entry.get(..1) {
            Some("1") => (8, 3..6),
            Some("u") => (10, 3..7),
            Some(mark @ ("?" | "!")) => {
                found.push((mark.repeat(2), entry.get(2..).ok_or_else(unexpected)?.to_string()));
                continue;
            }
            None | Some("#") => continue,
            _ => return Err(unexpected()),
        };
        let parts: Vec<&str> = entry.splitn(fields + 1, ' ').collect();
        let (Some(letters), Some(file), Some(modes)) = (parts.get(1), parts.get(fields), parts.get(modes)) else { return Err(unexpected()) };
        let link = if *letters == REMOVED {
            // Naming it would add the link again.
            modes.contains(&LINK) && Path::new(path).join(file).join(".git").exists()
        } else {
            // The last mode is the one on disk. Others can get only a registered submodule.
            modes.last() == Some(&LINK) && !submodules.get_or_insert_with(|| registered_submodules(path)).contains(*file)
        };
        found.push((letters.to_string(), if link { format!("{file}/") } else { file.to_string() }));
    }
    Ok(found)
}

/// The paths in `.gitmodules`.
fn registered_submodules(path: &str) -> HashSet<String> {
    let args = ["config", "-z", "--file", ".gitmodules", "--get-regexp", r"^submodule\..*\.path$"];
    let out = diff::try_git(path, &args).unwrap_or_default();
    out.split('\0').filter_map(|entry| Some(entry.split_once('\n')?.1.to_string())).collect()
}

const IGNORED: &str = "!!";

/// The letters of a file that was removed from git, and not in a merge.
const REMOVED: &str = "D.";

#[derive(PartialEq)]
enum OnDisk {
    No,
    Yes,
    /// Only a name in other capitals leads to it, on a disk that ignores case.
    OtherCase,
}

fn on_disk(path: &str, file: &str) -> OnDisk {
    let mut dir = Path::new(path).to_path_buf();
    if !dir.join(file).symlink_metadata().is_ok_and(|m| !m.is_dir()) {
        return OnDisk::No;
    }
    for part in file.split('/') {
        let entries = fs::read_dir(&dir).into_iter().flatten().flatten();
        let names: Vec<String> = entries.map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        if !names.iter().any(|name| name == part) && names.iter().any(|name| name.to_lowercase() == part.to_lowercase()) {
            return OnDisk::OtherCase;
        }
        dir.push(part);
    }
    OnDisk::Yes
}

/// What can be committed in a worktree, whether or not it differs from the review base.
/// Empty for a plain folder.
pub fn uncommitted(path: &str) -> Result<Uncommitted, String> {
    if !diff::is_work_tree(path)? {
        return Ok(Uncommitted::default());
    }
    Ok(to_commit(path, changes(path)?))
}

fn to_commit(path: &str, changes: Vec<(String, String)>) -> Uncommitted {
    let mut files: BTreeMap<String, bool> = BTreeMap::new();
    let mut nested = BTreeSet::new();
    for (letters, file) in changes.into_iter().filter(|(letters, _)| letters != IGNORED) {
        if file.ends_with('/') {
            nested.insert(file);
        } else if letters == REMOVED {
            let kept = on_disk(path, &file) == OnDisk::Yes;
            files.insert(file, kept);
        } else {
            files.entry(file).or_insert(false);
        }
    }
    let files = files.into_iter().map(|(file, kept)| UncommittedFile { stamp: stamp(path, &file), path: file, kept });
    Uncommitted { files: files.collect(), nested: nested.into_iter().collect() }
}

fn stamp(path: &str, file: &str) -> String {
    let Ok(meta) = Path::new(path).join(file).symlink_metadata() else { return String::new() };
    let time = meta.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).unwrap_or_default();
    format!("{} {}", meta.len(), time.as_nanos())
}

/// Paths as git reads them from its input with `-z`. A command line can be too short.
fn lines<'a>(files: impl IntoIterator<Item = &'a str>) -> String {
    files.into_iter().map(|file| format!("{file}\0")).collect()
}

const STAGE: [&str; 6] = ["update-index", "--add", "--remove", "--replace", "-z", "--stdin"];
const UNSTAGE: [&str; 4] = ["update-index", "--force-remove", "-z", "--stdin"];

/// Commit `files` as they are on disk, and nothing else, and return the short hash.
/// What is staged of other files stays staged.
pub fn commit_files(path: &str, files: &[String], message: &str, env: &HashMap<String, String>) -> Result<String, String> {
    commit_on(path, None, files, message, env)
}

/// `commit_files`, but only while `branch`, if given, is checked out.
fn commit_on(path: &str, branch: Option<&str>, files: &[String], message: &str, env: &HashMap<String, String>) -> Result<String, String> {
    // Without files, git would commit what is staged.
    if files.is_empty() {
        return Err("No files to commit.".into());
    }
    let chosen: HashSet<&str> = files.iter().map(String::as_str).collect();
    let changes = changes(path)?;
    // Git would record only a link to it, which is no use to anyone else.
    let is_chosen = |file: &str| chosen.contains(file) || chosen.contains(file.trim_end_matches('/'));
    if let Some((_, nested)) = changes.iter().find(|(_, file)| file.ends_with('/') && is_chosen(file)) {
        return Err(format!("{nested} is a repository inside this one, so it can't be committed here."));
    }
    let untracked = diff::run_git(path, &["ls-files", "-z", "--others", "--exclude-standard"])?;
    let untracked: HashSet<&str> = untracked.split('\0').filter(|file| chosen.contains(file)).collect();

    if let Some((old, new)) = half_rename(path, &changes, &chosen) {
        return Err(format!("{old} was renamed to {new}, with only other capitals. That is one change, so tick both names or neither."));
    }
    let mut old_names = HashSet::new();
    for (_, file) in changes.iter().filter(|(letters, file)| letters == REMOVED && chosen.contains(file.as_str())) {
        match on_disk(path, file) {
            OnDisk::No => {}
            OnDisk::OtherCase => {
                old_names.insert(file.as_str());
            }
            // Naming it would add it to git again. That is right only for new text.
            OnDisk::Yes => {
                if !untracked.contains(file.as_str()) || is_as_committed(path, file, env)? {
                    return Err(format!(
                        "{file} was removed from git but is still in the folder. That can't be committed here: untick it, or commit it in a terminal."
                    ));
                }
            }
        }
    }

    if old_names.is_empty() {
        commit_paths(path, branch, files, &untracked, message, env)?;
    } else {
        commit_renames(path, branch, &old_names, &chosen, message, env)?;
    }
    Ok(diff::run_git(path, &["rev-parse", "--short", "HEAD"])?.trim().to_string())
}

/// Whether git is in the middle of a merge or the like, which it then can only commit whole.
fn is_merging(path: &str) -> bool {
    ["MERGE_HEAD", "CHERRY_PICK_HEAD"].iter().any(|head| diff::try_git(path, &["rev-parse", "--verify", "--quiet", head]).is_some())
}

/// The letters of a file with merge conflicts, which can also be left without a merge,
/// as by `git stash pop`.
const CONFLICTS: [&str; 7] = ["DD", "AU", "UD", "UA", "DU", "AA", "UU"];

/// The files that git was told not to look at, with `--assume-unchanged` or
/// `--skip-worktree`, but that are on disk and differ from the index.
fn hidden_edits(path: &str) -> Result<Vec<String>, String> {
    let no_env = HashMap::new();
    let out = run(path, &["ls-files", "-v", "-s", "-z"], &no_env, "")?;
    check(&out, "ls-files")?;
    let mut entries = String::new();
    for entry in out.stdout.split(|byte| *byte == 0) {
        // A tag, a space, and what `--index-info` reads: "<mode> <id> <stage>\t<path>".
        let [tag, b' ', info @ ..] = entry else { continue };
        if !(tag.is_ascii_lowercase() || *tag == b'S') || info.starts_with(LINK.as_bytes()) {
            continue;
        }
        let info = std::str::from_utf8(info).map_err(|_| NOT_TEXT)?;
        let (_, file) = info.split_once('\t').ok_or("git ls-files gave an unexpected answer.")?;
        if Path::new(path).join(file).symlink_metadata().is_ok() {
            entries += &format!("{info}\0");
        }
    }
    if entries.is_empty() {
        return Ok(Vec::new());
    }
    // An index with only these, and without the marks, lets git compare them by its own
    // rules. Two checks can run at once, and each needs its own.
    static CHECKS: AtomicU32 = AtomicU32::new(0);
    let index = own_index(path, &format!("hidden-{}-{}", std::process::id(), CHECKS.fetch_add(1, Ordering::Relaxed)))?;
    let env = HashMap::from([("GIT_INDEX_FILE".to_string(), index.to_string_lossy().into_owned())]);
    // The first setting would mark them again.
    let plain = ["-c", "core.ignoreStat=false", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=true"];
    let git = |args: &[&str], input: &str| {
        let out = run(path, &[&plain, args].concat(), &env, input)?;
        check(&out, args[0]).map(|()| out.stdout)
    };
    let differ = git(&["update-index", "-z", "--index-info"], &entries)
        .and_then(|_| git(&["diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", "--no-textconv"], ""));
    let _ = fs::remove_file(&index);
    let differ = String::from_utf8(differ?).map_err(|_| NOT_TEXT)?;
    Ok(differ.split('\0').filter(|file| !file.is_empty()).map(String::from).collect())
}

/// With replacement characters, two names could look the same, and agreeing to lose one
/// would cover the other.
const NOT_TEXT: &str = "A file here has a name that AgentPanel can't read. Rename or remove it in a terminal first.";

/// All changes, and the ignored files, that removing a worktree would lose.
fn changes_to_lose(path: &str) -> Result<Vec<(String, String)>, String> {
    let args = [
        "status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=all", "--ignored=matching", "--ignore-submodules=none",
    ];
    let out = run(path, &args, &HashMap::new(), "")?;
    check(&out, "status")?;
    parse_changes(path, std::str::from_utf8(&out.stdout).map_err(|_| NOT_TEXT)?)
}

/// "a.ts, b.ts", and how many more there are.
fn names(files: &[&str]) -> String {
    let more = files.len().saturating_sub(5);
    let first = files[..files.len() - more].join(", ");
    if more == 0 { first } else { format!("{first} and {more} more") }
}

/// Whether the index has content of a file that is neither in HEAD nor on disk, going by
/// the letters of `git status`. A commit takes the file as it is on disk.
fn is_only_staged(path: &str, letters: &str, file: &str) -> bool {
    let staged = !letters.starts_with(['.', 'D', '?', '!']);
    // Git gives "." for the disk if it was told not to look there.
    staged && (!letters.ends_with('.') || Path::new(path).join(file).symlink_metadata().is_err())
}

/// Everything there is to commit in a worktree that is about to be removed, or, as the
/// error, why that can't be done here.
fn all_files(path: &str, branch: Option<&str>, hidden: &[String], changes: Vec<(String, String)>) -> Result<Vec<UncommittedFile>, String> {
    if branch.is_none() {
        return Err("No branch is checked out here, so a commit would be lost with the worktree. Create a branch in a terminal first.".into());
    }
    if is_merging(path) {
        return Err("A merge or cherry-pick is in progress. Finish it in a terminal first.".into());
    }
    if let Some((_, file)) = changes.iter().find(|(letters, _)| CONFLICTS.contains(&letters.as_str())) {
        return Err(format!("{file} has merge conflicts. Resolve them in a terminal first."));
    }
    if !hidden.is_empty() {
        let hidden = names(&hidden.iter().map(String::as_str).collect::<Vec<_>>());
        return Err(format!(
            "Git was told to ignore changes in {hidden}, so a commit would leave them out. Save them elsewhere, or let git see them with \"git update-index --no-assume-unchanged\" or \"--no-skip-worktree\"."
        ));
    }
    let staged: Vec<&str> =
        changes.iter().filter(|(letters, file)| is_only_staged(path, letters, file)).map(|(_, file)| file.as_str()).collect();
    if !staged.is_empty() {
        return Err(format!(
            "What is staged differs from what is on disk, and a commit here would lose the staged content of {}. Commit in a terminal first.",
            names(&staged)
        ));
    }
    let Uncommitted { files, nested } = to_commit(path, changes);
    if let Some(nested) = nested.first() {
        return Err(format!("{nested} is a repository inside this one, so it can't be committed here."));
    }
    if let Some(UncommittedFile { path: file, .. }) = files.iter().find(|f| f.kept) {
        return Err(format!("{file} was removed from git but is still in the folder. Commit it in a terminal first."));
    }
    Ok(files)
}

/// What removing a worktree would lose, and how to commit what isn't ignored. Both come
/// from one reading, so nothing can be committed that isn't shown.
pub fn read_removal(path: &str) -> Result<RemovalCheck, String> {
    let refused = git::removal_refusal(path)?;
    let branch = match current_branch(path) {
        Ok(branch) => Some(branch),
        Err(e) if e == DETACHED_HEAD => None,
        Err(e) => return Err(e),
    };
    let changes = changes_to_lose(path)?;
    let hidden = hidden_edits(path)?;
    let blocker = |path: &str, kind: &str| Blocker { path: path.to_string(), kind: kind.to_string() };
    let blockers: Vec<Blocker> = changes
        .iter()
        .map(|(letters, file)| match letters.as_str() {
            IGNORED => blocker(file, Blocker::IGNORED),
            "??" => blocker(file, "untracked"),
            _ => blocker(file, "changed"),
        })
        .chain(hidden.iter().map(|file| blocker(file, "hidden")))
        .collect();
    let (files, no_commit) = if blockers.iter().all(|b| b.kind == Blocker::IGNORED) {
        (Vec::new(), None)
    } else {
        match all_files(path, branch.as_deref(), &hidden, changes) {
            Ok(files) => (files, None),
            Err(why) => (Vec::new(), Some(why)),
        }
    };
    Ok(RemovalCheck { blockers, files, no_commit, branch, refused })
}

/// `read_removal` for a path that the frontend gave.
pub fn check_removal(repo_path: &str, worktree_path: &str) -> Result<RemovalCheck, String> {
    git::check_linked(repo_path, worktree_path)?;
    read_removal(worktree_path)
}

/// Commit everything there is to commit, but only if that is what the user saw as
/// `listed`, with the same content, and only on `branch`.
pub fn commit_all(
    path: &str,
    branch: &str,
    listed: &[UncommittedFile],
    message: &str,
    env: &HashMap<String, String>,
) -> Result<String, String> {
    let now = read_removal(path)?;
    if let Some(why) = now.refused.or(now.no_commit) {
        return Err(why);
    }
    if now.files != listed {
        return Err("Some files have changed since they were listed, so nothing was committed. Check the list again.".into());
    }
    let files: Vec<String> = listed.iter().map(|f| f.path.clone()).collect();
    commit_on(path, Some(branch), &files, message, env)
}

/// The old and new name of a file that only got other capitals, if just one of them is
/// chosen. That commit would delete the file, or have it twice. On a disk that tells
/// capitals apart they are two files.
fn half_rename<'a>(path: &str, changes: &'a [(String, String)], chosen: &HashSet<&str>) -> Option<(&'a str, &'a str)> {
    let is_new = |letters: &str| letters.starts_with(['A', '?']);
    let new: HashMap<String, &str> =
        changes.iter().filter(|(letters, _)| is_new(letters)).map(|(_, file)| (file.to_lowercase(), file.as_str())).collect();
    changes
        .iter()
        .filter(|(letters, _)| letters == REMOVED)
        .filter_map(|(_, old)| Some((old.as_str(), *new.get(&old.to_lowercase())?)))
        .find(|(old, new)| chosen.contains(old) != chosen.contains(new) && on_disk(path, old) == OnDisk::OtherCase)
}

/// Without that setting, which the user can turn off, git only looks at the time of a file.
const COMPARE: [&str; 6] = ["-c", "diff.autoRefreshIndex=true", "diff", "--quiet", "--no-ext-diff", "--no-textconv"];

/// Whether a file on disk is what HEAD has. An index with only that file lets git compare
/// them by its own rules, for links, line endings and permissions too.
fn is_as_committed(path: &str, file: &str, env: &HashMap<String, String>) -> Result<bool, String> {
    let entry = diff::run_git(path, &["ls-tree", "-z", "--full-name", "HEAD", "--", file])?;
    let index = own_index(path, "compare")?;
    let mut own_env = env.clone();
    own_env.insert("GIT_INDEX_FILE".into(), index.to_string_lossy().into_owned());

    let _ = fs::remove_file(&index);
    let compared = run(path, &["update-index", "-z", "--index-info"], &own_env, &entry)
        .and_then(|out| check(&out, "update-index"))
        .and_then(|()| run(path, &COMPARE, &own_env, ""));
    let _ = fs::remove_file(&index);
    let compared = compared?;
    if compared.status.code() == Some(1) {
        return Ok(false);
    }
    check(&compared, "diff").map(|()| true)
}

/// Where to keep an index apart from the real one. The caller removes it.
fn own_index(path: &str, name: &str) -> Result<PathBuf, String> {
    let git_dir = diff::run_git(path, &["rev-parse", "--absolute-git-dir"])?;
    Ok(Path::new(git_dir.trim_end_matches(['\r', '\n'])).join(format!("agentpanel-{name}-index")))
}

/// The last look before a commit, as an agent can check out another branch at any time.
fn check_branch(path: &str, branch: Option<&str>) -> Result<(), String> {
    match branch {
        Some(branch) if current_branch(path).as_deref() != Ok(branch) => {
            Err(format!("{branch} is no longer checked out here, so nothing was committed. Check the list again."))
        }
        _ => Ok(()),
    }
}

fn commit_paths(
    path: &str,
    branch: Option<&str>,
    files: &[String],
    untracked: &HashSet<&str>,
    message: &str,
    env: &HashMap<String, String>,
) -> Result<(), String> {
    // Not --literal-pathspecs: hooks inherit that, and then their own patterns match
    // nothing.
    let specs = |file: &str| format!(":(literal){file}\0");
    let from_input = ["--pathspec-from-file=-", "--pathspec-file-nul"];
    let commit = || {
        if !untracked.is_empty() {
            let new: String = untracked.iter().map(|file| specs(file)).collect();
            check(&run(path, &[&["add"], &from_input[..]].concat(), env, &new)?, "add")?;
        }
        let all: String = files.iter().map(|file| specs(file)).collect();
        check_branch(path, branch)?;
        check(&run(path, &[&["commit", "-m", message], &from_input[..]].concat(), env, &all)?, "commit")
    };
    commit().map_err(|e| {
        if untracked.is_empty() {
            return e;
        }
        let undone = run(path, &UNSTAGE, env, &lines(untracked.iter().copied())).and_then(|out| check(&out, UNSTAGE[0]));
        match undone {
            Ok(()) => e,
            Err(why) => format!("{e}\nThe new files are still staged: {why}"),
        }
    })
}

/// Commit files of which some, `old_names`, only got other capitals. On a disk that ignores
/// case, `git commit <files>` finds the old names there and keeps them, so this prepares an
/// index of its own, and changes the real one only after the commit.
fn commit_renames(
    path: &str,
    branch: Option<&str>,
    old_names: &HashSet<&str>,
    chosen: &HashSet<&str>,
    message: &str,
    env: &HashMap<String, String>,
) -> Result<(), String> {
    // Git refuses this by itself only if files are named.
    if is_merging(path) {
        return Err("Git can't commit only some files during a merge or cherry-pick.".into());
    }
    let index = own_index(path, "commit")?;
    let mut own_env = env.clone();
    own_env.insert("GIT_INDEX_FILE".into(), index.to_string_lossy().into_owned());
    let others = lines(chosen.difference(old_names).copied());

    let _ = fs::remove_file(&index);
    let git = |args: &[&str], input: &str| check(&run(path, args, &own_env, input)?, args[0]);
    let committed = git(&["read-tree", "HEAD"], "")
        .and_then(|()| git(&UNSTAGE, &lines(old_names.iter().copied())))
        .and_then(|()| git(&STAGE, &others))
        .and_then(|()| check_branch(path, branch))
        .and_then(|()| git(&["commit", "-m", message], ""));
    let _ = fs::remove_file(&index);
    committed?;
    run(path, &STAGE, env, &others)
        .and_then(|out| check(&out, STAGE[0]))
        .map_err(|why| format!("The commit was made, but git's list of staged files is out of date: {why}"))
}

/// The branch that is checked out, or `DETACHED_HEAD`.
fn current_branch(path: &str) -> Result<String, String> {
    match diff::run_git(path, &["symbolic-ref", "--quiet", "HEAD"]) {
        Ok(name) => Ok(name.trim().trim_start_matches("refs/heads/").to_string()),
        Err(e) if e.code == Some(1) => Err(DETACHED_HEAD.into()),
        Err(e) => Err(e.message),
    }
}

fn head(path: &str) -> Result<String, String> {
    Ok(diff::run_git(path, &["rev-parse", "HEAD"])?.trim().to_string())
}

/// Where the current branch would be pushed: always to a branch of its own name, since a
/// branch started from `origin/main` often has that as its upstream.
pub fn push_target(path: &str) -> Result<PushTarget, String> {
    let branch = current_branch(path)?;
    let remotes = diff::run_git(path, &["remote"])?;
    let remotes: Vec<&str> = remotes.lines().collect();
    let format = "--format=%(push:remotename)%00%(upstream:remoteref)";
    let config = diff::run_git(path, &["for-each-ref", format, &format!("refs/heads/{branch}")])?;
    let (configured, upstream) = config.trim_end().split_once('\0').unwrap_or_default();
    // The configured one can also be a URL, or "." for this repository.
    let remote = [configured, "origin"]
        .into_iter()
        .find(|name| remotes.contains(name))
        .or(remotes.first().copied())
        .ok_or(NO_REMOTE)?;

    let pushed = format!("refs/remotes/{remote}/{branch}");
    let (not_pushed, all) = (format!("^{pushed}"), format!("--remotes={remote}"));
    let commit = if diff::has_commits(path)? { head(path)? } else { String::new() };
    let ahead = if commit.is_empty() {
        0
    } else {
        let known = diff::try_git(path, &["rev-parse", "--verify", "--quiet", &pushed]).is_some();
        let without: &[&str] = if known { &[&not_pushed] } else { &["--not", &all] };
        let count = diff::run_git(path, &[&["rev-list", "--count", &commit], without, &["--"]].concat())?;
        count.trim().parse().map_err(|_| format!("git rev-list gave no number: {count}"))?
    };
    Ok(PushTarget {
        remote: remote.to_string(),
        sets_upstream: upstream != format!("refs/heads/{branch}"),
        branch,
        commit,
        ahead,
    })
}

/// Whether `git push --porcelain` failed because the remote has newer commits. A branch
/// that the remote itself refuses is "[remote rejected]".
fn is_behind(stdout: &str) -> bool {
    stdout.lines().any(|line| {
        line.starts_with('!') && ["[rejected] (fetch first)", "[rejected] (non-fast-forward)"].iter().any(|why| line.contains(why))
    })
}

/// Push the commit in `target`, which the user confirmed, and nothing else. Never forced.
pub fn push_branch(path: &str, target: &PushTarget, env: &HashMap<String, String>) -> Result<(), String> {
    let PushTarget { remote, branch, sets_upstream, commit, .. } = target;
    if current_branch(path).as_ref() != Ok(branch) {
        return Err(format!("{branch} is no longer checked out here, so nothing was pushed."));
    }
    if head(path)? != *commit {
        return Err(format!("{branch} has changed since you were asked, so nothing was pushed. Push again to see what is new."));
    }
    // By its id, as the branch can still move while git starts.
    let refspec = format!("{commit}:refs/heads/{branch}");
    // Settings can make git push tags and submodules along.
    let args = ["push", "--porcelain", "--no-follow-tags", "--recurse-submodules=no", "--", remote, &refspec];
    let out = run(path, &args, env, "")?;
    if !out.status.success() && is_behind(&String::from_utf8_lossy(&out.stdout)) {
        return Err(PUSH_REJECTED.into());
    }
    check(&out, "push")?;
    if *sets_upstream {
        // `--set-upstream` does nothing when a commit is pushed by its id.
        for (key, value) in [("remote", remote.clone()), ("merge", format!("refs/heads/{branch}"))] {
            diff::run_git(path, &["config", &format!("branch.{branch}.{key}"), &value])
                .map_err(|e| format!("{branch} was pushed, but couldn't be linked to {remote}: {}", e.message))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A repository on `main` with `a.ts`, `b.ts` and `gone.ts` committed.
    struct Repo {
        dir: PathBuf,
        path: String,
    }

    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(self.dir.parent().unwrap());
        }
    }

    impl Repo {
        fn new(tag: &str) -> Self {
            let base = std::env::temp_dir().join(format!("agentpanel_publish_{tag}_{}", std::process::id()));
            let _ = fs::remove_dir_all(&base);
            let dir = base.join("repo");
            fs::create_dir_all(&dir).unwrap();
            let repo = Self { path: dir.to_string_lossy().into_owned(), dir };
            repo.git(&["init", "-b", "main"]);
            repo.configure();
            for name in ["a.ts", "b.ts", "gone.ts"] {
                repo.write(name, "one\n");
            }
            repo.git(&["add", "."]);
            repo.git(&["commit", "-m", "init"]);
            repo
        }

        /// With `main` pushed to a bare repository beside it, called `origin`.
        fn with_remote(tag: &str) -> Self {
            let repo = Self::new(tag);
            git_in(repo.dir.parent().unwrap(), &["init", "--bare", "-b", "main", "origin.git"]);
            repo.git(&["remote", "add", "origin", "../origin.git"]);
            repo.git(&["push", "-u", "origin", "main"]);
            repo
        }

        fn configure(&self) {
            for (key, value) in [("user.email", "test@example.com"), ("user.name", "Test"), ("commit.gpgSign", "false"), ("core.autocrlf", "false")] {
                self.git(&["config", key, value]);
            }
        }

        fn git(&self, args: &[&str]) -> String {
            git_in(&self.dir, args)
        }

        fn remote_git(&self, args: &[&str]) -> String {
            git_in(&self.dir.with_file_name("origin.git"), args)
        }

        fn write(&self, name: &str, text: &str) {
            fs::write(self.dir.join(name), text).unwrap();
        }

        fn commit(&self, name: &str) {
            self.write(name, "work\n");
            self.git(&["add", "."]);
            self.git(&["commit", "-m", name]);
        }

        /// The files of the last commit, with their status letters.
        fn committed(&self) -> String {
            self.git(&["-c", "core.quotepath=false", "show", "--format=", "--name-status", "--no-renames", "HEAD"]).replace('\t', " ")
        }
    }

    fn git_in(dir: &Path, args: &[&str]) -> String {
        let mut cmd = Command::new("git");
        cmd.arg("-C").arg(dir).args(args);
        diff::configure_no_window(&mut cmd);
        let out = cmd.output().expect("git should be on PATH for tests");
        assert!(out.status.success(), "git {args:?} failed: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim_end().to_string()
    }

    fn status(path: &str) -> String {
        git_in(Path::new(path), &["status", "--porcelain"])
    }

    fn no_env() -> HashMap<String, String> {
        HashMap::new()
    }

    #[cfg(unix)]
    fn hook(git_dir: &Path, name: &str, script: &str) {
        use std::os::unix::fs::PermissionsExt;
        let file = git_dir.join("hooks").join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn commits_only_the_chosen_files() {
        let repo = Repo::new("chosen");
        for name in ["a.ts", "b.ts", "new.ts"] {
            repo.write(name, "two\n");
        }
        repo.git(&["add", "b.ts"]);
        let hash = commit_files(&repo.path, &["a.ts".into(), "new.ts".into()], "Add search", &no_env()).unwrap();
        assert_eq!(status(&repo.path), "M  b.ts");
        assert_eq!(repo.committed(), "M a.ts\nA new.ts");
        assert_eq!(repo.git(&["log", "-1", "--format=%h %s"]), format!("{hash} Add search"));
    }

    #[test]
    fn commits_deletions_and_files_with_special_names() {
        let repo = Repo::new("names");
        repo.git(&["rm", "gone.ts"]);
        fs::remove_file(repo.dir.join("b.ts")).unwrap();
        for name in ["[ab].ts", "-dash.ts", "with space é.ts", "staged.ts"] {
            repo.write(name, "new\n");
        }
        repo.write("a.ts", "not chosen, but [ab].ts is a pattern for it\n");
        repo.git(&["add", "staged.ts"]);
        let files = ["gone.ts", "b.ts", "[ab].ts", "-dash.ts", "with space é.ts", "staged.ts"].map(String::from);
        commit_files(&repo.path, &files, "- Many", &no_env()).unwrap();
        assert_eq!(status(&repo.path), " M a.ts");
        assert_eq!(repo.committed(), "A -dash.ts\nA [ab].ts\nD b.ts\nD gone.ts\nA staged.ts\nA with space é.ts");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_removed_from_git_but_kept_is_compared_by_its_target() {
        use std::os::unix::fs::symlink;
        let repo = Repo::new("links");
        symlink("a.ts", repo.dir.join("link")).unwrap();
        symlink("missing", repo.dir.join("broken")).unwrap();
        repo.git(&["add", "."]);
        repo.git(&["commit", "-m", "links"]);
        repo.git(&["rm", "--cached", "link", "broken"]);
        for name in ["link", "broken"] {
            let error = commit_files(&repo.path, &[name.into()], "Again", &no_env()).unwrap_err();
            assert!(error.contains("still in the folder"), "{name}: {error}");
        }
        // One that leads elsewhere now is a change, also if that doesn't exist.
        fs::remove_file(repo.dir.join("broken")).unwrap();
        symlink("missing too", repo.dir.join("broken")).unwrap();
        commit_files(&repo.path, &["broken".into()], "New target", &no_env()).unwrap();
        assert_eq!(repo.committed(), "M broken");
    }

    #[cfg(unix)]
    #[test]
    fn a_file_removed_from_git_but_kept_is_compared_by_its_kind_and_exact_target() {
        use std::ffi::OsStr;
        use std::os::unix::{ffi::OsStrExt, fs::{symlink, PermissionsExt}};
        let repo = Repo::new("kinds");
        // Its text is also the target of the link that replaces it.
        repo.write("text", "a.ts");
        repo.write("script [1].sh", "one\n");
        symlink(OsStr::from_bytes(b"caf\xe9"), repo.dir.join("latin")).unwrap();
        repo.git(&["add", "."]);
        repo.git(&["commit", "-m", "kinds"]);
        repo.git(&["config", "diff.autoRefreshIndex", "false"]);
        repo.git(&["rm", "--cached", "text", "latin", ":(literal)script [1].sh"]);
        for name in ["text", "latin", "script [1].sh"] {
            let error = commit_files(&repo.path, &[name.into()], "Again", &no_env()).unwrap_err();
            assert!(error.contains("still in the folder"), "{name}: {error}");
        }
        fs::remove_file(repo.dir.join("text")).unwrap();
        symlink("a.ts", repo.dir.join("text")).unwrap();
        commit_files(&repo.path, &["text".into()], "Now a link", &no_env()).unwrap();
        assert_eq!(repo.committed(), "T text");
        fs::set_permissions(repo.dir.join("script [1].sh"), fs::Permissions::from_mode(0o755)).unwrap();
        commit_files(&repo.path, &["script [1].sh".into()], "Can run", &no_env()).unwrap();
        assert_eq!(repo.committed(), "M script [1].sh");
        let left = fs::read_dir(repo.dir.join(".git")).unwrap().flatten();
        assert!(!left.map(|e| e.file_name()).any(|name| name.to_string_lossy().starts_with("agentpanel-")));
    }

    /// The files that can be committed, with "kept" after those still in the folder.
    fn listed(repo: &Repo) -> Vec<String> {
        let files = uncommitted(&repo.path).unwrap().files;
        files.iter().map(|f| if f.kept { format!("{} kept", f.path) } else { f.path.clone() }).collect()
    }

    #[test]
    fn lists_changes_that_bring_a_file_back_to_the_base() {
        let repo = Repo::new("back");
        repo.git(&["checkout", "-b", "feature"]);
        repo.write("a.ts", "edited\n");
        repo.commit("secret.ts");
        repo.write("a.ts", "one\n");
        fs::remove_file(repo.dir.join("secret.ts")).unwrap();
        assert!(diff::diff_files(&repo.path, None).unwrap().is_empty(), "nothing differs from main");
        assert_eq!(listed(&repo), ["a.ts", "secret.ts"]);
        commit_files(&repo.path, &["a.ts".into(), "secret.ts".into()], "Undo", &no_env()).unwrap();
        assert_eq!(repo.committed(), "M a.ts\nD secret.ts");
        assert_eq!(listed(&repo), [""; 0]);
    }

    #[test]
    fn lists_what_needs_care_apart() {
        let repo = Repo::new("care");
        repo.git(&["rm", "--cached", "a.ts", "b.ts"]);
        repo.git(&["rm", "gone.ts"]);
        repo.write(".gitignore", "a.ts\n");
        fs::create_dir_all(repo.dir.join("new")).unwrap();
        repo.write("new/file é.ts", "new\n");
        git_in(&repo.dir, &["init", "sub"]);
        assert_eq!(listed(&repo), [".gitignore", "a.ts kept", "b.ts kept", "gone.ts", "new/file é.ts"]);
        assert_eq!(uncommitted(&repo.path).unwrap().nested, ["sub/"]);

        // With new text it can be committed, if the user wants that.
        repo.write("b.ts", "new text\n");
        assert_eq!(listed(&repo)[2], "b.ts kept");
        commit_files(&repo.path, &["b.ts".into()], "Again", &no_env()).unwrap();
        assert_eq!(repo.committed(), "M b.ts");

        let plain = repo.dir.with_file_name("plain");
        fs::create_dir(&plain).unwrap();
        fs::write(plain.join("a.txt"), "a").unwrap();
        assert_eq!(uncommitted(&plain.to_string_lossy()).unwrap(), Uncommitted::default());
    }

    #[test]
    fn a_case_rename_is_not_a_file_that_was_kept() {
        let repo = Repo::new("caselist");
        fs::create_dir(repo.dir.join("src")).unwrap();
        repo.commit("src/x.ts");
        repo.git(&["mv", "a.ts", "A.ts"]);
        repo.git(&["mv", "src", "tmp"]);
        repo.git(&["mv", "tmp", "Src"]);
        assert_eq!(listed(&repo), ["A.ts", "Src/x.ts", "a.ts", "src/x.ts"]);
        let files = listed(&repo);
        commit_files(&repo.path, &files, "Rename", &no_env()).unwrap();
        assert_eq!(repo.committed(), "A A.ts\nA Src/x.ts\nD a.ts\nD src/x.ts");
        assert_eq!(listed(&repo), [""; 0]);
    }

    #[test]
    fn makes_the_first_commit() {
        let repo = Repo::new("first");
        repo.git(&["checkout", "--orphan", "fresh"]);
        repo.git(&["rm", "-r", "--cached", "."]);
        commit_files(&repo.path, &["a.ts".into()], "First", &no_env()).unwrap();
        assert_eq!(status(&repo.path), "?? b.ts\n?? gone.ts");
    }

    #[test]
    fn committing_no_files_does_not_commit_what_is_staged() {
        let repo = Repo::new("none");
        repo.write("b.ts", "two\n");
        repo.git(&["add", "b.ts"]);
        assert!(commit_files(&repo.path, &[], "Nothing", &no_env()).is_err());
        assert_eq!(status(&repo.path), "M  b.ts");
    }

    #[test]
    fn a_file_removed_from_git_but_kept_is_not_added_again() {
        let repo = Repo::new("kept");
        repo.git(&["rm", "--cached", "a.ts", "b.ts"]);
        repo.write(".gitignore", "a.ts\n");
        repo.write("a.ts", "secret\n");
        let before = status(&repo.path);
        for name in ["a.ts", "b.ts"] {
            let err = commit_files(&repo.path, &[".gitignore".into(), name.into()], "Untrack", &no_env()).unwrap_err();
            assert!(err.starts_with(&format!("{name} was removed from git")), "{err}");
            assert_eq!(status(&repo.path), before);
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_commit_gives_the_reason_and_leaves_the_index_as_it_was() {
        let repo = Repo::new("hookfails");
        hook(&repo.dir.join(".git"), "pre-commit", "echo 'lint: a.ts is wrong'; exit 1");
        for name in ["a.ts", "b.ts", "new.ts", "staged.ts"] {
            repo.write(name, "two\n");
        }
        repo.git(&["add", "b.ts", "staged.ts"]);
        let before = status(&repo.path);
        let files = ["a.ts", "new.ts", "staged.ts"].map(String::from);
        assert_eq!(commit_files(&repo.path, &files, "Add", &no_env()).unwrap_err(), "lint: a.ts is wrong");
        assert_eq!(status(&repo.path), before);
        assert!(before.contains("?? new.ts") && before.contains("A  staged.ts"), "{before}");
    }

    #[test]
    fn a_repository_inside_is_refused_and_not_staged() {
        let repo = Repo::new("nested");
        let inner = repo.dir.join("sub");
        fs::create_dir(&inner).unwrap();
        git_in(&inner, &["init"]);
        git_in(&inner, &["-c", "user.name=Test", "-c", "user.email=t@example.com", "commit", "--allow-empty", "-m", "inner"]);
        repo.write("a.ts", "two\n");
        let before = status(&repo.path);
        let err = commit_files(&repo.path, &["a.ts".into(), "sub/".into()], "Add", &no_env()).unwrap_err();
        assert_eq!(err, "sub/ is a repository inside this one, so it can't be committed here.");
        assert_eq!(status(&repo.path), before);
    }

    #[test]
    fn a_new_edit_of_a_listed_file_can_be_told() {
        let repo = Repo::new("stamp");
        let stamps = || uncommitted(&repo.path).unwrap().files.into_iter().map(|f| f.stamp).collect::<Vec<_>>();
        fs::remove_file(repo.dir.join("gone.ts")).unwrap();
        repo.write("a.ts", "two\n");
        let first = stamps();
        assert_eq!(first[1], "", "deleted");
        assert_eq!(stamps(), first);
        repo.write("a.ts", "longer\n");
        let longer = stamps();
        assert_ne!(longer, first);
        // Another text of the same size.
        repo.write("a.ts", "LONGER\n");
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(5);
        fs::File::options().write(true).open(repo.dir.join("a.ts")).unwrap().set_modified(later).unwrap();
        assert_ne!(stamps(), longer);
    }

    /// What the box shows: the files, and the repositories inside.
    fn shown(repo: &Repo) -> (Vec<String>, Vec<String>) {
        (listed(repo), uncommitted(&repo.path).unwrap().nested)
    }

    /// Make the folder `sub` a repository of its own, with one file.
    fn nest(repo: &Repo) -> PathBuf {
        let inner = repo.dir.join("sub");
        git_in(&repo.dir, &["init", "sub"]);
        for (key, value) in [("user.email", "test@example.com"), ("user.name", "Test"), ("core.autocrlf", "false")] {
            git_in(&inner, &["config", key, value]);
        }
        commit_inside(&inner, "one\n");
        inner
    }

    fn commit_inside(inner: &Path, text: &str) {
        fs::write(inner.join("x.ts"), text).unwrap();
        git_in(inner, &["add", "."]);
        git_in(inner, &["commit", "-m", "inner"]);
    }

    #[test]
    fn a_repository_inside_is_refused_also_when_git_has_a_link_to_it() {
        let repo = Repo::new("nestedlink");
        let inner = nest(&repo);
        let refused = |state: &str| {
            assert_eq!(status(&repo.path), state);
            assert_eq!(shown(&repo), (vec![], vec!["sub/".to_string()]), "{state}");
            let err = commit_files(&repo.path, &["sub".into()], "Link", &no_env()).unwrap_err();
            assert_eq!(err, "sub/ is a repository inside this one, so it can't be committed here.", "{state}");
            assert_eq!(status(&repo.path), state);
        };
        repo.git(&["add", "sub"]);
        refused("A  sub");
        repo.git(&["commit", "-m", "link"]);
        commit_inside(&inner, "two\n");
        refused(" M sub");
        repo.git(&["rm", "--cached", "-f", "sub"]);
        refused("D  sub\n?? sub/");

        // Without the repository, only the link is left to remove.
        fs::remove_dir_all(&inner).unwrap();
        assert_eq!(shown(&repo), (vec!["sub".to_string()], vec![]));
        commit_files(&repo.path, &["sub".into()], "Unlink", &no_env()).unwrap();
        assert_eq!(repo.committed(), "D sub");
    }

    #[test]
    fn a_registered_submodule_can_be_committed() {
        let repo = Repo::new("submodule");
        let lib = Repo::new("submodule_lib");
        repo.git(&["-c", "protocol.file.allow=always", "submodule", "add", &lib.path, "libs/sub é"]);
        let files = [".gitmodules", "libs/sub é"].map(String::from);
        assert_eq!(shown(&repo), (files.to_vec(), vec![]));
        commit_files(&repo.path, &files, "Add library", &no_env()).unwrap();
        assert_eq!(repo.committed(), "A .gitmodules\nA libs/sub é");
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_commit_says_nothing_about_line_ends() {
        let repo = Repo::new("crlfwarning");
        repo.git(&["config", "core.autocrlf", "true"]);
        hook(&repo.dir.join(".git"), "pre-commit", "echo 'lint failed'; exit 1");
        repo.write("a.ts", "two\n");
        repo.write("new.ts", "two\n");
        assert_eq!(commit_files(&repo.path, &["a.ts".into(), "new.ts".into()], "Add", &no_env()).unwrap_err(), "lint failed");
    }

    #[cfg(unix)]
    #[test]
    fn says_when_a_failed_commit_could_not_be_cleaned_up() {
        let repo = Repo::new("cleanup");
        hook(&repo.dir.join(".git"), "pre-commit", "echo 'lint failed'; echo broken > .git/index; exit 1");
        repo.write("new.ts", "two\n");
        let err = commit_files(&repo.path, &["new.ts".into()], "Add", &no_env()).unwrap_err();
        assert!(err.starts_with("lint failed\nThe new files are still staged: "), "{err}");
    }

    /// On a disk that ignores case, the old name still leads to the file.
    #[test]
    fn commits_a_rename_that_only_changes_case() {
        let repo = Repo::new("case");
        repo.write(".gitignore", "forced.ts\n");
        repo.write("forced.ts", "new\n");
        repo.git(&["add", "-f", "forced.ts"]);
        repo.git(&["mv", "a.ts", "A.ts"]);
        repo.git(&["rm", "gone.ts"]);
        for name in ["b.ts", "left out.ts"] {
            repo.write(name, "two\n");
        }
        repo.git(&["add", "left out.ts"]);
        let files = ["a.ts", "A.ts", "b.ts", "gone.ts", "forced.ts"].map(String::from);
        commit_files(&repo.path, &files, "Rename", &no_env()).unwrap();
        assert_eq!(repo.committed(), "A A.ts\nD a.ts\nM b.ts\nA forced.ts\nD gone.ts");
        assert_eq!(status(&repo.path), "A  \"left out.ts\"\n?? .gitignore");
    }

    #[test]
    fn half_of_a_case_rename_is_refused() {
        let repo = Repo::new("casehalf");
        if !repo.dir.join("A.TS").exists() {
            return; // On this disk they are two files.
        }
        repo.git(&["mv", "a.ts", "A.ts"]);
        repo.write("b.ts", "two\n");
        let before = status(&repo.path);
        for half in ["a.ts", "A.ts"] {
            let err = commit_files(&repo.path, &["b.ts".into(), half.into()], "Rename", &no_env()).unwrap_err();
            assert_eq!(err, "a.ts was renamed to A.ts, with only other capitals. That is one change, so tick both names or neither.");
            assert_eq!(status(&repo.path), before);
        }
        commit_files(&repo.path, &["b.ts".into()], "Other", &no_env()).unwrap();
        assert_eq!(repo.committed(), "M b.ts");
    }

    /// Windows' git does this unless told otherwise.
    #[test]
    fn line_ends_that_git_converts_are_no_change() {
        let repo = Repo::new("autocrlf");
        repo.git(&["config", "core.autocrlf", "true"]);
        fs::remove_file(repo.dir.join("a.ts")).unwrap();
        repo.git(&["checkout", "a.ts"]);
        let text = || fs::read_to_string(repo.dir.join("a.ts")).unwrap();
        assert_eq!(text(), "one\r\n");
        assert_eq!(listed(&repo), [""; 0]);

        repo.git(&["rm", "--cached", "a.ts"]);
        let err = commit_files(&repo.path, &["a.ts".into()], "Same", &no_env()).unwrap_err();
        assert!(err.starts_with("a.ts was removed from git"), "{err}");
        repo.git(&["reset"]);

        repo.write("a.ts", "one\r\ntwo\r\n");
        repo.write("new.ts", "new\r\n");
        repo.git(&["mv", "b.ts", "B.ts"]);
        commit_files(&repo.path, &["a.ts", "new.ts", "b.ts", "B.ts"].map(String::from), "Edit", &no_env()).unwrap();
        assert_eq!(listed(&repo), [""; 0]);
        assert_eq!(repo.git(&["show", "HEAD:a.ts", "HEAD:new.ts"]), "one\ntwo\nnew");
        assert_eq!(text(), "one\r\ntwo\r\n");
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_case_rename_leaves_the_index_as_it_was() {
        let repo = Repo::new("casefails");
        repo.git(&["mv", "a.ts", "A.ts"]);
        repo.write("new.ts", "new\n");
        let before = status(&repo.path);
        hook(&repo.dir.join(".git"), "pre-commit", "echo 'lint failed'; exit 1");
        let files = ["a.ts", "A.ts", "new.ts"].map(String::from);
        assert_eq!(commit_files(&repo.path, &files, "Rename", &no_env()).unwrap_err(), "lint failed");
        assert_eq!(status(&repo.path), before);
    }

    #[cfg(unix)]
    #[test]
    fn hooks_run_as_in_a_terminal() {
        let repo = Repo::new("hookenv");
        // Its own command from PATH, a pattern, and no input to wait for.
        hook(&repo.dir.join(".git"), "pre-commit", "only-in-terminal && git diff --cached --name-only -- '*.ts' > seen; cat >> seen");
        let bin = repo.dir.with_file_name("bin");
        fs::create_dir_all(&bin).unwrap();
        fs::copy("/usr/bin/true", bin.join("only-in-terminal")).unwrap();
        let path = format!("{}:{}", bin.display(), std::env::var("PATH").unwrap());
        repo.write("a.ts", "two\n");
        commit_files(&repo.path, &["a.ts".into()], "Add", &HashMap::from([("PATH".into(), path)])).unwrap();
        assert_eq!(fs::read_to_string(repo.dir.join("seen")).unwrap(), "a.ts\n");
    }

    #[test]
    fn says_what_would_be_pushed_and_where() {
        let repo = Repo::with_remote("target");
        let target = || push_target(&repo.path).unwrap();
        let head = || repo.git(&["rev-parse", "HEAD"]);
        assert_eq!(target(), PushTarget { remote: "origin".into(), branch: "main".into(), sets_upstream: false, commit: head(), ahead: 0 });
        repo.commit("c.ts");
        assert_eq!(target().ahead, 1);

        // Its upstream is main, but it must never be pushed there.
        repo.git(&["checkout", "-b", "feat/search", "--track", "origin/main"]);
        repo.commit("d.ts");
        repo.commit("e.ts");
        let wanted = PushTarget { remote: "origin".into(), branch: "feat/search".into(), sets_upstream: true, commit: head(), ahead: 2 };
        assert_eq!(target(), wanted);
        repo.git(&["branch", "--unset-upstream"]);
        assert_eq!(target(), wanted);

        repo.git(&["remote", "add", "fork", "../fork.git"]);
        repo.git(&["config", "remote.pushDefault", "fork"]);
        assert_eq!(target().remote, "fork");
    }

    #[test]
    fn says_when_there_is_nowhere_to_push() {
        let repo = Repo::new("nowhere");
        assert_eq!(push_target(&repo.path).unwrap_err(), "no-remote");
        repo.git(&["checkout", "--detach"]);
        assert_eq!(push_target(&repo.path).unwrap_err(), "detached-head");
        repo.git(&["checkout", "--orphan", "fresh"]);
        repo.git(&["remote", "add", "elsewhere", "../elsewhere.git"]);
        let target = push_target(&repo.path).unwrap();
        assert_eq!((target.remote.as_str(), target.ahead), ("elsewhere", 0));
    }

    #[test]
    fn pushes_only_the_branch_that_was_confirmed() {
        let repo = Repo::with_remote("push");
        let main = repo.git(&["rev-parse", "main"]);
        repo.git(&["checkout", "-b", "feat/search", "--track", "origin/main"]);
        repo.commit("c.ts");
        repo.git(&["tag", "-a", "v1", "-m", "v1"]);
        repo.git(&["config", "push.followTags", "true"]);
        let target = push_target(&repo.path).unwrap();
        push_branch(&repo.path, &target, &no_env()).unwrap();

        let head = repo.git(&["rev-parse", "HEAD"]);
        assert_eq!(
            repo.remote_git(&["for-each-ref", "--format=%(refname) %(objectname)"]),
            format!("refs/heads/feat/search {head}\nrefs/heads/main {main}")
        );
        assert_eq!(repo.git(&["rev-parse", "--abbrev-ref", "@{upstream}"]), "origin/feat/search");
        assert_eq!(push_target(&repo.path).unwrap(), PushTarget { sets_upstream: false, ahead: 0, ..target.clone() });

        // The question was about one commit; there are two now.
        repo.commit("extra.ts");
        let err = push_branch(&repo.path, &target, &no_env()).unwrap_err();
        assert!(err.starts_with("feat/search has changed since you were asked, so nothing was pushed."), "{err}");
        assert_eq!(repo.remote_git(&["rev-parse", "feat/search"]), head);

        repo.git(&["checkout", "-b", "other"]);
        repo.commit("d.ts");
        let err = push_branch(&repo.path, &target, &no_env()).unwrap_err();
        assert_eq!(err, "feat/search is no longer checked out here, so nothing was pushed.");
        assert_eq!(repo.remote_git(&["rev-parse", "feat/search"]), head);
    }

    #[test]
    fn a_rejected_push_is_reported_and_never_forced() {
        let repo = Repo::with_remote("rejected");
        let before = repo.git(&["rev-parse", "HEAD"]);
        repo.commit("theirs.ts");
        repo.git(&["push", "origin", "main"]);
        let theirs = repo.remote_git(&["rev-parse", "main"]);
        repo.git(&["reset", "--hard", &before]);
        repo.commit("ours.ts");

        // Once with their commit known here, and once without.
        for _ in 0..2 {
            let target = push_target(&repo.path).unwrap();
            assert_eq!(target.ahead, 1);
            let err = push_branch(&repo.path, &target, &no_env()).unwrap_err();
            assert_eq!(err, "push-rejected");
            assert_eq!(repo.remote_git(&["rev-parse", "main"]), theirs);
            repo.git(&["update-ref", "refs/remotes/origin/main", &before]);
            repo.git(&["reflog", "expire", "--expire=now", "--all"]);
            repo.git(&["gc", "--prune=now"]);
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_push_that_a_hook_refuses_gives_the_text_of_the_hook() {
        let repo = Repo::with_remote("refused");
        repo.commit("c.ts");
        let target = push_target(&repo.path).unwrap();
        let origin = repo.dir.with_file_name("origin.git");
        hook(&origin, "update", "echo 'main is protected'; exit 1");
        let err = push_branch(&repo.path, &target, &no_env()).unwrap_err();
        assert!(err.contains("main is protected") && err.contains("[remote rejected]"), "{err}");

        hook(&repo.dir.join(".git"), "pre-push", "echo 'tests failed'; exit 1");
        let err = push_branch(&repo.path, &target, &no_env()).unwrap_err();
        assert!(err.contains("tests failed"), "{err}");
    }

    /// A linked worktree of `repo` on the branch `work`, as a `Repo` that shares its folder.
    fn linked(repo: &Repo) -> Repo {
        let dir = repo.dir.with_file_name("wt");
        repo.git(&["worktree", "add", "-b", "work", "../wt"]);
        Repo { path: dir.to_string_lossy().into_owned(), dir }
    }

    #[test]
    fn everything_in_a_worktree_can_be_committed_before_it_is_removed() {
        let repo = Repo::new("commitall");
        let wt = linked(&repo);
        wt.write(".gitignore", "*.log\n");
        wt.write("a.ts", "two\n");
        wt.write("new é.ts", "new\n");
        wt.write("x.log", "log\n");
        fs::remove_file(wt.dir.join("gone.ts")).unwrap();
        wt.git(&["mv", "b.ts", "moved.ts"]);

        let check = check_removal(&repo.path, &wt.path).unwrap();
        assert_eq!((check.no_commit, check.branch.as_deref()), (None, Some("work")));
        let names: Vec<&str> = check.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(names, [".gitignore", "a.ts", "b.ts", "gone.ts", "moved.ts", "new é.ts"]);
        assert_eq!(check.blockers.len(), 7, "and the ignored file");

        commit_all(&wt.path, "work", &check.files, "Save", &no_env()).unwrap();
        let left = check_removal(&repo.path, &wt.path).unwrap();
        assert_eq!(left.blockers, [Blocker { path: "x.log".into(), kind: "ignored".into() }]);
        assert!(left.files.is_empty() && left.no_commit.is_none());
        git::remove_worktree(&repo.path, &wt.path, &["x.log".into()]).unwrap();
        assert_eq!(repo.git(&["show", "work:new é.ts"]), "new");
    }

    #[test]
    fn a_file_that_changed_or_appeared_since_the_list_stops_the_commit() {
        let repo = Repo::new("commitstale");
        let wt = linked(&repo);
        wt.write("a.ts", "two\n");
        let listed = check_removal(&repo.path, &wt.path).unwrap().files;
        let head = wt.git(&["rev-parse", "HEAD"]);
        let refused = || {
            let err = commit_all(&wt.path, "work", &listed, "Save", &no_env()).unwrap_err();
            assert!(err.starts_with("Some files have changed"), "{err}");
            assert_eq!(wt.git(&["rev-parse", "HEAD"]), head);
        };
        wt.write("a.ts", "longer\n");
        refused();
        wt.write("a.ts", "two\n");
        wt.write("new.ts", "new\n");
        refused();
    }

    #[test]
    fn says_why_a_worktree_can_not_be_committed_whole() {
        let repo = Repo::new("commitrefused");
        let wt = linked(&repo);
        let why = || {
            let check = check_removal(&repo.path, &wt.path).unwrap();
            assert!(check.files.is_empty() && !check.blockers.is_empty());
            let why = check.no_commit.unwrap();
            assert_eq!(commit_all(&wt.path, "work", &[], "Save", &no_env()).unwrap_err(), why);
            why
        };
        let inner = wt.dir.join("sub");
        fs::create_dir(&inner).unwrap();
        git_in(&inner, &["init"]);
        assert!(why().starts_with("sub/ is a repository inside this one"));
        fs::remove_dir_all(&inner).unwrap();

        wt.git(&["rm", "--cached", "b.ts"]);
        assert!(why().starts_with("b.ts was removed from git but is still in the folder"));
        wt.git(&["reset", "--hard"]);

        wt.write("a.ts", "stashed\n");
        wt.git(&["stash"]);
        wt.commit("a.ts");
        assert!(!run(&wt.path, &["stash", "pop"], &no_env(), "").unwrap().status.success());
        assert!(why().starts_with("a.ts has merge conflicts"));
        wt.git(&["reset", "--hard"]);

        wt.git(&["checkout", "-b", "other", "HEAD~"]);
        wt.write("a.ts", "other\n");
        wt.git(&["commit", "-am", "other"]);
        assert!(!run(&wt.path, &["merge", "work"], &no_env(), "").unwrap().status.success());
        assert!(why().starts_with("A merge or cherry-pick is in progress"));
        wt.git(&["merge", "--abort"]);

        wt.git(&["checkout", "--detach"]);
        wt.write("a.ts", "lost\n");
        assert!(why().starts_with("No branch is checked out here"));
    }

    #[test]
    fn a_submodule_is_found_before_anything_is_committed() {
        let repo = Repo::new("commitsub");
        let library = Repo::new("commitsublib");
        repo.git(&["-c", "protocol.file.allow=always", "submodule", "add", &library.path, "lib"]);
        repo.git(&["commit", "-m", "lib"]);
        let wt = linked(&repo);
        let refused = || check_removal(&repo.path, &wt.path).unwrap().refused;
        assert_eq!(refused(), None, "git removes a worktree whose submodules were never set up");

        wt.write("a.ts", "two\n");
        let listed = check_removal(&repo.path, &wt.path).unwrap().files;
        wt.git(&["-c", "protocol.file.allow=always", "submodule", "update", "--init"]);
        let why = refused().unwrap();
        assert!(why.starts_with("This worktree has submodules"), "{why}");
        let head = wt.git(&["rev-parse", "HEAD"]);
        assert_eq!(commit_all(&wt.path, "work", &listed, "Save", &no_env()).unwrap_err(), why);
        assert_eq!(wt.git(&["rev-parse", "HEAD"]), head);
        wt.git(&["checkout", "a.ts"]);
        assert_eq!(git::remove_worktree(&repo.path, &wt.path, &[]).unwrap_err(), why);
    }

    #[test]
    fn content_that_is_only_staged_is_never_committed_over() {
        let repo = Repo::new("stagedonly");
        let wt = linked(&repo);
        let head = wt.git(&["rev-parse", "HEAD"]);
        // MM with the file on disk as it was, and MD, AM and AD.
        for (name, on_disk) in [("a.ts", Some("one\n")), ("b.ts", None), ("new.ts", Some("later\n")), ("gone too.ts", None)] {
            wt.write(name, "only staged\n");
            wt.git(&["add", name]);
            match on_disk {
                Some(text) => wt.write(name, text),
                None => fs::remove_file(wt.dir.join(name)).unwrap(),
            }
            let check = check_removal(&repo.path, &wt.path).unwrap();
            let why = check.no_commit.unwrap_or_else(|| panic!("{name} was offered"));
            assert!(why.contains(name) && why.contains("staged") && check.files.is_empty(), "{why}");
            let listed = uncommitted(&wt.path).unwrap().files;
            assert_eq!(commit_all(&wt.path, "work", &listed, "Save", &no_env()).unwrap_err(), why);
            assert_eq!(wt.git(&["rev-parse", "HEAD"]), head);
            assert_eq!(wt.git(&["show", &format!(":{name}")]), "only staged");
            wt.git(&["reset", "--hard"]);
        }
    }

    #[test]
    fn a_commit_goes_only_to_the_branch_that_was_shown() {
        let repo = Repo::new("otherbranch");
        let wt = linked(&repo);
        wt.write("a.ts", "two\n");
        wt.write("new.ts", "new\n");
        let check = check_removal(&repo.path, &wt.path).unwrap();
        wt.git(&["checkout", "-b", "elsewhere"]);
        let before = status(&wt.path);
        assert_eq!(check_removal(&repo.path, &wt.path).unwrap().files, check.files, "the files can't tell");
        let err = commit_all(&wt.path, "work", &check.files, "Save", &no_env()).unwrap_err();
        assert!(err.starts_with("work is no longer checked out here"), "{err}");
        assert_eq!(wt.git(&["rev-parse", "elsewhere"]), wt.git(&["rev-parse", "main"]));
        assert_eq!(status(&wt.path), before);
    }

    #[test]
    fn what_can_be_committed_is_exactly_what_is_shown() {
        let repo = Repo::new("sameset");
        let wt = linked(&repo);
        wt.git(&["mv", "a.ts", "moved.ts"]);
        wt.write("b.ts", "two\n");
        wt.write("new é.ts", "new\n");
        let check = check_removal(&repo.path, &wt.path).unwrap();
        let mut shown: Vec<&str> = check.blockers.iter().map(|b| b.path.as_str()).collect();
        shown.sort();
        assert_eq!(check.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), shown);
    }

    #[cfg(unix)]
    #[test]
    fn a_hook_that_stops_the_commit_keeps_the_worktree() {
        let repo = Repo::new("commitallhook");
        let wt = linked(&repo);
        hook(&repo.dir.join(".git"), "pre-commit", "echo 'lint: a.ts is wrong'; exit 1");
        wt.write("a.ts", "two\n");
        wt.write("new.ts", "new\n");
        let check = check_removal(&repo.path, &wt.path).unwrap();
        let err = commit_all(&wt.path, "work", &check.files, "Save", &no_env()).unwrap_err();
        assert_eq!(err, "lint: a.ts is wrong");
        assert_eq!(check_removal(&repo.path, &wt.path).unwrap(), check);
        assert_eq!(fs::read_to_string(wt.dir.join("new.ts")).unwrap(), "new\n");
        assert!(git::remove_worktree(&repo.path, &wt.path, &[]).is_err());
    }

    #[test]
    fn edits_that_git_was_told_to_ignore_block_removal() {
        let repo = Repo::new("hidden");
        let wt = linked(&repo);
        for flag in ["assume-unchanged", "skip-worktree"] {
            // Git would then mark all it writes to an index as unchanged.
            wt.git(&["config", "core.ignoreStat", "true"]);
            wt.git(&["update-index", &format!("--{flag}"), "a.ts", "b.ts", "gone.ts"]);
            wt.write("a.ts", "mine\n");
            wt.write("b.ts", "one\n"); // written again, with the same text
            fs::remove_file(wt.dir.join("gone.ts")).unwrap();
            let check = check_removal(&repo.path, &wt.path).unwrap();
            assert_eq!(check.blockers, [Blocker { path: "a.ts".into(), kind: "hidden".into() }], "{flag}");
            let why = check.no_commit.unwrap();
            assert!(why.starts_with("Git was told to ignore changes in a.ts"), "{why}");
            assert_eq!(commit_all(&wt.path, "work", &[], "Save", &no_env()).unwrap_err(), why);
            assert!(git::remove_worktree(&repo.path, &wt.path, &["a.ts".into()]).is_err());
            assert_eq!(fs::read_to_string(wt.dir.join("a.ts")).unwrap(), "mine\n");
            wt.git(&["update-index", &format!("--no-{flag}"), "a.ts", "b.ts", "gone.ts"]);
            wt.git(&["config", "--unset", "core.ignoreStat"]);
            wt.git(&["reset", "--hard"]);
        }
        let left = fs::read_dir(repo.dir.join(".git/worktrees/wt")).unwrap().flatten();
        assert!(!left.into_iter().any(|e| e.file_name().to_string_lossy().starts_with("agentpanel-")));
    }

    /// macOS can't have such a file on disk, but git can have it in its index.
    #[cfg(unix)]
    #[test]
    fn a_name_that_is_not_text_is_refused_rather_than_guessed() {
        use std::os::unix::ffi::OsStrExt;
        let repo = Repo::new("nottext");
        let wt = linked(&repo);
        let entry = format!("100644,{},", wt.git(&["rev-parse", "HEAD:a.ts"]));
        let info = [entry.as_bytes(), b"a\xff.ts"].concat();
        let mut add = Command::new("git");
        add.arg("-C").arg(&wt.dir).args(["update-index", "--add", "--cacheinfo"]).arg(std::ffi::OsStr::from_bytes(&info));
        assert!(add.status().unwrap().success());
        assert_eq!(check_removal(&repo.path, &wt.path).unwrap_err(), NOT_TEXT);
        assert_eq!(git::remove_worktree(&repo.path, &wt.path, &[]).unwrap_err(), NOT_TEXT);
    }

    #[test]
    fn a_sparse_checkout_is_still_removed() {
        let repo = Repo::new("sparse");
        fs::create_dir(repo.dir.join("docs")).unwrap();
        repo.commit("docs/guide.md");
        let wt = linked(&repo);
        wt.git(&["sparse-checkout", "set", "src"]);
        assert!(!wt.dir.join("docs/guide.md").exists());
        assert!(wt.git(&["ls-files", "-v"]).contains("S docs/guide.md"));
        assert_eq!(check_removal(&repo.path, &wt.path).unwrap().blockers, []);
        git::remove_worktree(&repo.path, &wt.path, &[]).unwrap();
        assert!(!wt.dir.exists());
    }

    #[test]
    fn commits_on_no_branch_or_tag_block_removal() {
        let repo = Repo::new("lostcommits");
        let wt = linked(&repo);
        let check = || check_removal(&repo.path, &wt.path).unwrap();
        assert_eq!(check().branch.as_deref(), Some("work"));
        wt.git(&["checkout", "--detach"]);
        assert_eq!((check().branch, check().refused), (None, None), "main has its commit");

        wt.commit("c.ts");
        wt.commit("d.ts");
        let why = check().refused.unwrap();
        assert!(why.contains("2 commits"), "{why}");
        assert_eq!(git::remove_worktree(&repo.path, &wt.path, &[]).unwrap_err(), why);
        assert!(wt.dir.join("d.ts").exists());

        for reference in ["refs/heads/rescued", "refs/tags/v1", "refs/remotes/origin/work"] {
            wt.git(&["update-ref", reference, "HEAD~"]);
            assert!(check().refused.unwrap().contains("1 commit "), "{reference}");
            wt.git(&["update-ref", reference, "HEAD"]);
            assert_eq!(check().refused, None, "{reference}");
            wt.git(&["update-ref", "-d", reference]);
        }
        wt.git(&["tag", "v1"]);
        git::remove_worktree(&repo.path, &wt.path, &[]).unwrap();
    }

    #[test]
    fn a_lock_is_found_first_with_its_reason() {
        let repo = Repo::new("locked");
        let wt = linked(&repo);
        wt.write("a.ts", "two\n");
        let listed = check_removal(&repo.path, &wt.path).unwrap().files;
        for reason in ["on a portable é disk", ""] {
            repo.git(&["worktree", "lock", "--reason", reason, "../wt"]);
            let why = check_removal(&repo.path, &wt.path).unwrap().refused.unwrap();
            assert!(why.starts_with("This worktree is locked") && why.contains(reason), "{why}");
            let head = wt.git(&["rev-parse", "HEAD"]);
            assert_eq!(commit_all(&wt.path, "work", &listed, "Save", &no_env()).unwrap_err(), why);
            assert_eq!(wt.git(&["rev-parse", "HEAD"]), head);
            assert_eq!(git::remove_worktree(&repo.path, &wt.path, &[]).unwrap_err(), why);
            repo.git(&["worktree", "unlock", "../wt"]);
        }
        assert_eq!(check_removal(&repo.path, &wt.path).unwrap().refused, None);
    }
}
