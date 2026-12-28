// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { registerPaneShell, unregisterPaneShell } from "../lib/paneWriters";
import { agentCommand, forgetPane, isAgentPane } from "../state/agentRuntime";
import { useStore } from "../state/store";
import { StoppedBar } from "./StoppedBar";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

const WT = { id: "/wt1", repoId: "r1", path: "/wt1", name: "main", branch: "main", isPrimary: true };
const PANES = ["p1", "p2"];
const s = () => useStore.getState();
let ran: string[] = [];

/** Reopen the app with one saved tab. */
const restoreWith = (tab: { paneIds: string[]; agentCommands?: Record<string, string>; titlePinned?: boolean }) => {
  localStorage.setItem("agentpanel.session", JSON.stringify({
    tabs: [{ worktreeId: "/wt1", cwd: "/wt1", title: "old session", ...tab }], activeIndex: 0,
  }));
  s().restoreSession();
};
const onDismiss = vi.fn();
const bar = (paneId = "p1", over: { connected?: boolean; historyRestored?: boolean } = {}) =>
  <StoppedBar paneId={paneId} connected historyRestored onDismiss={onDismiss} {...over} />;

beforeEach(() => {
  ran = [];
  onDismiss.mockClear();
  useStore.setState({ terminals: [], activeTabId: null, worktrees: { r1: [WT] } });
  registerPaneShell("p1", (command) => ran.push(command));
});
afterEach(() => {
  cleanup();
  PANES.forEach((id) => { unregisterPaneShell(id); forgetPane(id); });
  localStorage.clear();
});

describe("StoppedBar", () => {
  it("offers to restart an agent that was open when the app closed", async () => {
    restoreWith({ paneIds: ["p1"], agentCommands: { p1: "claude" } });
    render(bar());
    expect(screen.getByText("claude stopped when AgentPanel closed. The text above is history.")).toBeVisible();
    expect(isAgentPane("p1")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Start claude again" }));
    expect(ran).toEqual(["claude"]);
    expect(screen.queryByText(/stopped when/)).toBeNull();
    expect(isAgentPane("p1")).toBe(true);
    s().inheritTabTitle("p1", "fix login");
    expect(s().terminals[0].title).toBe("fix login");
  });

  it("shows the program's name but runs the whole configured command", async () => {
    restoreWith({ paneIds: ["p1"], agentCommands: { p1: "/opt/bin/claude --verbose" } });
    render(bar());
    expect(screen.getByRole("status")).toHaveTextContent(/^claude stopped/);
    expect(screen.getByRole("button", { name: "Start claude again" })).toHaveAttribute("title", "Runs /opt/bin/claude --verbose");
    await userEvent.click(screen.getByRole("button", { name: "Start claude again" }));
    expect(ran).toEqual(["/opt/bin/claude --verbose"]);
    expect(agentCommand("p1")).toBe("/opt/bin/claude --verbose");
  });

  it("does not speak of history when none was restored", () => {
    restoreWith({ paneIds: ["p1"], agentCommands: { p1: "claude" } });
    render(bar("p1", { historyRestored: false }));
    expect(screen.getByRole("status").textContent).toBe("claude stopped when AgentPanel closed.");
  });

  it("can't start the agent before the shell is connected", () => {
    restoreWith({ paneIds: ["p1"], agentCommands: { p1: "claude" } });
    unregisterPaneShell("p1");
    render(bar("p1", { connected: false }));
    expect(screen.getByRole("button", { name: "Start claude again" })).toBeDisabled();
    s().restartAgent("p1");
    expect(isAgentPane("p1")).toBe(false);
    expect(s().terminals[0].panes[0].stopped).toBe(true);
  });

  it("goes away with the close button, and starts nothing", async () => {
    restoreWith({ paneIds: ["p1"], agentCommands: { p1: "claude" } });
    render(bar());
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(ran).toEqual([]);
    expect(s().terminals[0].panes[0].lastAgentCommand).toBeUndefined();
  });

  it("takes no focus when it appears", () => {
    restoreWith({ paneIds: ["p1"], agentCommands: { p1: "claude" } });
    render(bar());
    expect(document.body).toHaveFocus();
  });

  it("belongs to one pane of a split tab, whose first pane names the tab", async () => {
    restoreWith({ paneIds: ["p1", "p2"], agentCommands: { p1: "claude", p2: "codex" } });
    registerPaneShell("p2", (command) => ran.push(command));
    render(<>{bar("p1")}{bar("p2")}</>);
    await userEvent.click(screen.getByRole("button", { name: "Start codex again" }));
    expect(ran).toEqual(["codex"]);
    expect(screen.getByRole("button", { name: "Start claude again" })).toBeVisible();
    expect(screen.queryByText(/codex stopped/)).toBeNull();
    // The first pane is still a plain shell, whose title is not the tab's.
    s().inheritTabTitle("p1", "zsh");
    expect(s().terminals[0].title).toBe("old session");
  });

  it("keeps the name of a tab the user renamed", async () => {
    restoreWith({ paneIds: ["p1"], agentCommands: { p1: "claude" }, titlePinned: true });
    render(bar());
    await userEvent.click(screen.getByRole("button", { name: "Start claude again" }));
    s().inheritTabTitle("p1", "fix login");
    expect(s().terminals[0].title).toBe("old session");
  });

  it("is not there for a pane that ran no agent, or a session saved by an older version", () => {
    restoreWith({ paneIds: ["p1"] });
    render(bar());
    expect(screen.queryByRole("status")).toBeNull();
  });
});
