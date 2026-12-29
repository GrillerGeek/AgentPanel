import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useStore, selectActiveWorktreeId } from "../state/store";
import { oneAtATime } from "../lib/oneAtATime";
import { readDiffBase, readDiffFiles, reviewSource } from "../lib/reviewDiff";
import { parseDraftKey } from "../lib/diffDrafts";
import { isUnsent } from "../lib/reviewProgress";
import { useViewedFiles } from "../lib/useViewedFiles";
import type { DiffBase, DiffComment, DiffFile } from "../types";
import { Button } from "./Button";
import { CommitBox } from "./CommitBox";
import { DetachedComments } from "./DetachedComments";
import { DiffView } from "./DiffView";
import { SendReview } from "./SendReview";
import { SidePanel } from "./SidePanel";

// One reference for "none", since zustand compares selected values by identity.
const NO_COMMENTS: DiffComment[] = [];

/** Short marker shown before a file's path, and what it means. */
const STATUS_MARK: Record<string, { mark: string; words: string }> = {
  added: { mark: "A", words: "Added" },
  modified: { mark: "M", words: "Modified" },
  deleted: { mark: "D", words: "Deleted" },
  untracked: { mark: "?", words: "New, not yet in git" },
};

function comparison({ label, commits }: DiffBase): string {
  if (label === "HEAD") return "Uncommitted changes only";
  const count = commits === 0 ? "no commits yet" : `${commits} commit${commits === 1 ? "" : "s"}`;
  return `Compared with ${label}, ${count}`;
}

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
  const unsentCount = comments.filter(isUnsent).length;
  const drafts = useStore((s) => Object.keys(s.diffDrafts).filter((key) => parseDraftKey(key)?.worktreeId === activeWorktreeId).length);
  const clearDiffComments = useStore((s) => s.clearDiffComments);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const wrap = useStore((s) => s.settings.wrapDiff);
  const updateSettings = useStore((s) => s.updateSettings);
  /** counts the commits and pushes from the box below the list */
  const published = useStore((s) => (activeWorktreeId ? s.publish[activeWorktreeId]?.ended : undefined));
  /** null until the list has been read */
  const [files, setFiles] = useState<DiffFile[] | null>(null);
  const [base, setBase] = useState<DiffBase | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped after every refresh, and handed down to DiffView so its open patch
  // re-fetches too (I5) — otherwise the file list below updates while the hunks
  // stay pinned to a stale patch.
  const [refreshNonce, setRefreshNonce] = useState(0);
  /** counts the refreshes that followed a change of branches or remotes */
  const [refs, setRefs] = useState(0);
  /** whether they have changed since the last refresh */
  const refsChangedRef = useRef(false);
  /** the `refresh` of what is shown; null while the panel is closed */
  const currentRef = useRef<(() => void) | null>(null);
  const viewed = useViewedFiles(activeWorktreeId, worktreePath, remoteRepoId, files, base?.rev);
  /** the patch of the open file that is on screen */
  const shownRef = useRef<{ file: string; patch: string } | null>(null);
  const noteShown = useCallback((file: string, patch: string | null) => {
    shownRef.current = patch === null ? null : { file, patch };
  }, []);

  // An agent that works causes many worktrees-changed events, and a refresh of a large
  // repository takes long, so they don't overlap. Another worktree has its own
  // `refresh`, which doesn't wait for this one. What this one still answers is then
  // ignored, or it would show the wrong worktree's files.
  const refresh = useMemo(() => {
    const run: () => void = oneAtATime(async () => {
      if (currentRef.current !== run) return;
      if (!worktreePath) {
        if (remoteActive) setError("Remote project identity is unavailable; add the repository again.");
        return;
      }
      const refsChanged = refsChangedRef.current;
      refsChangedRef.current = false;
      try {
        const source = { path: worktreePath, remoteRepoId };
        const nextBase = await readDiffBase(source);
        const next = await readDiffFiles({ ...source, base: nextBase?.rev });
        if (currentRef.current !== run) return;
        setFiles(next);
        setBase(nextBase);
        setError(null);
        if (refsChanged) setRefs((n) => n + 1);
      } catch (err) {
        if (currentRef.current !== run) return;
        setError(String(err));
        if (refsChanged) refsChangedRef.current = true;
      }
      setRefreshNonce((n) => n + 1);
    });
    return run;
  }, [worktreePath, remoteRepoId, remoteActive]);

  // Clear the previous worktree's files (and any file it had selected) the
  // instant the active worktree changes — BEFORE the new fetch resolves.
  // Without this, switching worktrees on a large repo leaves the old
  // worktree's file list on screen for however long the request takes (I4).
  useEffect(() => {
    setFiles(null);
    setBase(null);
    setError(null);
    setSelectedDiffFile(null);
  }, [activeWorktreeId, setSelectedDiffFile]);

  useEffect(() => {
    if (!diffOpen) return;
    currentRef.current = refresh;
    refresh();
    return () => { currentRef.current = null; };
  }, [diffOpen, refresh, published]);

  // Reuse the existing worktree file watcher (spec R7) rather than polling.
  useEffect(() => {
    if (!diffOpen) return;
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;
    let disposed = false;
    void listen<"refs" | "files">("worktrees-changed", ({ payload }) => {
      if (payload !== "files") refsChangedRef.current = true;
      if (timer) clearTimeout(timer);
      timer = window.setTimeout(refresh, 250);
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

  const fileRow = (f: DiffFile) => {
    const status = STATUS_MARK[f.status] ?? STATUS_MARK.modified;
    const state = viewed.stateOf(f.path);
    return (
      <li key={f.path}>
        <div className={`diff-file-row${f.path === selectedDiffFile ? " selected" : ""}`}>
          <button
            className="diff-file"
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
            {state === "changed" && <span className="diff-changed" title="Changed since you viewed it">Changed</span>}
          </button>
          <label className="diff-check">
            <input
              type="checkbox"
              aria-label={`Viewed ${f.path}`}
              checked={state === "viewed"}
              onChange={(e) => {
                if (!e.target.checked) viewed.unmark(f.path);
                else void viewed.mark(f.path, shownRef.current?.file === f.path ? shownRef.current.patch : null);
              }}
            />
            Viewed
          </label>
        </div>
        {f.path === selectedDiffFile && worktreePath && (
          <DiffView
            worktreeId={activeWorktreeId}
            path={worktreePath}
            remoteRepoId={remoteRepoId}
            base={base?.rev}
            file={f.path}
            refreshNonce={refreshNonce}
            onShown={noteShown}
          />
        )}
      </li>
    );
  };

  // The rows of all groups are siblings, so that a file keeps its diff and any open
  // comment box when a commit moves it to the other group. No path starts with "/".
  const group = (title: string, members: DiffFile[]) => (members.length === 0 ? [] : [
    <li key={`/${title}`} className="diff-group"><h3>{title}</h3></li>,
    ...members.map(fileRow),
  ]);

  return (
    <SidePanel name="Review" className="diff-panel">
      <header className="panel-head">
        <span className="panel-title">Review</span>
        {!!files?.length && (
          <span className="panel-context">
            {files.filter((f) => viewed.stateOf(f.path) === "viewed").length} of {files.length} viewed
          </span>
        )}
        <div className="diff-panel-actions">
          {remoteRepoId && <Button variant="quiet" onClick={refresh}>Refresh remote diff</Button>}
          <SendReview key={activeWorktreeId} worktreeId={activeWorktreeId} count={unsentCount} />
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

      <div className="diff-base-row">
        {base && <p className="diff-base" title={comparison(base)}>{comparison(base)}</p>}
        {/* Not in the header, whose buttons it would move while a comment is typed. */}
        {drafts > 0 && <span className="send-drafts">{drafts} draft{drafts === 1 ? "" : "s"} not included</span>}
        <label className="diff-check">
          <input type="checkbox" checked={wrap} onChange={(e) => updateSettings({ wrapDiff: e.target.checked })} />
          Wrap lines
        </label>
      </div>
      {error && !!files?.length && (
        <p role="alert">Couldn't refresh the changed files, so this list may be out of date: {error}</p>
      )}
      {!files?.length ? (
        error
          ? <p role="alert">{remoteActive ? "Remote diff unavailable" : "Couldn't read the changes"}: {error}</p>
          : files === null && worktreePath
            ? <p className="diff-loading">Loading changes…</p>
            : <p className="diff-empty">No changes in this worktree.</p>
      ) : (
        <ul className="diff-file-list">
          {remoteRepoId ? files.map(fileRow) : [
            ...group("Uncommitted", files.filter((f) => f.uncommitted)),
            ...group("Committed", files.filter((f) => !f.uncommitted)),
          ]}
        </ul>
      )}

      {files && <DetachedComments key={activeWorktreeId} worktreeId={activeWorktreeId} comments={comments} files={files} />}
      {/* Without a comparison this is a plain folder, or remote. */}
      {files && base && worktreePath && !remoteRepoId && (
        <CommitBox
          key={`commit ${activeWorktreeId}`}
          worktreeId={activeWorktreeId}
          path={worktreePath}
          files={files}
          stateOf={viewed.stateOf}
          base={base}
          refs={refs}
        />
      )}
    </SidePanel>
  );
}
