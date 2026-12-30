// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { computeAccessibleName } from "dom-accessibility-api";
import { openUrl } from "@tauri-apps/plugin-opener";
import App from "../App";
import { forgetPane, markAgentPane, noteOutput } from "../state/agentRuntime";
import { tabStops } from "../lib/tabStops";
import { useStore } from "../state/store";
import type { TerminalTab } from "../types";

const mocks = vi.hoisted(() => ({ terminate: vi.fn(), files: vi.fn() }));
vi.mock("../lib/platform", () => ({ IS_MAC: false, IS_WINDOWS: false }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn().mockResolvedValue(undefined) }));
const PATCH = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,2 @@\n one\n+two\n";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === "worktree_diff") return [{ path: "src/a.ts", status: "modified", added: 1, removed: 0, binary: false, uncommitted: true }];
    if (cmd === "worktree_diff_base") return { label: "origin/main", commits: 1, rev: "abc" };
    if (cmd === "worktree_file_patch") return PATCH;
    if (cmd === "worktree_uncommitted") return { files: [{ path: "src/a.ts", kept: false, stamp: "1" }], nested: [] };
    if (cmd === "check_worktree_removal") {
      return { blockers: [{ path: ".env", kind: "ignored" }], files: [], noCommit: null, branch: "feat/search", refused: null };
    }
    if (cmd === "herdr_terminate") return mocks.terminate();
    if (cmd === "worktree_files") return mocks.files();
    return ["list_repositories", "list_shells", "list_fonts"].includes(cmd) ? [] : undefined;
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("../lib/appInfo", () => ({ applyVersionWindowTitle: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../lib/telemetry", () => ({
  captureError: vi.fn(),
  initTelemetry: vi.fn().mockResolvedValue(undefined),
  getTelemetryConsent: vi.fn().mockResolvedValue({ consent: "denied" }),
}));
vi.mock("./TelemetryBanner", () => ({ TelemetryBanner: () => null }));
// A field in place of the terminal, which registers and takes the focus as the real one does.
vi.mock("../Terminal", async () => {
  const { useEffect, useRef } = await import("react");
  const { focusShownTab, registerPaneFocus } = await import("../lib/focusRegions");
  return {
    TerminalPane: ({ paneId, autoFocus }: { paneId: string; autoFocus: boolean }) => {
      const field = useRef<HTMLTextAreaElement>(null);
      useEffect(() => registerPaneFocus(paneId, () => { field.current?.focus(); return true; }), [paneId]);
      useEffect(() => {
        if (!autoFocus) return;
        const id = requestAnimationFrame(focusShownTab);
        return () => cancelAnimationFrame(id);
      }, [autoFocus]);
      return <div data-pane={paneId}><textarea ref={field} aria-label={paneId} /></div>;
    },
  };
});

