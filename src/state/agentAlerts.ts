import type { AgentState } from "./activity";

export interface AgentAlert {
  paneId: string;
  kind: "awaiting" | "finished" | "failed" | "exited";
}

/** What to tell the user after the states went from `prev` to `next`: at most one
 *  alert per pane, and none for a pane they can see. */
export function alertsFor({ prev, next, finished, activePanes, windowFocused }: {
  prev: Record<string, AgentState>;
  next: Record<string, AgentState>;
  /** Panes whose agent finished just now. */
  finished: string[];
  activePanes: Set<string>;
  windowFocused: boolean;
}): AgentAlert[] {
  const alerts: AgentAlert[] = [];
  for (const [paneId, state] of Object.entries(next)) {
    if (windowFocused && activePanes.has(paneId)) continue;
    if ((state === "awaiting" || state === "failed" || state === "exited") && prev[paneId] !== state) alerts.push({ paneId, kind: state });
    else if (finished.includes(paneId)) alerts.push({ paneId, kind: "finished" });
  }
  return alerts;
}
