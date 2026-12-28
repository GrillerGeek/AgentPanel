import { invoke } from "@tauri-apps/api/core";
import type { DiffComment, DiffFile, TerminalTab, Worktree } from "../types";
import { parseUnifiedDiff, type DiffHunk } from "./diffParse";
import { placeComments } from "./placeComments";

/** Where to read a worktree's diff: its path, on this computer unless it belongs
 *  to a remote repository. */
export interface ReviewSource {
  path: string;
  remoteRepoId?: string;
}

/** Null when the worktree is unknown, or remote without its repository. */
export function reviewSource(
  state: { worktrees: Record<string, Worktree[]>; terminals: TerminalTab[] },
  worktreeId: string,
): ReviewSource | null {
  const worktree = Object.values(state.worktrees).flat().find((w) => w.id === worktreeId);
  const remoteTab = state.terminals.find((t) => t.worktreeId === worktreeId && t.remote);
  // The path, not the id: a plain folder's id is `"folder:" + path`.
  const path = worktree?.path ?? remoteTab?.cwd;
  const remoteRepoId = worktree?.remote ? worktree.repoId : remoteTab?.repoId;
  if (!path || ((worktree?.remote || remoteTab) && !remoteRepoId)) return null;
  return { path, remoteRepoId };
}

export function readDiffFiles({ path, remoteRepoId }: ReviewSource): Promise<DiffFile[]> {
  return remoteRepoId
    ? invoke("remote_worktree_diff", { repoId: remoteRepoId, path })
    : invoke("worktree_diff", { path });
}

export function readFilePatch({ path, remoteRepoId }: ReviewSource, file: string): Promise<string> {
  return remoteRepoId
    ? invoke("remote_worktree_file_patch", { repoId: remoteRepoId, path, file })
    : invoke("worktree_file_patch", { path, file });
}

/** The hunks of commented files. Null: the file is no longer in the diff.
 *  Missing: its diff couldn't be read. */
export type CommentedHunks = Map<string, DiffHunk[] | null>;

/** Read the diffs that `comments` are about. Never fails. */
export async function readCommentedHunks(source: ReviewSource | null, comments: DiffComment[]): Promise<CommentedHunks> {
  const hunks: CommentedHunks = new Map();
  if (!source || comments.length === 0) return hunks;
  let listed: Set<string>;
  try {
    listed = new Set((await readDiffFiles(source)).map((f) => f.path));
  } catch {
    return hunks;
  }
  // One at a time: remote Git takes only a few queries at once.
  for (const file of new Set(comments.map((c) => c.file))) {
    if (!listed.has(file)) {
      hunks.set(file, null);
      continue;
    }
    try {
      hunks.set(file, parseUnifiedDiff(await readFilePatch(source, file)));
    } catch {
      // Left out, so its comments keep their saved line and code.
    }
  }
  return hunks;
}

/** `comments` with the lines their code is on now, and the ids of those whose code
 *  has changed. Those keep their saved line. */
export function locateComments(comments: DiffComment[], hunks: CommentedHunks): { located: DiffComment[]; outdated: Set<string> } {
  const outdated = new Set<string>();
  const located = comments.map((comment) => {
    const fileHunks = hunks.get(comment.file);
    if (fileHunks === undefined) return comment;
    const placed = fileHunks && placeComments([comment], fileHunks)[0];
    if (!placed || placed.status === "outdated") {
      outdated.add(comment.id);
      return comment;
    }
    return placed.status === "moved" ? { ...comment, line: placed.line } : comment;
  });
  return { located, outdated };
}
