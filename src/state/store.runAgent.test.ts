// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerPaneShell, unregisterPaneShell } from "../lib/paneWriters";
import type { TerminalTab } from "../types";
import { agentCommand, forgetPane, isAgentPane, noteInput, noteOutput, noteShellConnected } from "./agentRuntime";
import { useStore } from "./store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

const s = () => useStore.getState();
let ran: string[];
const tab = (over: Partial<TerminalTab> = {}): TerminalTab =>
  ({ id: "t1", worktreeId: "/wt1", cwd: "/wt1", title: "main", panes: [{ id: "p1" }], ...over });
/** One open tab whose first pane has a new, connected shell. */
const open = (over?: Partial<TerminalTab>) => useStore.setState({ terminals: [tab(over)], activeTabId: "t1" });

beforeEach(() => {
  ran = [];
  open();
  registerPaneShell("p1", (command) => ran.push(command));
  noteShellConnected("p1", false);
});
afterEach(() => {
  unregisterPaneShell("p1");
  forgetPane("p1");
  localStorage.clear();
});

describe("runAgentInActive", () => {
  it("uses an untouched terminal instead of adding a tab", () => {
    s().runAgentInActive("claude");
    expect(s().terminals).toHaveLength(1);
    expect(ran).toEqual(["claude"]);
    expect(isAgentPane("p1")).toBe(true);
    expect(agentCommand("p1")).toBe("claude");
  });

  it("adds a tab once the terminal has been used", () => {
    noteInput("p1", "ls\r", [], 1);
    s().runAgentInActive("claude");
    expect(s().terminals).toHaveLength(2);
    expect(s().terminals[1]).toMatchObject({ title: "main · claude", agent: true, panes: [{ initialCommand: "claude" }] });
    expect(s().activeTabId).toBe(s().terminals[1].id);
    expect(ran).toEqual([]);
  });

  it("opens a new tab for the second of two quick clicks", () => {
    s().runAgentInActive("claude");
    s().runAgentInActive("claude");
    expect(ran).toEqual(["claude"]);
    expect(s().terminals).toHaveLength(2);
  });

  it("names the tab as a new agent tab until the agent sends its own title", () => {
    s().runAgentInActive("claude");
    expect(s().terminals[0].title).toBe("main · claude");
    s().inheritTabTitle("p1", "fix login");
    expect(s().terminals[0].title).toBe("fix login");
  });

  it("keeps a name the user gave the tab", () => {
    s().renameTab("t1", "my session");
    s().runAgentInActive("claude");
    s().inheritTabTitle("p1", "fix login");
    expect(ran).toEqual(["claude"]);
    expect(s().terminals[0].title).toBe("my session");
  });

  it("ends the offer to restart an agent that stopped there", () => {
    open({ panes: [{ id: "p1", stopped: true, lastAgentCommand: "codex" }] });
    s().runAgentInActive("claude");
    expect(s().terminals[0].panes[0].stopped).toBeUndefined();
    expect(s().terminals[0].panes[0].lastAgentCommand).toBe("claude");
  });

  it("adds a tab when new terminals open in Herdr, so the agent outlives the app", () => {
    const { settings } = s();
    useStore.setState({ settings: { ...settings, terminalRuntime: "herdr" } });
    try {
      s().runAgentInActive("claude");
      expect(ran).toEqual([]);
      expect(s().terminals).toHaveLength(2);
      expect(s().terminals[1].panes[0]).toMatchObject({ initialCommand: "claude", runtime: { kind: "herdr" } });
    } finally { useStore.setState({ settings }); }
  });

  it("adds a tab when the shell asks something as it starts", () => {
    noteOutput("p1", "[oh-my-zsh] Would you like to update? [Y/n] ");
    s().runAgentInActive("claude");
    expect(ran).toEqual([]);
    expect(s().terminals).toHaveLength(2);
  });

  it("adds a tab when the tab is split", () => {
    open({ panes: [{ id: "p1" }, { id: "p2" }] });
    s().runAgentInActive("claude");
    expect(s().terminals).toHaveLength(2);
    expect(ran).toEqual([]);
  });

  it("adds a tab when the shell went away, and leaves the old one as it was", () => {
    unregisterPaneShell("p1");
    const [before] = s().terminals;
    s().runAgentInActive("claude");
    expect(s().terminals).toHaveLength(2);
    expect(s().terminals[0]).toBe(before);
    expect(isAgentPane("p1")).toBe(false);
  });

  it("starts in the given worktree even when another one is active", () => {
    useStore.setState({ terminals: [tab(), tab({ id: "t2", worktreeId: "/wt2", cwd: "/wt2", title: "other", panes: [{ id: "p2" }] })] });
    s().runAgentInActive("claude", "/wt2");
    expect(ran).toEqual([]);
    expect(s().terminals[2]).toMatchObject({ worktreeId: "/wt2", cwd: "/wt2", title: "other · claude" });
    expect(s().activeTabId).toBe(s().terminals[2].id);
  });

  it("adds a tab next to a remote terminal", () => {
    const remote = { endpoint: { executable: "/hc", session: "work" }, coreId: "a", machine: "box", machineId: "m", session: null };
    open({ remote });
    s().runAgentInActive("claude");
    expect(s().terminals).toHaveLength(2);
    expect(s().terminals[1].remote).toEqual(remote);
    expect(ran).toEqual([]);
  });
});
