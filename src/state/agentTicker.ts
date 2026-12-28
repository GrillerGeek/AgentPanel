import { notify } from "../lib/notify";
import type { AgentState } from "./activity";
import { alertsFor, type AgentAlert } from "./agentAlerts";
import {
  agentName, exitedAgent, isAgentPane, isTypingEcho, lastInputAt, reportsStatus, snapshotStates, submittedAt,
  takeReportedDone,
} from "./agentRuntime";
import { trackFinish, type FinishTrack } from "./finishTracker";
import { useStore, worktreeLabels } from "./store";

/** What is followed per pane from tick to tick. */
interface Watch {
  finish?: FinishTrack;
  /** The last input before the newest question. */
  question?: { inputAt?: number };
}
const watches = new Map<string, Watch>();

function sameKeysAndValues<T>(a: Record<string, T>, b: Record<string, T>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/** Whether the pane's agent finished since the last tick. */
function justFinished(paneId: string, watch: Watch, state: AgentState, now: number): boolean {
  // Always asked, so that an old finish can't come up later.
  const done = takeReportedDone(paneId);
  if (reportsStatus(paneId) || !isAgentPane(paneId)) {
    watch.finish = undefined;
    return done;
  }
  // Typing is no work, but it is no silence either.
  if (state === "running" && isTypingEcho(paneId)) return false;
  const { track, finished } = trackFinish(watch.finish, { state, submittedAt: submittedAt(paneId), now });
  watch.finish = track;
  return finished;
}

/** Whether a question that just appeared is the last one, drawn again. Only an
 *  agent that reports its status can ask a new one without input in between. */
function sameQuestion(paneId: string, watch: Watch): boolean {
  if (reportsStatus(paneId)) return false;
  const inputAt = lastInputAt(paneId);
  const same = watch.question !== undefined && watch.question.inputAt === inputAt;
  watch.question = { inputAt };
  return same;
}

const VERBS: Record<AgentAlert["kind"], string> = {
  awaiting: "needs your input", finished: "finished", exited: "exited",
};

/**
 * Work out what every agent is doing, note which ones finished unseen, and alert
 * about what the user can't see. Runs once a second, also while the window is
 * hidden, and touches the store only when something changed.
 */
export function tickAgents(now: number, windowFocused: boolean): void {
  const st = useStore.getState();
  const prev = st.agentStatus;
  const next = snapshotStates(now);
  const tabByPane = new Map(st.terminals.flatMap((t) => t.panes.map((p) => [p.id, t] as const)));
  const activePanes = new Set([...tabByPane].filter(([, t]) => t.id === st.activeTabId).map(([id]) => id));

  for (const paneId of watches.keys()) if (!(paneId in next)) watches.delete(paneId);
  const finished: string[] = [];
  const repeated = new Set<string>();
  const unseen = { ...st.unseenFinished };
  for (const [paneId, state] of Object.entries(next)) {
    const watch = watches.get(paneId) ?? {};
    watches.set(paneId, watch);
    if (justFinished(paneId, watch, state, now)) finished.push(paneId);
    if (state === "awaiting" && prev[paneId] !== state && sameQuestion(paneId, watch)) repeated.add(paneId);
    if (state === "running" || state === "awaiting") delete unseen[paneId];
  }
  for (const paneId of finished) if (tabByPane.has(paneId)) unseen[paneId] = true;
  if (windowFocused) for (const paneId of activePanes) delete unseen[paneId];

  if (!sameKeysAndValues(prev, next) || !sameKeysAndValues(st.unseenFinished, unseen)) st.setAgentStatus(next, unseen);

  if (!st.settings.notifications) return;
  const labels = worktreeLabels(st.repositories, st.worktrees);
  for (const { paneId, kind } of alertsFor({ prev, next, finished, activePanes, windowFocused })) {
    const tab = tabByPane.get(paneId);
    const ended = kind === "exited" ? exitedAgent(paneId) : undefined;
    if (!tab || repeated.has(paneId) || (kind === "exited" && !ended)) continue;
    const label = labels[tab.worktreeId];
    const name = (ended ? ended.name : agentName(paneId)) ?? "An agent";
    const message = `${name} ${VERBS[kind]} in ${label ? `${label.repo} / ${label.branch}` : tab.title}`;
    st.pushToast(message, "info", tab.id);
    void notify("AgentPanel", message);
  }
}
