import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { commitFiles, dropOutdated, pushBranch, readPublishable, readPush, type Publishable } from "../lib/publish";
import type { ViewState } from "../lib/reviewProgress";
import { NOT_PUBLISHED, useStore } from "../state/store";
import type { DiffBase, DiffFile, PushTarget, UncommittedFile } from "../types";
import { Button } from "./Button";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function whyNoPush(error: string): string {
  if (error === "no-remote") return "This repository has no remote to push to.";
  if (error === "detached-head") return "No branch is checked out here, so there is nothing to push.";
  return `Couldn't check what there is to push: ${error}`;
}

/** Commits the uncommitted files that are ticked, and pushes the branch after asking.
 *  For a local git worktree. Shows nothing when there is nothing to do or to say. */
export function CommitBox({ worktreeId, path, files, stateOf, base, refs }: {
  worktreeId: string;
  path: string;
  /** the review's diff; a new list each time it is read, and what there is to commit is
   *  then read again too. That can include files that aren't in the diff. */
  files: DiffFile[];
  stateOf: (file: string) => ViewState;
  base: DiffBase;
  /** different once branches or remotes have changed; where to push is then read again */
  refs: number;
}) {
  const { message, ticks, busy, error, done, ended } = useStore((s) => s.publish[worktreeId] ?? NOT_PUBLISHED);
  const setPublish = useStore((s) => s.setPublish);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const pr = useStore((s) => s.prs[worktreeId]);
  const [now, setNow] = useState<Publishable | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const pushRef = useRef<{ key: string; push: ReturnType<typeof readPush> } | null>(null);

  useEffect(() => {
    let stale = false;
    const key = JSON.stringify([path, refs, ended]);
    if (pushRef.current?.key !== key) pushRef.current = { key, push: readPush(path) };
    readPublishable(path, pushRef.current.push).then(
      (next) => {
        if (stale) return;
        setNow(next);
        setReadError(null);
        dropOutdated(worktreeId, next, ended);
      },
      (err) => { if (!stale) setReadError(String(err)); },
    );
    return () => { stale = true; };
  }, [worktreeId, path, files, refs, ended]);

  // Where finished work goes, if that is known.
  const defaultBranch = base.label === "HEAD" ? null : base.label.replace(/^origin\//, "");
  const uncommitted = now?.uncommitted.files ?? [];
  const nested = now?.uncommitted.nested ?? [];
  const target = now?.target ?? null;
  const inDiff = new Set(files.map((f) => f.path));
  // Not `ticks[path]` alone: a file can be called "constructor".
  const isTicked = ({ path: file, kept }: UncommittedFile) => (Object.hasOwn(ticks, file) ? ticks[file] : !kept);
  const ticked = uncommitted.filter(isTicked).map((f) => f.path);
  const notViewed = ticked.filter((file) => inDiff.has(file) && stateOf(file) !== "viewed").length;
  const toPush = target !== null && target.ahead > 0;
  const pushed = done && "pushed" in done ? done.pushed : null;
  const committed = done && "committed" in done ? done.committed : null;
  if (!uncommitted.length && !nested.length && !toPush && !now?.noPush && !readError && !error && !done) return null;

  const note = ({ path: file, kept }: UncommittedFile) => {
    if (kept) return "Removed from git, but still in the folder";
    return !inDiff.has(file) && defaultBranch ? `Back to how it was in ${base.label}` : null;
  };

  const push = async (to: PushTarget) => {
    const straight = to.branch === defaultBranch ? ` It goes straight to ${to.branch}, the default branch.` : "";
    const follows = to.setsUpstream ? ` From then on, this branch follows ${to.remote}/${to.branch}.` : "";
    const confirmed = await requestConfirm({
      message: `Push ${to.branch} to ${to.remote}?`,
      detail: `This pushes ${plural(to.ahead, "commit")}, up to ${to.commit.slice(0, 7)}.${straight}${follows}`,
      confirmLabel: "Push",
    });
    if (confirmed) void pushBranch(worktreeId, path, to);
  };

  return (
    <section className="commit-box" aria-label="Commit and push">
      {uncommitted.length > 0 && (
        <>
          <h3>Commit</h3>
          <ul className="commit-files">
            {uncommitted.map((f) => (
              <li key={f.path}>
                <label title={f.path}>
                  <input
                    type="checkbox"
                    checked={isTicked(f)}
                    disabled={!!busy}
                    onChange={(e) => setPublish(worktreeId, { ticks: { ...ticks, [f.path]: e.target.checked } })}
                  />
                  <span className="commit-path">{f.path}</span>
                  {note(f) && <span className="commit-note">{note(f)}</span>}
                </label>
              </li>
            ))}
          </ul>
          <textarea
            aria-label="Commit message"
            placeholder="Commit message"
            value={message}
            readOnly={busy === "commit"}
            onChange={(e) => setPublish(worktreeId, { message: e.target.value })}
          />
          {notViewed > 0 && (
            <p className="commit-warning">
              {plural(notViewed, "file")} {notViewed === 1 ? "hasn't" : "haven't"} been viewed.
            </p>
          )}
        </>
      )}
      {nested.length > 0 && (
        <p className="commit-note">
          {nested.join(", ")} {nested.length === 1
            ? "is a repository inside this one, so it can't be committed here."
            : "are repositories inside this one, so they can't be committed here."}
        </p>
      )}
      {readError && <p role="alert" className="commit-error">Couldn't read the uncommitted files: {readError}</p>}
      {error && <p role="alert" className="commit-error">{error}</p>}
      {(committed || pushed) && (
        <p role="status">{pushed ? `Pushed ${pushed.branch} to ${pushed.remote}.` : `Committed as ${committed}.`}</p>
      )}
      {pushed && (pr?.state === "OPEN" ? (
        <Button onClick={() => void openUrl(pr.url).catch(() => {})}>Open pull request #{pr.number}</Button>
      ) : defaultBranch && pushed.branch !== defaultBranch && (
        <p>Next: open a pull request to bring this into {defaultBranch}.</p>
      ))}
      {now?.noPush && <p className="commit-note">{whyNoPush(now.noPush)}</p>}
      <div className="commit-actions">
        {uncommitted.length > 0 && (
          <Button
            disabled={!!busy || !ticked.length || !message.trim()}
            onClick={() => void commitFiles(worktreeId, path, ticked, message)}
          >
            {busy === "commit" ? "Committing…" : ticked.length ? `Commit ${plural(ticked.length, "file")}` : "Commit"}
          </Button>
        )}
        {toPush && (
          <Button disabled={!!busy} onClick={() => void push(target)}>
            {busy === "push" ? "Pushing…" : `Push ${plural(target.ahead, "commit")}`}
          </Button>
        )}
      </div>
    </section>
  );
}
