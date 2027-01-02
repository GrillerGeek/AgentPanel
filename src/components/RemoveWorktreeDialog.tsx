import { useEffect, useId, useRef, useState } from "react";
import { focusActiveTerminal } from "../lib/focusRegions";
import { commitAndRemove } from "../lib/publish";
import { localRemovalText, reviewCounts } from "../lib/repoRemoval";
import { NOT_PUBLISHED, useStore } from "../state/store";
import type { Blocker, WorktreeRemoval } from "../types";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

/** How many files are shown at first. */
const FIRST = 20;

function BlockerList({ title, blockers }: { title: string; blockers: Blocker[] }) {
  const [all, setAll] = useState(false);
  const titleId = useId();
  const firstNew = useRef<HTMLLIElement>(null);
  // The button is now below the rows it added, out of view. They start where it was.
  useEffect(() => { if (all) firstNew.current?.focus(); }, [all]);
  const shown = all ? blockers : blockers.slice(0, FIRST);
  return (
    <>
      <h3 id={titleId}>{title}</h3>
      {/* Can take the focus, so the arrow keys scroll the dialog along it. */}
      <div className="removal-files" role="group" aria-labelledby={titleId} tabIndex={0}>
        <ul>
          {shown.map(({ path, kind }, i) => (
            <li key={`${kind} ${path}`} ref={i === FIRST ? firstNew : undefined} tabIndex={i === FIRST ? -1 : undefined}>
              {path}
              {kind === "untracked" && <span className="commit-note"> new</span>}
              {kind === "hidden" && <span className="commit-note"> hidden from git</span>}
            </li>
          ))}
        </ul>
      </div>
      {blockers.length > FIRST && (
        <p>
          <Button aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? `Show the first ${FIRST}` : `Show all ${blockers.length}`}
          </Button>
        </p>
      )}
    </>
  );
}

/** What to do about a worktree that can't be removed just like that: its files would be
 *  lost, or git or the machine refuses. Also shows that a removal runs. */
export function RemoveWorktreeDialog() {
  const removal = useStore((s) => s.removal);
  return removal && <OpenDialog removal={removal} />;
}

function OpenDialog({ removal }: { removal: WorktreeRemoval }) {
  const { worktree, check, busy, error, committed, gone } = removal;
  const { id, name, remote } = worktree;
  const message = useStore((s) => (s.publish[id] ?? NOT_PUBLISHED).message);
  const setPublish = useStore((s) => s.setPublish);
  const closeRemoval = useStore((s) => s.closeRemoval);
  const finishRemoval = useStore((s) => s.finishRemoval);
  const openWorktreeTerminal = useStore((s) => s.openWorktreeTerminal);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const aboutId = useId();
  const messageId = useId();

  // Each step is a new question, which a key held from the last one must not answer.
  useEffect(() => { (cancelRef.current ?? statusRef.current)?.focus(); }, [removal]);

  const which = `worktree "${name}"${remote ? ` on ${remote.machine}` : ""}`;
  if (busy === "remove") {
    return (
      <Dialog title={`Removing ${which}`} onClose={closeRemoval} initialFocus={statusRef}>
        <p ref={statusRef} role="status" tabIndex={-1} className="confirm-detail removal-status">
          {remote ? "Deleting its folder…" : "Stopping its terminals and deleting its folder…"}
        </p>
      </Dialog>
    );
  }

  // If it can't be removed at all, there is nothing to ask about its files.
  const refused = check?.refused;
  const blockers = refused ? [] : check?.blockers ?? [];
  const ignored = blockers.filter((b) => b.kind === "ignored");
  const work = blockers.filter((b) => b.kind !== "ignored");
  const blocked = work.length + ignored.length > 0;
  const canCommit = work.length > 0 && !check?.noCommit;
  const consequences = localRemovalText(reviewCounts(useStore.getState(), [id]), check?.branch);

  return (
    <Dialog
      title={blocked ? `Remove ${which}?` : `Couldn't remove ${which}`}
      onClose={closeRemoval}
      width={520}
      describedBy={blocked ? aboutId : undefined}
      initialFocus={cancelRef}
      footer={
        <>
          <Button ref={cancelRef} onClick={closeRemoval}>{blocked ? "Cancel" : "Close"}</Button>
          {!gone && (
            <Button
              disabled={!!busy}
              onClick={() => {
                openWorktreeTerminal(worktree);
                focusActiveTerminal(); // once this dialog has closed
                closeRemoval();
              }}
            >
              Open terminal
            </Button>
          )}
          {canCommit && (
            <Button variant="primary" disabled={!!busy || !message.trim()} onClick={() => void commitAndRemove(message)}>
              {busy ? "Committing…" : "Commit and remove"}
            </Button>
          )}
          {!work.length && ignored.length > 0 && (
            <Button variant="danger" onClick={() => void finishRemoval(worktree, ignored.map((b) => b.path))}>
              Delete these files and remove
            </Button>
          )}
        </>
      }
    >
      <div className="removal">
        {committed && <p role="status">Committed as {committed}.</p>}
        {error && <p role="alert" className="commit-error">{error}</p>}
        {refused && refused !== error && <p role="alert" className="commit-error">{refused}</p>}
        {blocked && (
          <div id={aboutId}>
            {work.length === 0 ? (
              <p>Git ignores these files, so they are in no commit. They will be deleted, and you can't get them back.</p>
            ) : canCommit ? (
              <p>These files are not committed yet. Commit them to keep them on the branch {check?.branch}.</p>
            ) : (
              <p>These files are not committed yet. {check?.noCommit}</p>
            )}
            {work.length > 0 && ignored.length > 0 && (
              <p>There {ignored.length === 1 ? "is" : "are"} {ignored.length} more that git ignores. Before deleting {
                ignored.length === 1 ? "it" : "those"}, AgentPanel asks again.</p>
            )}
            {(canCommit || !work.length) && <p>{consequences}</p>}
          </div>
        )}
        {work.length > 0 && <BlockerList title={`${work.length} uncommitted ${work.length === 1 ? "file" : "files"}`} blockers={work} />}
        {!work.length && ignored.length > 0 && (
          <BlockerList title={`${ignored.length} ${ignored.length === 1 ? "file or folder" : "files or folders"} to delete`} blockers={ignored} />
        )}
        {canCommit && (
          <>
            <label htmlFor={messageId}>Commit message</label>
            <textarea
              id={messageId}
              required
              value={message}
              readOnly={!!busy}
              onChange={(e) => setPublish(id, { message: e.target.value })}
            />
          </>
        )}
        {busy && <p role="status">The commit is running. If you cancel now, it still finishes, but the worktree stays.</p>}
      </div>
    </Dialog>
  );
}
