import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { commitFiles, pushBranch } from "../lib/publish";
import type { ViewState } from "../lib/reviewProgress";
import { NOT_PUBLISHED, useStore } from "../state/store";
import type { DiffBase, DiffFile, PushTarget } from "../types";
import { Button } from "./Button";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function whyNoPush(error: string): string {
  if (error === "no-remote") return "This repository has no remote to push to.";
  if (error === "detached-head") return "No branch is checked out here, so there is nothing to push.";
  return `Couldn't check what there is to push: ${error}`;
}

/** Commits the uncommitted files that are ticked, and pushes the branch after asking.
 *  For a local git worktree. Shows nothing when there is nothing to do or to say. */
export function CommitBox({ worktreeId, path, files, stateOf, base }: {
  worktreeId: string;
  path: string;
  /** the whole diff; a new list each time it is read, to look for commits to push too */
  files: DiffFile[];
  stateOf: (file: string) => ViewState;
  base: DiffBase;
}) {
  const { message, unticked, busy, error, done, finished } = useStore((s) => s.publish[worktreeId] ?? NOT_PUBLISHED);
  const setPublish = useStore((s) => s.setPublish);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const pr = useStore((s) => s.prs[worktreeId]);
  const [target, setTarget] = useState<PushTarget | null>(null);
  const [noPush, setNoPush] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    invoke<PushTarget>("push_target", { path }).then(
      (next) => { if (!stale) { setTarget(next); setNoPush(null); } },
      (err) => { if (!stale) { setTarget(null); setNoPush(whyNoPush(String(err))); } },
    );
    return () => { stale = true; };
  }, [path, files, finished]);

  // Where finished work goes, if that is known.
  const defaultBranch = base.label === "HEAD" ? null : base.label.replace(/^origin\//, "");
  const uncommitted = files.filter((f) => f.uncommitted).map((f) => f.path);
  const ticked = uncommitted.filter((file) => !unticked.includes(file));
  const notViewed = ticked.filter((file) => stateOf(file) !== "viewed").length;
  const toPush = target !== null && target.ahead > 0;
  // Not after another branch was checked out: the pull request is that branch's.
  const pushed = done && "pushed" in done && (!target || target.branch === done.pushed.branch) ? done.pushed : null;
  const committed = done && "committed" in done ? done.committed : null;
  if (!uncommitted.length && !toPush && !noPush && !error && !pushed && !committed) return null;

  const push = async (to: PushTarget) => {
    const straight = to.branch === defaultBranch ? ` It goes straight to ${to.branch}, the default branch.` : "";
    const confirmed = await requestConfirm({
      message: `Push ${to.branch} to ${to.remote}?`,
      detail: `This pushes ${plural(to.ahead, "commit")}.${straight}`,
      confirmLabel: "Push",
    });
    if (confirmed) void pushBranch(worktreeId, path, to);
  };

  return (
    <section className="commit-box" aria-label="Commit and push">
      {uncommitted.length > 0 && (
        <>
          <ul className="commit-files">
            {uncommitted.map((file) => (
              <li key={file}>
                <label title={file}>
                  <input
                    type="checkbox"
                    checked={!unticked.includes(file)}
                    disabled={!!busy}
                    onChange={(e) => setPublish(worktreeId, {
                      unticked: e.target.checked ? unticked.filter((f) => f !== file) : [...unticked, file],
                    })}
                  />
                  <span>{file}</span>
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
      {error && <p role="alert" className="commit-error">{error}</p>}
      {(committed || pushed) && (
        <p role="status">{pushed ? `Pushed ${pushed.branch} to ${pushed.remote}.` : `Committed as ${committed}.`}</p>
      )}
      {pushed && (pr?.state === "OPEN" ? (
        <Button onClick={() => void openUrl(pr.url).catch(() => {})}>Open pull request #{pr.number}</Button>
      ) : defaultBranch && pushed.branch !== defaultBranch && (
        <p>Next: open a pull request to bring this into {defaultBranch}.</p>
      ))}
      {noPush && <p className="commit-no-push">{noPush}</p>}
      <div className="commit-actions">
        {uncommitted.length > 0 && (
          <Button
            disabled={!!busy || !ticked.length || !message.trim()}
            onClick={() => void commitFiles(worktreeId, path, ticked, message)}
          >
            {busy === "commit" ? "Committing…" : `Commit ${plural(ticked.length, "file")}`}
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
