import type { ProgramReport } from "../lib/programStatus";
import { detectAgentState, reportIsStale, type AgentState, type PaneRuntime } from "./activity";

/**
 * Per-pane PTY runtime (last-output time + recent output tail + exit), kept in a
 * plain module-level Map — NOT in the Zustand store — because it updates on every
 * output chunk and must not trigger a React render each time. A 1s ticker reads
 * `snapshotStates()` and writes the derived `AgentState` map into the store, so
 * re-renders happen at most once per second.
 */
const runtime = new Map<string, PaneRuntime>();

const TAIL_MAX = 2048;
const LINE_MAX = 200;

/** The pane's entry, added if it is new. Nothing has been printed yet, so a new
 *  entry must not count as recent output. */
function entry(paneId: string): PaneRuntime {
  let r = runtime.get(paneId);
  if (!r) {
    r = { lastOutputAt: 0, tail: "", exited: false, agent: false };
    runtime.set(paneId, r);
  }
  return r;
}

/**
 * Record that a pane runs an agent, and the command that started it.
 *
 * An agent that reports its status ends the mark when it quits. Known limit: one
 * that does not, or that is killed, leaves the pane marked until the shell exits.
 */
export function markAgentPane(paneId: string, command: string): void {
  const r = entry(paneId);
  r.agent = true;
  r.command = command;
}

export function isAgentPane(paneId: string): boolean {
  return runtime.get(paneId)?.agent ?? false;
}

/** The configured command that started the pane's agent. Undefined when nobody saw
 *  it start. */
export function agentCommand(paneId: string): string | undefined {
  return runtime.get(paneId)?.command;
}

/** What to call the pane's agent: the program that was started, or else the name
 *  it gave itself. That one comes from program output, so only show it. */
export function agentName(paneId: string): string | undefined {
  const r = runtime.get(paneId);
  return (r?.command && programName(r.command)) || r?.reportedName;
}

/** When Enter was last pressed in the pane's agent. */
export function submittedAt(paneId: string): number | undefined {
  return runtime.get(paneId)?.submittedAt;
}

