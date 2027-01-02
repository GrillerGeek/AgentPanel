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

describe("TabBar status dot", () => {
  it("marks a tab whose agent finished unseen, in words in the tooltip", () => {
    const { container } = renderTabBar({ tabs: 2 });
    act(() => useStore.setState({ agentStatus: { p2: "idle" }, unseenFinished: { p2: true } }));
    const tab = container.querySelector<HTMLElement>("[data-tabid=t2]")!;
    expect(tab.title).toContain("— Finished");
    expect(tab.querySelector(".agent-finished")).not.toBeNull();
    act(() => useStore.getState().setActiveTab("t2"));
    expect(tab.title).toContain("— Idle");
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
  it("says where an agent button starts the agent", () => {
    renderTabBar();
    expect(button("claude")).toHaveAttribute("title", 'Run "claude" in a new terminal, or in this one if it can be reused');
  });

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
    expect(button("Detach agent").title).toMatch(/^Detach terminal, leave program running/);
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

  describe("when the layout changes", () => {
    let observers: { run: () => void; seen: Element[]; stopped: boolean }[] = [];
    beforeEach(() => {
      observers = [];
      vi.stubGlobal("ResizeObserver", class {
        entry;
        constructor(run: () => void) { observers.push((this.entry = { run, seen: [] as Element[], stopped: false })); }
        observe(el: Element) { this.entry.seen.push(el); }
        disconnect() { this.entry.stopped = true; }
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    const place = (el: Element, left: number, right: number) => {
      el.getBoundingClientRect = () => ({ left, right, width: right - left }) as DOMRect;
    };
    const resized = (el: Element) =>
      act(() => observers.filter((o) => !o.stopped && o.seen.includes(el)).forEach((o) => o.run()));
    /** The active tab t1 fully inside a strip 200px wide. */
    const setup = () => {
      const { container } = renderTabBar({ tabs: 12 });
      const strip = container.querySelector(".tabs-scroll")!;
      const tab = container.querySelector("[data-tabid=t1]")!;
      place(strip, 0, 200);
      place(tab, 100, 200);
      scrolled.mockClear();
      return { strip, tab, container };
    };
    const userScrolls = (strip: Element, left: number) => {
      strip.scrollLeft = left;
      fireEvent.scroll(strip);
    };

    it("keeps the whole active tab in view when it grows", () => {
      const { tab } = setup();
      place(tab, 100, 215);
      resized(tab);
      expect(lastScrolledTab()).toBe("t1");
    });

    it("keeps it in view when a status dot arrives on another tab", () => {
      const { tab } = setup();
      place(tab, 115, 215);
      act(() => useStore.setState({ agentStatus: { p2: "running" } }));
      expect(lastScrolledTab()).toBe("t1");
    });

    it("keeps it in view when the strip narrows, even if a scroll event comes first", () => {
      const { strip } = setup();
      place(strip, 0, 150);
      fireEvent.scroll(strip); // late, from our own scrolling: the position is unchanged
      resized(strip);
      expect(lastScrolledTab()).toBe("t1");
    });

    it("leaves the strip alone once the user has scrolled the active tab away", () => {
      const { strip, tab } = setup();
      place(tab, -300, -200);
      userScrolls(strip, 400);
      resized(strip);
      resized(tab);
      expect(scrolled).not.toHaveBeenCalled();
    });

    const size = (strip: Element, clientWidth: number, scrollWidth: number) =>
      Object.defineProperties(strip, {
        clientWidth: { configurable: true, value: clientWidth },
        scrollWidth: { configurable: true, value: scrollWidth },
      });

    it.each([
      ["the strip", 240, 900],
      ["its content", 200, 860],
    ])("keeps it in view when a new width of %s moves the scroll position", (_, clientWidth, scrollWidth) => {
      const { strip, tab } = setup();
      size(strip, 200, 900);
      userScrolls(strip, 700); // t1 is still in view
      scrolled.mockClear();
      size(strip, clientWidth, scrollWidth);
      place(tab, -20, 80);
      strip.scrollLeft = 660; // the browser's doing: the old position no longer exists
      fireEvent.scroll(strip);
      expect(lastScrolledTab()).toBe("t1");
    });

    it("does not pull the user back when a new width moves the scroll position", () => {
      const { strip, tab } = setup();
      size(strip, 200, 900);
      resized(strip);
      place(tab, -300, -200);
      userScrolls(strip, 700);
      size(strip, 240, 900);
      place(tab, 0, 100); // moved into view, but not by the user
      userScrolls(strip, 660);
      place(tab, -20, 80);
      resized(strip);
      act(() => useStore.setState({ agentStatus: { p2: "running" } }));
      expect(scrolled).not.toHaveBeenCalled();
    });

    it("still notices the user scrolling right after a resize", () => {
      const { strip, tab } = setup();
      size(strip, 240, 900);
      resized(strip);
      place(tab, -300, -200);
      userScrolls(strip, 400);
      resized(strip);
      expect(scrolled).not.toHaveBeenCalled();
    });

    it("does not pull the user back when a render comes before the scroll event", () => {
      const { strip, tab } = setup();
      place(tab, -300, -200);
      strip.scrollLeft = 400;
      act(() => useStore.setState({ agentStatus: { p2: "running" } }));
      fireEvent.scroll(strip);
      expect(scrolled).not.toHaveBeenCalled();
    });

    it("does not rebuild its observers on every render", () => {
      setup();
      const before = observers.length;
      act(() => useStore.setState({ agentStatus: { p2: "idle" } }));
      act(() => useStore.setState({ agentStatus: { p2: "running" } }));
      expect(observers).toHaveLength(before);
    });

    it("observes the agent buttons again after they come back", () => {
      const { container } = setup();
      const commands = useStore.getState().settings.agentCommands;
      const setCommands = (agentCommands: string[]) =>
        act(() => useStore.setState((s) => ({ settings: { ...s.settings, agentCommands } })));
      setCommands([]);
      setCommands(commands);
      const agents = container.querySelector(".agent-launchers")!;
      expect(observers.filter((o) => !o.stopped && o.seen.includes(agents))).toHaveLength(1);
    });
  });

  it.each([".tabs-scroll", ".agent-launchers"])("turns a vertical wheel sideways over a cut-off %s", (selector) => {
    const strip = renderTabBar({ tabs: 12 }).container.querySelector(selector)!;
    Object.defineProperty(strip, "clientWidth", { configurable: true, value: 200 });
    // fireEvent returns false when the default was prevented
    expect(fireEvent.wheel(strip, { deltaY: 50 })).toBe(true);
    expect(strip.scrollLeft).toBe(0); // it all fits
    Object.defineProperty(strip, "scrollWidth", { configurable: true, value: 900 });
    expect(fireEvent.wheel(strip, { deltaY: 50 })).toBe(false);
    expect(strip.scrollLeft).toBe(50);
    // Trackpad swipes and zoom gestures stay with the browser.
    expect(fireEvent.wheel(strip, { deltaX: 30, deltaY: 5 })).toBe(true);
    expect(fireEvent.wheel(strip, { deltaY: 50, ctrlKey: true })).toBe(true);
    expect(strip.scrollLeft).toBe(50);
  });
});
