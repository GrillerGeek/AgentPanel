import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentCommand, agentName, echoOf, exitedAgent, forgetPane, isAgentPane, isPaneBusy, isUntouched, markAgentPane, noteCommandRun, noteExit,
  noteHerdrState, noteInput, noteOutput, noteProgramReport, noteReconnect, noteRuntimeState, noteShellConnected, noteStartupCommand, snapshotStates, submittedAt,
  programName, takeReportedDone,
} from "./agentRuntime";

const NOW = 100_000;
const AGENTS = ["claude", "codex"];
const type = (paneId: string, ...chunks: string[]) => {
  for (const chunk of chunks) noteInput(paneId, chunk, AGENTS, NOW);
};
const stateOf = (paneId: string, now = NOW) => snapshotStates(now)[paneId];

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); });
afterEach(() => {
  vi.useRealTimers();
  for (const id of ["p1", "p2"]) forgetPane(id);
});

describe("snapshotStates", () => {
  it("shows a plain shell as idle while it prints", () => {
    noteOutput("p1", "hello");
    expect(stateOf("p1")).toBe("idle");
    expect(isPaneBusy("p1", Date.now())).toBe(true);
  });

  it("shows a plain shell as idle at a question, and exited once it ends", () => {
    noteOutput("p1", "Overwrite file? (y/n)");
    expect(stateOf("p1", NOW + 5000)).toBe("idle");
    noteExit("p1", 0);
    expect(stateOf("p1")).toBe("exited");
  });

  it("shows what a marked agent is doing", () => {
    markAgentPane("p1", "claude");
    expect(stateOf("p1")).toBe("idle");
    noteOutput("p1", "Do you want to proceed?");
    expect(stateOf("p1")).toBe("running");
    expect(stateOf("p1", NOW + 1000)).toBe("awaiting");
  });

  it("keeps what Herdr reports, marked or not", () => {
    for (const state of ["running", "awaiting", "unknown", "disconnected"] as const) {
      noteRuntimeState("p1", state);
      expect(stateOf("p1")).toBe(state);
    }
  });
});

describe("isPaneBusy", () => {
  it("is true for recent output or a waiting question, and false once quiet or exited", () => {
    expect(isPaneBusy("p1", NOW)).toBe(false);
    noteOutput("p1", "building");
    expect(isPaneBusy("p1", NOW + 1000)).toBe(true);
    expect(isPaneBusy("p1", NOW + 5000)).toBe(false);
    noteOutput("p1", "\r\nContinue?");
    expect(isPaneBusy("p1", NOW + 5000)).toBe(true);
    noteExit("p1", 0);
    expect(isPaneBusy("p1", NOW)).toBe(false);
  });

  it("follows what Herdr reports, and still sees output it says nothing about", () => {
    noteRuntimeState("p1", "unknown");
    expect(isPaneBusy("p1", NOW)).toBe(false);
    for (const state of ["running", "awaiting"] as const) {
      noteRuntimeState("p1", state);
      expect(isPaneBusy("p1", NOW + 60_000)).toBe(true);
    }
    noteRuntimeState("p1", "unknown");
    noteOutput("p1", "building");
    expect(isPaneBusy("p1", NOW)).toBe(true);
  });

  it("is false for a pane that has only been typed in or marked", () => {
    type("p1", "l");
    markAgentPane("p2", "claude");
    expect(isPaneBusy("p1", NOW)).toBe(false);
    expect(isPaneBusy("p2", NOW)).toBe(false);
  });
});

