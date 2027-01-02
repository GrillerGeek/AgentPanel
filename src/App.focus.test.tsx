// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { useStore } from "./state/store";

const mocks = vi.hoisted(() => ({ paneFocus: vi.fn() }));
vi.mock("./lib/platform", () => ({ IS_MAC: false, IS_WINDOWS: false }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string) =>
    Promise.resolve(["list_repositories", "list_shells", "list_fonts", "worktree_files"].includes(cmd) ? [] : undefined)),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("./lib/appInfo", () => ({ applyVersionWindowTitle: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./lib/telemetry", () => ({
  initTelemetry: vi.fn().mockResolvedValue(undefined),
  getTelemetryConsent: vi.fn().mockResolvedValue({ consent: "denied" }),
}));
vi.mock("./components/TelemetryBanner", () => ({ TelemetryBanner: () => null }));
// A field in place of the terminal, registered as the real one is.
vi.mock("./Terminal", async () => {
  const { useEffect, useRef } = await import("react");
  const { registerPaneFocus } = await import("./lib/focusRegions");
  return {
    TerminalPane: ({ paneId }: { paneId: string }) => {
      const field = useRef<HTMLTextAreaElement>(null);
      useEffect(() => registerPaneFocus(paneId, () => { mocks.paneFocus(paneId); field.current?.focus(); return true; }), [paneId]);
      return <div data-pane={paneId}><textarea ref={field} aria-label={paneId} /></div>;
    },
  };
});

const s = () => useStore.getState();
const pane = (id: string) => screen.getByRole("textbox", { name: id });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const focus = (el: HTMLElement) => act(() => el.focus());
const f6 = (more = {}) => fireEvent.keyDown(document.activeElement!, { key: "F6", ...more });
const openPalette = async () => {
  fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
  await screen.findByRole("dialog", { name: "Command palette" });
};
const openTabMenu = () => {
  fireEvent.contextMenu(screen.getByText("feature", { selector: ".tab-title" }));
  return screen.getByPlaceholderText("Tab name");
};

beforeEach(async () => {
  Element.prototype.scrollIntoView = vi.fn(); // jsdom has none
  render(<App />);
  // Let startup finish first: it restores the saved session over the tabs.
  await screen.findByText("Nothing to open yet");
  await new Promise((r) => setTimeout(r));
  act(() => useStore.setState({
    terminals: [{ id: "t1", worktreeId: "/wt1", cwd: "/wt1", title: "feature", panes: [{ id: "p1" }, { id: "p2" }] }],
    activeTabId: "t1",
  }));
  await screen.findByRole("textbox", { name: "p1" });
  mocks.paneFocus.mockClear();
});

afterEach(() => {
  if (s().confirmState) s().resolveConfirm(false);
  cleanup();
  useStore.setState({ terminals: [], activeTabId: null, closedTabs: [], notesOpen: false, diffOpen: false });
});

describe("back to the terminal", () => {
  it("after the palette or a rename", async () => {
    await openPalette();
    await userEvent.keyboard("{Escape}");
    expect(mocks.paneFocus).toHaveBeenCalledTimes(1);
    expect(pane("p1")).toHaveFocus();
    await userEvent.clear(openTabMenu());
    await userEvent.keyboard("API{Enter}");
    expect(s().terminals[0].title).toBe("API");
    expect(mocks.paneFocus).toHaveBeenCalledTimes(2);
    expect(pane("p1")).toHaveFocus();
    expect(pane("p1")).toHaveValue(""); // the Enter stayed in the menu
  });

  it.each<[string, () => unknown]>([
    ["Escape", () => userEvent.keyboard("{Escape}")],
    ["a click outside", () => userEvent.click(document.querySelector(".ctx-menu-backdrop")!)],
    ["a colour", () => userEvent.click(screen.getAllByTitle("Set tab color")[0])],
  ])("when %s closes the tab menu, to the pane that had the focus", async (_, close) => {
    focus(pane("p2"));
    openTabMenu();
    await close();
    expect(screen.queryByPlaceholderText("Tab name")).toBeNull();
    expect(pane("p2")).toHaveFocus();
  });

  it("not after the palette if something else had the focus", async () => {
    focus(button("Machines & terminals"));
    await openPalette();
    await userEvent.keyboard("{Escape}");
    expect(button("Machines & terminals")).toHaveFocus();
    expect(mocks.paneFocus).not.toHaveBeenCalled();
  });

  it("after a question whose button is gone", async () => {
    act(() => useStore.setState((st) => ({
      terminals: [...st.terminals, { ...st.terminals[0], id: "t2", title: "other", panes: [{ id: "p3" }] }],
    })));
    focus(button("Close other"));
    act(() => void s().requestConfirm({ message: "Close?" }));
    act(() => s().closeTab("t2"));
    act(() => s().resolveConfirm(true));
    await waitFor(() => expect(pane("p1")).toHaveFocus());
  });

  it.each([["Notes", "notesOpen"], ["Review", "diffOpen"]])("when %s is hidden with the focus inside it", async (name, key) => {
    act(() => useStore.setState({ [key]: true }));
    const panel = await screen.findByRole("complementary", { name });
    focus(panel.querySelector<HTMLElement>("textarea, input")!);
    act(() => useStore.setState({ [key]: false }));
    expect(panel).not.toBeInTheDocument();
    expect(pane("p1")).toHaveFocus();
  });

  it("not when Notes is hidden with the focus elsewhere", () => {
    act(() => useStore.setState({ notesOpen: true }));
    focus(button("Notes"));
    fireEvent.click(button("Notes"));
    expect(button("Notes")).toHaveFocus();
  });
});

