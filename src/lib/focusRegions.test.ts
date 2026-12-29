// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStore } from "../state/store";
import { cycleRegion, focusActiveTerminal, focusShownTab, keepFocusWhenShown, registerPaneFocus } from "./focusRegions";

const unregister: (() => void)[] = [];
const el = (id: string) => document.getElementById(id)!;
const activeId = () => document.activeElement!.id;
const activeRegion = () => document.activeElement!.closest<HTMLElement>("[data-region]")?.dataset.region;

/** A pane whose focus function focuses the field that stands for its terminal. */
const loadPane = (id: string) => { unregister.push(registerPaneFocus(id, () => { el(id).focus(); return true; })); };

/** The named regions with two buttons each, except the terminal, which has panes p1 and p2. */
function mountRegions(names: string[]) {
  document.body.innerHTML = names.map((name) => `<div data-region="${name}">${name === "terminal"
    ? ["p1", "p2"].map((p) => `<div data-pane="${p}"><textarea id="${p}"></textarea></div>`).join("")
    : `<button id="${name}1"></button><button id="${name}2"></button>`}</div>`).join("");
  loadPane("p1");
  loadPane("p2");
}
const ALL = ["sidebar", "tabs", "terminal", "panel"];

beforeEach(() => useStore.setState({
  terminals: [{ id: "t1", worktreeId: "/wt", cwd: "/wt", title: "one", panes: [{ id: "p1" }, { id: "p2" }] }],
  activeTabId: "t1",
}));
afterEach(() => {
  unregister.splice(0).forEach((undo) => undo());
  document.body.innerHTML = "";
  useStore.setState({ terminals: [], activeTabId: null });
});

describe("focusActiveTerminal", () => {
  it("focuses the pane that last had the focus, else the first", () => {
    mountRegions(ALL);
    expect(focusActiveTerminal()).toBe(true);
    expect(activeId()).toBe("p1");
    el("p2").focus();
    el("sidebar1").focus();
    focusActiveTerminal();
    expect(activeId()).toBe("p2");
  });

  it("only looks at the active tab", () => {
    mountRegions(ALL);
    const other = vi.fn(() => true);
    unregister.push(registerPaneFocus("p3", other));
    el("p2").focus();
    useStore.setState((s) => ({ terminals: [...s.terminals, { ...s.terminals[0], id: "t2", panes: [{ id: "p3" }] }], activeTabId: "t2" }));
    expect(focusActiveTerminal()).toBe(true);
    expect(other).toHaveBeenCalledOnce();
  });

  it("is false when the pane can't take the focus", () => {
    mountRegions(ALL);
    unregister.push(registerPaneFocus("p1", () => false));
    expect(focusActiveTerminal()).toBe(false);
  });

  it("is false without a terminal, or before it has loaded", () => {
    expect(focusActiveTerminal()).toBe(false);
    useStore.setState({ terminals: [], activeTabId: null });
    expect(focusActiveTerminal()).toBe(false);
  });
});

describe("focusShownTab", () => {
  it("focuses the terminal, but leaves the focus where it is once when asked", () => {
    mountRegions(ALL);
    el("tabs1").focus();
    keepFocusWhenShown("t1");
    focusShownTab();
    expect(activeId()).toBe("tabs1");
    focusShownTab();
    expect(activeId()).toBe("p1");
  });

  it("focuses the terminal if another tab became active, or nothing has the focus", () => {
    mountRegions(ALL);
    el("tabs1").focus();
    keepFocusWhenShown("t2");
    focusShownTab();
    expect(activeId()).toBe("p1");
    el("p1").blur();
    keepFocusWhenShown("t1");
    focusShownTab();
    expect(activeId()).toBe("p1");
  });
});

describe("cycleRegion", () => {
  it("visits messages while there are any", () => {
    mountRegions(["sidebar", "tabs", "terminal", "toasts"]);
    el("p1").focus();
    cycleRegion(1);
    expect(activeRegion()).toBe("toasts");
    document.querySelector("[data-region=toasts]")!.innerHTML = "";
    el("p1").focus();
    cycleRegion(1);
    expect(activeRegion()).toBe("sidebar");
  });

  it("visits the areas in order, both ways, and wraps round", () => {
    mountRegions(ALL);
    el("sidebar1").focus();
    const visit = (direction: 1 | -1) => ALL.map(() => { cycleRegion(direction); return activeRegion(); });
    expect(visit(1)).toEqual(["tabs", "terminal", "panel", "sidebar"]);
    expect(visit(-1)).toEqual(["panel", "terminal", "tabs", "sidebar"]);
  });

  it("skips areas that are closed", () => {
    mountRegions(["sidebar", "tabs", "terminal"]);
    el("p1").focus();
    cycleRegion(1);
    expect(activeRegion()).toBe("sidebar");
  });

  it("skips areas with nothing to focus", () => {
    mountRegions(ALL);
    for (const id of ["tabs1", "tabs2"]) el(id).setAttribute("disabled", "");
    el("sidebar1").focus();
    cycleRegion(1);
    expect(activeRegion()).toBe("terminal");
  });

  it("starts from the terminal when nothing has the focus", () => {
    mountRegions(ALL);
    cycleRegion(1);
    expect(activeRegion()).toBe("panel");
    (document.activeElement as HTMLElement).blur();
    cycleRegion(-1);
    expect(activeRegion()).toBe("tabs");
  });

  it("returns to what last had the focus in an area, or to its first control once that is gone", () => {
    mountRegions(ALL);
    el("tabs2").focus();
    cycleRegion(-1);
    cycleRegion(1);
    expect(activeId()).toBe("tabs2");
    cycleRegion(-1);
    el("tabs2").remove();
    cycleRegion(1);
    expect(activeId()).toBe("tabs1");
  });

  it("does not return to the frame of an area, which a click on its text focuses", () => {
    mountRegions(ALL);
    const frame = document.querySelector<HTMLElement>("[data-region=panel]")!;
    frame.tabIndex = -1;
    el("panel2").focus();
    frame.focus();
    el("p1").focus();
    cycleRegion(1);
    expect(activeId()).toBe("panel2");
  });

  it("goes to the button on the empty screen when there is no terminal", () => {
    useStore.setState({ terminals: [], activeTabId: null });
    document.body.innerHTML = '<div data-region="sidebar"><button id="add"></button></div><div data-region="terminal"><button id="settings"></button></div>';
    el("add").focus();
    cycleRegion(1);
    expect(activeId()).toBe("settings");
  });
});