describe("noteInput", () => {
  it("recognises an agent started by typing its name", () => {
    type("p1", "cl", "aude --resume");
    expect(isAgentPane("p1")).toBe(false);
    type("p1", "\r");
    expect(isAgentPane("p1")).toBe(true);
    expect(agentCommand("p1")).toBe("claude");
  });

  it("does not match part of another word", () => {
    noteInput("p2", "claudette\r", ["claude"], 1000);
    expect(isAgentPane("p2")).toBe(false);
  });

  it.each([
    ["a path", "/opt/bin/claude\r"],
    ["a Windows path", ".\\claude -c\r"],
    ["leading spaces", "  claude\r"],
    ["a corrected typo", "clad\x7fude\r"],
    ["a line cleared with Ctrl+U", "git status\x15claude\r"],
    ["a word deleted with Ctrl+W", "vim \x17claude\r"],
    ["a word deleted with Alt+Backspace", "vim \x1b\x7fclaude\r"],
    ["a line abandoned with Ctrl+C", "git status\x03claude\r"],
    ["an earlier command", "ls\rclaude\r"],
    ["a bracketed paste", "\x1b[200~claude --resume\x1b[201~\r"],
    ["a bracketed paste with line breaks", "\x1b[200~claude\recho hi\x1b[201~\r"],
    ["a very long line", "claude " + "x".repeat(5000) + "\r"],
  ])("recognises an agent after %s", (_, data) => {
    type("p1", data);
    expect(isAgentPane("p1")).toBe(true);
  });

  it.each([
    ["the name is an argument", "man claude\r"],
    ["the name is a folder", "claude/run.sh\r"],
    ["the line is empty", "\r"],
    ["the name was deleted with Alt+Backspace", "claude\x1b\x7fls\r"],
    ["the name was deleted", "claude\x15ls\r"],
    ["a paste was not submitted", "\x1b[200~claude\r\x1b[201~"],
  ])("does not mark the pane when %s", (_, data) => {
    type("p1", data);
    expect(isAgentPane("p1")).toBe(false);
  });

  it("matches the first word of a configured command, or its file name", () => {
    noteInput("p1", "claude\r", ["", "/opt/bin/claude"], NOW);
    expect(agentCommand("p1")).toBe("/opt/bin/claude");
  });

  it.each([
    ["the one that was typed", "claude --yolo", ["claude", "claude --yolo"], "claude --yolo"],
    ["the plainest one", "claude", ["claude --yolo", "/opt/bin/claude"], "/opt/bin/claude"],
    ["the plainest one, whatever else was typed", "claude --resume", ["claude --yolo", "claude"], "claude"],
    ["one whose options were typed", "claude --yolo -c", ["claude --yolo"], "claude --yolo"],
    ["only the name when no option was typed", "claude", ["/opt/bin/claude --yolo"], "claude"],
    ["only the name when other options were typed", "claude --resume", ["claude --yolo"], "claude"],
    ["only the name when a prompt mentions the option", 'claude "is --yolo safe"', ["claude --yolo"], "claude"],
  ])("remembers %s", (_, line, configured, command) => {
    noteInput("p1", line + "\r", configured, NOW);
    expect(agentCommand("p1")).toBe(command);
  });

  it("clears an answered question in a plain shell, and still reads the line", () => {
    type("p1", "cla");
    noteOutput("p1", "Continue? (y/n)");
    expect(isPaneBusy("p1", NOW + 5000)).toBe(true);
    type("p1", "ude");
    noteOutput("p1", "ude");
    expect(isPaneBusy("p1", NOW + 5000)).toBe(false);
    type("p1", "\r");
    expect(isAgentPane("p1")).toBe(true);
  });

  it.each([
    ["device attributes", "\x1b[?1;2c\x1b[>0;276;0c"],
    ["a cursor position", "\x1b[12;40R"],
    ["a mode report", "\x1b[?2026;2$y"],
    ["a colour ended by BEL", "\x1b]11;rgb:1a1a/1b1b/2626\x07"],
    ["a colour ended by ST", "\x1b]10;rgb:c0c0/caca/f5f5\x1b\\"],
    ["a version string", "\x1bP>|xterm.js(6.0.0)\x1b\\"],
    ["focus", "\x1b[I\x1b[O"],
    ["the mouse", "\x1b[<0;12;7M\x1b[<0;12;7m"],
    ["the mouse in the old format", "\x1b[M ab"],
    ["arrow keys", "\x1b[A\x1bOB\x1b[1;5C"],
    ["Escape", "\x1b"],
  ])("ignores %s in the middle of typing", (_, report) => {
    type("p1", "cla", report, "ude", report, "\r");
    expect(isAgentPane("p1")).toBe(true);
    noteOutput("p1", "Do you want to proceed?");
    type("p1", report);
    expect(submittedAt("p1")).toBeUndefined();
  });

  it("notes when something is sent to an agent, but not when the agent starts", () => {
    noteInput("p1", "claude\r", AGENTS, 1000);
    expect(submittedAt("p1")).toBeUndefined();
    noteInput("p1", "fix the bug", AGENTS, 2000);
    expect(submittedAt("p1")).toBeUndefined();
    noteInput("p1", "\r", AGENTS, 3000);
    expect(submittedAt("p1")).toBe(3000);
    // Alt+Enter adds a line to the prompt without sending it.
    noteInput("p1", "\x1b\r", AGENTS, 4000);
    expect(submittedAt("p1")).toBe(3000);
  });

  it.each([
    ["focus", "\x1b[O"], ["the mouse", "\x1b[<35;12;7M"], ["the mouse in the old format", "\x1b[M 1!"],
    ["a cursor position", "\x1b[12;40R"], ["a colour", "\x1b]11;rgb:1a1a/1b1b/2626\x07"],
    ["device attributes", "\x1b[?1;2c"], ["arrow keys", "\x1b[A\x1bOB"],
  ])("leaves a question waiting after %s", (_, data) => {
    markAgentPane("p1", "claude");
    noteOutput("p1", "Continue? (y/n)");
    type("p1", data);
    expect(stateOf("p1", NOW + 5000)).toBe("awaiting");
  });

  it.each([
    ["y and Enter", "Continue? (y/n)", ["y", "\r"]], ["a word", "Continue? (y/n)", ["y", "e", "s", "\r"]],
    ["Enter on a menu", "❯ 1. Yes", ["\x1b[B", "\r"]], ["a digit", "❯ 1. Yes", ["2"]],
    ["a letter", "❯ 1. Yes (p)", ["p"]], ["Space", "Press any key", [" "]],
    ["Escape", "❯ 1. Yes", ["\x1b"]], ["Ctrl+C", "❯ 1. Yes", ["\x03"]],
  ])("takes %s as dealing with a question, until another is printed", (_, question, keys) => {
    markAgentPane("p1", "claude");
    type("p1", "unsent");
    noteOutput("p1", question);
    type("p1", ...keys);
    noteOutput("p1", "ok");
    expect(stateOf("p1", NOW + 5000)).toBe("idle");
    noteOutput("p1", question);
    expect(stateOf("p1", NOW + 5000)).toBe("awaiting");
  });

  it.each([
    ["\x1b[12;40R", false], ["\x1b]10;rgb:c0c0/caca/f5f5\x1b\\", false], ["\x1b[?1;2c\x1b[>0;276;0c", false],
    ["\x1b[?2026;2$y", false], ["\x1bP>|xterm.js(6.0.0)\x1b\\", false], ["\x1b[?1u", false],
    ["x", true], ["\x1b[A", true], ["\x1b[<35;12;7M", false], ["\x1b[M 1!", false], ["\x1b[97;5u", true],
  ])("output after %j is an echo: %s", (data, echo) => {
    markAgentPane("p1", "claude");
    type("p1", data);
    noteOutput("p1", "x");
    expect(echoOf("p1")).toBe(echo ? "typing" : undefined);
  });

  it("notes nothing for Enter in a plain shell", () => {
    type("p1", "ls\r");
    expect(submittedAt("p1")).toBeUndefined();
  });

  it("keeps the agent's name when a prompt starts with another agent's", () => {
    markAgentPane("p1", "claude");
    type("p1", "codex said this is wrong\r");
    expect(agentCommand("p1")).toBe("claude");
  });
});

