import type { AgentState } from "./activity";

/**
 * Tells from output timing when an agent that doesn't report its status has
 * finished. See docs/dev/agent-finish-timing.md for the measurements. With a
 * sample a second and output counting as "running" for 1.5 s, the shortest answers
 * measured last this long and a single repaint does not.
 */
const MIN_WORK_MS = 2000;
const FINISH_QUIET_MS = 4000;

export interface FinishTrack {
  /** The Enter that the last finish used up. */
  finishedSubmit?: number;
  /** First and last sample of the current work. */
  workSince?: number;
  workedAt?: number;
  /** First sample of the silence after it. */
  quietSince?: number;
}

/**
 * Take a sample of a pane. `finished` is true once for each Enter: when work was
 * followed by silence. Work before a question doesn't count, so silence after one
 * (someone pressed Escape) is no finish, but more work after an answer is.
 */
export function trackFinish(
  t: FinishTrack | undefined,
  { state, submittedAt, now }: { state: AgentState; submittedAt?: number; now: number },
): { track: FinishTrack; finished: boolean } {
  const finishedSubmit = t?.finishedSubmit;
  const armed = submittedAt !== undefined && submittedAt > (finishedSubmit ?? -Infinity);
  if (armed && state === "running")
    return { track: { finishedSubmit, workSince: t?.workSince ?? now, workedAt: now }, finished: false };
  if (!armed || state !== "idle" || t?.workSince === undefined) return { track: { finishedSubmit }, finished: false };
  const quietSince = t.quietSince ?? now;
  if (now - quietSince < FINISH_QUIET_MS) return { track: { ...t, quietSince }, finished: false };
  const finished = (t.workedAt ?? 0) - t.workSince >= MIN_WORK_MS;
  return { track: { finishedSubmit: finished ? submittedAt : finishedSubmit }, finished };
}
