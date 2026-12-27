import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../state/store";
import { hunkTitle, parseUnifiedDiff } from "../lib/diffParse";
import { draftKey } from "../lib/diffDrafts";
import type { DiffComment } from "../types";
import { Button } from "./Button";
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
  // Results carry the file they belong to, so another file's never show, while a
  // refresh of the same file leaves the current diff on screen until it lands.
  const source = JSON.stringify([worktreeId, path, file, remoteRepoId]);
  const [loaded, setLoaded] = useState<{ source: string; patch: string; version: number } | null>(null);
  const [failure, setFailure] = useState<{ source: string; message: string } | null>(null);
  const current = loaded?.source === source ? loaded : null;
  const error = failure?.source === source ? failure.message : null;
  const patch = current?.patch ?? "";
  const hunks = useMemo(() => parseUnifiedDiff(patch), [patch]);
  const binary = patch.split("\n").some((line) => line.startsWith("Binary files "));
  // The draft key of the one open editor. A key names a line, the whole file or
  // a saved comment being edited, so no two editors can both read as open.
  const [openEditor, setOpenEditor] = useState<string | null>(null);
  const comments = useStore((s) => s.diffComments[worktreeId] ?? EMPTY_COMMENTS);
  const addDiffComment = useStore((s) => s.addDiffComment);
  const drafts = useStore((s) => s.diffDrafts);

  useEffect(() => {
    let cancelled = false;
    void invoke<string>(remoteRepoId ? "remote_worktree_file_patch" : "worktree_file_patch",
      remoteRepoId ? { repoId: remoteRepoId, path, file } : { path, file })
      .then((patch) => {
        if (cancelled) return;
        setLoaded((prev) => prev?.source === source && prev.patch === patch
          ? prev
          : { source, patch, version: (prev?.version ?? 0) + 1 });
        setFailure(null);
      })
      .catch((err) => {
        if (!cancelled) setFailure({ source, message: String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [source, path, file, refreshNonce, remoteRepoId]);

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

  if (!current) {
    if (error === null) return <p className="diff-loading">Loading diff…</p>;
    if (remoteRepoId) return <p role="alert">Remote patch unavailable: {error}</p>;
    return <p className="diff-empty">Nothing to show for this file.</p>;
  }
  const staleNotice = error !== null && (
    <p role="alert">Couldn't refresh this diff, so it may be out of date: {error}</p>
  );
  if (binary) return <>{staleNotice}<p className="diff-empty">Binary file — no text diff.</p></>;
  if (hunks.length === 0) return <>{staleNotice}<p className="diff-empty">Nothing to show for this file.</p></>;

  return (
    <div className="diff-view">
      {staleNotice}
      <div className="diff-file-comment">
        <Button onClick={() => toggleEditor(fileKey)}>Comment on this file</Button>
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

      {/* One flat list, with commentable lines keyed by number: an open editor
          then stays mounted when a refresh changes the hunks around it. The other
          rows are keyed by version, so React never moves a line past them, which
          would take the editor's focus. */}
      {hunks.flatMap((hunk, hi) => [
        <div className="diff-hunk-header" key={`${current.version}-${hi}`}>{hunkTitle(hunk.header)}</div>,
        ...hunk.lines.map((line, li) => {
          const anchored = line.newNo;
          const lineKey = anchored === null ? null : draftKey(worktreeId, file, anchored);
          const lineComments = fileComments.filter((c) => c.line === anchored && anchored !== null);
          return (
            <div key={anchored === null ? `${current.version}-${hi}-${li}` : `line-${anchored}`}>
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
        }),
      ])}
    </div>
  );
}
