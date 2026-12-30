import type { ProgramReport } from "../lib/programStatus";
import { detectAgentState, questionOnScreen, reportIsStale, type AgentState, type Finish, type PaneRuntime } from "./activity";

/**
 * Per-pane PTY runtime (last-output time + recent output tail + exit), kept in a
 * plain module-level Map — NOT in the Zustand store — because it updates on every
 * output chunk and must not trigger a React render each time. A 1s ticker reads
 * `snapshotStates()` and writes the derived `AgentState` map into the store, so
 * re-renders happen at most once per second.
 */
const runtime = new Map<string, PaneRuntime>();

/** The panes the user can see (see `setPanesInView`). */
let inView: ReadonlySet<string> = new Set();

const TAIL_MAX = 2048;
const LINE_MAX = 200;
const ECHO_MS = 500;
/** How long a shell may take to load and an agent to get ready after its command was
 *  sent, if nothing says earlier that it is. */
const START_MS = 10_000;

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
 * that does not, or that is killed, leaves the pane marked until the shell exits or
 * `noteShellInFront` finds out.
 */
export function markAgentPane(paneId: string, command: string): void {
  const r = entry(paneId);
  r.agent = true;
  r.used = true;
  r.command = command;
  r.startedAt = Date.now();
}

/** Record that the pane's local shell is connected. `used` says that the terminal
 *  already has restored text, or a command of its own to run. */
export function noteShellConnected(paneId: string, used: boolean): void {
  const r = entry(paneId);
  r.shellConnected = true;
  if (used) r.used = true;
}

/** Record that the app ran a command in the pane's shell. */
export function noteCommandRun(paneId: string): void {
  const r = entry(paneId);
  r.used = true;
  r.startup = undefined;
}

/**
 * Record that the pane's startup command is typed into its new shell. Until something
 * else is typed or run there, whatever it prints or reports is neither an agent nor
 * work that closing the pane would interrupt.
 *
 * Known limit: after that, or when a restarted app attaches to a Herdr program that
 * still runs, a command that itself reports a status can count as an agent.
 */
export function noteStartupCommand(paneId: string): void {
  const r = entry(paneId);
  r.used = true;
  r.startup = true;
  // Herdr can say something before the command is typed.
  if (r.externalState) r.externalState = "unknown";
  r.herdrState = undefined;
}

/**
 * Whether the pane is a connected local shell that nothing has happened in: nothing
 * typed, pasted, run or restored, and no agent started. Nor does it ask anything, as
 * a shell can while it starts. A command can be run there without getting in the way.
 */
export function isUntouched(paneId: string): boolean {
  const r = runtime.get(paneId);
  return !!r?.shellConnected && !r.used && !questionOnScreen(r.tail);
}

export function isAgentPane(paneId: string): boolean {
  return runtime.get(paneId)?.agent ?? false;
}

/** The command that starts the pane's agent again: a configured one, or just the
 *  program's name (see `commandToRemember`). Undefined when nobody saw it start. */
export function agentCommand(paneId: string): string | undefined {
  return runtime.get(paneId)?.command;
}

/** What to call the pane's agent: the program that was started, or else the name
 *  it gave itself. That one comes from program output, so only show it. */
export function agentName(paneId: string): string | undefined {
  const r = runtime.get(paneId);
  return (r?.command && programName(r.command)) || r?.reportedName;
}

/** Whether the pane's agent, or Herdr for it, says what it is doing. If so, output
 *  timing says nothing about it, even once a report is no longer believed. */
export function reportsStatus(paneId: string): boolean {
  const r = runtime.get(paneId);
  return !!(r?.reports || r?.externalState);
}

/** The agent that ended when the pane exited, if it ran one. */
export function exitedAgent(paneId: string): Finish | undefined {
  return runtime.get(paneId)?.exitedAgent;
}

/** Whether the state shown is what the agent, or Herdr for it, says now. */
export function stateIsReported(paneId: string, now: number): boolean {
  const r = runtime.get(paneId);
  return !!(r?.externalState || (r?.reported && !reportIsStale(r, now)));
}

/** What the agent running in the pane is doing now, or null if none is known to run
 *  there or the connection is lost. Herdr only gives a state to agents, so a pane
 *  with one has an agent even if nobody saw it start. */
