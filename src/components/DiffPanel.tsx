import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useStore, selectActiveWorktreeId } from "../state/store";
import type { DiffFile } from "../types";
import { Button } from "./Button";
import { DiffView } from "./DiffView";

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
 * No failure shows a toast: an unreadable diff is a normal condition (plain
 * folder, no commits yet), and the panel refreshes on every file-watcher event,
 * so a toast here would spam. A first load that fails lands on the empty state;
 * a refresh that fails keeps the list, and any open comment, and says so.
 */
export function DiffPanel() {
  const diffOpen = useStore((s) => s.diffOpen);
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  // The active tab tracks a worktree by id, but every Rust `worktree_*`
  // command wants a filesystem path. Those coincide for a real git worktree
  // (git.rs sets id = path) but not for a plain folder, whose id is
  // `"folder:" + path" — resolve the actual worktree so the right value goes
  // out, matching every other caller (store.ts's status/PR refreshers).
  const worktreePath = useStore((s) =>
    activeWorktreeId
      ? (Object.values(s.worktrees).flat().find((w) => w.id === activeWorktreeId)?.path ??
          s.terminals.find((t) => t.worktreeId === activeWorktreeId && t.remote)?.cwd ?? null)
      : null,
  );
  const remoteRepoId = useStore((s) => Object.values(s.worktrees).flat().find((w) => w.id === activeWorktreeId && w.remote)?.repoId ??
    s.terminals.find((t) => t.worktreeId === activeWorktreeId && t.remote)?.repoId);
  const remoteActive = useStore((s) => !!s.terminals.find((t) => t.id === s.activeTabId)?.remote) || !!remoteRepoId;
  const selectedDiffFile = useStore((s) => s.selectedDiffFile);
  const setSelectedDiffFile = useStore((s) => s.setSelectedDiffFile);
  const commentCount = useStore(
    (s) => (activeWorktreeId ? s.diffComments[activeWorktreeId]?.length ?? 0 : 0),
  );
  const sendReviewToAgent = useStore((s) => s.sendReviewToAgent);
  const clearDiffComments = useStore((s) => s.clearDiffComments);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const [files, setFiles] = useState<DiffFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Bumped alongside every refresh triggered by a worktrees-changed event, and
  // handed down to DiffView so its open patch re-fetches too (I5) — otherwise
  // the file list below updates while the hunks stay pinned to a stale patch.
  const [refreshNonce, setRefreshNonce] = useState(0);
  const reqRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!worktreePath || (remoteActive && !remoteRepoId)) {
      if (remoteActive) setError("Remote project identity is unavailable; add the repository again.");
      return;
    }
    // Overlapping refreshes are normal here: the panel re-fetches on every
    // worktrees-changed event AND on worktree switch. Ignore any response that
    // is no longer the newest request, or a slow older call can land last and
    // show the wrong worktree's files.
    const seq = ++reqRef.current;
    try {
      const next = await invoke<DiffFile[]>(remoteRepoId ? "remote_worktree_diff" : "worktree_diff",
        remoteRepoId ? { repoId: remoteRepoId, path: worktreePath } : { path: worktreePath });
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
    setFiles([]);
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
          {remoteRepoId && <button className="icon-btn" onClick={() => { setRefreshNonce((n) => n + 1); void refresh(); }}>Refresh remote diff</button>}
          <Button
            variant={commentCount ? "primary" : "standard"}
            disabled={commentCount === 0}
            title="Insert every comment into the active agent's terminal"
            onClick={() => void sendReviewToAgent(activeWorktreeId)}
          >
            Send {commentCount || ""} to agent
          </Button>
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

      {error && files.length > 0 && (
        <p role="alert">Couldn't refresh the changed files, so this list may be out of date: {error}</p>
      )}
      {files.length === 0 ? (
        error && remoteActive
          ? <p role="alert">Remote diff unavailable: {error}</p>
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
                  {remoteRepoId && f.status === "untracked" ? <span className="diff-binary">untracked · open to inspect</span> : f.binary ? (
                    <span className="diff-binary">bin</span>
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
    </aside>
  );
}
