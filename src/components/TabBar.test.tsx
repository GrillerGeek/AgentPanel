// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { TabBar } from "./TabBar";
import { useStore } from "../state/store";
import { invoke } from "@tauri-apps/api/core";

// Module-level mock: the store module (src/state/store.ts) also imports `invoke`
// from this same package, so this single mock covers both TabBar's direct calls
// (if any) and any store action that shells out via `invoke`.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));

afterEach(cleanup);

function seedOneTerminal() {
  useStore.setState({
    repositories: [],
    worktrees: {},
    terminals: [{ id: "tA", worktreeId: "wtA", cwd: ".", title: "Terminal", panes: [{ id: "pA" }] }],
    activeTabId: "tA",
  });
}

/** Same as seedOneTerminal, but the active terminal's worktree is present in
 *  the `worktrees` record with a known `path`, so the active-worktree selector
 *  resolves to a real Worktree (needed for the "open in editor" button, which
 *  reads the active worktree's `path`). */
function seedOneTerminalWithActiveWorktree(path = "C:/fake/alpha") {
  useStore.setState({
    repositories: [],
    worktrees: {
      r1: [{ id: "wtA", repoId: "r1", path, name: "alpha", branch: "main", isPrimary: true }],
    },
    terminals: [{ id: "tA", worktreeId: "wtA", cwd: ".", title: "Terminal", panes: [{ id: "pA" }] }],
    activeTabId: "tA",
    toasts: [],
    settings: { ...useStore.getState().settings, editorCommand: "code" },
  });
}

/** `tabs` terminals (t1, t2, …) in one local worktree; the first is active. */
function renderTabBar({ tabs = 1, ...props }: { tabs?: number } & Partial<Parameters<typeof TabBar>[0]> = {}) {
  seedOneTerminalWithActiveWorktree();
  useStore.setState({
    terminals: Array.from({ length: tabs }, (_, i) => ({
      id: `t${i + 1}`, worktreeId: "wtA", cwd: ".", title: "alpha", panes: [{ id: `p${i + 1}` }],
    })),
    activeTabId: "t1",
  });
  return render(<TabBar onOpenSettings={vi.fn()} {...props} />);
}
const button = (name: string) => screen.getByRole("button", { name });

describe("TabBar settings gear (issue #15)", () => {
  it("shows a settings gear in the tab bar and opens settings on click", () => {
    seedOneTerminal();
    const onOpenSettings = vi.fn();
    render(<TabBar onOpenSettings={onOpenSettings} />);
    const gear = button("Settings");
    fireEvent.click(gear);
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });
});

describe("TabBar open-in-editor button", () => {
  it("defaults settings.editorCommand to \"code\" when no settings are persisted", () => {
    // jsdom's localStorage is empty in this environment, so readSettings() falls
    // back to DEFAULT_SETTINGS, which must include editorCommand: "code".
    expect(useStore.getState().settings.editorCommand).toBe("code");
  });

  it('renders an "Open in editor" button with the configured-command tooltip when a session is active', () => {
    seedOneTerminalWithActiveWorktree();
    render(<TabBar onOpenSettings={vi.fn()} />);
    expect(button("Open in editor").title).toBe('Open in "code"');
  });

  it("invokes open_in_editor with the configured command and the active worktree's path on click", async () => {
    seedOneTerminalWithActiveWorktree("C:/fake/alpha");
    vi.mocked(invoke).mockResolvedValueOnce(undefined);
    render(<TabBar onOpenSettings={vi.fn()} />);

    fireEvent.click(button("Open in editor"));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("open_in_editor", {
        command: "code",
        path: "C:/fake/alpha",
      });
    });
  });

  it('pushes an error toast reading Couldn\'t run "code" — is it on your PATH? when open_in_editor rejects', async () => {
    seedOneTerminalWithActiveWorktree("C:/fake/alpha");
    vi.mocked(invoke).mockRejectedValueOnce(new Error("spawn ENOENT"));
    render(<TabBar onOpenSettings={vi.fn()} />);

    fireEvent.click(button("Open in editor"));

    await waitFor(() => {
      expect(
        useStore.getState().toasts.some((t) => t.message.includes('Couldn\'t run "code"')),
      ).toBe(true);
    });
  });
});

