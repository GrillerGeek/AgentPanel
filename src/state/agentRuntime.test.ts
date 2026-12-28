import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentCommand, forgetPane, isAgentPane, isPaneBusy, markAgentPane, noteExit, noteInput, noteOutput,
  noteRuntimeState, snapshotStates, submittedAt,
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
    noteInput("p1", "claude\r", ["", "/opt/bin/claude --verbose"], NOW);
    expect(agentCommand("p1")).toBe("/opt/bin/claude --verbose");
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
});