export function runningAgentState(paneId: string, now: number): AgentState | null {
  const r = runtime.get(paneId);
  if (!r || r.exited || r.externalState === "disconnected") return null;
  const known = r.agent || (r.externalState !== undefined && r.externalState !== "unknown");
  return known ? detectAgentState(r, now) : null;
}

/** When Enter was last pressed or a question was last dealt with in the pane. */
export function sentAt(paneId: string): number | undefined {
  return runtime.get(paneId)?.sentAt;
}

/** What the pane's latest output merely reacts to, if anything: a key or a
 *  change of focus. What follows an Enter or an answer is the agent's own work. */
export function echoOf(paneId: string): "typing" | "focus" | undefined {
  const r = runtime.get(paneId);
  if (!r) return undefined;
  const follows = (at?: number) => at !== undefined && r.lastOutputAt >= at && r.lastOutputAt - at < ECHO_MS;
  if (r.inputAt !== r.sentAt && follows(r.inputAt)) return "typing";
  return follows(r.focusAt) ? "focus" : undefined;
}

/** Say which panes the user can see from now on. Call it as soon as that changes,
 *  so that a finish is known to be seen by whoever leaves right after it. */
export function setPanesInView(paneIds: ReadonlySet<string>): void {
  inView = paneIds;
  for (const paneId of paneIds) {
    const r = runtime.get(paneId);
    if (!r) continue;
    r.outputSeen = true;
    if (r.reportedDone) r.reportedDone.seen = true;
    if (r.exitedAgent) r.exitedAgent.seen = true;
  }
}

/** Whether the user has seen the latest output of the pane's agent. */
export function outputSeen(paneId: string): boolean {
  return runtime.get(paneId)?.outputSeen ?? false;
}

/** When a prompt, or an answer after the first prompt, was last sent to the pane's
 *  agent. */
export function submittedAt(paneId: string): number | undefined {
  return runtime.get(paneId)?.submittedAt;
}

