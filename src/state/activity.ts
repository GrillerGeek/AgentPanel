import type { Worktree, WorktreeStatus } from "../types";

/**
 * Per-agent lifecycle state: what the agent reports about itself, or else derived
 * from PTY output timing + the recent output tail (see `agentRuntime.ts`). The
 * derived state is deliberately heuristic and conservative: we'd rather
 * under-claim "awaiting" than cry wolf (the report's honesty tension).
 */
export type AgentState = "running" | "idle" | "awaiting" | "exited" | "unknown" | "disconnected" | "failed";

/** Higher = more deserving of your attention; used to aggregate panes. */
const AGENT_STATE_RANK: Record<AgentState, number> = {
  awaiting: 3,
  exited: 2,
  running: 1,
  idle: 0,
  unknown: 0, disconnected: 3, failed: 2,
};

// Strip ANSI / escape sequences so prompt matching works on plain text. Each
// alternative requires the ESC () prefix, so literal text like "[y/n]"
// (which has no ESC) is preserved for matching.
const ANSI = /\[[0-9;?]*[ -/]*[@-~]|\][^]*|[@-Z\\-_]/g;

// Treat output within this window as "still working".
const RUNNING_MS = 1500;
// A detected prompt flips to "awaiting" after this much quiet — short, so it fires
// even if the agent repaints its prompt periodically, but non-zero so we don't
// flag mid-render.
const SETTLE_MS = 400;

// A killed agent never takes back a reported "working". A live one keeps printing
// while it works, so after this much quiet the report is no longer believed.
const REPORT_STALE_MS = 60_000;

// Prompts that mean "an agent is waiting on you". Tuned against real Claude Code
// / Codex permission prompts (a question header above a "❯ 1. Yes / 2. … / 3. No"
// menu) plus classic shell confirmations. Still avoids matching a bare idle shell
// prompt — note the menu pattern requires a numbered option after the selector,
// which a starship/zsh "❯ " prompt never has.
const AWAITING_PATTERNS: RegExp[] = [
  /\(y\/n\)/i,
  /\[y\/n\]/i,
  /\(yes\/no\)/i,
  /\[yes\/no\]/i,
  /press\s+enter\s+to\s+continue/i,
  /press\s+any\s+key/i,
  /\bproceed\?/i,
  /\bcontinue\?/i,
  /\boverwrite\b[^?\n]*\?/i,
  /are you sure/i,
  /\bconfirm\b[^?\n]*\?/i,
  // Claude Code / Codex style: a "Do you want to …?" header (make this edit /
  // create / run this command / proceed / allow …).
  /do you want to\b/i,
  /allow (this|the|command|tool|agent)/i,
  /\bapprove\b[^?\n]*\?/i,
  // The interactive menu itself: "❯ 1. Yes", "1. Yes" + "2. …", "y/n" toggles.
  /[❯>]\s*\d+\.\s/,
  /\b1\.\s*yes\b/i,
];

/** An agent's finish: what to call the agent, and whether the user saw it. */
export interface Finish {
  name?: string;
  seen: boolean;
}

export interface PaneRuntime {
  /** An agent was started here (see `markAgentPane`). */
  agent: boolean;
  /** The configured command that started the agent. */
  command?: string;
  /** What the agent calls itself in its reports. */
  reportedName?: string;
  /** When a prompt, or an answer after the first prompt, was last sent to the agent. */
  submittedAt?: number;
  /** When Enter was last pressed or a question was last answered. */
  sentAt?: number;
  /** When a key or the mouse was last used. */
  inputAt?: number;
  /** When the terminal last told the program that it gained or lost focus. */
  focusAt?: number;
  /** A key just answered a question, so an Enter right after it is no prompt. */
  answered?: boolean;
  /** Text was typed at a question, or Escape pressed, so a key is no answer. */
  composing?: boolean;
  /** What has been typed since the last Enter. */
  line?: string;
  /** What Herdr says, or that the connection is lost. */
  externalState?: AgentState;
  /** The state as Herdr names it, which tells "done" from "idle". Null when it has
   *  none, undefined before it said anything. */
  herdrState?: string | null;
  /** The agent has reported its status. Outlasts a `reported` that went stale. */
  reports?: boolean;
  /** What the program in a local pane last said about itself. */
  reported?: { state: AgentState; done: boolean };
  /** It reported being done, and nobody has asked yet (see `takeReportedDone`). */
  reportedDone?: Finish;
  lastOutputAt: number;
  /** The user has seen the agent's latest output. */
  outputSeen?: boolean;
  tail: string;
  exited: boolean;
  /** The agent that was running when the pane exited. */
  exitedAgent?: { name?: string };
  code?: number;
}

export function reportIsStale(r: PaneRuntime, now: number): boolean {
  return r.reported?.state === "running" && now - r.lastOutputAt >= REPORT_STALE_MS;
}

/** The recent text if it holds a question, or null. Agent permission prompts are
 *  multi-line boxes where the question sits several lines above the menu, so this
 *  searches more than one line. */
export function questionOnScreen(tail: string): string | null {
  const text = tail.replace(ANSI, "").split(/\r?\n/).slice(-14).join("\n");
  return AWAITING_PATTERNS.some((re) => re.test(text)) ? text : null;
}