it.each([
  ["claude --resume", "claude"], ["/opt/bin/claude", "claude"], ["C:\\bin\\claude.exe -c", "claude"],
  ['"C:\\Program Files\\Claude\\claude.EXE" -c', "claude"], ["'/opt/my tools/claude' -c", "claude"],
  ['& "C:\\Program Files\\Claude\\claude.ps1"', "claude"], ["claude.Cmd", "claude"],
  ["claude.exe.sh", "claude.exe.sh"], ["Claude", "Claude"], ['"unclosed path/claude', '"unclosed'], ["", ""],
])("programName of %j is %j", (line, name) => expect(programName(line)).toBe(name));

describe("isUntouched", () => {
  it("is false until the shell is connected, and for an unknown pane", () => {
    expect(isUntouched("p1")).toBe(false);
    noteOutput("p1", "$ ");
    expect(isUntouched("p1")).toBe(false);
    noteShellConnected("p1", false);
    expect(isUntouched("p1")).toBe(true);
  });

  it.each([
    "[oh-my-zsh] Would you like to update? [Y/n] ", "\x1b[1m[oh-my-zsh]\x1b[0m Would you like to update? \x1b[33m[Y/n]\x1b[0m ",
  ])("is false while the shell asks %j", (question) => {
    noteShellConnected("p1", false);
    noteOutput("p1", question);
    expect(isUntouched("p1")).toBe(false);
  });

  it("is false when the terminal was used before its shell connected", () => {
    noteShellConnected("p1", true);
    expect(isUntouched("p1")).toBe(false);
  });

  it.each([
    ["focus", "\x1b[I"], ["the mouse", "\x1b[<0;5;5M"], ["a device reply", "\x1b[?1;2c"], ["a colour reply", "\x1b]11;rgb:0/0/0\x07"],
  ])("ignores %s", (_, data) => {
    noteShellConnected("p1", false);
    type("p1", data);
    noteOutput("p1", "$ ");
    expect(isUntouched("p1")).toBe(true);
  });

  it.each<[string, () => void]>([
    ["a key", () => type("p1", "l")],
    ["an arrow key, which recalls a command", () => type("p1", "\x1b[A")],
    ["a paste", () => type("p1", "\x1b[200~ls\x1b[201~")],
    ["a command run by the app", () => noteCommandRun("p1")],
    ["an agent's start", () => markAgentPane("p1", "claude")],
    ["an agent that came and went", () => { noteProgramReport("p1", { state: "idle" }); noteProgramReport("p1", { state: "clear" }); }],
    ["the shell's exit, even if output follows", () => { noteExit("p1", 0); noteOutput("p1", "bye"); }],
    ["a lost connection", () => noteRuntimeState("p1", "disconnected")],
  ])("ends with %s", (_, use) => {
    noteShellConnected("p1", false);
    use();
    expect(isUntouched("p1")).toBe(false);
  });
});

