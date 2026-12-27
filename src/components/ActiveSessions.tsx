import { useMemo } from "react";
import { useStore, selectActiveWorktreeId, worktreeLabels } from "../state/store";
import {
  aggregateAgentState,
  agentStateLabel,
  sessionStatusText,
  sortActiveSessions,
  type AgentState,
} from "../state/activity";
import { Icon } from "./Icon";

/**
 * The "Sessions" section pinned to the top of the sidebar: every worktree that has
 * terminals open, with its repository and what its agent needs. Clicking one makes
 * it the active session (its tabs fill the tab bar); the active one is highlighted
 * so it's always clear which repo/branch you're working in.
 */
export function ActiveSessions() {
  const terminals = useStore((s) => s.terminals);
  const repositories = useStore((s) => s.repositories);
  const worktrees = useStore((s) => s.worktrees);
  const labels = useMemo(() => worktreeLabels(repositories, worktrees), [repositories, worktrees]);
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  const agentStatus = useStore((s) => s.agentStatus);
  const worktreeMru = useStore((s) => s.worktreeMru);
  const setActiveWorktree = useStore((s) => s.setActiveWorktree);
  const requestCloseSession = useStore((s) => s.requestCloseSession);

  // Distinct worktrees with terminals, in first-appearance order, with terminal
  // counts (a split tab has two) and an aggregated agent state (most
  // attention-worthy pane wins).
  const counts = new Map<string, number>();
  const order: string[] = [];
  const stateByWorktree: Record<string, AgentState> = {};
  for (const t of terminals) {
    if (!counts.has(t.worktreeId)) order.push(t.worktreeId);
    counts.set(t.worktreeId, (counts.get(t.worktreeId) ?? 0) + t.panes.length);
  }
  for (const wtId of order) {
    const states = terminals
      .filter((t) => t.worktreeId === wtId)
      .flatMap((t) => t.panes.map((p) => agentStatus[p.id]))
      .filter(Boolean) as AgentState[];
    const agg = aggregateAgentState(states);
    if (agg) stateByWorktree[wtId] = agg;
  }

  if (order.length === 0) return null;

  // Attention queue: awaiting > exited > most-recently-used. Running/idle don't
  // affect position — that state flaps as agents pause between output bursts and
  // sorting on it made rows jump around (issue #14).
  const sortedOrder = sortActiveSessions(order, stateByWorktree, worktreeMru);

  return (
    <div className="sessions">
      <div className="sidebar-header">
        <span>Sessions</span>
      </div>
      <div className="session-list">
        {sortedOrder.map((worktreeId) => {
          const remoteTab = terminals.find((t) => t.worktreeId === worktreeId && t.remote);
          const label = labels[worktreeId] ?? (remoteTab ? { repo: `${repositories.find((r) => r.id === remoteTab.repoId)?.name ?? "remote project"} · ${remoteTab.remote!.machine}`, branch: remoteTab.title } : undefined);
          const imported = terminals.find((t) => t.worktreeId === worktreeId && t.attachment);
          const detaches = !!(imported || remoteTab);
          const branch = imported?.title ?? label?.branch ?? "terminal";
          const repo = imported?.attachment!.machine ?? label?.repo;
          const count = counts.get(worktreeId)!;
          const terminalCount = count > 1 ? `${count} terminals` : "";
          const state = stateByWorktree[worktreeId] ?? null;
          const active = worktreeId === activeWorktreeId;
          return (
            <div key={worktreeId} className={`session-row ${active ? "active" : ""}`}>
              <button
                className="session"
                onClick={() => setActiveWorktree(worktreeId)}
                title={
                  (imported ? `${imported.title}\n${imported.attachment!.machine} / ${imported.attachment!.session} / ${imported.cwd}` : label ? `${label.repo} / ${label.branch}` : worktreeId) +
                  (terminalCount && `, ${terminalCount}`) +
                  (state ? ` — ${agentStateLabel(state)}` : "")
                }
              >
                <span className={`agent-dot agent-${state ?? "unknown"}`} aria-hidden />
                <span className="session-text">
                  {/* The {" "}s take no room; they keep the words apart in the button's name. */}
                  <span className="session-branch">{branch}</span>{" "}
                  <span className="session-sub">
                    <span className="session-repo">{[repo, terminalCount].filter(Boolean).join(", ")}</span>{" "}
                    <span className={`session-state state-${state ?? "unknown"}`}>{sessionStatusText(state)}</span>
                  </span>
                </span>
              </button>
              <button
                className="icon-btn row-action"
                aria-label={`${detaches ? "Detach" : "Close"} ${branch}${repo ? ` ${detaches ? "from" : "in"} ${repo}` : ""}`}
                title={detaches ? "Detach terminals (leave programs running)" : "Close all terminals in this worktree"}
                onClick={() => void requestCloseSession(worktreeId)}
              >
                <Icon name="close" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