const s = () => useStore.getState();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const pane = (id: string) => screen.getByRole("textbox", { name: id });
const focus = (el: HTMLElement) => act(() => el.focus());
const press = (key: string, more = {}) => fireEvent.keyDown(document.activeElement!, { key, ...more });
/** Long enough for a tab that became active to have focused its terminal. */
const nextFrames = () => act(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const terminal = (n: number, more: Partial<TerminalTab> = {}): TerminalTab =>
  ({ id: `t${n}`, worktreeId: "/api/search", cwd: "/api/search", title: "feat/search", panes: [{ id: `p${n}` }], ...more });

const scrolled = vi.fn(function (this: Element) { return this; });

/** One repository with two worktrees, the second with two terminals (the first split) and a pull request. */
async function renderWholeApp({ tabs = [terminal(1, { panes: [{ id: "p1" }, { id: "p1b" }] }), terminal(2)] }: { tabs?: TerminalTab[] } = {}) {
  render(<App />);
  // Let startup finish first: it restores the saved session over the tabs.
  await screen.findByText("Select a worktree to open a terminal.");
  await act(() => new Promise((r) => setTimeout(r)));
  act(() => useStore.setState({
    repositories: [{ id: "r", path: "/api", name: "shop-api", isGit: true, defaultBranch: null }],
    worktrees: { r: [
      { id: "/api", repoId: "r", path: "/api", name: "main", branch: "main", isPrimary: true },
      { id: "/api/search", repoId: "r", path: "/api/search", name: "feat/search", branch: "feat/search", isPrimary: false },
    ] },
    expanded: { r: true },
    statuses: { "/api/search": { branch: "feat/search", dirty: 3, ahead: 2, behind: 0, lastCommit: null } },
    prs: { "/api/search": { number: 41, title: "Faster search", state: "OPEN", url: "https://example.com/41", checks: "failing" } },
    terminals: tabs,
    activeTabId: tabs[0]?.id ?? null,
  }));
  if (tabs.length) await screen.findByRole("textbox", { name: tabs[0].panes[0].id });
  await nextFrames();
}

beforeEach(() => {
  Element.prototype.scrollIntoView = scrolled as unknown as Element["scrollIntoView"]; // jsdom has none
  Element.prototype.setPointerCapture = vi.fn();
  scrolled.mockClear();
  vi.mocked(openUrl).mockClear();
  mocks.terminate.mockReset();
  mocks.files.mockReset().mockResolvedValue([]);
  localStorage.clear();
});
afterEach(() => {
  if (s().confirmState) s().resolveConfirm(false);
  cleanup();
  forgetPane("p1");
  useStore.setState({ repositories: [], worktrees: {}, statuses: {}, prs: {}, terminals: [], activeTabId: null, closedTabs: [],
    toasts: [], paneSessions: {}, notesOpen: false, diffOpen: false, selectedDiffFile: null, agentStatus: {}, unseenFinished: {} });
});

describe("names", () => {
  const expectNames = (role = "button") => {
    const all = screen.getAllByRole(role);
    for (const el of all) expect(computeAccessibleName(el), el.outerHTML).toMatch(/[a-z]{2,}/i);
    return all.map((el) => computeAccessibleName(el));
  };

  it("gives every button a name in words, on every screen", async () => {
    await renderWholeApp({ tabs: [] });
    expectNames();
    act(() => useStore.setState({ terminals: [terminal(1, { panes: [{ id: "p1" }, { id: "p1b" }] }), terminal(2)], activeTabId: "t1" }));
    await screen.findByRole("textbox", { name: "p1" });
    const names = expectNames();
    expect(names.filter((n) => n.startsWith("Close"))).toEqual(expect.arrayContaining(["Close Terminal 1", "Close Terminal 2", "Close left pane", "Close right pane"]));
    // Those that close or remove something each say what.
    const closing = names.filter((n) => /^(Close|Detach|Remove)/.test(n));
    expect(new Set(closing).size).toBe(closing.length);

    act(() => useStore.setState({ diffOpen: true }));
    await userEvent.click(await screen.findByRole("button", { name: /src\/a\.ts/ }));
    await screen.findByText("two");
    expectNames();

    act(() => s().toggleNotes());
    expectNames();

    fireEvent.click(button("Settings"));
    const settings = await screen.findByRole("dialog", { name: /Settings/ });
    for (const section of within(settings).getAllByRole("tab")) {
      fireEvent.click(section);
      expectNames();
    }
    await userEvent.keyboard("{Escape}");

    press("P", { ctrlKey: true, shiftKey: true });
    await screen.findByRole("dialog", { name: "Command palette" });
    expectNames();
    expectNames("option");
    await userEvent.keyboard("pull requests across{Enter}");
    await screen.findByRole("dialog", { name: "Pull requests across all repos" });
    expectNames();
    expectNames("link");
  });

  it("says what an agent does in the name of its tab, without a live region", async () => {
    await renderWholeApp({ tabs: [terminal(1, { title: "feat/search · claude" }), terminal(2)] });
    expect(tab("claude")).toBeInTheDocument();
    act(() => useStore.setState({ agentStatus: { p1: "awaiting", p2: "running" } }));
    expect(tab("claude, needs your input")).toBeInTheDocument();
    expect(tab("Terminal, working").closest("[aria-live], [role=status], [role=alert]")).toBeNull();
  });
});

describe("a worktree that can't be removed yet", () => {
  it("gives the focus back to its button, or to the terminal that it opens", async () => {
    await renderWholeApp();
    const remove = button("Remove worktree feat/search in shop-api");
    focus(remove);
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: 'Remove worktree "feat/search"?' });
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(remove).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "Open terminal" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(pane("p1")).toHaveFocus();
  });
});

