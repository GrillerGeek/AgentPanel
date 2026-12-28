import type { AgentState } from "./activity";

/**
 * Tells from output timing when an agent that doesn't report its status has
 * finished. See docs/dev/agent-finish-timing.md for the measurements. With a
 * sample a second and output counting as "running" for 1.5 s, the shortest answers
 * measured last this long and a single repaint does not.
 */
const MIN_WORK_MS = 2000;
const FINISH_QUIET_MS = 4000;
/** Samples are not taken exactly on time. */
const LATE_MS = 250;

export interface FinishTrack {
  /** The Enter or answer that the last finish used up. */
  finishedSubmit?: number;
  /** First sample of the output that is going on. */
  runningSince?: number;
  /** Output went on for long enough, without a break, to be work. */
  worked?: boolean;
  /** First sample of the silence after work. */
  quietSince?: number;
}

/**
 * Take a sample of a pane. `finished` is true once for each Enter or answer: when
 * work was followed by silence. Separate repaints don't add up to work. Work before
 * a question doesn't count, so silence after one (someone pressed Escape) is no
 * finish, but more work after an answer is.
 */
export function trackFinish(
  t: FinishTrack | undefined,
  { state, submittedAt, now }: { state: AgentState; submittedAt?: number; now: number },
): { track: FinishTrack; finished: boolean } {
  const finishedSubmit = t?.finishedSubmit;
  const armed = submittedAt !== undefined && submittedAt > (finishedSubmit ?? -Infinity);
  if (armed && state === "running") {
    const runningSince = t?.runningSince ?? now;
    const worked = t?.worked || now - runningSince >= MIN_WORK_MS - LATE_MS;
    return { track: { finishedSubmit, runningSince, worked }, finished: false };
  }
  if (!armed || state !== "idle" || !t?.worked) return { track: { finishedSubmit }, finished: false };
  const quietSince = t.quietSince ?? now;
  if (now - quietSince < FINISH_QUIET_MS) return { track: { finishedSubmit, worked: true, quietSince }, finished: false };
  return { track: { finishedSubmit: submittedAt }, finished: true };
}
