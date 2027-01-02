import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useStore, selectActiveWorktreeId, worktreesUnread } from "../state/store";
import { needsAttention, panesNeedAttention, sortWorktrees } from "../state/activity";
import { ActiveSessions } from "./ActiveSessions";
import { AddRepositoryButton } from "./AddRepositoryButton";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { PrLink } from "./PrLink";
import { RepositoriesLoad } from "./RepositoriesLoad";
import { CheckIcon } from "./StatusIcon";
import { normalizeBranchName } from "../lib/branchName";
import { prStateLabel } from "../lib/prState";
import { IS_WINDOWS } from "../lib/platform";
import { keepFocusInDialog } from "../lib/useEscapeToClose";
import { repoRemovalCounts, repoRemovalRequest } from "../lib/repoRemoval";
import logoIcon from "../../resources/AgentPanelIcon-NoText.png";
import type { Repository, Worktree } from "../types";

interface WorktreeFormError {
  message: string;
  /** raw git output, shown on request */
  details?: string;
  /** the name is taken by a branch that can be opened instead */
  canOpenExisting?: boolean;
}

export function NewWorktreeForm({ repo }: { repo: Repository }) {
  const createWorktree = useStore((s) => s.createWorktree);
  const listBranches = useStore((s) => s.listBranches);
  // The branch checked out in the main folder: what git would use with no
  // explicit base, so it's the natural pre-selection when nothing is saved.
  const headBranch = useStore((s) => s.worktrees[repo.id]?.find((w) => w.isPrimary)?.branch ?? null);
  const [open, setOpen] = useState(false);
  const [branch, setBranch] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [base, setBase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<WorktreeFormError | null>(null);
  const requested = useStore((s) => s.newWorktreeRequest === repo.id);
  const nameField = useRef<HTMLInputElement>(null);

  // The palette asks for the form. It opens first, and then has a field to focus.
  useEffect(() => {
    if (!requested) return;
    if (!open) {
      setOpen(true);
      return;
    }
    useStore.getState().requestNewWorktree(null);
    const field = nameField.current!;
    // Behind a dialog, the field gets the focus when that closes.
    if (!keepFocusInDialog([field])) field.focus();
  }, [requested, open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBase(repo.defaultBranch ?? headBranch ?? "");
    listBranches(repo.id)
      .then((list) => {
        if (!cancelled) setBranches(list);
      })
      .catch((e) => {
        if (!cancelled) setError({ message: "Couldn't load the list of branches.", details: String(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [open, repo.id, repo.defaultBranch, headBranch, listBranches]);

  if (!open) {
    return (
      <button
        className="new-worktree-toggle"
        title="A worktree is a separate working copy of this repo on its own branch, so an agent can work in isolation."
        onClick={() => setOpen(true)}
      >
        <Icon name="plus" />
        New worktree
      </button>
    );
  }

  const { name, changed, error: nameError } = normalizeBranchName(branch);
  const safeBranch = name.replace(/[/\\:]/g, "-");
  // Mirrors the Rust placement: a sibling "<repo>-worktrees/<branch>" directory.
  const pathPreview = repo.remote ? `${repo.path}-worktrees/${safeBranch || "<branch>"} · ${repo.remote.machine}`
    : `${repo.name}-worktrees${IS_WINDOWS ? "\\" : "/"}${safeBranch || "<branch>"}`;

  // What Cancel throws away; the base is chosen afresh each time the form opens.
  const close = () => {
    setOpen(false);
    setBranch("");
    setError(null);
  };

  const submit = async (useExisting = false) => {
    if (nameError) {
      setError({ message: nameError });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (useExisting) await createWorktree(repo.id, name, undefined, true);
      else await createWorktree(repo.id, name, base || undefined);
      close();
    } catch (e) {
      setError(
        e === "branch-exists"
          ? {
              message: `"${name}" already exists. Opening it keeps its own history, so "based on" won't apply.`,
              canOpenExisting: true,
            }
          : {
              // A remote worktree may exist even though this failed.
              message: repo.remote ? "Couldn't finish creating this worktree." : "Git couldn't create this worktree.",
              details: String(e),
            },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="new-worktree">
      <p className="wt-explainer">
        A <strong>worktree</strong> is a separate checkout of this repo on a new branch — an agent
        can work here without touching your main checkout. Removing it later deletes only this folder,
        never your branch or commits.
      </p>
      <input
        ref={nameField}
        autoFocus
        className="wt-input"
        aria-label="New branch name"
        placeholder="new branch name"
        value={branch}
        disabled={busy}
        onChange={(e) => {
          setBranch(e.currentTarget.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") void submit();
          if (e.key === "Escape") close();
        }}
      />
      {changed && !nameError && !error?.canOpenExisting && <div className="wt-name-hint">Will be created as {name}</div>}
      <label className="wt-base" title="The new branch starts from this branch. Choose a local branch to start from.">
        <span>based on</span>
        <select
          aria-label="Base branch"
          className="wt-input"
          value={base}
          disabled={busy}
          onChange={(e) => setBase(e.currentTarget.value)}
        >
          {branches.length === 0 && <option value={base}>{base || "current HEAD"}</option>}
          {branches.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
      </label>
      <div className="wt-path-preview" title="Where this worktree will be created on disk">
        ↳ {pathPreview}
      </div>
      {repo.remote && <p className="wt-explainer">Creates a new branch on {repo.remote.machine}. Existing branches and destination directories are refused. Remote Git checkout filters may run; use repositories you trust. Removal requires exiting all programs in this machine's selected Herdr session.</p>}
      <div className="new-worktree-actions">
        <Button disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void submit()}>
          {busy ? "…" : "Create"}
        </Button>
      </div>
      {error && (
        <>
          <div className="wt-error" role="alert">{error.message}</div>
          {error.details && (
            <details className="wt-error-details" open={!!repo.remote}>
              <summary>Details</summary>
              <pre>{error.details}</pre>
            </details>
          )}
          {error.canOpenExisting && (
            <Button disabled={busy} onClick={() => void submit(true)}>
              Open existing branch
            </Button>
          )}
        </>
      )}
    </div>
  );
}

interface WorktreeFilter {
  query: string;
  attention: boolean;
  uncommitted: boolean;
}

type FilterState = Pick<
  ReturnType<typeof useStore.getState>,
  "worktrees" | "repositoryErrors" | "statuses" | "prs" | "terminals" | "agentStatus" | "unseenFinished"
>;

/**
 * What a repository contributes to the list. The text narrows the worktrees; with
 * both toggles on, matching either is enough. `unsure` means that something not
 * known (yet) could have matched too.
 */
function filterRepo(repo: Repository, { query, attention, uncommitted }: WorktreeFilter, s: FilterState) {
  const q = query.trim().toLowerCase();
  const toggled = attention || uncommitted;
  const list = s.worktrees[repo.id];
  const named = sortWorktrees(list ?? [])
    .filter((wt) => `${wt.name} ${wt.branch ?? ""} ${repo.name}`.toLowerCase().includes(q));
  const needsYou = (wt: Worktree) => {
    const paneIds = s.terminals.filter((t) => t.worktreeId === wt.id).flatMap((t) => t.panes.map((p) => p.id));
    return panesNeedAttention(paneIds, s.agentStatus, s.unseenFinished)
      || needsAttention({ state: null, unseenFinished: false, checks: s.prs[wt.id]?.checks });
  };
  const rows = toggled
    ? named.filter((wt) => (attention && needsYou(wt)) || (uncommitted && (s.statuses[wt.id]?.dirty ?? 0) > 0))
    : named;
  // Pull requests of remote worktrees are never looked up.
  const unchecked = (wt: Worktree) =>
    (uncommitted && !s.statuses[wt.id]) || (attention && !wt.remote && s.prs[wt.id] === undefined);
  return {
    rows,
    // While filtering, hide repos that contribute nothing.
    hidden: rows.length === 0 && (toggled || (q !== "" && !repo.name.toLowerCase().includes(q))),
    unsure: !list || !!s.repositoryErrors[repo.id] || (repo.isGit && named.some(unchecked)),
  };
}

function RepoRow({
  repo,
  rows,
  filtering,
  open,
  onToggle,
  drag,
}: {
  repo: Repository;
  /** the worktrees to show, in order */
  rows: Worktree[];
  filtering: boolean;
  open: boolean;
  onToggle: () => void;
  drag: RepoDragHandlers;
}) {
  const worktrees = useStore((s) => s.worktrees[repo.id]);
  const statuses = useStore((s) => s.statuses);
  const repositoryError = useStore((s) => s.repositoryErrors[repo.id]);
  const unread = useStore((s) => worktreesUnread(s, repo.id));
  const worktreeErrors = useStore((s) => s.worktreeErrors);
  const loadWorktrees = useStore((s) => s.loadWorktrees);
  const refreshStatuses = useStore((s) => s.refreshStatuses);
  const prs = useStore((s) => s.prs);
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  const openWorktreeTerminal = useStore((s) => s.openWorktreeTerminal);
  const removeRepository = useStore((s) => s.removeRepository);
  const deleteWorktree = useStore((s) => s.deleteWorktree);
  const checkingRemoval = useStore((s) => s.checkingRemoval);
  const requestConfirm = useStore((s) => s.requestConfirm);

  const repoLabel = repo.name + (repo.remote ? ` · ${repo.remote.machine}` : "");

  return (
    <li className={`repo ${drag.draggingId === repo.id ? "dragging" : ""}`} data-repoid={repo.id}>
      <div
        className="repo-header"
        onPointerDown={(e) => drag.onPointerDown(e, repo.id)}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        onPointerCancel={drag.onPointerUp}
        onClickCapture={drag.onClickCapture}
      >
        <button
          className="disclosure"
          aria-expanded={open}
          onClick={onToggle}
          title={repo.remote ? `${repo.remote.machine} · ${repo.path}` : repo.path}
        >
          <span className={`chevron ${open ? "open" : ""}`}><Icon name="chevron" /></span>
          <span className="repo-name">{repoLabel}</span>
          {!repo.isGit && <span className="badge">folder</span>}
        </button>
        <button
          className="icon-btn row-action"
          aria-label={`Remove ${repoLabel} from AgentPanel`}
          title="Remove from AgentPanel (your folder and git history stay)"
          onClick={async () => {
            const counts = repoRemovalCounts(useStore.getState(), repo.id);
            if (await requestConfirm(repoRemovalRequest({ name: repo.name, ...counts })))
              removeRepository(repo.id);
          }}
        >
          <Icon name="close" />
        </button>
      </div>

      {open && (
        <div className="worktrees">
          {repo.remote && <button className="remote-refresh" onClick={() => void loadWorktrees(repo.id).then(refreshStatuses)}>Refresh remote project</button>}
          {repositoryError && (
            <div className="muted" role="status">
              {unread ? `Couldn't read the worktrees: ${repositoryError}`
                : `Worktrees unavailable: ${repositoryError}. Existing entries may be stale.`}
            </div>
          )}
          {worktrees === undefined && !repositoryError && <div className="muted">Loading…</div>}
          {worktrees?.length === 0 && !unread && <div className="muted">No worktrees</div>}
          {rows.length > 0 && <ul className="row-list" role="list" aria-label={`Worktrees of ${repoLabel}`}>{rows.map((wt) => {
            const { ahead = 0, behind = 0, dirty = 0, lastCommit } = statuses[wt.id] ?? {};
            const commits = (n: number) => `${n} commit${n === 1 ? "" : "s"}`;
            const sync = [ahead > 0 && `${commits(ahead)} to push`, behind > 0 && `${commits(behind)} to pull`]
              .filter(Boolean).join(", ");
            const changed = `${dirty} uncommitted file${dirty === 1 ? "" : "s"}`;
            const pr = prs[wt.id];
            return (
              <li key={wt.id} className={`worktree-row ${activeWorktreeId === wt.id ? "selected" : ""}`}>
                <button
                  className="worktree"
                  onClick={() => openWorktreeTerminal(wt)}
                  title={[wt.name + (wt.isPrimary ? " (primary)" : ""), wt.path, lastCommit, sync].filter(Boolean).join("\n")}
                >
                  <Icon name={repo.isGit ? "branch" : "folder"} />
                  {/* In a narrow row the counts to push and pull go first, then the badge,
                      then the end of the name (App.css). The tooltip has all of them. */}
                  <span className="wt-label">
                    <span className="wt-name">{wt.name}</span>{" "}
                    {wt.isPrimary && <span className="badge subtle">primary</span>}
                  </span>{" "}
                  {sync && (
                    <span className="wt-sync" role="img" aria-label={sync} title={sync}>
                      {ahead > 0 && <span>↑{ahead}</span>}{" "}
                      {behind > 0 && <span>↓{behind}</span>}
                    </span>
                  )}{" "}
                  {dirty > 0 && (
                    <span className="dirty" role="img" aria-label={changed} title={changed}>●{dirty}</span>
                  )}{" "}
                  {worktreeErrors[wt.id] && <span className="wt-unavailable" title={`Status unavailable: ${worktreeErrors[wt.id]}`}>Unavailable</span>}
                </button>
                {pr && (
                  <PrLink
                    pr={pr}
                    className={`pr pr-${pr.checks}`}
                    title={`PR #${pr.number} · ${prStateLabel(pr.state)} · checks: ${pr.checks}\n${pr.title}`}
                  >
                    {pr.checks !== "none" && <CheckIcon checks={pr.checks} />}#{pr.number}
                  </PrLink>
                )}
                {!wt.isPrimary && (
                  <button
                    className={`icon-btn row-action ${checkingRemoval === wt.id ? "checking" : ""}`}
                    aria-label={`Remove worktree ${wt.name} in ${repoLabel}`}
                    aria-disabled={checkingRemoval !== null || undefined}
                    title={`Remove worktree ${wt.name} in ${repoLabel} (deletes its folder, keeps the branch)`}
                    onClick={() => void deleteWorktree(repo.id, wt.path)}
                  >
                    {checkingRemoval === wt.id ? "…" : <Icon name="close" />}
                  </button>
                )}
              </li>
            );
          })}</ul>}
          {repo.isGit && !filtering && !unread && <NewWorktreeForm repo={repo} />}
        </div>
      )}
    </li>
  );
}

interface RepoDragHandlers {
  draggingId: string | null;
  onPointerDown: (e: ReactPointerEvent, id: string) => void;
  onPointerMove: (e: ReactPointerEvent) => void;
  onPointerUp: () => void;
  onClickCapture: (e: ReactMouseEvent) => void;
}

/**
 * Drag a repo header to reorder the list. Pointer-based like the tab bar's
 * reorder (native HTML5 drag-and-drop doesn't survive remote desktop). The
 * pointer is only captured once the movement threshold is crossed, so plain
 * clicks on the header's buttons behave normally; the order is saved on drop.
 */
function useRepoDrag(): RepoDragHandlers {
  const moveRepository = useStore((s) => s.moveRepository);
  const saveRepositoryOrder = useStore((s) => s.saveRepositoryOrder);
  const drag = useRef<{ id: string; startY: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  return {
    draggingId,
    onPointerDown: (e, id) => {
      // A cancelled drag never gets its click, so don't let a stale flag eat this one.
      suppressClick.current = false;
      if (e.button !== 0) return;
      // The remove button (and any other icon button) is not a drag handle.
      if ((e.target as HTMLElement).closest(".icon-btn")) return;
      drag.current = { id, startY: e.clientY, active: false };
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d) return;
      if (!d.active) {
        if (Math.abs(e.clientY - d.startY) < 5) return; // movement threshold
        d.active = true;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        setDraggingId(d.id);
      }
      const overId = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>("[data-repoid]")?.dataset.repoid;
      if (overId && overId !== d.id) moveRepository(d.id, overId);
    },
    onPointerUp: () => {
      const wasDragging = drag.current?.active;
      drag.current = null;
      if (!wasDragging) return;
      suppressClick.current = true;
      setDraggingId(null);
      void saveRepositoryOrder();
    },
    onClickCapture: (e) => {
      if (!suppressClick.current) return;
      suppressClick.current = false;
      e.stopPropagation(); // this "click" was the end of a drag, not a toggle
    },
  };
}

export function Sidebar({ onBrowseMachines, onShowSymbols }: { onBrowseMachines?: () => void; onShowSymbols?: () => void } = {}) {
  const repositories = useStore((s) => s.repositories);
  const repositoriesLoad = useStore((s) => s.repositoriesLoad);
  const searchingFolder = useStore((s) => s.addStep === "search");
  const checkedName = useStore((s) => s.checkingRemoval
    && Object.values(s.worktrees).flat().find((w) => w.id === s.checkingRemoval)?.name);
  const setAllExpanded = useStore((s) => s.setAllExpanded);
  const toggleExpand = useStore((s) => s.toggleExpand);
  const refreshRepositories = useStore((s) => s.refreshRepositories);
  const refreshing = useStore((s) => s.refreshing);
  const refreshResult = useStore((s) => s.refreshResult);
  const sortRepositoriesByName = useStore((s) => s.sortRepositoriesByName);
  const repoDrag = useRepoDrag();
  const expanded = useStore((s) => s.expanded);
  const [query, setQuery] = useState("");
  const [attention, setAttention] = useState(false);
  const [uncommitted, setUncommitted] = useState(false);
  const worktrees = useStore((s) => s.worktrees);
  const repositoryErrors = useStore((s) => s.repositoryErrors);
  const statuses = useStore((s) => s.statuses);
  const prs = useStore((s) => s.prs);
  const terminals = useStore((s) => s.terminals);
  const agentStatus = useStore((s) => s.agentStatus);
  const unseenFinished = useStore((s) => s.unseenFinished);

  const searching = query.trim() !== "";
  const filtering = searching || attention || uncommitted;
  const results = repositories.map((repo) => ({
    repo,
    ...filterRepo(repo, { query, attention, uncommitted },
      { worktrees, repositoryErrors, statuses, prs, terminals, agentStatus, unseenFinished }),
  }));
  const emptyText = (): string => {
    if (results.some((r) => r.unsure)) return "Nothing found, but some worktrees have not been checked.";
    if (searching && !attention && !uncommitted) return `Nothing matches "${query.trim()}".`;
    if (searching || attention === uncommitted) return "No matches.";
    if (uncommitted) return "No uncommitted changes.";
    // With no row to show, what needs you is in no repository here, such as an imported terminal.
    return panesNeedAttention(terminals.flatMap((t) => t.panes.map((p) => p.id)), agentStatus, unseenFinished)
      ? "Nothing here needs you. See Sessions above."
      : "Nothing needs you right now.";
  };

  // For a new worktree from the palette, the repository's form has to be on screen:
  // no filter, which hides forms, and the repository open.
  const newWorktreeRequest = useStore((s) => s.newWorktreeRequest);
  useEffect(() => {
    if (!newWorktreeRequest) return;
    setQuery("");
    setAttention(false);
    setUncommitted(false);
    if (!useStore.getState().expanded[newWorktreeRequest]) void toggleExpand(newWorktreeRequest);
  }, [newWorktreeRequest]);

  // A filter opens every repository it shows. Closing them then lasts as long as any
  // filter is on, and leaves what is expanded without one alone.
  const [closedInFilter, setClosedInFilter] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { if (!filtering) setClosedInFilter(new Set()); }, [filtering]);
  const isOpen = (id: string) => (filtering ? !closedInFilter.has(id) : expanded[id] ?? false);
  const setOpen = (ids: string[], open: boolean) => setClosedInFilter((closed) =>
    new Set(open ? [...closed].filter((id) => !ids.includes(id)) : [...closed, ...ids]));
  const shownIds = results.filter((r) => !r.hidden).map((r) => r.repo.id);
  const anyExpanded = shownIds.some(isOpen);

  return (
    <aside className="sidebar" data-region="sidebar" aria-label="Sidebar">
      <ActiveSessions />
      {/* Always here: a status that appears with its text already in it is not read out. */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">{refreshResult}</div>
      <div className="sidebar-header">
        <span>Repositories</span>
        <span className="header-actions">
          {repositories.length > 0 && (
            // Not `disabled`, which would drop the keyboard focus; the store ignores a second press.
            <button
              className="icon-btn"
              aria-label="Refresh repositories"
              title="Refresh repositories"
              aria-disabled={refreshing}
              aria-busy={refreshing}
              onClick={() => { if (!refreshing) void refreshRepositories(); }}
            >
              <Icon name="refresh" />
            </button>
          )}
          {repositories.length > 1 && (
            <button
              className="icon-btn"
              aria-label="Sort repositories by name"
              title="Sort repositories by name (drag a repository to reorder by hand)"
              onClick={() => void sortRepositoriesByName()}
            >
              <Icon name="sort" />
            </button>
          )}
          {repositories.length > 0 && (
            <button
              className="icon-btn"
              aria-label={`${anyExpanded ? "Collapse" : "Expand"} all repositories`}
              title={anyExpanded ? "Collapse all" : "Expand all"}
              disabled={shownIds.length === 0}
              onClick={() => (filtering ? setOpen(shownIds, !anyExpanded) : setAllExpanded(!anyExpanded))}
            >
              <Icon name={anyExpanded ? "collapse" : "expand"} />
            </button>
          )}
          <button
            className="icon-btn"
            aria-label="What the symbols mean"
            title="What the symbols mean"
            onClick={(e) => {
              e.currentTarget.focus(); // WebKit doesn't on a click, and the dialog gives the focus back
              onShowSymbols?.();
            }}
          >
            <Icon name="help" />
          </button>
          <AddRepositoryButton title="Add a repository or folder">Add</AddRepositoryButton>
        </span>
      </div>
      {repositories.length > 0 && (
        <div className="sidebar-filter">
          <input
            className="sidebar-search"
            aria-label="Filter repositories"
            title="Shows repositories and branches whose names match"
            placeholder="Filter repositories"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
          <button
            className={`filter-chip ${attention ? "active" : ""}`}
            aria-pressed={attention}
            title="Show worktrees where an agent needs your input, failed, or finished or exited while you were not looking, or where pull request checks fail"
            onClick={() => setAttention((v) => !v)}
          >
            Needs attention
          </button>
          <button
            className={`filter-chip ${uncommitted ? "active" : ""}`}
            aria-pressed={uncommitted}
            title="Show worktrees with changed files that are not committed"
            onClick={() => setUncommitted((v) => !v)}
          >
            Uncommitted
          </button>
        </div>
      )}
      <div className="repo-list">
        {repositoriesLoad.state !== "loaded" && (repositories.length === 0 || repositoriesLoad.error !== undefined) && (
          <div className="repositories-load"><RepositoriesLoad announce /></div>
        )}
        {repositoriesLoad.state === "loaded" && repositories.length === 0 && (
          <div className="first-run">
            <img className="first-run-logo" src={logoIcon} alt="AgentPanel" />
            <p className="first-run-title">Run AI coding agents in parallel.</p>
            <p className="first-run-sub">
              Each agent gets its own git worktree (an isolated branch + folder) and its own
              terminal. To get started:
            </p>
            <ol className="first-run-steps">
              <li>
                <strong>Add</strong> a repository or folder.
              </li>
              <li>
                Choose <strong>New worktree</strong> for a new branch to work in, or click a worktree
                to open a terminal.
              </li>
              <li>
                Start an agent with the <strong>claude</strong> or <strong>codex</strong> button above the terminal.
              </li>
            </ol>
            <AddRepositoryButton variant="primary">Add your first repository</AddRepositoryButton>
          </div>
        )}
        {results.some((r) => !r.hidden) && (
          <ul className="row-list" role="list" aria-label="Repositories">
            {results.map(({ repo, rows, hidden }) =>
              hidden ? null : (
                <RepoRow
                  key={repo.id}
                  repo={repo}
                  rows={rows}
                  filtering={filtering}
                  open={isOpen(repo.id)}
                  onToggle={() => (filtering ? setOpen([repo.id], !isOpen(repo.id)) : toggleExpand(repo.id))}
                  drag={repoDrag}
                />
              ))}
          </ul>
        )}
        {filtering && repositories.length > 0 && results.every((r) => r.hidden) && (
          <div className="muted" role="status">{emptyText()}</div>
        )}
      </div>
      <button className="browse-machines" onClick={(e) => {
        e.currentTarget.focus();
        onBrowseMachines?.();
      }}>
        <Icon name="machine" />
        Machines &amp; terminals
      </button>
      <div className="visually-hidden" role="status">
        {searchingFolder ? "Looking for repositories in the folder…"
          : checkedName ? `Checking what removing worktree "${checkedName}" would delete…` : ""}
      </div>
    </aside>
  );
}
