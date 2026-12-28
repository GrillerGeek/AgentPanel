import { expect, it } from "vitest";
import type { AgentState } from "./activity";
import { alertsFor } from "./agentAlerts";

const states = (s: Record<string, AgentState>) => s;

it("alerts for the active tab only when the window is in the background", () => {
  const base = { prev: states({ p1: "running" }), next: states({ p1: "awaiting" }), finished: [], activePanes: new Set(["p1"]) };
  expect(alertsFor({ ...base, windowFocused: true })).toEqual([]);
  expect(alertsFor({ ...base, windowFocused: false })).toEqual([{ paneId: "p1", kind: "awaiting" }]);
});

it("alerts for other tabs while the window has focus", () => {
  const next = states({ p1: "awaiting", p2: "exited", p3: "idle", p4: "idle", p5: "failed" });
  expect(alertsFor({ prev: {}, next, finished: ["p3"], activePanes: new Set(["p4"]), windowFocused: true })).toEqual([
    { paneId: "p1", kind: "awaiting" }, { paneId: "p2", kind: "exited" }, { paneId: "p3", kind: "finished" },
    { paneId: "p5", kind: "failed" },
  ]);
});

it("says nothing again while a state lasts", () => {
  const same = states({ p1: "awaiting", p2: "exited", p3: "failed" });
  expect(alertsFor({ prev: same, next: same, finished: [], activePanes: new Set(), windowFocused: false })).toEqual([]);
});

it("gives a pane one alert at a time, for what matters most", () => {
  const next = states({ p1: "awaiting", p2: "exited" });
  expect(alertsFor({ prev: {}, next, finished: ["p1", "p1", "p2"], activePanes: new Set(), windowFocused: false }))
    .toEqual([{ paneId: "p1", kind: "awaiting" }, { paneId: "p2", kind: "exited" }]);
});
