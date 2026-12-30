import { useId } from "react";
import { useStore } from "../state/store";
import { sortWorktrees } from "../state/activity";
import { useShortcuts } from "../lib/useShortcuts";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { Shortcut } from "./Shortcut";
import type { Worktree } from "../types";

const LISTED = 5;

/** What the terminal area says while no terminal is open: the next step, or worktrees to open,
 *  the first five of `worktrees`. `note` says why some may be missing. */
export function EmptyState({ repositories, worktrees = [], note }: {
  repositories: number;
  worktrees?: Worktree[];
  note?: string;
}) {
  const addRepository = useStore((s) => s.addRepository);
  const openWorktreeTerminal = useStore((s) => s.openWorktreeTerminal);
  const repos = useStore((s) => s.repositories);
  const statuses = useStore((s) => s.statuses);
  const worktreeErrors = useStore((s) => s.worktreeErrors);
  const { palette } = useShortcuts();
  const id = useId();

  if (repositories === 0) {
    return (
      <div className="empty-state">
        <h2>Nothing to open yet</h2>
        <p>Add a repository or folder to run terminals and agents in it.</p>
        <Button variant="primary" onClick={() => void addRepository()}>
          <Icon name="plus" />
          Add repository
        </Button>
      </div>
    );
  }

  return (
    <div className="empty-state">
      <h2>Open a worktree</h2>
      <p>Select a worktree to open a terminal.</p>
      {worktrees.length > 0 && (
        <ul className="row-list" role="list" aria-label="Worktrees to open">
          {worktrees.slice(0, LISTED).map((wt, i) => {
            const repo = repos.find((r) => r.id === wt.repoId);
            const detail = worktreeErrors[wt.id] ? "Status unavailable" : statuses[wt.id]?.lastCommit;
            return (
              <li key={wt.id}>
                <button
                  className="empty-worktree"
                  aria-label={`Open ${wt.name}`}
                  aria-describedby={`${id}${i}`}
                  onClick={() => openWorktreeTerminal(wt)}
                >
                  <span className="empty-worktree-name">{wt.name}</span>
                  <span id={`${id}${i}`}>
                    <span className="empty-worktree-detail">
                      {[wt.branch, repo && repo.name + (repo.remote ? ` · ${repo.remote.machine}` : "")].filter(Boolean).join(" · ")}
                    </span>{" "}
                    {detail && <span className="empty-worktree-detail">{detail}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {note && <p role="status">{note}</p>}
      {palette && (
        <p>
          Press <Shortcut binding={palette} /> to open the command palette.
        </p>
      )}
    </div>
  );
}

/** `EmptyState` for the app's repositories. Worktrees whose terminals were closed last come
 *  first, then the rest in the sidebar's order. */
export function StoreEmptyState() {
  const repositories = useStore((s) => s.repositories);
  const worktrees = useStore((s) => s.worktrees);
  const repositoryErrors = useStore((s) => s.repositoryErrors);
  const closedTabs = useStore((s) => s.closedTabs);

  const all = repositories.flatMap((r) => sortWorktrees(worktrees[r.id] ?? []));
  const closed = [...closedTabs].reverse().map((t) => t.worktreeId);
  const ordered = [...new Set([...closed.flatMap((id) => all.find((w) => w.id === id) ?? []), ...all])];

  const failed = repositories.some((r) => repositoryErrors[r.id]);
  const loading = repositories.some((r) => !worktrees[r.id] && !repositoryErrors[r.id]);
  const note = loading ? "Loading worktrees…"
    : failed ? "Some worktrees couldn't be loaded. See the sidebar."
    : ordered.length === 0 ? "No worktrees to open yet."
    : undefined;

  return <EmptyState repositories={repositories.length} worktrees={ordered} note={note} />;
}
