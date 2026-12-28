import { invoke } from "@tauri-apps/api/core";
import type { DiffBase, DiffComment, DiffFile, TerminalTab, Worktree } from "../types";
import { parseUnifiedDiff, type DiffHunk } from "./diffParse";
import { placeComments } from "./placeComments";

/** Where to read a worktree's diff: its path, on this computer unless it belongs
 *  to a remote repository. */
export interface ReviewSource {
  path: string;
  remoteRepoId?: string;
  /** The `rev` of the `DiffBase`, if that was read; otherwise it is looked up again. */
  base?: string;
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

export function readDiffFiles({ path, remoteRepoId, base }: ReviewSource): Promise<DiffFile[]> {
  return remoteRepoId
    ? invoke("remote_worktree_diff", { repoId: remoteRepoId, path })
    : invoke("worktree_diff", { path, base });
}

/** Null when there is nothing to say: for a remote worktree, a plain folder, or
 *  when git can't tell, which is logged. Never fails. */
export async function readDiffBase({ path, remoteRepoId }: ReviewSource): Promise<DiffBase | null> {
  if (remoteRepoId) return null;
  try {
    return await invoke<DiffBase>("worktree_diff_base", { path });
  } catch (err) {
    // What the backend says about a plain folder. Git's own errors start with "fatal:".
    if (!String(err).startsWith("not a git repository: ")) console.error("worktree_diff_base failed", err);
    return null;
  }
}

export function readFilePatch({ path, remoteRepoId, base }: ReviewSource, file: string): Promise<string> {
  return remoteRepoId
    ? invoke("remote_worktree_file_patch", { repoId: remoteRepoId, path, file })
    : invoke("worktree_file_patch", { path, file, base });
}

/** The hunks of commented files. Null: the file is no longer in the diff.
 *  Missing: its diff couldn't be read. */
export type CommentedHunks = Map<string, DiffHunk[] | null>;

/** Read the diffs that `comments` are about. Never fails. */
export async function readCommentedHunks(source: ReviewSource | null, comments: DiffComment[]): Promise<CommentedHunks> {
  const hunks: CommentedHunks = new Map();
  if (!source || comments.length === 0) return hunks;
  const listed = await readDiffFiles(source).then((files) => new Set(files.map((f) => f.path)), () => null);
  // One at a time: remote Git takes only a few queries at once.
  for (const file of new Set(comments.map((c) => c.file))) {
    if (listed && !listed.has(file)) {
      hunks.set(file, null);
      continue;
    }
    try {
      const patch = await readFilePatch(source, file);
      // Without the list, an empty patch is the sign that the file left the diff.
      hunks.set(file, listed || patch ? parseUnifiedDiff(patch) : null);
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
  const lines = new Map<string, number | null>();
  for (const [file, fileHunks] of hunks) {
    const own = comments.filter((c) => c.file === file);
    if (!fileHunks) {
      for (const c of own) outdated.add(c.id);
      continue;
    }
    for (const { comment, line, status } of placeComments(own, fileHunks)) {
      if (status === "outdated") outdated.add(comment.id);
      if (status === "moved") lines.set(comment.id, line);
    }
  }
  const located = comments.map((c) => (lines.has(c.id) ? { ...c, line: lines.get(c.id) ?? null } : c));
  return { located, outdated };
}