describe("TabBar notes toggle (issue #13)", () => {
  it("shows a notes button and calls onToggleNotes on click", () => {
    seedOneTerminal();
    const onToggleNotes = vi.fn();
    render(<TabBar onOpenSettings={vi.fn()} onToggleNotes={onToggleNotes} notesOpen={false} />);
    fireEvent.click(button("Notes"));
    expect(onToggleNotes).toHaveBeenCalledOnce();
  });
});

describe("TabBar layout", () => {
  it("keeps Review, Notes and Settings outside the scrolling area", () => {
    renderTabBar({ tabs: 12 });
    for (const name of ["Review", "Notes", "Settings"]) {
      expect(button(name).closest(".tabs-scroll")).toBeNull();
      expect(button(name).closest(".toolbar-end")).not.toBeNull();
    }
  });

  it("keeps new terminal, split and the agent buttons out of both the tabs and the pinned group", () => {
    renderTabBar({ tabs: 12 });
    for (const name of ["New terminal", "Split terminal", "claude"]) {
      expect(button(name).closest(".tabs-scroll, .toolbar-end")).toBeNull();
    }
  });

  // .tabbar is a size container, which can reposition fixed descendants in WebKit.
  it("opens the right-click menu outside the bar", () => {
    const { container } = renderTabBar();
    fireEvent.contextMenu(container.querySelector("[data-tabid=t1]")!);
    expect(screen.getByPlaceholderText("Tab name").closest(".tabbar")).toBeNull();
    expect(container.querySelector(".tabbar .ctx-menu-backdrop")).toBeNull();
  });
});

describe("TabBar button names", () => {
  it("says whether Review and Notes are open", () => {
    renderTabBar({ diffOpen: true, notesOpen: false });
    expect(button("Review")).toHaveAttribute("aria-pressed", "true");
    expect(button("Notes")).toHaveAttribute("aria-pressed", "false");
  });

  it("names each close button after its tab", async () => {
    renderTabBar({ tabs: 2 });
    fireEvent.click(button("Close Terminal 2"));
    await waitFor(() => expect(useStore.getState().terminals.map((x) => x.id)).toEqual(["t1"]));
  });

  it("says Detach for an imported terminal, and disables Review", () => {
    renderTabBar();
    act(() => useStore.setState((s) => ({
      terminals: s.terminals.map((x) => ({ ...x, title: "agent", attachment: { machine: "box", session: "dev" } as typeof x.attachment })),
    })));
    expect(button("Detach agent").title).toBe("Detach terminal (leave program running)");
    expect(button("Review")).toBeDisabled();
  });
});

describe("TabBar scrolling", () => {
  const scrolled = vi.fn(function (this: Element, _options?: unknown) { return this; });
  beforeEach(() => {
    Element.prototype.scrollIntoView = scrolled as unknown as Element["scrollIntoView"];
  });
  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });
  const lastScrolledTab = () => (scrolled.mock.contexts.at(-1) as HTMLElement | undefined)?.dataset.tabid;

  it("scrolls the active tab into view when it changes", () => {
    renderTabBar({ tabs: 12 });
    act(() => useStore.getState().setActiveTab("t12"));
    expect(lastScrolledTab()).toBe("t12");
    // "nearest" both ways: the page itself must not move.
    expect(scrolled).toHaveBeenLastCalledWith({ block: "nearest", inline: "nearest" });
  });

  it("scrolls when a tab opens, but not when another one closes", () => {
    renderTabBar({ tabs: 12 });
    scrolled.mockClear();
    act(() => useStore.getState().closeTab("t5"));
    expect(scrolled).not.toHaveBeenCalled();
    act(() => useStore.setState((s) => ({ terminals: [...s.terminals, { ...s.terminals[0], id: "t13" }] })));
    expect(lastScrolledTab()).toBe("t1");
  });

  it("marks only the edges where tabs are cut off", () => {
    const { container } = renderTabBar({ tabs: 12 });
    const strip = container.querySelector(".tabs-scroll")!;
    const size = (scrollWidth: number, scrollLeft: number) => {
      Object.defineProperties(strip, {
        clientWidth: { configurable: true, value: 200 },
        scrollWidth: { configurable: true, value: scrollWidth },
        scrollLeft: { configurable: true, value: scrollLeft },
      });
      fireEvent.scroll(strip);
      return [strip.hasAttribute("data-clip-start"), strip.hasAttribute("data-clip-end")];
    };
    expect(size(200, 0)).toEqual([false, false]);
    expect(size(900, 0)).toEqual([false, true]);
    expect(size(900, 300)).toEqual([true, true]);
    expect(size(900, 700)).toEqual([true, false]);
  });
});