describe("noteExit", () => {
  it("clears the mark, and typing in the ended terminal does not bring it back", () => {
    markAgentPane("p1", "claude");
    type("p1", "hi\r");
    noteExit("p1", 0);
    type("p1", "claude\r");
    expect(isAgentPane("p1")).toBe(false);
    expect(agentCommand("p1")).toBeUndefined();
    expect(submittedAt("p1")).toBeUndefined();
    expect(stateOf("p1")).toBe("exited");
  });

  it("keeps whether an agent ended with it, and its name", () => {
    markAgentPane("p1", "claude --resume");
    noteExit("p1", 0);
    noteExit("p1", 0);
    expect(exitedAgent("p1")).toEqual({ name: "claude", seen: false });
    noteOutput("p2", "$ ");
    noteExit("p2", 0);
    expect(exitedAgent("p2")).toBeUndefined();
  });

  it("counts a pane that Herdr reports on as an agent's", () => {
    noteHerdrState("p1", "idle");
    noteExit("p1", 0);
    expect(exitedAgent("p1")).toEqual({ name: undefined, seen: false });
    noteHerdrState("p2", null);
    noteExit("p2", 0);
    expect(exitedAgent("p2")).toBeUndefined();
  });
});

describe("noteHerdrState", () => {
  it("shows the state, and hands over each change to done once", () => {
    noteHerdrState("p1", "working");
    expect(stateOf("p1")).toBe("running");
    noteHerdrState("p1", "done");
    expect(stateOf("p1")).toBe("idle");
    noteHerdrState("p1", "idle");
    expect(takeReportedDone("p1")).toBeDefined();
    expect(takeReportedDone("p1")).toBeUndefined();
    noteHerdrState("p1", "working");
    noteHerdrState("p1", "idle");
    expect(takeReportedDone("p1")).toBeUndefined();
  });

  it("does not count an agent that was already done when the terminal was attached", () => {
    noteHerdrState("p1", "done");
    expect(takeReportedDone("p1")).toBeUndefined();
  });

  it("compares with the state from before a reconnect", () => {
    const reconnect = (state: string) => {
      noteRuntimeState("p1", "disconnected");
      noteReconnect("p1");
      noteRuntimeState("p1", "unknown");
      noteHerdrState("p1", state);
      return !!takeReportedDone("p1");
    };
    noteHerdrState("p1", "working");
    expect(reconnect("done")).toBe(true);
    expect(reconnect("done")).toBe(false);
  });
});

