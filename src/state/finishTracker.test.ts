import { expect, it } from "vitest";
import type { AgentState } from "./activity";
import { trackFinish, type FinishTrack } from "./finishTracker";

/** The times at which a finish is reported. A step's third value is the newest Enter. */
const play = (steps: [number, AgentState, number?][], submittedAt?: number) => {
  let track: FinishTrack | undefined;
  const out: number[] = [];
  for (const [now, state, sent] of steps) {
    submittedAt = sent ?? submittedAt;
    const r = trackFinish(track, { state, submittedAt, now });
    track = r.track;
    if (r.finished) out.push(now);
  }
  return out;
};

it("fires once after work goes quiet", () =>
  expect(play([[1000, "running"], [5000, "running"], [6000, "idle"], [10000, "idle"], [11000, "idle"]], 900)).toEqual([10000]));

it("ignores typing without Enter", () => expect(play([[1000, "running"], [6000, "idle"], [12000, "idle"]])).toEqual([]));

it("treats a question as waiting, not finished", () =>
  expect(play([[1000, "running"], [5000, "awaiting"], [12000, "idle"]], 900)).toEqual([]));

it("counts a short answer, but not one repaint", () => {
  const quiet: [number, AgentState][] = [[4000, "idle"], [8000, "idle"], [9000, "idle"]];
  expect(play([[1000, "running"], [2000, "running"], [3000, "running"], ...quiet], 900)).toEqual([8000]);
  expect(play([[1000, "running"], [2000, "running"], [3000, "idle"], ...quiet], 900)).toEqual([]);
});

it("does not add up repaints with a long silence between them", () =>
  expect(play([[1000, "running"], [2000, "idle"], [6000, "idle"], [7000, "running"], [8000, "idle"], [12000, "idle"]], 900)).toEqual([]));

it("does not add up separate repaints", () =>
  expect(play([[1000, "running"], [2000, "running"], [3000, "idle"], [4000, "running"], [5000, "running"], [6000, "idle"], [10000, "idle"], [11000, "idle"]], 900))
    .toEqual([]));

it("counts a short answer when the samples come a little early", () =>
  expect(play([[1000, "running"], [1990, "running"], [2985, "running"], [3990, "idle"], [7990, "idle"]], 900)).toEqual([7990]));

it("waits through a short pause in the work", () =>
  expect(play([[1000, "running"], [4000, "running"], [5000, "idle"], [8000, "idle"], [8500, "running"], [9000, "idle"], [12999, "idle"], [13000, "idle"]], 900))
    .toEqual([13000]));

it("finishes once more after work without an Enter, and then needs one", () => {
  const run = (from: number, sent?: number): [number, AgentState, number?][] =>
    [[from, "running", sent], [from + 3000, "running"], [from + 4000, "idle"], [from + 8000, "idle"]];
  expect(play([...run(1000), ...run(20000), ...run(40000)], 900)).toEqual([9000, 28000]);
  expect(play([...run(1000), ...run(20000), ...run(40000, 39900)], 900)).toEqual([9000, 28000, 48000]);
});

it("does not finish once more by a repaint, nor by work after a question that got no answer", () => {
  const first: [number, AgentState][] = [[1000, "running"], [4000, "running"], [5000, "idle"], [9000, "idle"]];
  expect(play([...first, [20000, "running"], [21000, "idle"], [25000, "idle"]], 900)).toEqual([9000]);
  expect(play([...first, [20000, "awaiting"], [21000, "running"], [24000, "running"], [25000, "idle"], [29000, "idle"]], 900)).toEqual([9000]);
});

it("finishes after an answered question, but not when nothing follows it", () => {
  const asked: [number, AgentState][] = [[1000, "running"], [5000, "running"], [6000, "awaiting"]];
  expect(play([...asked, [7000, "running"], [9000, "running"], [10000, "idle"], [14000, "idle"]], 900)).toEqual([14000]);
  expect(play([...asked, [7000, "idle"], [11000, "idle"], [30000, "idle"]], 900)).toEqual([]);
});