const FOCUS_REPORT = /\x1b\[[IO]/;
// What xterm sends that is no key: focus, the mouse, cursor position, device
// attributes and status, window size, modes, keyboard flags, colours and version.
const NOT_KEYS =
  /\x1b\[(?:[IO]|M[\s\S]{3}|<[\d;]*[Mm]|[?>]?[\d;]*[Rcnt]|\?[\d;]*u|\??[\d;]*\$y)|\x1b[\]P][\s\S]*?(?:\x07|\x1b\\)/g;
const PASTE = /\x1b\[200~([\s\S]*?)\x1b\[201~/g;

// Everything else xterm sends that starts with Escape: mouse reports in the old
// format, then CSI (arrow keys, focus, mouse and device replies), OSC and DCS
// (colour and version replies), SS3 (arrow keys again), and Alt with a key.
const ESCAPES =
  /\x1b\[M[\s\S]{3}|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[\]P][\s\S]*?(?:\x07|\x1b\\)|\x1bO[\s\S]|\x1b[\s\S]?/g;

// The program, which can be quoted (after "&" in PowerShell), and what follows it.
const COMMAND = /^\s*(?:&\s*)?(?:"([^"]*)"|'([^']*)'|(\S*))(.*)/;

/** The program a command line starts, without its folder or Windows ending. */
export function programName(line: string): string {
  const [, double, single, bare] = COMMAND.exec(line) ?? [];
  const path = double ?? single ?? bare ?? "";
  return path.split(/[\\/]/).pop()!.replace(/\.(exe|cmd|ps1)$/i, "");
}

const programArgs = (line: string) => COMMAND.exec(line)?.[4].match(/\S+/g) ?? [];

/**
 * The command to start an agent again that was started by typing `line`, or
 * undefined if that starts none. Prefers the configured command that was typed, then
 * the one with the fewest arguments. Never adds an argument that wasn't typed: if
 * every configured command has one, it is just the program's name.
 */
function commandToRemember(line: string, agentCommands: string[]): string | undefined {
  const name = programName(line);
  const sameProgram = agentCommands.filter((c) => name && programName(c) === name);
  if (sameProgram.length === 0) return undefined;
  const typed = programArgs(line);
  const [plainest] = sameProgram
    .filter((c) => programArgs(c).every((arg, i) => arg === typed[i]))
    .sort((a, b) => programArgs(a).length - programArgs(b).length);
  return sameProgram.find((c) => c.trim() === line.trim()) ?? plainest ?? name;
}

// All that is typed to answer a question: a number or a word. After a digit that
// answered at once, more text is a prompt.
const ANSWER = /^\s*(\d*|[^\s\d]\S*)\s*$/;

/**
 * Follow what is typed into a pane, to notice an agent being started by name and
 * to record when something is sent to a running one. `data` is what xterm sends,
 * which includes its own replies to the program; those are ignored.
 *
 * Any key at a question deals with it, and drops the output so far, so that the
 * question is not found again; if it is still open, the program draws it again. For
 * an agent, except for Escape and Ctrl+C that is an answer, which counts as sending
 * something, but not before the first prompt: what follows a question at startup is
 * no work.
 *
 * Known limits: only typed and pasted text is seen. A command recalled from
 * history with the arrow keys, completed with Tab, or run through an alias does
 * not mark the pane, unless the agent reports its status. Moving the cursor is
 * not followed either: text typed or deleted after that is taken to be at the end
 * of the line. Nor can this tell a shell from another program that reads a line
 * starting with an agent's name.
 *
 * Returns whether the user typed or pasted something.
 */
export function noteInput(paneId: string, data: string, agentCommands: string[], now: number): boolean {
  const r = entry(paneId);
  if (r.exited) return false;
  if (FOCUS_REPORT.test(data)) r.focusAt = now;
  const byUser = data.replace(NOT_KEYS, "") !== "";
  if (byUser) {
    r.inputAt = now;
    r.used = true;
    r.startup = undefined;
  }
  // A line break inside a bracketed paste is text; it doesn't submit the line.
  // Alt+Backspace deletes a word, as Ctrl+W does.
  const typed = data
    .replace(PASTE, (_, text: string) => text.replace(/[\x00-\x1f\x7f]+/g, " "))
    .replace(/\x1b[\x7f\b]/g, "\x17")
    .replace(ESCAPES, "");
  let line = r.line ?? "";
  const cancel = data === "\x1b" || typed.includes("\x03");
  if ((cancel || /[^\x00-\x0c\x0e-\x1f\x7f]/.test(typed)) && questionOnScreen(r.tail)) {
    r.tail = "";
    if (r.agent) {
      r.sentAt = now;
      r.answering = !cancel;
      if (r.answering && r.submittedAt !== undefined) r.submittedAt = now;
      line = "";
    }
  }
  for (const ch of typed) {
    if (ch === "\r") {
      if (r.agent) {
        const answer = r.answering && ANSWER.test(line);
        if (!answer || r.submittedAt !== undefined) r.submittedAt = now;
        r.sentAt = now;
        r.answering = false;
        r.doneCounted = false;
      } else {
        const command = commandToRemember(line, agentCommands);
        if (command) markAgentPane(paneId, command);
      }
      line = "";
    } else if (ch === "\x03" || ch === "\x15") line = ""; // Ctrl+C, Ctrl+U
    else if (ch === "\x17") line = line.replace(/\S+\s*$/, ""); // Ctrl+W
    else if (ch === "\x7f" || ch === "\b") line = line.slice(0, -1);
    else if (ch >= " " && line.length < LINE_MAX) line += ch;
  }
  r.line = line;
  return byUser;
}

/** Explicit runtime status takes precedence over PTY silence heuristics. */
export function noteRuntimeState(paneId: string, state: AgentState): void {
  const r = entry(paneId);
  r.externalState = state;
  if (state === "disconnected") r.shellConnected = false;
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

const finishNow = (paneId: string): Finish => ({ name: agentName(paneId), seen: inView.has(paneId) });

/** Follow what Herdr says about a pane's agent. Each change to "done" is a finish;
 *  the state at the first attachment is not a change. */
export function noteHerdrState(paneId: string, state: string | null): void {
  const r = entry(paneId);
  if (r.startup) {
    r.externalState = "unknown";
    return;
  }
  if (state === "done") {
    if (r.herdrState !== undefined && r.herdrState !== "done") r.reportedDone = finishNow(paneId);
  } else if (state !== "idle") r.reportedDone = undefined;
  r.herdrState = state;
  r.externalState = reportedState(state);
}

/** Whatever agent the pane had is gone, but not a finish it just reported. */
function forgetAgent(r: PaneRuntime): void {
  r.agent = false;
  r.command = undefined;
  r.startedAt = undefined;
  r.reportedName = undefined;
  r.submittedAt = undefined;
  r.answering = undefined;
  r.line = undefined;
  r.reports = undefined;
  r.reported = undefined;
  r.doneCounted = undefined;
}

/**
 * Follow what the program in a local pane says about itself. That takes
 * precedence over the text and timing rules, and only agents do it, so it marks
 * the pane too. "clear" means the program is quitting. Known limit: one killed
 * while it waits for an answer keeps showing that until another report or exit.
 */
export function noteProgramReport(paneId: string, { state, app }: ProgramReport): void {
  const r = entry(paneId);
  if (r.exited || r.startup) return;
  r.used = true;
  if (state === "clear") {
    forgetAgent(r);
    return;
  }
  r.reported = reportedState(state);
  r.reports = true;
  r.agent = true;
  if (app) r.reportedName = app;
  if (state === "working" || state === "blocked") r.doneCounted = false;
  if (state === "done") {
    // Sending "done" again is not another finish, and going idle does not undo one.
    if (!r.doneCounted) r.reportedDone = finishNow(paneId);
    r.doneCounted = true;
  } else if (state !== "idle") r.reportedDone = undefined;
}

/** The finish that the pane's agent has reported since this was last asked. */
export function takeReportedDone(paneId: string): Finish | undefined {
  const r = runtime.get(paneId);
  const finish = r?.reportedDone;
  if (r) r.reportedDone = undefined;
  return finish;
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
  if (!echoOf(paneId)) r.outputSeen = inView.has(paneId);
}

/** Mark a pane's child as exited (from the Rust `pty-exit` event). Whatever agent
 *  it ran is gone with it, apart from what `exitedAgent` tells. */
export function noteExit(paneId: string, code?: number): void {
  const r = entry(paneId);
  if (!r.exited) {
    const ranAgent = r.agent || reportedState(r.herdrState ?? null) !== "unknown";
    r.exitedAgent = ranAgent ? finishNow(paneId) : undefined;
    // The exit says it all.
    if (ranAgent) r.reportedDone = undefined;
  }
  r.exited = true;
  r.shellConnected = false;
  r.code = code;
  r.herdrState = undefined;
  forgetAgent(r);
}

/** Record that the pane's own shell is in front, so its agent is gone. Returns false,
 *  and keeps the agent, if it was started so recently that the shell may still be
 *  loading. */
export function noteShellInFront(paneId: string, now: number): boolean {
  const r = entry(paneId);
  if (r.startedAt !== undefined && now - r.startedAt < START_MS) return false;
  forgetAgent(r);
  return true;
}

/** Whether the pane's agent was started so recently that the shell may still be
 *  loading, or the agent not be ready, and nothing shows yet that it is. */
export function isStarting(paneId: string, now: number): boolean {
  const r = runtime.get(paneId);
  if (r?.startedAt === undefined || r.reports) return false;
  if (r.externalState !== undefined && r.externalState !== "unknown") return false;
  return now - r.startedAt < START_MS;
}

/** Record that the pane's agent is ready for input. */
export function noteStarted(paneId: string): void {
  entry(paneId).startedAt = undefined;
}

/** Start over for a new connection to the same program, keeping what is known
 *  about the agent in it. */
export function noteReconnect(paneId: string): void {
  const old = runtime.get(paneId);
  forgetPane(paneId);
  if (!old) return;
  const r = entry(paneId);
  r.herdrState = old.herdrState;
  r.agent = old.agent;
  r.command = old.command;
  r.submittedAt = old.submittedAt;
  r.startup = old.startup;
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
 * such a pane has an agent even if nobody saw it start. A startup command by itself
 * is nothing to interrupt.
 */
export function paneBusy(paneId: string, now: number): { state: BusyState; agent: boolean } | null {
  const r = runtime.get(paneId);
  if (!r || r.exited || r.startup) return null;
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
