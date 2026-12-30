import { useId } from "react";
import { useStore } from "../state/store";
import { sortWorktrees } from "../state/activity";
import { useShortcuts } from "../lib/useShortcuts";
import { AddRepositoryButton } from "./AddRepositoryButton";
import { RepositoriesLoad } from "./RepositoriesLoad";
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
        <AddRepositoryButton variant="primary">Add repository</AddRepositoryButton>
      </div>
    );
  }

  const listed = worktrees.slice(0, LISTED);
  const repoLabel = (wt: Worktree) => {
    const repo = repos.find((r) => r.id === wt.repoId);
    return repo && repo.name + (repo.remote ? ` · ${repo.remote.machine}` : "");
  };
  /** With the repository, or if need be the folder, when another one here has the same name. */
  const openLabel = (wt: Worktree) => {
    const same = listed.filter((w) => w !== wt && w.name === wt.name);
    if (!same.length) return `Open ${wt.name}`;
    const repo = repoLabel(wt);
    return `Open ${wt.name} in ${repo && !same.some((w) => repoLabel(w) === repo) ? repo : wt.path}`;
  };

  return (
    <div className="empty-state">
      <h2>Open a worktree</h2>
      <p>Select a worktree to open a terminal.</p>
      {listed.length > 0 && (
        <ul className="row-list" role="list" aria-label="Worktrees to open">
          {listed.map((wt, i) => {
            const detail = worktreeErrors[wt.id] ? "Status unavailable" : statuses[wt.id]?.lastCommit;
            return (
              <li key={wt.id}>
                <button
                  className="empty-worktree"
                  aria-label={openLabel(wt)}
                  aria-describedby={`${id}${i}`}
                  onClick={() => openWorktreeTerminal(wt)}
                >
                  <span className="empty-worktree-name">{wt.name}</span>
                  <span id={`${id}${i}`}>
                    <span className="empty-worktree-detail">
                      {[wt.branch, repoLabel(wt)].filter(Boolean).join(" · ")}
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
  const known = useStore((s) => s.repositoriesLoad.state === "loaded");
  const worktrees = useStore((s) => s.worktrees);
  const repositoryErrors = useStore((s) => s.repositoryErrors);
  const closedTabs = useStore((s) => s.closedTabs);

  if (!known && repositories.length === 0) return <div className="empty-state"><RepositoriesLoad /></div>;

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