describe("a held key that closed something", () => {
  /** Press `key` on what has the focus, then hold it, then press it again. What pane p1 hears. */
  async function hold(key: string, more = {}) {
    const heard: string[] = [];
    pane("p1").addEventListener("keydown", (e) => heard.push(e.repeat ? "repeat" : "press"));
    fireEvent.keyDown(document.activeElement!, { key, ...more });
    await waitFor(() => expect(pane("p1")).toHaveFocus());
    expect(fireEvent.keyDown(pane("p1"), { key, repeat: true })).toBe(false);
    expect(fireEvent.keyDown(pane("p1"), { key, repeat: true })).toBe(false);
    expect(heard).toEqual([]);
    fireEvent.keyUp(pane("p1"), { key });
    fireEvent.keyDown(pane("p1"), { key });
    fireEvent.keyDown(pane("p1"), { key, repeat: true });
    expect(heard).toEqual(["press", "repeat"]);
  }

  it.each(["Enter", "Escape"])("does not reach the terminal after a rename: %s", async (key) => {
    openTabMenu();
    await hold(key);
  });

  it.each(["Enter", "Escape"])("does not reach the terminal after the palette: %s", async (key) => {
    focus(pane("p1"));
    await openPalette();
    await userEvent.keyboard("toggle notes");
    await hold(key);
  });

  it("does not reach the terminal after a button in a dialog", async () => {
    focus(pane("p1"));
    act(() => void s().requestConfirm({ message: "Close?" }));
    const confirm = button("Confirm");
    confirm.addEventListener("keydown", () => confirm.click()); // as the browser does for Enter
    await hold("Enter");
  });
});

describe("closing what has the focus", () => {
  it("goes to the other pane of the split", () => {
    focus(pane("p2"));
    act(() => s().closePane("t1", "p2"));
    expect(pane("p1")).toHaveFocus();
  });

  it("goes to the other pane from the close button too", () => {
    focus(button("Close right pane"));
    act(() => s().closePane("t1", "p2"));
    expect(pane("p1")).toHaveFocus();
  });

  it("goes to the terminal of the tab that becomes active", () => {
    act(() => useStore.setState((st) => ({
      terminals: [{ ...st.terminals[0], id: "t0", panes: [{ id: "p0" }] }, ...st.terminals],
    })));
    focus(pane("p1"));
    act(() => s().closeTab("t1"));
    expect(pane("p0")).toHaveFocus();
  });

  it("leaves the focus alone when it is elsewhere", () => {
    focus(button("Machines & terminals"));
    act(() => s().closePane("t1", "p2"));
    expect(button("Machines & terminals")).toHaveFocus();
  });
});

describe("an open tab menu", () => {
  it("keeps the tab shortcuts from acting behind it, and closes on Escape from anywhere", async () => {
    act(() => useStore.setState((st) => ({
      terminals: [...st.terminals, { ...st.terminals[0], id: "t2", title: "other", panes: [{ id: "p3" }] }],
    })));
    const name = openTabMenu();
    const press = (key: string) => act(async () => void fireEvent.keyDown(document.activeElement!, { key, ctrlKey: true }));
    for (const key of ["w", "t", "Tab"]) await press(key);
    expect(s().confirmState).toBeNull();
    expect(s().terminals.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(s().activeTabId).toBe("t1");
    expect(name).toHaveFocus();
    act(() => name.blur());
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(name).not.toBeInTheDocument();
    await press("Tab");
    expect(s().activeTabId).toBe("t2");
  });
});

describe("F6", () => {
  it("moves between the areas, from inside a terminal too, and keeps the key from the program", () => {
    act(() => useStore.setState({ notesOpen: true }));
    const program = vi.fn();
    pane("p1").addEventListener("keydown", program);
    focus(pane("p1"));
    const area = () => document.activeElement!.closest("[data-region]")?.getAttribute("aria-label");
    const visited = [1, 2, 3, 4].map(() => {
      expect(f6()).toBe(false); // consumed
      return area();
    });
    expect(visited).toEqual(["Notes", "Sidebar", "Tabs", "Terminal"]);
    f6({ shiftKey: true });
    expect(area()).toBe("Tabs");
    expect(program).not.toHaveBeenCalled();
  });

  it("moves once however long it is held", () => {
    focus(pane("p1"));
    f6();
    const at = document.activeElement;
    expect(f6({ repeat: true })).toBe(false);
    expect(at).toHaveFocus();
  });

  it("does nothing while a dialog or the tab menu is open", async () => {
    await openPalette();
    f6();
    expect(screen.getByPlaceholderText(/run a command/)).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    const name = openTabMenu();
    f6();
    expect(name).toHaveFocus();
  });

  it("visits the update notice while it is shown", () => {
    act(() => useStore.setState({ updateStatus: "ready", updateVersion: "9.9.9" }));
    focus(pane("p1"));
    f6();
    expect(button("Later")).toHaveFocus();
    f6();
    expect(document.activeElement!.closest("[data-region]")).toHaveAttribute("aria-label", "Sidebar");
    f6({ shiftKey: true });
    expect(button("Later")).toHaveFocus();
    act(() => useStore.setState({ updateStatus: "idle", updateVersion: null }));
    focus(pane("p1"));
    f6();
    expect(document.activeElement!.closest("[data-region]")).toHaveAttribute("aria-label", "Sidebar");
  });

  it("goes to the next step on the empty screen, with Settings after it", async () => {
    act(() => s().closeTab("t1"));
    focus(button("Machines & terminals"));
    f6();
    expect(button("Add repository")).toHaveFocus();
    await userEvent.tab();
    expect(button("Settings")).toHaveFocus();
  });
});
