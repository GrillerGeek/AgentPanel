import { useMemo, useRef } from "react";
import { useStore, selectActiveWorktreeId, sessionName, worktreeLabels } from "../state/store";
import { IS_MAC } from "../lib/platform";
import { ariaShortcut, withShortcut } from "../lib/shortcuts";
import { focusWhenGone } from "../lib/useFocusTrap";
import { useShortcuts } from "../lib/useShortcuts";
import {
  agentStateLabel,
  panesNeedAttention,
  sessionState,
  sessionStatusText,
  sortActiveSessions,
  type SessionState,
} from "../state/activity";
import { Icon } from "./Icon";
import { StatusIcon } from "./StatusIcon";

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
  const unseenFinished = useStore((s) => s.unseenFinished);
  const setActiveWorktree = useStore((s) => s.setActiveWorktree);
  const goToNextWaiting = useStore((s) => s.goToNextWaiting);
  const requestCloseSession = useStore((s) => s.requestCloseSession);
  const { nextWaiting } = useShortcuts();
  const listRef = useRef<HTMLUListElement>(null);

  // Distinct worktrees with terminals, with terminal counts (a split tab has two)
  // and an aggregated agent state (most attention-worthy pane wins).
  const order = sortActiveSessions(terminals.map((t) => t.worktreeId));
  const counts = new Map<string, number>();
  const stateByWorktree: Record<string, SessionState> = {};
  let needYou = 0;
  for (const wtId of order) {
    const paneIds = terminals.filter((t) => t.worktreeId === wtId).flatMap((t) => t.panes.map((p) => p.id));
    counts.set(wtId, paneIds.length);
    const agg = sessionState(paneIds, agentStatus, unseenFinished);
    if (agg) stateByWorktree[wtId] = agg;
    if (panesNeedAttention(paneIds, agentStatus, unseenFinished)) needYou++;
  }
  const needYouText = `${needYou} ${needYou === 1 ? "needs" : "need"} you`;

  if (order.length === 0) return null;

  return (
    <div className="sessions">
      <div className="sidebar-header">
        <span>Sessions</span>
        {needYou > 0 && (
          <button
            className="needs-you"
            aria-label={`${needYouText}: go to the next one`}
            aria-keyshortcuts={ariaShortcut(nextWaiting)}
            title={withShortcut("Go to the next one", nextWaiting, IS_MAC)}
            onClick={goToNextWaiting}
          >
            {needYouText}
          </button>
        )}
      </div>
      <ul ref={listRef} className="session-list" role="list" aria-label="Sessions">
        {order.map((worktreeId, index) => {
          const remoteTab = terminals.find((t) => t.worktreeId === worktreeId && t.remote);
          const imported = terminals.find((t) => t.worktreeId === worktreeId && t.attachment);
          const detaches = !!(imported || remoteTab);
          const branch = sessionName(worktreeId, terminals, labels);
          const repo = imported?.attachment!.machine ?? labels[worktreeId]?.repo
            ?? (remoteTab && `${repositories.find((r) => r.id === remoteTab.repoId)?.name ?? "remote project"} · ${remoteTab.remote!.machine}`);
          const count = counts.get(worktreeId)!;
          const terminalCount = count > 1 ? `${count} terminals` : "";
          const state = stateByWorktree[worktreeId] ?? null;
          const active = worktreeId === activeWorktreeId;
          return (
            <li key={worktreeId} className={`session-row ${active ? "active" : ""}`}>
              <button
                className="session"
                aria-current={active || undefined}
                onClick={() => setActiveWorktree(worktreeId)}
                title={
                  (imported ? `${imported.title}\n${imported.attachment!.machine} / ${imported.attachment!.session} / ${imported.cwd}` : repo ? `${repo} / ${branch}` : worktreeId) +
                  (terminalCount && `, ${terminalCount}`) +
                  (state ? ` — ${agentStateLabel(state)}` : "")
                }
              >
                <StatusIcon state={state} />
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
                onClick={(e) => {
                  focusWhenGone(e.currentTarget, () => {
                    const left = [...(listRef.current?.querySelectorAll<HTMLElement>(".session") ?? [])];
                    return left[index] ?? left.at(-1);
                  });
                  void requestCloseSession(worktreeId);
                }}
              >
                <Icon name="close" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
