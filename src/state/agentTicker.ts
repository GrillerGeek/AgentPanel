import { notify } from "../lib/notify";
import type { AgentState, Finish } from "./activity";
import { alertsFor, type AgentAlert } from "./agentAlerts";
import {
  agentName, echoOf, exitedAgent, isAgentPane, outputSeen, reportsStatus, sentAt, setPanesInView, snapshotStates,
  stateIsReported, submittedAt, takeReportedDone,
} from "./agentRuntime";
import { trackFinish, type FinishTrack } from "./finishTracker";
import { useStore, worktreeLabels } from "./store";

/** What is followed per pane from tick to tick. */
interface Watch {
  finish?: FinishTrack;
  /** When something was last sent before the newest question. */
  question?: { sentAt?: number };
}
const watches = new Map<string, Watch>();

/** Whether the window had focus at the last tick. App ticks when that changes. */
let focused = false;

type Tabs = Pick<ReturnType<typeof useStore.getState>, "terminals" | "activeTabId">;
const activePaneIds = ({ terminals, activeTabId }: Tabs) =>
  new Set(terminals.find((t) => t.id === activeTabId)?.panes.map((p) => p.id));

useStore.subscribe((s, before) => {
  if (s.activeTabId === before.activeTabId && s.terminals === before.terminals) return;
  setPanesInView(focused ? activePaneIds(s) : new Set());
});

function sameKeysAndValues<T>(a: Record<string, T>, b: Record<string, T>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/** How the pane's agent finished since the last tick, if it did. */
function justFinished(paneId: string, watch: Watch, state: AgentState, now: number): Finish | undefined {
  // Always asked, so that an old finish can't come up later.
  const done = takeReportedDone(paneId);
  if (reportsStatus(paneId) || !isAgentPane(paneId)) {
    watch.finish = undefined;
    return done;
  }
  const echo = state === "running" ? echoOf(paneId) : undefined;
  if (echo) {
    // No work, but no silence either. Output before and after typing is not one run.
    if (echo === "typing" && watch.finish) watch.finish.runningSince = undefined;
    return undefined;
  }
  const { track, finished } = trackFinish(watch.finish, { state, submittedAt: submittedAt(paneId), now });
  watch.finish = track;
  return finished ? { name: agentName(paneId), seen: outputSeen(paneId) } : undefined;
}

/** Whether a question that just appeared is the last one, drawn again. Only an
 *  agent that reports its status can ask a new one with nothing sent in between. */
function sameQuestion(paneId: string, watch: Watch, now: number): boolean {
  if (stateIsReported(paneId, now)) return false;
  const last = watch.question;
  watch.question = { sentAt: sentAt(paneId) };
  return last !== undefined && last.sentAt === watch.question.sentAt;
}

const VERBS: Record<AgentAlert["kind"], string> = {
  awaiting: "needs your input", finished: "finished", exited: "exited",
};

/**
 * Work out what every agent is doing, note which ones finished or exited unseen, and alert
 * about what the user can't see. Runs once a second, also while the window is
 * hidden, and touches the store only when something changed.
 */
export function tickAgents(now: number, windowFocused: boolean): void {
  const st = useStore.getState();
  const prev = st.agentStatus;
  const next = snapshotStates(now);
  const tabByPane = new Map(st.terminals.flatMap((t) => t.panes.map((p) => [p.id, t] as const)));
  const activePanes = activePaneIds(st);
  focused = windowFocused;
  setPanesInView(focused ? activePanes : new Set());

  for (const paneId of watches.keys()) if (!(paneId in next)) watches.delete(paneId);
  const finished = new Map<string, Finish>();
  // The states before, but with nothing new to say about some of the panes.
  const known = { ...prev };
  const unseen = { ...st.unseenFinished };
  for (const [paneId, state] of Object.entries(next)) {
    const watch = watches.get(paneId) ?? {};
    watches.set(paneId, watch);
    const finish = justFinished(paneId, watch, state, now);
    if (finish && !finish.seen) finished.set(paneId, finish);
    if (state === "awaiting" && prev[paneId] !== state && sameQuestion(paneId, watch, now)) known[paneId] = state;
    const exit = state === "exited" ? exitedAgent(paneId) : undefined;
    if (state === "exited" && !exit) known[paneId] = state;
    if (exit && !exit.seen && prev[paneId] !== state && tabByPane.has(paneId)) unseen[paneId] = true;
    if (state === "running" || state === "awaiting") delete unseen[paneId];
  }
  for (const paneId of finished.keys()) if (tabByPane.has(paneId)) unseen[paneId] = true;
  if (windowFocused) for (const paneId of activePanes) delete unseen[paneId];

  if (!sameKeysAndValues(prev, next) || !sameKeysAndValues(st.unseenFinished, unseen)) st.setAgentStatus(next, unseen);
  st.syncAgentCommands();

  if (!st.settings.notifications) return;
  let labels: ReturnType<typeof worktreeLabels> | undefined;
  const alerts = alertsFor({ prev: known, next, finished: [...finished.keys()], activePanes, windowFocused });
  for (const { paneId, kind } of alerts) {
    const tab = tabByPane.get(paneId);
    if (!tab) continue;
    labels ??= worktreeLabels(st.repositories, st.worktrees);
    const label = labels[tab.worktreeId];
    const agent = kind === "exited" ? exitedAgent(paneId) : kind === "finished" ? finished.get(paneId) : undefined;
    const name = (agent ? agent.name : agentName(paneId)) ?? "An agent";
    const message = `${name} ${VERBS[kind]} in ${label ? `${label.repo} / ${label.branch}` : tab.title}`;
    st.pushToast(message, "info", tab.id);
    void notify("AgentPanel", message);
  }
}
