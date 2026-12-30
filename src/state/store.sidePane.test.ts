// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { registerPaneShell, unregisterPaneShell } from "../lib/paneWriters";
import type { HerdrRuntime, RemoteTarget, TerminalTab, Worktree } from "../types";
import { forgetPane, noteInput, noteOutput, noteShellConnected, noteStartupCommand } from "./agentRuntime";
import { useStore } from "./store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

const SESSION = "agentpanel.session";
const wt: Worktree = { id: "/wt1", repoId: "r", path: "/wt1", name: "feature", branch: "feature", isPrimary: false };
const remote: RemoteTarget = {
  endpoint: { executable: "herdr-core", session: "agentpanel" }, coreId: "c", machine: "devbox", machineId: "m", session: null,
};
const herdr: HerdrRuntime = { kind: "herdr", executable: "herdr-core", session: "agentpanel", key: "k" };
const split: TerminalTab = {
  id: "t1", worktreeId: "/wt1", cwd: "/wt1", title: "feature", panes: [{ id: "p1" }, { id: "p2", startupCommand: "quest-watch" }],
};
const s = () => useStore.getState();
const commands = () => s().terminals.map((t) => t.panes.map((p) => p.startupCommand));
/** Save the open tabs, change what was saved, and start again with that. */
function restart(change: (tab: Record<string, unknown>) => void = () => {}) {
  window.dispatchEvent(new Event("beforeunload"));
  const saved = JSON.parse(localStorage.getItem(SESSION)!);
  saved.tabs.forEach(change);
  localStorage.setItem(SESSION, JSON.stringify(saved));
  useStore.setState({ terminals: [], activeTabId: null });
  s().restoreSession();
}

beforeEach(() => {
  localStorage.clear();
  useStore.setState({ terminals: [], activeTabId: null, closedTabs: [], paneSessions: {}, worktrees: { r: [wt] } });
  s().restoreSession(); // from here on the session is saved
  s().updateSettings({ sidePaneCommand: "quest-watch", terminalRuntime: "local" });
  vi.mocked(invoke).mockClear();
});
afterEach(() => {
  if (s().confirmState) s().resolveConfirm(false);
  for (const id of ["p1", "p2"]) { forgetPane(id); unregisterPaneShell(id); }
});

describe("opening a worktree", () => {
  it("adds a pane on the right that runs the command, in the worktree's folder", () => {
    s().openWorktreeTerminal(wt);
    expect(commands()).toEqual([[undefined, "quest-watch"]]);
    expect(s().terminals[0]).toMatchObject({ cwd: "/wt1", title: "feature" });
    expect(s().terminals[0].agent).toBeFalsy();
    expect(s().terminals[0].panes.map((p) => p.initialCommand)).toEqual([undefined, undefined]);
  });

  it("does the same for a new worktree", async () => {
    const list = [wt, { ...wt, id: "/wt2", path: "/wt2", name: "new", branch: "new" }];
    vi.mocked(invoke).mockResolvedValueOnce(list);
    await s().createWorktree("r", "new");
    expect(s().terminals[0].worktreeId).toBe("/wt2");
    expect(commands()).toEqual([[undefined, "quest-watch"]]);
  });

  it("uses Herdr for both panes if new terminals open there", () => {
    s().updateSettings({ terminalRuntime: "herdr" });
    s().openWorktreeTerminal(wt);
    const [left, right] = s().terminals[0].panes;
    expect(right).toMatchObject({ startupCommand: "quest-watch", runtime: { kind: "herdr" } });
    expect(right.runtime!.key).not.toBe(left.runtime!.key);
  });

  it("adds none without a command, or in a remote worktree", () => {
    s().openWorktreeTerminal({ ...wt, remote });
    s().updateSettings({ sidePaneCommand: "" });
    s().openWorktreeTerminal({ ...wt, id: "/wt2" });
    expect(commands()).toEqual([[undefined], [undefined]]);
  });

  it("adds none to further tabs, nor again when the worktree is selected again", () => {
    s().openWorktreeTerminal(wt);
    s().duplicateActiveTerminal();
    s().runAgentInActive("claude");
    s().openWorktreeTerminal(wt);
    expect(commands()).toEqual([[undefined, "quest-watch"], [undefined], [undefined]]);
  });

  it("leaves open terminals as they are when the setting changes", () => {
    s().openWorktreeTerminal(wt);
    const before = s().terminals;
    s().updateSettings({ sidePaneCommand: "htop" });
    s().updateSettings({ sidePaneCommand: "" });
    expect(s().terminals).toBe(before);
  });
});

it.each([["missing", {}], ["no text", { sidePaneCommand: 5 }]])("is off when the saved setting is %s", async (_, saved) => {
  localStorage.setItem("agentpanel.settings", JSON.stringify(saved));
  vi.resetModules();
  const { useStore: fresh } = await import("./store");
  expect(fresh.getState().settings.sidePaneCommand).toBe("");
});

