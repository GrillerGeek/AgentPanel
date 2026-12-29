// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { useStore } from "./state/store";
import { forgetPane, noteProgramReport, noteRuntimeState } from "./state/agentRuntime";

// Pin the platform so the shortcuts are the same on every machine that runs this.
vi.mock("./lib/platform", () => ({ IS_MAC: false }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string) =>
    Promise.resolve(["list_repositories", "list_shells", "list_fonts"].includes(cmd) ? [] : undefined)),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("./lib/appInfo", () => ({ applyVersionWindowTitle: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./lib/telemetry", () => ({
  initTelemetry: vi.fn().mockResolvedValue(undefined),
  getTelemetryConsent: vi.fn().mockResolvedValue({ consent: "denied" }),
}));
vi.mock("./Terminal", () => ({ TerminalPane: () => null }));
vi.mock("./components/TelemetryBanner", () => ({ TelemetryBanner: () => null }));

const s = () => useStore.getState();
const forgetPanes = () => ["p1", "p2"].forEach(forgetPane);

beforeEach(async () => {
  Element.prototype.scrollIntoView = vi.fn(); // jsdom has none; the palette calls it
  render(<App />);
  // Let startup finish first: it restores the saved session over the tabs.
  await waitFor(() => expect(screen.getByText("Select a worktree to open a terminal.")).toBeInTheDocument());
  await new Promise((r) => setTimeout(r));
  useStore.setState({
    terminals: [{ id: "t1", worktreeId: "/wt1", cwd: "/wt1", title: "feature", panes: [{ id: "p1" }, { id: "p2" }] }],
    activeTabId: "t1",
  });
  for (const id of ["p1", "p2"]) noteRuntimeState(id, "running");
  await screen.findByRole("button", { name: "Close left pane" });
});

afterEach(() => {
  if (s().confirmState) s().resolveConfirm(false);
  cleanup();
  forgetPanes();
  useStore.setState({ terminals: [], activeTabId: null, agentStatus: {}, closedTabs: [], repositories: [], worktrees: {} });
});

it("marks what finished in the active tab as seen when the window gets focus", () => {
  forgetPanes();
  act(() => useStore.setState({ unseenFinished: { p1: true, p2: true } }));
  fireEvent.focus(window);
  expect(s().unseenFinished).toEqual({});
});

it("knows at launch what the user can see", () => {
  cleanup();
  forgetPanes();
  useStore.setState({ unseenFinished: { p1: true } });
  const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  render(<App />);
  hasFocus.mockRestore();
  expect(s().unseenFinished).toEqual({});
});

it("knows at once when the window loses focus", () => {
  useStore.setState({ unseenFinished: {}, settings: { ...s().settings, notifications: false } });
  fireEvent.focus(window);
  fireEvent.blur(window);
  noteProgramReport("p1", { state: "done" });
  fireEvent.blur(window);
  expect(s().unseenFinished).toEqual({ p1: true });
});

describe("window layout", () => {
  it("puts banners below the terminals and toasts above the banners", () => {
    act(() => useStore.setState({ updateStatus: "ready", updateVersion: "9.9.9", toasts: [{ id: 1, kind: "info", message: "Saved" }] }));
    const body = document.querySelector(".body")!;
    expect(body).toContainElement(screen.getByText("Saved", { ignore: "[role=status] *" })); // the visible one
    expect(body.nextElementSibling).toContainElement(screen.getByRole("button", { name: "Restart now" }));
    act(() => useStore.setState({ updateStatus: "idle", updateVersion: null, toasts: [] }));
  });

  it("shows a question over an open dialog, and opens nothing over the question", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Machines & terminals" }));
    await screen.findByRole("dialog", { name: "Machines & terminals" });
    act(() => void s().requestConfirm({ message: "Remove?" }));
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const dialogs = screen.getAllByRole("dialog");
    expect(dialogs[dialogs.length - 1]).toHaveAccessibleName("Remove?");
    await userEvent.keyboard("{Escape}");
    expect(s().confirmState).toBeNull();
    expect(screen.getByRole("dialog", { name: "Machines & terminals" })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/run a command/)).toBeNull();
  });
});