describe("tabs", () => {
  it("are a list named after the session, and one tab stop", async () => {
    await renderWholeApp();
    const list = screen.getByRole("tablist", { name: "feat/search" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((t) => [t.getAttribute("aria-selected"), t.tabIndex])).toEqual([["true", 0], ["false", -1]]);
    for (const close of within(list).getAllByRole("button")) {
      expect(close.tabIndex).toBe(-1);
      expect(close.closest("[role=tab]")).toBeNull();
    }
  });

  it("move with the arrow keys, and are selected with Enter or Space without losing the focus", async () => {
    await renderWholeApp({ tabs: [terminal(1), terminal(2), terminal(3)] });
    focus(screen.getByRole("tab", { selected: true }));
    await userEvent.keyboard("{ArrowRight}");
    expect(tab(/Terminal 2/)).toHaveFocus();
    expect(tab(/Terminal 1/)).toHaveAttribute("aria-selected", "true"); // not yet
    expect((scrolled.mock.contexts.at(-1) as HTMLElement).contains(tab(/Terminal 2/))).toBe(true);
    await userEvent.keyboard("{Enter}");
    await nextFrames();
    expect(tab(/Terminal 2/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Terminal 2/)).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(tab(/Terminal 1/)).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(tab(/Terminal 3/)).toHaveFocus();
    await userEvent.keyboard(" ");
    await nextFrames();
    expect(tab(/Terminal 3/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Terminal 3/)).toHaveFocus();
    // Any other way of going to a tab still goes to its terminal.
    press("Tab", { ctrlKey: true });
    await waitFor(() => expect(pane("p1")).toHaveFocus());
  });

  it("are where F6 goes, to the selected one", async () => {
    await renderWholeApp();
    focus(button("Machines & terminals"));
    press("F6");
    expect(tab(/Terminal 1/)).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    press("F6");
    press("F6", { shiftKey: true });
    expect(tab(/Terminal 1/)).toHaveFocus();
    focus(button("Notes"));
    press("F6");
    press("F6", { shiftKey: true });
    expect(button("Notes")).toHaveFocus();
  });

  it("start at the selected tab again after the focus has left", async () => {
    await renderWholeApp();
    focus(tab(/Terminal 1/));
    await userEvent.keyboard("{ArrowRight}");
    expect(tab(/Terminal 2/).tabIndex).toBe(0);
    focus(button("Notes"));
    expect([tab(/Terminal 1/).tabIndex, tab(/Terminal 2/).tabIndex]).toEqual([0, -1]);
    act(() => s().setActiveTab("t2"));
    expect([tab(/Terminal 1/).tabIndex, tab(/Terminal 2/).tabIndex]).toEqual([-1, 0]);
  });

  it("go to the terminal when clicked, also the one that is selected", async () => {
    await renderWholeApp();
    await userEvent.click(tab(/Terminal 2/));
    await waitFor(() => expect(pane("p2")).toHaveFocus());
    focus(button("Notes"));
    await userEvent.click(tab(/Terminal 2/));
    expect(pane("p2")).toHaveFocus();
  });

  it("can still be dragged to another place", async () => {
    await renderWholeApp();
    const drop = tab(/Terminal 2/);
    document.elementFromPoint = () => drop;
    const from = tab(/Terminal 1/).parentElement!;
    fireEvent(from, new MouseEvent("pointerdown", { bubbles: true, clientX: 10 }));
    fireEvent(from, new MouseEvent("pointermove", { bubbles: true, clientX: 90 }));
    fireEvent(from, new MouseEvent("pointerup", { bubbles: true, clientX: 90 }));
    expect(s().terminals.map((t) => t.id)).toEqual(["t2", "t1"]);
  });

  it("label the terminal area, and only the one on screen is exposed", async () => {
    await renderWholeApp();
    const panel = screen.getByRole("tabpanel", { name: /Terminal 1/ });
    expect(within(panel).getByRole("textbox", { name: "p1" })).toBeInTheDocument();
    expect(tab(/Terminal 1/)).toHaveAttribute("aria-controls", panel.id);
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(screen.getByLabelText("p2")).toBeInTheDocument(); // still mounted
  });
});

describe("closing a tab with Delete", () => {
  const three = [terminal(1), terminal(2), terminal(3)];

  it("goes to the tab that takes its place, else the one before", async () => {
    await renderWholeApp({ tabs: three });
    focus(tab(/Terminal 1/));
    await userEvent.keyboard("{Delete}");
    await nextFrames();
    expect(s().terminals.map((t) => t.id)).toEqual(["t2", "t3"]);
    expect(document.activeElement).toBe(screen.getAllByRole("tab")[0]);
    await userEvent.keyboard("{End}{Delete}");
    await nextFrames();
    expect(s().terminals.map((t) => t.id)).toEqual(["t2"]);
    expect(tab("Terminal")).toHaveFocus();
  });

  it("closes one however long the key is held", async () => {
    await renderWholeApp({ tabs: three });
    focus(tab(/Terminal 1/));
    press("Delete");
    await nextFrames();
    press("Delete", { repeat: true });
    await nextFrames();
    expect(s().terminals).toHaveLength(2);
  });

  it("asks as usual, and then goes to a neighbour, or stays after Cancel", async () => {
    await renderWholeApp({ tabs: three });
    markAgentPane("p1", "claude");
    noteOutput("p1", "working");
    focus(tab(/Terminal 1/));
    await userEvent.keyboard("{Delete}");
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(tab(/Terminal 1/)).toHaveFocus();
    noteOutput("p1", "working");
    await userEvent.keyboard("{Delete}");
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Close/ }));
    await nextFrames();
    expect(s().terminals.map((t) => t.id)).toEqual(["t2", "t3"]);
    expect(screen.getAllByRole("tab")[0]).toHaveFocus();
  });

  it("goes to the terminal of another session, or without one to the sidebar", async () => {
    await renderWholeApp({ tabs: [terminal(1), terminal(2, { worktreeId: "/api", title: "main" })] });
    focus(tab("Terminal"));
    await userEvent.keyboard("{Delete}");
    await nextFrames();
    expect(pane("p2")).toHaveFocus();
    focus(tab("Terminal"));
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(document.activeElement!.closest(".sidebar")).not.toBeNull());
  });
});

