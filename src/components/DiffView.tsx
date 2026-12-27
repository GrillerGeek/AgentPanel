import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../state/store";
import { parseUnifiedDiff, type DiffHunk } from "../lib/diffParse";
import { draftKey } from "../lib/diffDrafts";
import type { DiffComment } from "../types";
import { CommentEditor } from "./CommentEditor";
import { SavedComment } from "./SavedComment";

// Stable reference for "no comments yet": a fresh `[]` on every selector call
// would make zustand's useSyncExternalStore see a "changed" value on every
// render and re-render forever (no shallow-equal in zustand v5 by default).
const EMPTY_COMMENTS: DiffComment[] = [];

/**
 * One file's unified diff, with a comment affordance on every numbered line.
 *
 * Comments anchor to the **new-side** line number: that is the line that exists
 * in the agent's current file, so it is the one the agent can act on. Deleted
 * lines have no new-side number and are therefore not commentable — comment on
 * the surrounding context instead, or use the file-level comment.
 *
 * `worktreeId` and `path` are deliberately separate: `worktreeId` keys the
 * comment store (matching `notes`, `terminals`, etc. everywhere else in the
 * app), while `path` is the filesystem path handed to the Rust `worktree_*`
 * commands. They coincide for a real git worktree but not for a plain folder
 * (whose id is `"folder:" + path`) — passing the id where a path is expected
 * broke `worktree_file_patch` for that case.
 */
export function DiffView({
  worktreeId,
  path,
  file,
  refreshNonce,
  remoteRepoId,
}: {
  worktreeId: string;
  path: string;
  file: string;
  /** Bumped by DiffPanel on every worktrees-changed event, so an open diff
   *  re-fetches instead of going stale while the file list beneath it updates. */
  refreshNonce: number;
  remoteRepoId?: string;
}) {
  const [hunks, setHunks] = useState<DiffHunk[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [binary, setBinary] = useState(false);
  // The draft key of the one open editor. A key names a line, the whole file or
  // a saved comment being edited, so no two editors can both read as open.
  const [openEditor, setOpenEditor] = useState<string | null>(null);
  const comments = useStore((s) => s.diffComments[worktreeId] ?? EMPTY_COMMENTS);
  const addDiffComment = useStore((s) => s.addDiffComment);
  const drafts = useStore((s) => s.diffDrafts);

  useEffect(() => {
    let cancelled = false;
    setHunks(null); setError(null); setBinary(false);
    void invoke<string>(remoteRepoId ? "remote_worktree_file_patch" : "worktree_file_patch",
      remoteRepoId ? { repoId: remoteRepoId, path, file } : { path, file })
      .then((patch) => {
        if (!cancelled) { setHunks(parseUnifiedDiff(patch)); setBinary(patch.split("\n").some((line) => line.startsWith("Binary files "))); }
      })
      .catch((err) => {
        if (!cancelled) { setHunks([]); setError(remoteRepoId ? String(err) : null); }
      });
    return () => {
      cancelled = true;
    };
  }, [path, file, refreshNonce, remoteRepoId]);

  const fileComments = comments.filter((c) => c.file === file);
  const wholeFileComments = fileComments.filter((c) => c.line === null);

  const fileKey = draftKey(worktreeId, file, null);
  const toggleEditor = (key: string) => setOpenEditor(openEditor === key ? null : key);

  const savedComment = (c: DiffComment) => (
    <SavedComment
      key={c.id}
      worktreeId={worktreeId}
      comment={c}
      openEditor={openEditor}
      setOpenEditor={setOpenEditor}
    />
  );

  if (error) return <p role="alert">Remote patch unavailable: {error}</p>;
  if (binary) return <p className="diff-empty">Binary file — no text diff.</p>;
  if (hunks === null) return <p className="diff-loading">Loading diff…</p>;
  if (hunks.length === 0) return <p className="diff-empty">Nothing to show for this file.</p>;

  return (
    <div className="diff-view">
      <div className="diff-file-comment">
        <button className="diff-file-comment-add" onClick={() => toggleEditor(fileKey)}>
          Comment on this file
        </button>
        {drafts[fileKey] !== undefined && <span className="diff-draft-mark">Draft</span>}

        {wholeFileComments.map(savedComment)}

        {openEditor === fileKey && (
          <CommentEditor
            key={fileKey}
            draftKey={fileKey}
            label="Comment on this file"
            saveLabel="Add comment"
            onSave={(body) => addDiffComment(worktreeId, { file, line: null, code: "", body })}
            onClose={() => setOpenEditor(null)}
          />
        )}
      </div>

      {hunks.map((hunk, hi) => (
        <div className="diff-hunk" key={`${hunk.header}-${hi}`}>
          <div className="diff-hunk-header">{hunk.header}</div>
          {hunk.lines.map((line, li) => {
            const anchored = line.newNo;
            const lineKey = anchored === null ? null : draftKey(worktreeId, file, anchored);
            const lineComments = fileComments.filter((c) => c.line === anchored && anchored !== null);
            return (
              <div key={`${hi}-${li}`}>
                <div
                  className={`diff-row diff-row-${line.kind}`}
                  data-testid={anchored === null ? undefined : `diff-line-${anchored}`}
                  onClick={() => {
                    if (lineKey !== null) toggleEditor(lineKey);
                  }}
                >
                  <span className="diff-lineno diff-lineno-old">{line.oldNo ?? ""}</span>
                  <span className="diff-lineno diff-lineno-new">{line.newNo ?? ""}</span>
                  {lineKey !== null && drafts[lineKey] !== undefined && <span className="diff-draft-mark">Draft</span>}
                  <code className="diff-text">{line.text}</code>
                </div>

                {lineComments.map(savedComment)}

                {lineKey !== null && openEditor === lineKey && (
                  <CommentEditor
                    key={lineKey}
                    draftKey={lineKey}
                    label="Comment on this line"
                    saveLabel="Add comment"
                    onSave={(body) => addDiffComment(worktreeId, { file, line: anchored, code: line.text, body })}
                    onClose={() => setOpenEditor(null)}
                  />
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