describe("the palette over Settings", () => {
  it("is on top, and Escape closes only it, so unsaved settings stay", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const editor = await screen.findByRole("textbox", { name: /^Editor command/ });
    await userEvent.type(editor, "-insiders");
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const input = await screen.findByPlaceholderText(/run a command/);
    const backdrops = document.querySelectorAll(".palette-backdrop");
    expect(backdrops[backdrops.length - 1]).toContainElement(input);
    await userEvent.type(input, "{Escape}");
    expect(input).not.toBeInTheDocument();
    expect(editor).toBeInTheDocument();
    expect(editor).toHaveValue("code-insiders");
    await userEvent.keyboard("{Escape}");
    expect(editor).not.toBeInTheDocument();
  });
});

describe("Settings from the palette", () => {
  it("gives the focus back to what had it before the palette", async () => {
    const opener = screen.getByRole("button", { name: "Machines & terminals" });
    act(() => opener.focus());
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole("dialog", { name: "Command palette" })).toHaveAttribute("aria-modal", "true");
    expect(screen.getByPlaceholderText(/run a command/)).toHaveFocus();
    await userEvent.keyboard("open settings{Enter}");
    const settings = await screen.findByRole("dialog", { name: "Settings" });
    expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull();
    expect(settings).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(settings).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it("closes the pull request list, so Settings is not underneath it", async () => {
    const openFromPalette = async (command: string) => {
      fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
      await userEvent.click(await screen.findByText(command));
    };
    await openFromPalette("Pull requests across all repos…");
    await screen.findByRole("dialog", { name: "Pull requests across all repos" });
    await openFromPalette("Open settings…");
    await screen.findByRole("textbox", { name: /^Editor command/ });
    expect(screen.queryByRole("dialog", { name: "Pull requests across all repos" })).toBeNull();
  });
});

describe("Ctrl+Shift+A", () => {
  // fireEvent returns false when the key was consumed
  const press = () => fireEvent.keyDown(window, { key: "A", ctrlKey: true, shiftKey: true });
  const waiting = () => {
    const tab = s().terminals[0];
    act(() => useStore.setState({
      terminals: [tab, { ...tab, id: "t2", worktreeId: "/wt2", panes: [{ id: "p3" }] }], agentStatus: { p3: "awaiting" },
    }));
  };

  it("goes to the tab that needs you", () => {
    waiting();
    expect(press()).toBe(false);
    expect(s().activeTabId).toBe("t2");
  });

  it("moves once however long it is held, and keeps the key from the terminal", () => {
    waiting();
    act(() => useStore.setState({ agentStatus: { p1: "awaiting", p3: "awaiting" } }));
    const hold = () => fireEvent.keyDown(window, { key: "A", ctrlKey: true, shiftKey: true, repeat: true });
    press();
    expect(hold()).toBe(false);
    expect(s().activeTabId).toBe("t2");
    act(() => void s().requestConfirm({ message: "Remove?" }));
    expect(hold()).toBe(false);
  });

  it("stays put when nothing needs you, and keeps the key from the terminal", () => {
    expect(press()).toBe(false);
    expect(s().activeTabId).toBe("t1");
  });

  it("does nothing behind an open dialog, like the other tab shortcuts", () => {
    waiting();
    act(() => void s().requestConfirm({ message: "Remove?" }));
    press();
    expect(s().activeTabId).toBe("t1");
  });
});

describe("closing from the window", () => {
  it("asks on Ctrl+W when an agent is working", () => {
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(s().confirmState?.dontAskKey).toBe("close-running-tab");
    expect(s().terminals).toHaveLength(1);
  });

  it("closes one idle tab however long Ctrl+W is held, and keeps the key from the shell", async () => {
    const tab = s().terminals[0];
    forgetPanes();
    useStore.setState({ terminals: [tab, { ...tab, id: "t2" }, { ...tab, id: "t3" }] });
    for (const repeat of [false, true, true]) {
      // fireEvent returns false when the key was consumed
      let passedOn = true;
      await act(async () => { passedOn = fireEvent.keyDown(window, { key: "w", ctrlKey: true, repeat }); });
      expect(passedOn).toBe(false);
    }
    expect(s().terminals).toHaveLength(2);
  });

  it("still takes a held Ctrl+W once no tab is left, or while the question is open", () => {
    const hold = () => fireEvent.keyDown(window, { key: "w", ctrlKey: true, repeat: true });
    act(() => void s().requestCloseTab("t1"));
    expect(document.querySelector(".palette-backdrop")).not.toBeNull();
    expect(hold()).toBe(false);
    act(() => s().resolveConfirm(false));
    act(() => s().closeTab("t1"));
    expect(hold()).toBe(false);
  });

  it("asks on a pane's close button when its agent is working", () => {
    fireEvent.click(screen.getByRole("button", { name: "Close left pane" }));
    expect(s().confirmState?.dontAskKey).toBe("close-running-tab");
    expect(s().terminals[0].panes).toHaveLength(2);
  });

  it("closes the pane its button names", async () => {
    forgetPanes();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Close right pane" })); });
    expect(s().terminals[0].panes.map((p) => p.id)).toEqual(["p1"]);
  });

  it("asks from the palette when an agent is working", async () => {
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    await userEvent.click(await screen.findByText("Close active terminal"));
    expect(s().confirmState?.dontAskKey).toBe("close-running-tab");
  });

  it("asks before closing the session from the palette or the session list", async () => {
    act(() => useStore.setState({
      repositories: [{ id: "r", path: "/r", name: "shop-api", isGit: true, defaultBranch: null }],
      worktrees: { r: [{ id: "/wt1", repoId: "r", path: "/wt1", name: "feature", branch: "feature", isPrimary: true }] },
    }));
    fireEvent.click(screen.getByRole("button", { name: "Close feature in shop-api" }));
    expect(s().confirmState?.message).toMatch(/^Close all terminals in/);
    s().resolveConfirm(false);
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    await userEvent.click(await screen.findByText("Close current session (all its terminals)"));
    expect(s().confirmState?.message).toMatch(/^Close all terminals in/);
    expect(s().terminals).toHaveLength(1);
  });

  it("takes Ctrl+Shift+T even with nothing to reopen", () => {
    // fireEvent returns false when the key was consumed
    expect(fireEvent.keyDown(window, { key: "T", ctrlKey: true, shiftKey: true })).toBe(false);
    expect(s().terminals).toHaveLength(1);
  });

  it("reopens a closed tab on Ctrl+Shift+T, even after the last one closed", () => {
    useStore.setState({
      worktrees: { r: [{ id: "/wt1", repoId: "r", path: "/wt1", name: "feature", branch: "feature", isPrimary: true }] },
    });
    act(() => s().closeTab("t1"));
    expect(s().terminals).toHaveLength(0);
    fireEvent.keyDown(window, { key: "T", ctrlKey: true, shiftKey: true });
    expect(s().terminals.map((t) => t.title)).toEqual(["feature"]);
  });

  it("reopens from the palette", async () => {
    useStore.setState({
      worktrees: { r: [{ id: "/wt1", repoId: "r", path: "/wt1", name: "feature", branch: "feature", isPrimary: true }] },
    });
    act(() => s().closeTab("t1"));
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    await userEvent.click(await screen.findByText("Reopen closed terminal"));
    expect(s().terminals).toHaveLength(1);
  });

  it("opens a new terminal on Ctrl+T", () => {
    fireEvent.keyDown(window, { key: "t", ctrlKey: true });
    expect(s().terminals).toHaveLength(2);
  });
});
