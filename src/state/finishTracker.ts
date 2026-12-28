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
/** A silent step can look like a finish, so work that goes on after one counts too. */
const FINISHES_PER_SUBMIT = 2;

export interface FinishTrack {
  /** The newest Enter or answer. */
  submittedAt?: number;
  /** How many finishes that one still allows. */
  left: number;
  /** First sample of the output that is going on. */
  runningSince?: number;
  /** Output went on for long enough, without a break, to be work. */
  worked?: boolean;
  /** First sample of the silence after work. */
  quietSince?: number;
}

/**
 * Take a sample of a pane. `finished` is true when work was followed by silence,
 * which can happen twice for each Enter or answer. Separate repaints don't add up to
 * work. Work before a question doesn't count, so silence after one (someone pressed
 * Escape) is no finish, but more work after an answer is. Nor is there a second
 * finish after a question that got no answer.
 */
export function trackFinish(
  t: FinishTrack | undefined,
  { state, submittedAt, now }: { state: AgentState; submittedAt?: number; now: number },
): { track: FinishTrack; finished: boolean } {
  let left = submittedAt === undefined ? 0 : t?.submittedAt === submittedAt ? t.left : FINISHES_PER_SUBMIT;
  if (state === "awaiting" && left < FINISHES_PER_SUBMIT) left = 0;
  if (left && state === "running") {
    const runningSince = t?.runningSince ?? now;
    const worked = t?.worked || now - runningSince >= MIN_WORK_MS - LATE_MS;
    return { track: { submittedAt, left, runningSince, worked }, finished: false };
  }
  if (!left || state !== "idle" || !t?.worked) return { track: { submittedAt, left }, finished: false };
  const quietSince = t.quietSince ?? now;
  if (now - quietSince < FINISH_QUIET_MS) return { track: { submittedAt, left, worked: true, quietSince }, finished: false };
  return { track: { submittedAt, left: left - 1 }, finished: true };
}
