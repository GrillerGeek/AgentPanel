import { notify } from "../lib/notify";
import type { AgentState, Finish } from "./activity";
import { alertsFor, type AgentAlert } from "./agentAlerts";
import {
  agentName, echoOf, exitedAgent, isAgentPane, outputSeen, reportsStatus, sentAt, setPanesInView, snapshotStates,
  stateIsReported, submittedAt, takeReportedDone,
} from "./agentRuntime";
import { trackFinish, type FinishTrack } from "./finishTracker";
import { useStore, worktreeLabels } from "./store";

/** A question that was gone for no longer than this is the same one, drawn again. */
const REDRAW_MS = 5000;
/** Any output can fake a report, so a pane says no more often than this that it waits. */
const WAITING_ALERT_GAP_MS = 10_000;

/** What is followed per pane from tick to tick. */
interface Watch {
  finish?: FinishTrack;
  /** The newest question: when it was last there, and when something was last sent before that. */
  question?: { sentAt?: number; seenAt: number };
  /** The user neither saw the newest question nor was told about it. */
  untold?: boolean;
  /** When the user was last told about a question. */
  toldAt?: number;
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

/** Whether to tell the user now that the pane waits. Each question is told once. One
 *  that comes too soon after the last is told later, if the pane waits then. */
function tellWaiting(
  paneId: string, watch: Watch, { appeared, inView, now }: { appeared: boolean; inView: boolean; now: number },
): boolean {
  const last = watch.question;
  watch.question = { sentAt: sentAt(paneId), seenAt: now };
  // Without reports, a question can be the last one drawn again.
  const isNew = stateIsReported(paneId, now)
    ? appeared
    : !last || last.sentAt !== watch.question.sentAt || (appeared && now - last.seenAt > REDRAW_MS);
  watch.untold = !inView && (isNew || watch.untold);
  if (!watch.untold || now - (watch.toldAt ?? -Infinity) < WAITING_ALERT_GAP_MS) return false;
  watch.untold = false;
  watch.toldAt = now;
  return true;
}

const VERBS: Record<AgentAlert["kind"], string> = {
  awaiting: "needs your input", finished: "finished", failed: "reported an error", exited: "exited",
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
  // The states before, changed where that alone does not tell what is news.
  const known = { ...prev };
  const unseen = { ...st.unseenFinished };
  for (const [paneId, state] of Object.entries(next)) {
    const watch = watches.get(paneId) ?? {};
    watches.set(paneId, watch);
    const finish = justFinished(paneId, watch, state, now);
    if (finish && !finish.seen) finished.set(paneId, finish);
    if (state === "awaiting") {
      const inView = windowFocused && activePanes.has(paneId);
      if (tellWaiting(paneId, watch, { appeared: prev[paneId] !== state, inView, now })) delete known[paneId];
      else known[paneId] = state;
    }
    const exit = state === "exited" ? exitedAgent(paneId) : undefined;
    if (state === "exited" && (!exit || exit.seen)) known[paneId] = state;
    if (exit && !exit.seen && prev[paneId] !== state && tabByPane.has(paneId)) unseen[paneId] = true;
    // Without reports, a short burst of output is no work.
    const works = state === "running" && (reportsStatus(paneId) || watch.finish?.worked);
    if (works || state === "awaiting") delete unseen[paneId];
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
