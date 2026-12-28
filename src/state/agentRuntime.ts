import { detectAgentState, type AgentState, type PaneRuntime } from "./activity";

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
 * Known limit: after someone quits an agent back to its shell, the pane stays
 * marked until the shell itself exits.
 */
export function markAgentPane(paneId: string, command: string): void {
  const r = entry(paneId);
  r.agent = true;
  r.command = command;
}

export function isAgentPane(paneId: string): boolean {
  return runtime.get(paneId)?.agent ?? false;
}

/** The command that started the pane's agent, if it is an agent pane. */
export function agentCommand(paneId: string): string | undefined {
  return runtime.get(paneId)?.command;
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
 * not mark the pane. Neither can this tell a shell from another program that
 * reads a line starting with an agent's name.
 */
export function noteInput(paneId: string, data: string, agentCommands: string[], now: number): void {
  const r = entry(paneId);
  if (r.exited) return;
  // A line break inside a bracketed paste is text; it doesn't submit the line.
  const typed = data
    .replace(PASTE, (_, text: string) => text.replace(/[\x00-\x1f\x7f]+/g, " "))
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

/** Record an output chunk for a pane (cheap; no re-render). */
export function noteOutput(paneId: string, text: string): void {
  const r = entry(paneId);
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
  r.agent = false;
  r.command = undefined;
  r.submittedAt = undefined;
  r.line = undefined;
}

/** Drop a pane when its terminal unmounts. */
export function forgetPane(paneId: string): void {
  runtime.delete(paneId);
}

const isWorking = (state: AgentState) => state === "running" || state === "awaiting";

/**
 * Whether closing the pane would interrupt something, agent or not: it printed
 * recently, waits at a question, or its runtime reports it working or waiting.
 */
export function isPaneBusy(paneId: string, now: number): boolean {
  const r = runtime.get(paneId);
  if (!r) return false;
  return isWorking(detectAgentState(r, now)) || isWorking(detectAgentState({ ...r, externalState: undefined }, now));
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