describe("closing a Herdr tab with Delete", () => {
  const herdr = (n: number) => terminal(n, { panes: [{ id: `p${n}`, runtime: { kind: "herdr", executable: "hc", session: "work", key: "k" } }] });
  /** Three tabs, the first selected, focused and connected; the answer to its stop is up to the test. */
  async function deleteFirst({ connected = true } = {}) {
    await renderWholeApp({ tabs: [herdr(1), terminal(2), terminal(3)] });
    if (connected) act(() => useStore.setState({ paneSessions: { p1: 7 } }));
    let stopped = () => {};
    let failed = (_: string) => {};
    mocks.terminate.mockImplementation(() => new Promise<void>((resolve, reject) => { stopped = resolve; failed = reject; }));
    focus(tab(/Terminal 1/));
    await userEvent.keyboard("{Delete}");
    return { stopped: () => act(async () => stopped()), failed: () => act(async () => failed("unavailable")) };
  }
  /** Closed in another way, from nowhere, the tab leads to a terminal and not to a neighbour. */
  async function expectForgotten() {
    act(() => (document.activeElement as HTMLElement).blur());
    mocks.terminate.mockResolvedValue(undefined);
    await act(async () => useStore.setState((st) => ({ terminals: st.terminals.filter((t) => t.id !== "t1"), activeTabId: "t3" })));
    await nextFrames();
    expect(pane("p3")).toHaveFocus();
  }

  it("goes to a neighbour once the program has stopped, if the focus is still there", async () => {
    const { stopped } = await deleteFirst();
    expect(tab(/Terminal 1/)).toHaveFocus();
    await userEvent.keyboard("{Delete}"); // not a second time
    expect(mocks.terminate).toHaveBeenCalledOnce();
    await stopped();
    await nextFrames();
    expect(s().terminals.map((t) => t.id)).toEqual(["t2", "t3"]);
    expect(screen.getAllByRole("tab")[0]).toHaveFocus();
  });

  it("leaves the focus where it went in the meantime", async () => {
    const { stopped } = await deleteFirst();
    focus(button("Notes"));
    await stopped();
    await nextFrames();
    expect(s().activeTabId).toBe("t3");
    expect(button("Notes")).toHaveFocus();
  });

  it("leaves it on another tab too", async () => {
    const { stopped } = await deleteFirst();
    await userEvent.keyboard("{End}");
    const last = tab(/Terminal 3/);
    await stopped();
    await nextFrames();
    expect(last).toHaveFocus();
  });

  it("is forgotten when the program could not be stopped", async () => {
    const { failed } = await deleteFirst();
    await failed();
    expect(s().toasts.at(-1)?.message).toContain("unavailable");
    expect(tab(/Terminal 1/)).toHaveFocus();
    await expectForgotten();
  });

  it("is forgotten when the question about a program that is not connected is cancelled", async () => {
    await deleteFirst({ connected: false });
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(tab(/Terminal 1/)).toHaveFocus();
    await expectForgotten();
  });
});

