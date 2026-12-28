import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useStore, selectActiveWorktreeId } from "../state/store";
import { newCommentDrafts } from "../lib/diffDrafts";
import { readDiffFiles, reviewSource } from "../lib/reviewDiff";
import type { DiffComment, DiffFile } from "../types";
import { Button } from "./Button";
import { DetachedComments } from "./DetachedComments";
import { DiffView } from "./DiffView";
import { SendReview } from "./SendReview";

// One reference for "none", since zustand compares selected values by identity.
const NO_COMMENTS: DiffComment[] = [];

/** Short marker shown before a file's path, and what it means. */
const STATUS_MARK: Record<string, { mark: string; words: string }> = {
  added: { mark: "A", words: "Added" },
  modified: { mark: "M", words: "Modified" },
  deleted: { mark: "D", words: "Deleted" },
  untracked: { mark: "?", words: "New, not yet in git" },
};

/** Lines added and removed. A zero is left out. */
function LineCounts({ added, removed }: { added: number; removed: number }) {
  if (!added && !removed) return null;
  const lines = (n: number) => (n === 1 ? "line" : "lines");
  const words = [
    added ? `${added} ${lines(added)} added` : "",
    removed ? `${removed}${added ? "" : ` ${lines(removed)}`} removed` : "",
  ].filter(Boolean).join(", ");
  return (
    <span className="diff-counts" role="img" aria-label={words}>
      {added > 0 && <span className="diff-added">+{added}</span>}
      {removed > 0 && <span className="diff-removed">-{removed}</span>}
    </span>
  );
}

/**
 * Right-side review panel: the list of files an agent changed in the active
 * worktree, plus the selected file's diff.
 *
 * Mirrors NotesPanel's shape — it selects the active worktree from the store,
 * so every session-switch path drives it for free, and renders nothing when
 * closed or when no worktree is active.
 *
 * No failure shows a toast: the panel refreshes on every file-watcher event, so a
 * toast here would spam. A first load that fails shows the error in place of the
 * list; a refresh that fails keeps the list, and any open comment, and says so.
 *
 * Comments on files that have left the diff are listed at the end, since they are
 * sent with the rest.
 */