describe("noteProgramReport", () => {
  it.each([
    ["working", "running"], ["blocked", "awaiting"], ["idle", "idle"], ["done", "idle"], ["error", "failed"],
  ] as const)("shows %s as %s, in a pane nobody marked", (state, shown) => {
    noteOutput("p1", "x");
    noteProgramReport("p1", { state, app: "demo" });
    expect(stateOf("p1")).toBe(shown);
    expect(isAgentPane("p1")).toBe(true);
  });

  it("shows the newest name a program gives itself, but never as a command", () => {
    noteProgramReport("p1", { state: "working", app: "demo" });
    expect(agentName("p1")).toBe("demo");
    noteProgramReport("p1", { state: "idle", app: "other" });
    noteProgramReport("p1", { state: "working" });
    expect(agentName("p1")).toBe("other");
    expect(agentCommand("p1")).toBeUndefined();
    noteProgramReport("p1", { state: "clear" });
    expect(agentName("p1")).toBeUndefined();
  });

  it("names the agent after the command that started it, whatever it reports", () => {
    noteProgramReport("p1", { state: "idle", app: "demo" });
    markAgentPane("p1", "/opt/bin/claude --resume");
    noteProgramReport("p1", { state: "idle", app: "demo" });
    expect(agentCommand("p1")).toBe("/opt/bin/claude --resume");
    expect(agentName("p1")).toBe("claude");
  });

  it("takes precedence over what the text and timing suggest", () => {
    noteOutput("p1", "Do you want to proceed?");
    noteProgramReport("p1", { state: "idle" });
    expect(stateOf("p1")).toBe("idle");
    expect(stateOf("p1", NOW + 1000)).toBe("idle");
    noteProgramReport("p1", { state: "working" });
    expect(stateOf("p1", NOW + 5000)).toBe("running");
    expect(isPaneBusy("p1", NOW + 5000)).toBe(true);
  });

  it.each(["idle", "done", "error"] as const)("is busy after %s while something prints or asks", (state) => {
    noteProgramReport("p1", { state });
    expect(isPaneBusy("p1", NOW)).toBe(false);
    noteOutput("p1", "building"); // the agent was killed, and a build started
    expect(isPaneBusy("p1", NOW)).toBe(true);
    expect(stateOf("p1")).toBe(state === "error" ? "failed" : "idle");
    expect(isPaneBusy("p1", NOW + 5000)).toBe(false);
    noteOutput("p1", "\r\nContinue?");
    expect(isPaneBusy("p1", NOW + 5000)).toBe(true);
  });

  it("keeps a question waiting while a counter prints", () => {
    noteOutput("p1", "Which one?");
    noteProgramReport("p1", { state: "blocked" });
    for (let s = 1; s <= 90; s++) {
      vi.setSystemTime(NOW + s * 1000);
      noteOutput("p1", `\x1b[5;1H${s}s`);
      expect(stateOf("p1", NOW + s * 1000)).toBe("awaiting");
      expect(stateOf("p1", NOW + s * 1000 + 900)).toBe("awaiting");
    }
  });

  it("hands over each finish once", () => {
    expect(takeReportedDone("p1")).toBeUndefined();
    noteProgramReport("p1", { state: "working" });
    expect(takeReportedDone("p1")).toBeUndefined();
    noteProgramReport("p1", { state: "done" });
    noteProgramReport("p1", { state: "idle" });
    expect(takeReportedDone("p1")).toBeDefined();
    expect(takeReportedDone("p1")).toBeUndefined();
    noteProgramReport("p1", { state: "working" });
    noteProgramReport("p1", { state: "done" });
    expect(takeReportedDone("p1")).toBeDefined();
    noteProgramReport("p1", { state: "done" }); // the same finish, sent again
    expect(takeReportedDone("p1")).toBeUndefined();
  });

  it("does not count done after idle as another finish, unless something was sent or asked in between", () => {
    const reports = (...states: ("done" | "idle" | "blocked")[]) => {
      for (const state of states) noteProgramReport("p1", { state });
      return !!takeReportedDone("p1");
    };
    expect(reports("done")).toBe(true);
    expect(reports("idle", "done")).toBe(false);
    type("p1", "go\r");
    expect(reports("idle", "done")).toBe(true);
    expect(reports("blocked", "done")).toBe(true);
    noteProgramReport("p1", { state: "clear" });
    expect(reports("done")).toBe(true);
  });

  it("forgets on clear that a question was being answered", () => {
    markAgentPane("p1", "claude");
    noteOutput("p1", "❯ 1. Yes");
    type("p1", "1");
    noteProgramReport("p1", { state: "clear" });
    markAgentPane("p1", "claude");
    type("p1", "go\r");
    expect(submittedAt("p1")).toBe(NOW);
  });

  it.each(["working", "blocked", "error"] as const)("drops an unread finish on %s", (state) => {
    noteProgramReport("p1", { state: "done" });
    noteProgramReport("p1", { state });
    expect(takeReportedDone("p1")).toBeUndefined();
  });

  it("makes the pane a plain shell again on clear", () => {
    markAgentPane("p1", "claude");
    noteOutput("p1", "x");
    noteProgramReport("p1", { state: "working" });
    type("p1", "/exit\r");
    noteProgramReport("p1", { state: "clear" });
    expect(stateOf("p1")).toBe("idle");
    expect(isAgentPane("p1")).toBe(false);
    expect(agentCommand("p1")).toBeUndefined();
    expect(submittedAt("p1")).toBeUndefined();
    type("p1", "codex\r");
    expect(agentCommand("p1")).toBe("codex");
  });

  it("stops believing working after 60 s without output, and does not call it finished", () => {
    noteOutput("p1", "x");
    noteProgramReport("p1", { state: "working" });
    expect(stateOf("p1", NOW + 59_999)).toBe("running");
    expect(stateOf("p1", NOW + 60_000)).toBe("idle");
    expect(isPaneBusy("p1", NOW + 60_000)).toBe(false);
    // Printing again follows the timing rules; the old report does not return.
    vi.setSystemTime(NOW + 70_000);
    noteOutput("p1", "$ ");
    expect(stateOf("p1", NOW + 70_000)).toBe("running");
    expect(stateOf("p1", NOW + 72_000)).toBe("idle");
    expect(takeReportedDone("p1")).toBeUndefined();
    noteProgramReport("p1", { state: "working" });
    expect(stateOf("p1", NOW + 72_000)).toBe("running");
  });

  it("keeps the other states however long the pane is quiet", () => {
    noteOutput("p1", "x");
    for (const [state, shown] of [["blocked", "awaiting"], ["error", "failed"], ["idle", "idle"]] as const) {
      noteProgramReport("p1", { state });
      expect(stateOf("p1", NOW + 600_000)).toBe(shown);
    }
  });

  it("ends with the terminal", () => {
    noteProgramReport("p1", { state: "done" });
    noteExit("p1", 0);
    noteProgramReport("p1", { state: "working" });
    expect(stateOf("p1")).toBe("exited");
    expect(isAgentPane("p1")).toBe(false);
    expect(takeReportedDone("p1")).toBeUndefined();
  });

  it("leaves what Herdr reports alone, with no time limit and no finish", () => {
    noteOutput("p1", "x");
    noteRuntimeState("p1", "running");
    expect(stateOf("p1", NOW + 600_000)).toBe("running");
    noteRuntimeState("p1", "idle");
    expect(takeReportedDone("p1")).toBeUndefined();
  });
});