describe("the tab menu", () => {
  const name = () => screen.queryByRole("textbox", { name: "Tab name" });

  it.each([["F2", {}], ["F10", { shiftKey: true }], ["ContextMenu", {}]])("opens with %s at the tab, and returns to it", async (key, more) => {
    await renderWholeApp();
    focus(tab(/Terminal 1/));
    await userEvent.keyboard("{ArrowRight}");
    tab(/Terminal 2/).getBoundingClientRect = () => ({ left: 120, bottom: 40 }) as DOMRect;
    expect(press(key, more)).toBe(false);
    expect(name()).toHaveFocus();
    expect(name()).toHaveValue("Terminal 2");
    expect(screen.getByRole("dialog", { name: "Name and color of Terminal 2" }).parentElement).toHaveStyle({ "--x": "120px", "--y": "40px" });
    await userEvent.keyboard("{Escape}");
    expect(name()).toBeNull();
    expect(tab(/Terminal 2/)).toHaveFocus();
    press(key, more);
    await userEvent.clear(name()!);
    await userEvent.keyboard("API{Enter}");
    expect(tab("API")).toHaveFocus();
    expect(tab("API")).toHaveAttribute("aria-selected", "false");
  });

  it("names the colours, marks the chosen one, and keeps Tab inside", async () => {
    await renderWholeApp();
    focus(tab(/Terminal 1/));
    press("F2");
    expect(button("No color")).toHaveAttribute("aria-pressed", "true");
    await userEvent.tab();
    expect(button("Red")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(tab(/Terminal 1/)).toHaveFocus();
    press("F2");
    expect(button("Red")).toHaveAttribute("aria-pressed", "true");
    expect(button("Blue")).toHaveAttribute("aria-pressed", "false");
    await userEvent.tab({ shift: true });
    expect(button("No color")).toHaveFocus();
    await userEvent.tab();
    expect(name()).toHaveFocus();
    await userEvent.tab();
    await userEvent.keyboard("{Escape}");
    expect(name()).toBeNull();
    expect(tab(/Terminal 1/)).toHaveFocus();
  });

  it("opens from the palette for the active tab, and returns to the terminal", async () => {
    await renderWholeApp();
    focus(pane("p1b"));
    press("P", { ctrlKey: true, shiftKey: true });
    await screen.findByRole("combobox");
    await userEvent.keyboard("rename terminal{Enter}");
    expect(name()).toHaveFocus();
    expect(name()).toHaveValue("Terminal 1");
    await userEvent.clear(name()!);
    await userEvent.keyboard("API{Enter}");
    expect(s().terminals[0].title).toBe("API");
    expect(pane("p1b")).toHaveFocus();
  });
});

it("moves the divider between split panes with the arrow keys", async () => {
  await renderWholeApp();
  const divider = screen.getByRole("separator", { name: "Resize panes" });
  expect(divider).toHaveAttribute("aria-valuenow", "50");
  focus(divider);
  await userEvent.keyboard("{ArrowRight}");
  expect(divider).toHaveAttribute("aria-valuenow", "55");
  expect(s().terminals[0].splitRatio).toBe(0.55);
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
  expect(s().terminals[0].splitRatio).toBe(0.45);
  await userEvent.keyboard("{Home}{ArrowLeft}");
  expect(divider).toHaveAttribute("aria-valuenow", "15");
  await userEvent.keyboard("{End}{ArrowRight}");
  expect(divider).toHaveAttribute("aria-valuenow", "85");
  expect(divider).toHaveFocus();
});

describe("sidebar lists", () => {
  it("nest worktrees in repositories that say whether they are open", async () => {
    await renderWholeApp();
    const list = screen.getByRole("list", { name: "Repositories" });
    const [repo] = within(list).getAllByRole("listitem");
    const nested = within(repo).getByRole("list", { name: "Worktrees of shop-api" });
    expect(within(nested).getAllByRole("listitem")).toHaveLength(2);
    expect(within(nested).getByRole("button", { name: /^feat\/search 2 commits to push 3 uncommitted files$/ })).toBeInTheDocument();
    const toggle = within(repo).getByRole("button", { name: "shop-api" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(repo).queryByRole("list")).toBeNull();
  });

  it("can be closed and opened while a filter shows them all, for as long as it does", async () => {
    await renderWholeApp();
    act(() => useStore.setState({ expanded: {} }));
    const toggle = () => button("shop-api");
    const shows = () => [toggle().getAttribute("aria-expanded"), !!toggle().querySelector(".chevron.open"), !!screen.queryByRole("list", { name: "Worktrees of shop-api" })];
    expect(shows()).toEqual(["false", false, false]);
    const filter = screen.getByRole("textbox", { name: "Filter repositories" });
    await userEvent.type(filter, "feat");
    expect(shows()).toEqual(["true", true, true]);
    await userEvent.click(toggle());
    expect(shows()).toEqual(["false", false, false]);
    expect(s().expanded.r).toBeFalsy();
    await userEvent.click(toggle());
    expect(shows()).toEqual(["true", true, true]);
    await userEvent.click(toggle());
    await userEvent.clear(filter);
    expect(shows()).toEqual(["false", false, false]); // as before the filter
    await userEvent.type(filter, "feat");
    expect(shows()).toEqual(["true", true, true]);
  });

  it("mark the active session", async () => {
    await renderWholeApp({ tabs: [terminal(1), terminal(2, { worktreeId: "/api", title: "main" })] });
    const sessions = within(screen.getByRole("list", { name: "Sessions" }));
    expect(sessions.getAllByRole("listitem")).toHaveLength(2);
    expect(sessions.getByRole("button", { name: /^feat\/search/ })).toHaveAttribute("aria-current", "true");
    expect(sessions.getByRole("button", { name: /^main/ })).not.toHaveAttribute("aria-current");
  });
});

describe("pull requests", () => {
  const NAME = "Pull request #41, Faster search, checks failing";

  it("open from the badge with the keyboard", async () => {
    await renderWholeApp();
    focus(screen.getByRole("link", { name: NAME }));
    await userEvent.keyboard("{Enter}");
    expect(openUrl).toHaveBeenCalledExactlyOnceWith("https://example.com/41");
  });

  it("open from the list with the keyboard", async () => {
    await renderWholeApp();
    press("P", { ctrlKey: true, shiftKey: true });
    await screen.findByRole("combobox");
    await userEvent.keyboard("pull requests across{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Pull requests across all repos" });
    await userEvent.tab();
    expect(within(dialog).getByRole("link", { name: NAME })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(openUrl).toHaveBeenCalledOnce();
  });
});

describe("palette", () => {
  it("is a combobox that says which option is selected and how many match", async () => {
    await renderWholeApp();
    press("P", { ctrlKey: true, shiftKey: true });
    const box = await screen.findByRole("combobox");
    const dialog = within(screen.getByRole("dialog"));
    const list = dialog.getByRole("listbox");
    expect(box).toHaveAttribute("aria-expanded", "true");
    expect(box).toHaveAttribute("aria-controls", list.id);
    const selected = () => dialog.getByRole("option", { selected: true });
    expect(box).toHaveAttribute("aria-activedescendant", selected().id);
    const first = selected();
    await userEvent.keyboard("{ArrowDown}");
    expect(selected()).not.toBe(first);
    expect(box).toHaveAttribute("aria-activedescendant", selected().id);

    const status = dialog.getByRole("status");
    expect(status).toHaveTextContent(`${dialog.getAllByRole("option").length} matches`);
    await userEvent.keyboard("rename terminal");
    expect(status).toHaveTextContent(/^1 match$/);
    const changed = vi.fn();
    const observer = new MutationObserver(changed);
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    await userEvent.keyboard("…");
    expect(status).toHaveTextContent(/^1 match$/);
    expect(changed).not.toHaveBeenCalled(); // so it is not read again
    observer.disconnect();

    await userEvent.keyboard("zzz");
    expect(status).toHaveTextContent(/^No matches$/);
    expect(box).toHaveAttribute("aria-expanded", "false");
    expect(box).not.toHaveAttribute("aria-activedescendant");
  });
});

it("says that quick open is reading the files until it has them", async () => {
  let answer = (_: string[]) => {};
  mocks.files.mockReturnValue(new Promise<string[]>((r) => { answer = r; }));
  await renderWholeApp();
  press("p", { ctrlKey: true });
  const status = within(await screen.findByRole("dialog", { name: "Quick open" })).getByRole("status");
  expect(status).toHaveTextContent(/^Reading files…$/);
  await act(async () => answer(["README.md"]));
  expect(status).toHaveTextContent(/^1 match$/);
  await userEvent.keyboard("zzz");
  expect(status).toHaveTextContent(/^No matches$/);
});

describe("an open dialog keeps the focus", () => {
  const other = terminal(3, { worktreeId: "/api", cwd: "/api", title: "main" });

  it("when a message is clicked that goes to another tab, until a question is answered", async () => {
    await renderWholeApp();
    focus(pane("p1"));
    act(() => void s().requestConfirm({ message: "Remove?", danger: true }));
    act(() => s().pushToast("claude needs your input", "info", "t2"));
    await userEvent.click(document.querySelector(".toast-go")!);
    await nextFrames();
    expect(s().activeTabId).toBe("t2");
    expect(screen.getByRole("dialog", { name: "Remove?" })).toContainElement(document.activeElement as HTMLElement);
    await userEvent.keyboard("y");
    expect(pane("p2")).toHaveValue("");
    act(() => s().resolveConfirm(false));
    expect(pane("p2")).toHaveFocus();
  });

  it("when a tab is shown behind Settings, which then closes to the terminal", async () => {
    await renderWholeApp();
    await userEvent.click(button("Settings"));
    const settings = await screen.findByRole("dialog", { name: "Settings" });
    act(() => s().setActiveTab("t2"));
    await nextFrames();
    expect(settings).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(settings).not.toBeInTheDocument();
    expect(pane("p2")).toHaveFocus();
  });

  it("when a command from the palette over Settings goes to another session", async () => {
    await renderWholeApp({ tabs: [terminal(1), other] });
    await userEvent.click(button("Settings"));
    const settings = await screen.findByRole("dialog", { name: "Settings" });
    press("P", { ctrlKey: true, shiftKey: true });
    await screen.findByRole("dialog", { name: "Command palette" });
    await userEvent.keyboard("go to main{Enter}");
    await nextFrames();
    expect(s().activeTabId).toBe("t3");
    expect(settings).toContainElement(document.activeElement as HTMLElement);
    await userEvent.keyboard("{Escape}");
    expect(pane("p3")).toHaveFocus();
  });
});

describe("closing a session that asks, by keyboard", () => {
  const closeSession = async (name: RegExp) => {
    focus(button(name));
    await userEvent.keyboard("{Enter}");
    focus(within(screen.getByRole("dialog", { name: /^Close all terminals in/ })).getByRole("button", { name: "Close" }));
    await userEvent.keyboard("{Enter}");
    await nextFrames();
  };

  it("leads to the active terminal", async () => {
    await renderWholeApp({ tabs: [terminal(1), terminal(3, { worktreeId: "/api", cwd: "/api", title: "main" })] });
    await closeSession(/^Close main in/);
    expect(s().terminals.map((t) => t.id)).toEqual(["t1"]);
    expect(pane("p1")).toHaveFocus();
  });

  it("leads to the first control of the sidebar after the last one", async () => {
    await renderWholeApp({ tabs: [terminal(1)] });
    await closeSession(/^Close feat\/search in/);
    expect(s().terminals).toEqual([]);
    expect(tabStops(document.querySelector<HTMLElement>(".sidebar")!)[0]).toHaveFocus();
  });
});

describe("toasts", () => {
  afterEach(() => vi.useRealTimers());
  const dismiss = (message: string) => screen.getByRole("button", { name: "Dismiss", description: message });
  const push = (...args: Parameters<ReturnType<typeof s>["pushToast"]>) => act(() => s().pushToast(...args));

  it("are read out politely, or at once for errors, from regions that are always there", async () => {
    await renderWholeApp();
    const box = document.querySelector(".toasts")!;
    const [polite, alert] = [box.querySelector("[role=status]")!, box.querySelector("[role=alert]")!];
    focus(pane("p1"));
    push("Copied", "info");
    push("Couldn't push");
    expect(polite).toHaveTextContent(/^Copied$/);
    expect(alert).toHaveTextContent(/^Couldn't push$/);
    expect(document.querySelector(".toasts")).toBe(box);
    expect(pane("p1")).toHaveFocus();
  });

  it("have their message once for screen readers, and buttons that say what they do about it", async () => {
    await renderWholeApp();
    push("claude needs your input", "info", "t2");
    push("Couldn't push");
    const box = document.querySelector(".toasts")!;
    for (const message of ["claude needs your input", "Couldn't push"]) {
      const read = within(box as HTMLElement).getAllByText(message).filter((el) => !el.closest("[aria-hidden=true]"));
      expect(read).toHaveLength(1);
      expect(dismiss(message)).toBeInTheDocument();
    }
    expect(within(box as HTMLElement).getAllByRole("button").map((el) => computeAccessibleName(el))).toEqual(["Go to this terminal", "Dismiss", "Dismiss"]);
  });

  it("go to their tab from a button, and are dismissed by keyboard", async () => {
    await renderWholeApp();
    push("claude needs your input", "info", "t2");
    push("Couldn't push");
    expect(button("Go to this terminal")).toHaveAccessibleDescription("claude needs your input");
    focus(dismiss("Couldn't push"));
    await userEvent.keyboard("{Enter}");
    expect(s().toasts.map((t) => t.message)).toEqual(["claude needs your input"]);
    expect(pane("p1")).toHaveFocus();
    press("F6"); // the area after the terminal: neither Review nor Notes is open
    expect(button("Go to this terminal")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(s().activeTabId).toBe("t2");
    expect(s().toasts).toEqual([]);
    await waitFor(() => expect(pane("p2")).toHaveFocus());
  });

  it("vanish by themselves, but not while the focus or the pointer is on them", async () => {
    await renderWholeApp();
    vi.useFakeTimers();
    const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
    push("one", "info");
    wait(5900);
    expect(s().toasts).toHaveLength(1);
    wait(200);
    expect(s().toasts).toHaveLength(0);

    push("two", "info");
    focus(dismiss("two"));
    wait(20000);
    expect(s().toasts).toHaveLength(1);
    focus(pane("p1"));
    wait(6100);
    expect(s().toasts).toHaveLength(0);

    push("three", "info");
    const toast = dismiss("three").closest(".toast")!;
    fireEvent.pointerOver(toast);
    wait(20000);
    expect(s().toasts).toHaveLength(1);
    fireEvent.pointerOut(toast, { relatedTarget: document.body });
    wait(6100);
    expect(s().toasts).toHaveLength(0);
  });

  it("vanish again after one under the pointer was dismissed", async () => {
    await renderWholeApp();
    vi.useFakeTimers();
    push("one", "info");
    push("two", "info");
    fireEvent.pointerOver(dismiss("one"));
    fireEvent.click(dismiss("one"));
    act(() => vi.advanceTimersByTime(6100));
    expect(s().toasts).toHaveLength(0);
  });
});