export function DiffPanel() {
  const diffOpen = useStore((s) => s.diffOpen);
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  const worktreePath = useStore((s) => (activeWorktreeId ? reviewSource(s, activeWorktreeId)?.path : undefined));
  const remoteRepoId = useStore((s) => (activeWorktreeId ? reviewSource(s, activeWorktreeId)?.remoteRepoId : undefined));
  const remoteActive = useStore((s) => !!s.terminals.find((t) => t.id === s.activeTabId)?.remote) || !!remoteRepoId;
  const selectedDiffFile = useStore((s) => s.selectedDiffFile);
  const setSelectedDiffFile = useStore((s) => s.setSelectedDiffFile);
  const comments = useStore((s) => (activeWorktreeId && s.diffComments[activeWorktreeId]) || NO_COMMENTS);
  const commentCount = comments.length;
  const drafts = useStore((s) => s.diffDrafts);
  const clearDiffComments = useStore((s) => s.clearDiffComments);
  const requestConfirm = useStore((s) => s.requestConfirm);
  /** null until the list has been read */
  const [files, setFiles] = useState<DiffFile[] | null>(null);
  // The open editor among the comments on files that have left the diff.
  const [openEditor, setOpenEditor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped alongside every refresh triggered by a worktrees-changed event, and
  // handed down to DiffView so its open patch re-fetches too (I5) — otherwise
  // the file list below updates while the hunks stay pinned to a stale patch.
  const [refreshNonce, setRefreshNonce] = useState(0);
  const reqRef = useRef(0);

  const refresh = useCallback(async () => {
    // Overlapping refreshes are normal here: the panel re-fetches on every
    // worktrees-changed event AND on worktree switch. Ignore any response that
    // is no longer the newest request, or a slow older call can land last and
    // show the wrong worktree's files.
    const seq = ++reqRef.current;
    if (!worktreePath) {
      if (remoteActive) setError("Remote project identity is unavailable; add the repository again.");
      return;
    }
    try {
      const next = await readDiffFiles({ path: worktreePath, remoteRepoId });
      if (seq === reqRef.current) { setFiles(next); setError(null); }
    } catch (err) {
      if (seq === reqRef.current) { setError(String(err)); }
    }
  }, [worktreePath, remoteRepoId, remoteActive]);

  // Clear the previous worktree's files (and any file it had selected) the
  // instant the active worktree changes — BEFORE the new fetch resolves.
  // Without this, switching worktrees on a large repo leaves the old
  // worktree's file list on screen for however long the request takes (I4).
  useEffect(() => {
    setFiles(null);
    setError(null);
    setSelectedDiffFile(null);
  }, [activeWorktreeId, setSelectedDiffFile]);

  useEffect(() => {
    if (!diffOpen) return;
    void refresh();
  }, [diffOpen, refresh]);

  // Reuse the existing worktree file watcher (spec R7) rather than polling.
  useEffect(() => {
    if (!diffOpen) return;
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;
    let disposed = false;
    void listen("worktrees-changed", () => {
      if (timer) clearTimeout(timer);
      timer = window.setTimeout(() => {
        void refresh();
        setRefreshNonce((n) => n + 1);
      }, 250);
    }).then((un) => {
      if (disposed) un();
      else unlisten = un;
    });
    return () => {
      disposed = true;
      unlisten?.();
      if (timer) clearTimeout(timer);
    };
  }, [diffOpen, refresh]);

  if (!diffOpen || !activeWorktreeId) return null;

  const gone = ({ file }: { file: string }) => files !== null && !files.some((f) => f.path === file);
  const goneComments = comments.filter(gone);
  const goneDrafts = newCommentDrafts(drafts, activeWorktreeId, openEditor).filter(gone);
  const goneFiles = [...new Set([...goneComments, ...goneDrafts].map((c) => c.file))];

  const clearComments = async () => {
    const confirmed = await requestConfirm({
      message: `Delete ${commentCount} review comment${commentCount === 1 ? "" : "s"}?`,
      detail: "This can't be undone. Unsaved edits to saved comments are deleted too. Drafts of new comments are kept.",
      confirmLabel: "Delete comments",
      danger: true,
    });
    if (confirmed) clearDiffComments(activeWorktreeId);
  };

  return (
    <aside className="diff-panel">
      <header className="panel-head">
        <span className="panel-title">Review</span>
        <div className="diff-panel-actions">
          {remoteRepoId && <Button variant="quiet" onClick={() => { setRefreshNonce((n) => n + 1); void refresh(); }}>Refresh remote diff</Button>}
          <SendReview key={activeWorktreeId} worktreeId={activeWorktreeId} count={commentCount} />
          <Button
            variant="quiet"
            disabled={commentCount === 0}
            title="Delete every saved comment for this worktree"
            onClick={() => void clearComments()}
          >
            Clear
          </Button>
        </div>
      </header>

      {error && !!files?.length && (
        <p role="alert">Couldn't refresh the changed files, so this list may be out of date: {error}</p>
      )}
      {!files?.length ? (
        error
          ? <p role="alert">{remoteActive ? "Remote diff unavailable" : "Couldn't read the changes"}: {error}</p>
          : <p className="diff-empty">No changes in this worktree.</p>
      ) : (
        <ul className="diff-file-list">
          {files.map((f) => {
            const status = STATUS_MARK[f.status] ?? STATUS_MARK.modified;
            return (
              <li key={f.path}>
                <button
                  className={`diff-file${f.path === selectedDiffFile ? " selected" : ""}`}
                  onClick={() => setSelectedDiffFile(f.path === selectedDiffFile ? null : f.path)}
                  title={f.path}
                >
                  <span
                    className={`diff-status diff-status-${f.status}`}
                    role="img"
                    aria-label={status.words}
                    title={status.words}
                  >
                    {status.mark}
                  </span>
                  <span className="diff-file-path">{f.path}</span>
                  {remoteRepoId && f.status === "untracked" ? <span className="diff-binary">Untracked · open to inspect</span> : f.binary ? (
                    <span className="diff-binary">Binary</span>
                  ) : (
                    <LineCounts added={f.added} removed={f.removed} />
                  )}
                </button>
                {f.path === selectedDiffFile && worktreePath && (
                  <DiffView
                    worktreeId={activeWorktreeId}
                    path={worktreePath}
                    remoteRepoId={remoteRepoId}
                    file={f.path}
                    refreshNonce={refreshNonce}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}

      {goneFiles.length > 0 && (
        <section className="diff-gone" aria-labelledby="diff-gone-title">
          <h3 id="diff-gone-title">No longer in this diff</h3>
          {goneFiles.map((file) => (
            <div key={file}>
              <div className="diff-gone-file" title={file}>{file}</div>
              <DetachedComments
                worktreeId={activeWorktreeId}
                comments={goneComments.filter((c) => c.file === file)}
                drafts={goneDrafts.filter((d) => d.file === file)}
                openEditor={openEditor}
                setOpenEditor={setOpenEditor}
              />
            </div>
          ))}
        </section>
      )}
    </aside>
  );
}