describe("a pane with a startup command", () => {
  const redraw = () => noteOutput("p1", "\x1b[H\x1b[2Jquest 3/7\r\nDo you want to continue? (y/n)");
  beforeEach(() => {
    noteShellConnected("p1", true);
    noteStartupCommand("p1");
    redraw();
  });

  it("is idle, no agent and not busy, whatever the command prints or reports", () => {
    for (const state of ["working", "blocked", "error", "done"] as const) {
      noteProgramReport("p1", { state, app: "quest-watch" });
      for (const later of [0, 1000, 5000]) {
        expect(stateOf("p1", NOW + later)).toBe("idle");
        expect(isPaneBusy("p1", NOW + later)).toBe(false);
      }
    }
    expect(isAgentPane("p1")).toBe(false);
    expect(takeReportedDone("p1")).toBeUndefined();
    expect(isUntouched("p1")).toBe(false);
  });

  it("has no agent for Herdr either, also after a reconnect", () => {
    noteHerdrState("p1", "working");
    noteStartupCommand("p1"); // the first state can come before the command is typed
    expect(stateOf("p1")).toBe("unknown");
    noteReconnect("p1");
    noteHerdrState("p1", "blocked");
    noteHerdrState("p1", "done");
    expect(stateOf("p1")).toBe("unknown");
    expect(isPaneBusy("p1", NOW)).toBe(false);
    expect(takeReportedDone("p1")).toBeUndefined();
    noteExit("p1", 0);
    expect(exitedAgent("p1")).toBeUndefined();
  });

  it("stays one when xterm replies or the pane gets the focus", () => {
    type("p1", "\x1b[I", "\x1b[?1;2c", "\x1b[<0;5;5M");
    expect(isPaneBusy("p1", NOW)).toBe(false);
  });

  it.each([
    ["the user types", () => type("p1", "q")],
    ["the app runs a command there", () => noteCommandRun("p1")],
  ])("follows the usual rules once %s", (_, act) => {
    act();
    redraw();
    expect(isPaneBusy("p1", NOW)).toBe(true);
    noteProgramReport("p1", { state: "working", app: "claude" });
    expect(stateOf("p1")).toBe("running");
  });

  it("knows an agent the user starts there", () => {
    type("p1", "\x03", "claude\r");
    expect(agentCommand("p1")).toBe("claude");
  });
});