describe("after a restart", () => {
  beforeEach(() => {
    useStore.setState({ terminals: [{ ...split, splitRatio: 0.7 }], activeTabId: "t1" });
  });

  it("brings back the command in its pane and the split's ratio, whatever the setting is now", () => {
    s().updateSettings({ sidePaneCommand: "" });
    restart();
    expect(s().terminals[0].panes).toMatchObject([{ id: "p1" }, { id: "p2", startupCommand: "quest-watch" }]);
    expect(commands()).toEqual([[undefined, "quest-watch"]]);
    expect(s().terminals[0].splitRatio).toBe(0.7);
  });

  it("loads a tab saved by an older version", () => {
    restart((tab) => { delete tab.startupCommands; delete tab.splitRatio; });
    expect(commands()).toEqual([[undefined, undefined]]);
    expect(s().terminals[0].splitRatio).toBeUndefined();
  });

  it.each([0.1, 0.9, "0.5", null])("ignores the ratio %j", (ratio) => {
    restart((tab) => { tab.splitRatio = ratio; });
    expect(s().terminals[0].splitRatio).toBeUndefined();
  });

  it.each([5, "", null])("ignores the command %j", (command) => {
    restart((tab) => { tab.startupCommands = { p2: command }; });
    expect(commands()).toEqual([[undefined, undefined]]);
  });

  it("does not offer to start an agent again where the command runs", () => {
    useStore.setState({ terminals: [{ ...split, panes: [
      { id: "p1", lastAgentCommand: "claude" }, { id: "p2", startupCommand: "quest-watch", lastAgentCommand: "codex" },
    ] }] });
    restart();
    expect(s().terminals[0].panes.map((p) => p.stopped)).toEqual([true, undefined]);
  });
});

describe("an agent button", () => {
  let ran: string[];
  beforeEach(() => {
    ran = [];
    useStore.setState({ terminals: [split], activeTabId: "t1" });
    for (const id of ["p1", "p2"]) registerPaneShell(id, (command) => ran.push(`${id} ${command}`));
    noteShellConnected("p1", false);
    noteShellConnected("p2", true);
    noteStartupCommand("p2");
  });

  it("starts the agent on the left if that shell is untouched", () => {
    s().runAgentInActive("claude");
    expect(ran).toEqual(["p1 claude"]);
    expect(s().terminals).toHaveLength(1);
    expect(s().terminals[0]).toMatchObject({ title: "feature · claude", agent: true });
  });

  it("opens a new tab once the left shell was used, or is closed", () => {
    noteInput("p1", "ls\r", [], 1);
    s().runAgentInActive("claude");
    useStore.setState({ terminals: [{ ...split, panes: [split.panes[1]] }], activeTabId: "t1" });
    s().runAgentInActive("claude");
    expect(ran).toEqual([]);
    expect(s().terminals).toHaveLength(2);
  });
});

it("never names the tab after the command, also when only its pane is left", () => {
  useStore.setState({ terminals: [{ ...split, agent: true }] });
  s().inheritTabTitle("p2", "quest 3/7");
  s().closePane("t1", "p1");
  s().inheritTabTitle("p2", "quest 3/7");
  expect(s().terminals[0].title).toBe("feature");
});

describe("closing", () => {
  beforeEach(() => {
    useStore.setState({ terminals: [split], activeTabId: "t1" });
    noteStartupCommand("p2");
    noteOutput("p2", "quest 3/7. Continue? (y/n)");
  });

  it("asks nothing about the command by itself, in a pane or tab", async () => {
    await s().requestClosePane("t1", "p2");
    expect(s().confirmState).toBeNull();
    useStore.setState({ terminals: [split] });
    await s().requestCloseTab("t1");
    expect(s().confirmState).toBeNull();
    expect(s().terminals).toHaveLength(0);
  });

  it("asks about the worktree's terminals as for idle shells", () => {
    void s().requestCloseSession("/wt1");
    expect(s().confirmState).toMatchObject({ detail: expect.stringContaining("Ends the shell sessions"), dontAskKey: "close-session" });
  });

  it("asks as usual once the user typed there", () => {
    noteInput("p2", "\x03npm run build\r", [], Date.now());
    noteOutput("p2", "building");
    void s().requestCloseTab("t1");
    expect(s().confirmState?.detail).toBe("Something here is still running — closing ends it.");
  });
});

describe("splitting with a command", () => {
  it("runs it in the new pane", () => {
    useStore.setState({ terminals: [{ ...split, panes: [{ id: "p1" }] }], activeTabId: "t1" });
    s().splitActiveTab("htop");
    s().splitActiveTab("htop"); // split already
    expect(commands()).toEqual([[undefined, "htop"]]);
  });

  it("never does in a remote tab", () => {
    useStore.setState({ terminals: [{ ...split, remote, panes: [{ id: "p1", runtime: { ...herdr, target: remote } }] }], activeTabId: "t1" });
    s().splitActiveTab("htop");
    expect(commands()).toEqual([[undefined, undefined]]);
  });
});
