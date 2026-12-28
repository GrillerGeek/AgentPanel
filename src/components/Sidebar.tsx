import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useStore, selectActiveWorktreeId } from "../state/store";
import { sortWorktrees, aggregateAgentState, type AgentState } from "../state/activity";
import { ActiveSessions } from "./ActiveSessions";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { normalizeBranchName } from "../lib/branchName";
import { prStateLabel } from "../lib/prState";
import { IS_WINDOWS } from "../lib/platform";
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

  const close = () => {
    setOpen(false);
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
      setBranch("");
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

function RepoRow({
  repo,
  query,
  attentionOnly,
  drag,
}: {
  repo: Repository;
  query: string;
  attentionOnly: boolean;
  drag: RepoDragHandlers;
}) {
  const expanded = useStore((s) => s.expanded[repo.id] ?? false);
  const worktrees = useStore((s) => s.worktrees[repo.id]);
  const statuses = useStore((s) => s.statuses);
  const repositoryError = useStore((s) => s.repositoryErrors[repo.id]);
  const worktreeErrors = useStore((s) => s.worktreeErrors);
  const loadWorktrees = useStore((s) => s.loadWorktrees);
  const refreshStatuses = useStore((s) => s.refreshStatuses);
  const prs = useStore((s) => s.prs);
  const terminals = useStore((s) => s.terminals);
  const agentStatus = useStore((s) => s.agentStatus);
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  const toggleExpand = useStore((s) => s.toggleExpand);
  const openWorktreeTerminal = useStore((s) => s.openWorktreeTerminal);
  const removeRepository = useStore((s) => s.removeRepository);
  const deleteWorktree = useStore((s) => s.deleteWorktree);
  const requestConfirm = useStore((s) => s.requestConfirm);

  const openWorktreeIds = new Set(terminals.map((t) => t.worktreeId));
  const sorted = worktrees ? sortWorktrees(worktrees, openWorktreeIds, statuses) : worktrees;

  // Search + "needs attention" filtering (Theme 4 — fleet scale).
  const q = query.trim().toLowerCase();
  const filtering = q !== "" || attentionOnly;
  const wtAgentState = (wtId: string): AgentState | null =>
    aggregateAgentState(
      terminals
        .filter((t) => t.worktreeId === wtId)
        .flatMap((t) => t.panes.map((p) => agentStatus[p.id]))
        .filter(Boolean) as AgentState[],
    );
  const matches = (wt: Worktree): boolean => {
    if (q && !`${wt.name} ${wt.branch ?? ""} ${repo.name}`.toLowerCase().includes(q)) return false;
    if (attentionOnly) {
      const st = wtAgentState(wt.id);
      const busy = st === "awaiting" || st === "running";
      const dirty = (statuses[wt.id]?.dirty ?? 0) > 0;
      const redCi = prs[wt.id]?.checks === "failing";
      if (!busy && !dirty && !redCi) return false;
    }
    return true;
  };
  const visible = (sorted ?? []).filter(matches);
  const repoNameHit = q !== "" && repo.name.toLowerCase().includes(q);
  // While filtering, hide repos that contribute nothing.
  if (filtering && visible.length === 0 && !repoNameHit) return null;
  const showWorktrees = expanded || filtering;
  const rows = filtering ? visible : (sorted ?? []);
  const repoLabel = repo.name + (repo.remote ? ` · ${repo.remote.machine}` : "");

  return (
    <div className={`repo ${drag.draggingId === repo.id ? "dragging" : ""}`} data-repoid={repo.id}>
      <div
        className="repo-header"
        onPointerDown={(e) => drag.onPointerDown(e, repo.id)}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        onPointerCancel={drag.onPointerUp}
        onClickCapture={drag.onClickCapture}
      >
        <button className="disclosure" onClick={() => toggleExpand(repo.id)} title={repo.remote ? `${repo.remote.machine} · ${repo.path}` : repo.path}>
          <span className={`chevron ${expanded ? "open" : ""}`}><Icon name="chevron" /></span>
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

      {showWorktrees && (
        <div className="worktrees">
          {repo.remote && <button className="remote-refresh" onClick={() => void loadWorktrees(repo.id).then(refreshStatuses)}>Refresh remote project</button>}
          {repositoryError && <div className="muted" role="status">Worktrees unavailable: {repositoryError}. Existing entries may be stale.</div>}
          {sorted === undefined && !repositoryError && <div className="muted">Loading…</div>}
          {sorted?.length === 0 && <div className="muted">No worktrees</div>}
          {rows.map((wt) => {
            const { ahead = 0, behind = 0, dirty = 0, lastCommit } = statuses[wt.id] ?? {};
            const sync = [ahead > 0 && `${ahead} ahead of upstream`, behind > 0 && `${behind} behind upstream`]
              .filter(Boolean).join(", ");
            return (
              <div key={wt.id} className={`worktree-row ${activeWorktreeId === wt.id ? "selected" : ""}`}>
                <button
                  className="worktree"
                  onClick={() => openWorktreeTerminal(wt)}
                  title={[wt.name + (wt.isPrimary ? " (primary)" : ""), wt.path, lastCommit, sync].filter(Boolean).join("\n")}
                >
                  <Icon name={repo.isGit ? "branch" : "folder"} />
                  {/* In a narrow row the ahead and behind counts go first, then the badge,
                      then the end of the name (App.css). The tooltip has all of them. */}
                  <span className="wt-label">
                    <span className="wt-name">{wt.name}</span>{" "}
                    {wt.isPrimary && <span className="badge subtle">primary</span>}
                  </span>{" "}
                  {sync && (
                    <span className="wt-sync" title={sync}>
                      {ahead > 0 && <span>↑{ahead}</span>}{" "}
                      {behind > 0 && <span>↓{behind}</span>}
                    </span>
                  )}{" "}
                  {dirty > 0 && (
                    <span className="dirty" title={`${dirty} changed file${dirty === 1 ? "" : "s"}`}>●{dirty}</span>
                  )}{" "}
                  {worktreeErrors[wt.id] && <span className="wt-unavailable" title={`Status unavailable: ${worktreeErrors[wt.id]}`}>Unavailable</span>}
                </button>
                {prs[wt.id] && (
                  <span
                    className={`pr pr-${prs[wt.id]!.checks}`}
                    title={`PR #${prs[wt.id]!.number} · ${prStateLabel(prs[wt.id]!.state)} · checks: ${prs[wt.id]!.checks}\n${prs[wt.id]!.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void openUrl(prs[wt.id]!.url).catch(() => {});
                    }}
                  >
                    #{prs[wt.id]!.number}
                  </span>
                )}
                {!wt.isPrimary && (
                  <button
                    className="icon-btn row-action"
                    aria-label={`Remove worktree ${wt.name} in ${repoLabel}`}
                    title={`Remove worktree ${wt.name} in ${repoLabel} (deletes its folder, keeps the branch)`}
                    onClick={() => void deleteWorktree(repo.id, wt.path)}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </div>
            );
          })}
          {repo.isGit && !filtering && <NewWorktreeForm repo={repo} />}
        </div>
      )}
    </div>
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

export function Sidebar({ onBrowseMachines }: { onBrowseMachines?: () => void } = {}) {
  const repositories = useStore((s) => s.repositories);
  const addRepository = useStore((s) => s.addRepository);
  const setAllExpanded = useStore((s) => s.setAllExpanded);
  const sortRepositoriesByName = useStore((s) => s.sortRepositoriesByName);
  const repoDrag = useRepoDrag();
  const expanded = useStore((s) => s.expanded);
  const [query, setQuery] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);

  const anyExpanded = repositories.some((r) => expanded[r.id]);

  return (
    <aside className="sidebar">
      <ActiveSessions />
      <div className="sidebar-header">
        <span>Repositories</span>
        <span className="header-actions">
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
              onClick={() => setAllExpanded(!anyExpanded)}
            >
              <Icon name={anyExpanded ? "collapse" : "expand"} />
            </button>
          )}
          <span
            className="legend-help"
            role="img"
            aria-label="What the symbols mean"
            title={
              "Worktrees\n↑ commits ahead of upstream\n↓ commits behind upstream\n● changed files, not committed\nprimary: the repository's own folder\nUnavailable: Git's status could not be read\n\nDots in sessions and tabs\nyellow, pulsing: needs your input\ngreen: working\nred: failed\nring: finished, and you have not looked yet\ngray: anything else\n\nPull request number\ngreen: checks passing\nred: checks failing\nyellow: checks pending"
            }
          >
            <Icon name="help" />
          </span>
          <Button title="Add a repository or folder" onClick={() => addRepository()}>
            <Icon name="plus" />
            Add
          </Button>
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
            className={`filter-chip ${attentionOnly ? "active" : ""}`}
            title="Show only worktrees with a running/waiting agent, uncommitted changes, or failing CI"
            onClick={() => setAttentionOnly((v) => !v)}
          >
            Needs attention
          </button>
        </div>
      )}
      <div className="repo-list">
        {repositories.length === 0 && (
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
            <Button variant="primary" onClick={() => addRepository()}>
              <Icon name="plus" />
              Add your first repository
            </Button>
          </div>
        )}
        {repositories.map((repo) => (
          <RepoRow
            key={repo.id}
            repo={repo}
            query={query}
            attentionOnly={attentionOnly}
            drag={repoDrag}
          />
        ))}
      </div>
      <button className="browse-machines" onClick={(e) => {
        e.currentTarget.focus();
        onBrowseMachines?.();
      }}>
        <Icon name="machine" />
        Machines &amp; terminals
      </button>
    </aside>
  );
}