const PASTE = /\x1b\[200~([\s\S]*?)\x1b\[201~/g;

// Everything else xterm sends that starts with Escape: mouse reports in the old
// format, then CSI (arrow keys, focus, mouse and device replies), OSC and DCS
// (colour and version replies), SS3 (arrow keys again), and Alt with a key.
const ESCAPES =
  /\x1b\[M[\s\S]{3}|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[\]P][\s\S]*?(?:\x07|\x1b\\)|\x1bO[\s\S]|\x1b[\s\S]?/g;

/** The first word of a command line, without its folder. */
const programName = (line: string) => line.trim().split(/\s+/)[0].split(/[\\/]/).pop() ?? "";

/**
 * Follow what is typed into a pane, to notice an agent being started by name and
 * to record when something is sent to a running one. `data` is what xterm sends,
 * which includes its own replies to the program; those are ignored.
 *
 * Known limits: only typed and pasted text is seen. A command recalled from
 * history with the arrow keys, completed with Tab, or run through an alias does
 * not mark the pane, unless the agent reports its status. Moving the cursor is
 * not followed either: text typed or deleted after that is taken to be at the end
 * of the line. Nor can this tell a shell from another program that reads a line
 * starting with an agent's name.
 */
export function noteInput(paneId: string, data: string, agentCommands: string[], now: number): void {
  const r = entry(paneId);
  if (r.exited) return;
  // A line break inside a bracketed paste is text; it doesn't submit the line.
  // Alt+Backspace deletes a word, as Ctrl+W does.
  const typed = data
    .replace(PASTE, (_, text: string) => text.replace(/[\x00-\x1f\x7f]+/g, " "))
    .replace(/\x1b[\x7f\b]/g, "\x17")
    .replace(ESCAPES, "");
  let line = r.line ?? "";
  for (const ch of typed) {
    if (ch === "\r") {
      if (r.agent) r.submittedAt = now;
      else {
        const name = programName(line);
        const command = name && agentCommands.find((c) => programName(c) === name);
        if (command) markAgentPane(paneId, command);
      }
      line = "";
    } else if (ch === "\x03" || ch === "\x15") line = ""; // Ctrl+C, Ctrl+U
    else if (ch === "\x17") line = line.replace(/\S+\s*$/, ""); // Ctrl+W
    else if (ch === "\x7f" || ch === "\b") line = line.slice(0, -1);
    else if (ch >= " " && line.length < LINE_MAX) line += ch;
  }
  r.line = line;
}

/** Explicit runtime status takes precedence over PTY silence heuristics. */
export function noteRuntimeState(paneId: string, state: AgentState): void {
  entry(paneId).externalState = state;
}

export function reportedState(state: string | null): AgentState {
  switch (state) {
    case "working": return "running";
    case "blocked": return "awaiting";
    case "idle": case "done": return "idle";
    case "error": return "failed";
    default: return "unknown";
  }
}

/** Whatever agent the pane had is gone. */
function forgetAgent(r: PaneRuntime): void {
  r.agent = false;
  r.command = undefined;
  r.reportedName = undefined;
  r.submittedAt = undefined;
  r.line = undefined;
  r.reported = undefined;
  r.reportedDone = undefined;
}

/**
 * Follow what the program in a local pane says about itself. That takes
 * precedence over the text and timing rules, and only agents do it, so it marks
 * the pane too. "clear" means the program is quitting. Known limit: one killed
 * while it waits for an answer keeps showing that until another report or exit.
 */
export function noteProgramReport(paneId: string, { state, app }: ProgramReport): void {
  const r = entry(paneId);
  if (r.exited) return;
  if (state === "clear") {
    forgetAgent(r);
    return;
  }
  const done = state === "done";
  // Sending "done" again is not another finish, and going idle does not undo one.
  if (done) r.reportedDone ||= !r.reported?.done;
  else if (state !== "idle") r.reportedDone = false;
  r.reported = { state: reportedState(state), done };
  r.agent = true;
  if (app) r.reportedName = app;
}

/** Whether the pane's agent has reported being done since this was last asked. */
export function takeReportedDone(paneId: string): boolean {
  const r = runtime.get(paneId);
  if (!r?.reportedDone) return false;
  r.reportedDone = false;
  return true;
}

/** Record an output chunk for a pane (cheap; no re-render). Call it before the
 *  chunk is parsed, since a report in the chunk is newer than the silence before. */
export function noteOutput(paneId: string, text: string): void {
  const r = entry(paneId);
  if (reportIsStale(r, Date.now())) r.reported = undefined;
  r.lastOutputAt = Date.now();
  r.tail = (r.tail + text).slice(-TAIL_MAX);
  r.exited = false;
  r.code = undefined;
}

/** Mark a pane's child as exited (from the Rust `pty-exit` event). Whatever agent
 *  it ran is gone with it. */
export function noteExit(paneId: string, code?: number): void {
  const r = entry(paneId);
  r.exited = true;
  r.code = code;
  forgetAgent(r);
}

/** Start over for a new connection to the same program, keeping what is known
 *  about the agent in it. */
export function noteReconnect(paneId: string): void {
  const old = runtime.get(paneId);
  forgetPane(paneId);
  if (!old?.agent) return;
  const r = entry(paneId);
  r.agent = true;
  r.command = old.command;
  r.submittedAt = old.submittedAt;
}

/** Drop a pane when its terminal unmounts. */
export function forgetPane(paneId: string): void {
  runtime.delete(paneId);
}

type BusyState = "running" | "awaiting";
const isBusyState = (state?: AgentState): state is BusyState => state === "running" || state === "awaiting";

/**
 * What closing the pane would interrupt, agent or not, or null for nothing. The
 * pane is busy when it is reported as working or waiting, and otherwise when it
 * printed recently or waits at a question: the agent that reported idle may have
 * been killed, and something else started. Herdr only reports agents that way, so
 * such a pane has an agent even if nobody saw it start.
 */
export function paneBusy(paneId: string, now: number): { state: BusyState; agent: boolean } | null {
  const r = runtime.get(paneId);
  if (!r || r.exited) return null;
  if (isBusyState(r.externalState)) return { state: r.externalState, agent: true };
  const local = { ...r, externalState: undefined };
  const state = [local, { ...local, reported: undefined }].map((p) => detectAgentState(p, now)).find(isBusyState);
  return state ? { state, agent: r.agent } : null;
}

export function isPaneBusy(paneId: string, now: number): boolean {
  return paneBusy(paneId, now) !== null;
}

/** Derive every tracked pane's current state at time `now`. A local pane without
 *  an agent has nothing to report beyond whether it has exited. */
export function snapshotStates(now: number): Record<string, AgentState> {
  const out: Record<string, AgentState> = {};
  for (const [paneId, r] of runtime) {
    const plainShell = !r.agent && !r.externalState && !r.exited;
    out[paneId] = plainShell ? "idle" : detectAgentState(r, now);
  }
  return out;
}
