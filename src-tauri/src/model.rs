//! Core data model shared across the Rust core and the frontend.
//!
//! Serialized with camelCase field names so the TypeScript side gets idiomatic
//! `repoId` / `isGit` / `isPrimary` keys.

use serde::{Deserialize, Serialize};

/// A top-level container the user has added: either a git repository or a plain
/// folder. Its `id` is its absolute path (stable + unique).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    pub id: String,
    pub path: String,
    pub name: String,
    pub is_git: bool,
    /// Local branch new worktrees start from. `None` = the primary checkout's
    /// current HEAD (the pre-0.8 behaviour). Absent in older saved files.
    #[serde(default)]
    pub default_branch: Option<String>,
    /// Missing in legacy records means local; remote paths never identify a
    /// repository without their pinned machine/core identities.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<crate::herdr::RemoteTarget>,
}

/// A repository found directly inside a folder the user picked.
#[derive(Debug, Clone, Serialize)]
pub struct FoundRepo {
    pub path: String,
    pub name: String,
    /// already in the list
    pub added: bool,
}

/// An isolated work unit. For git repos this is a real git worktree; for plain
/// folders a single synthesized "main" worktree (`id = "folder:" + path`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub id: String,
    pub repo_id: String,
    pub path: String,
    pub name: String,
    pub branch: Option<String>,
    pub is_primary: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<crate::herdr::RemoteTarget>,
}

/// Pull-request info for a worktree's branch, from the `gh` CLI.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrInfo {
    pub number: u64,
    pub state: String, // OPEN | MERGED | CLOSED
    pub title: String,
    pub url: String,
    pub checks: String, // passing | failing | pending | none
}

/// Live status of a worktree: current branch, dirty-file count, ahead/behind
/// vs upstream, and the last commit summary.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeStatus {
    pub branch: Option<String>,
    pub dirty: usize,
    pub ahead: usize,
    pub behind: usize,
    pub last_commit: Option<String>,
}

/// One changed file in a worktree's review diff.
///
/// `status` is a lowercase word rather than git's letter code so the frontend
/// never has to know git's alphabet: `added` | `modified` | `deleted` |
/// `untracked`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffFile {
    pub path: String,
    pub status: String,
    pub added: usize,
    pub removed: usize,
    pub binary: bool,
    /// Has changes that aren't committed, whether or not it has committed ones
    /// too. Always false for a remote worktree, where this isn't looked up.
    pub uncommitted: bool,
}

/// What a worktree's review is compared with.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffBase {
    /// The branch, such as `origin/main`, or `HEAD` when none was found, so that
    /// only uncommitted changes are shown.
    pub label: String,
    /// Commits since the worktree left that branch.
    pub commits: usize,
    /// The commit where it left it, or `HEAD`. The list and the patches of one refresh
    /// are all read against this, so that it is looked up once.
    pub rev: String,
}

/// A file with uncommitted changes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UncommittedFile {
    pub path: String,
    /// It was removed from git, but is still in the folder.
    pub kept: bool,
    /// Its size and time on disk, to notice that its content changed; empty if it is gone.
    pub stamp: String,
}

/// What there is to commit in a worktree.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Uncommitted {
    pub files: Vec<UncommittedFile>,
    /// Folders that are repositories of their own, which can't be committed here.
    pub nested: Vec<String>,
}

/// A file that removing its worktree would lose.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Blocker {
    /// Ends in "/" for an ignored folder, or a repository inside the worktree.
    pub path: String,
    /// `changed`, `untracked`, `ignored`, or `hidden` if git was told to ignore the change.
    pub kind: String,
}

impl Blocker {
    pub const IGNORED: &'static str = "ignored";
}

/// What stands in the way of removing a worktree.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovalCheck {
    pub blockers: Vec<Blocker>,
    /// What to commit to keep the changed and untracked files.
    pub files: Vec<UncommittedFile>,
    /// Why they can't be committed here; `files` is then empty.
    pub no_commit: Option<String>,
    /// The branch that a commit would go to, and that stays; none if HEAD is detached.
    pub branch: Option<String>,
    /// Why the worktree can't be removed, whatever its files are.
    pub refused: Option<String>,
}

/// Where pushing a worktree's branch would take it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushTarget {
    pub remote: String,
    /// The local branch, and the name it gets on the remote.
    pub branch: String,
    /// Pushing also makes that the branch's upstream.
    pub sets_upstream: bool,
    /// The id of the last commit to push; empty before the first one.
    pub commit: String,
    /// Commits that aren't pushed yet, as far as is known here.
    pub ahead: usize,
}

#[cfg(test)]
mod default_branch_tests {
    use super::*;

    #[test]
    fn repository_saved_before_default_branch_existed_still_loads() {
        let json = r#"{"id":"C:\r","path":"C:\r","name":"r","isGit":true}"#;
        let repo: Repository = serde_json::from_str(json).unwrap();
        assert_eq!(repo.default_branch, None);
    }

    #[test]
    fn default_branch_round_trips_as_camel_case() {
        let repo = Repository {
            id: "x".into(),
            path: "x".into(),
            name: "x".into(),
            is_git: true,
            default_branch: Some("main".into()),
            remote: None,
        };
        let json = serde_json::to_string(&repo).unwrap();
        assert!(json.contains(r#""defaultBranch":"main""#), "{json}");
    }
}