/** Derive an agent's state from its runtime snapshot at time `now`. */
export function detectAgentState(r: PaneRuntime, now: number): AgentState {
  if (r.exited) return "exited";
  if (r.externalState) return r.externalState;
  if (r.reported && !reportIsStale(r, now)) return r.reported.state;
  const quietMs = now - r.lastOutputAt;
  const promptDetected = questionOnScreen(r.tail) !== null;
  // A detected prompt that has briefly settled = awaiting (even if still < the
  // running window, since the agent may repaint the prompt periodically).
  if (promptDetected && quietMs >= SETTLE_MS) return "awaiting";
  if (quietMs < RUNNING_MS) return "running";
  return "idle";
}

/** Reduce many panes' states to the single most attention-worthy one. */
export function aggregateAgentState(states: AgentState[]): AgentState | null {
  let best: AgentState | null = null;
  for (const s of states) {
    if (best === null || AGENT_STATE_RANK[s] > AGENT_STATE_RANK[best]) best = s;
  }
  return best;
}

/** What a tab or session shows: its panes' state, or a finish nobody has seen. */
export type SessionState = AgentState | "finished";

/** The state to show for a tab or session with these panes. An unseen finish gives
 *  way to panes that work, need you or failed, but not to idle or exited ones. */
export function sessionState(
  paneIds: string[],
  status: Record<string, AgentState>,
  unseenFinished: Record<string, true>,
): SessionState | null {
  const states = paneIds.map((id) => status[id]).filter(Boolean);
  if (!paneIds.some((id) => unseenFinished[id])) return aggregateAgentState(states);
  const other = aggregateAgentState(states.filter((s) => s !== "idle" && s !== "unknown" && s !== "exited"));
  return other ?? "finished";
}

/** What a session row says about its agent. */
export function sessionStatusText(state: SessionState | null): string {
  switch (state) {
    case "finished": return "Finished";
    case "awaiting": return "Needs your input";
    case "running": return "Working";
    case "idle": return "Idle";
    case "exited": return "Exited";
    case "failed": return "Failed";
    case "disconnected": return "Disconnected";
    case "unknown":
    case null: return "No status";
  }
}

/** Short human label for tooltips. */
export function agentStateLabel(state: SessionState): string {
  switch (state) {
    case "finished": return "finished";
    case "unknown": return "status not reported";
    case "disconnected": return "disconnected — reconnect to inspect";
    case "failed": return "agent reported an error";
    case "awaiting":
      return "waiting for input";
    case "running":
      return "running";
    case "exited":
      return "exited";
    case "idle":
      return "idle";
  }
}

/**
 * Attention rank for the "Sessions" list. Deliberately collapses
 * running/idle into one bucket: an agent's output naturally comes in bursts, so
 * running↔idle flaps every few seconds and must never reorder rows (issue #14).
 * Only stable, meaningful states float a session up.
 */
const SESSION_ATTENTION_RANK: Record<SessionState, number> = {
  unknown: 0, disconnected: 2, failed: 2,
  awaiting: 2,
  finished: 1,
  exited: 1,
  running: 0,
  idle: 0,
};

/**
 * Order the "Sessions" list: sessions awaiting input first, then finished and
 * exited ones (work to review), then everything else by most-recently-used, falling
 * back to first-appearance order so rows without an MRU stamp don't move.
 */
export function sortActiveSessions(
  order: string[],
  stateByWorktree: Record<string, SessionState>,
  mru: Record<string, number>,
): string[] {
  const pos = new Map(order.map((id, i) => [id, i]));
  return [...order].sort((a, b) => {
    const ra = stateByWorktree[a] ? SESSION_ATTENTION_RANK[stateByWorktree[a]] : 0;
    const rb = stateByWorktree[b] ? SESSION_ATTENTION_RANK[stateByWorktree[b]] : 0;
    if (ra !== rb) return rb - ra;
    const ma = mru[a] ?? 0;
    const mb = mru[b] ?? 0;
    if (ma !== mb) return mb - ma;
    return (pos.get(a) ?? 0) - (pos.get(b) ?? 0);
  });
}

/**
 * Sidebar activity ranking. Higher score sorts higher, so the worktrees
 * most likely to need attention float to the top.
 *
 * Signals available today: an open terminal (an agent is likely running here)
 * and dirty-file count. Live agent state layers on top in the sidebar sort.
 */
export function worktreeActivityScore(wt: Worktree, hasTerminal: boolean, dirty: number): number {
  if (hasTerminal && dirty > 0) return 4; // active agent with uncommitted work
  if (hasTerminal) return 3; // terminal open (agent likely running)
  if (dirty > 0) return 2; // uncommitted changes, no terminal
  if (wt.isPrimary) return 1; // main worktree anchor
  return 0; // idle
}

/**
 * Stable activity sort: by score desc, then primary-first, then name — so
 * equal-activity rows don't jitter as statuses poll.
 */
export function sortWorktrees(
  worktrees: Worktree[],
  openWorktreeIds: Set<string>,
  statuses: Record<string, WorktreeStatus>,
): Worktree[] {
  return [...worktrees].sort((a, b) => {
    const sa = worktreeActivityScore(a, openWorktreeIds.has(a.id), statuses[a.id]?.dirty ?? 0);
    const sb = worktreeActivityScore(b, openWorktreeIds.has(b.id), statuses[b.id]?.dirty ?? 0);
    if (sa !== sb) return sb - sa;
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}
