import { describe, expect, it } from "vitest";
import { defaultShortcuts, matchAction } from "./shortcuts";

const key = (key: string, mods = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

describe("matchAction", () => {
  it("leaves Ctrl+W to the shell on macOS", () => {
    expect(matchAction(key("w", { ctrlKey: true }), defaultShortcuts(true))).toBeNull();
    expect(matchAction(key("w", { metaKey: true }), defaultShortcuts(true))).toBe("closeTerminal");
    expect(matchAction(key("w", { ctrlKey: true }), defaultShortcuts(false))).toBe("closeTerminal");
  });

  it("separates new from reopen by Shift", () => {
    expect(matchAction(key("T", { ctrlKey: true, shiftKey: true }), defaultShortcuts(false))).toBe("reopenTerminal");
    expect(matchAction(key("t", { ctrlKey: true }), defaultShortcuts(false))).toBe("newTerminal");
  });

  it("uses Cmd only for close, reopen, the next waiting agent and zoom on macOS", () => {
    const mac = defaultShortcuts(true);
    const other = defaultShortcuts(false);
    expect(mac.reopenTerminal).toBe("Meta+Shift+T");
    expect(mac.nextWaiting).toBe("Meta+Shift+A");
    const same = { closeTerminal: "", reopenTerminal: "", nextWaiting: "", zoomIn: "", zoomOut: "", zoomReset: "" };
    expect({ ...mac, ...same }).toEqual({ ...other, ...same });
  });

  it("binds each key once", () => {
    for (const isMac of [true, false]) {
      const keys = Object.values(defaultShortcuts(isMac));
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("goes to the next waiting agent on Ctrl+Shift+A", () => {
    expect(matchAction(key("A", { ctrlKey: true, shiftKey: true }), defaultShortcuts(false))).toBe("nextWaiting");
    expect(matchAction(key("a", { metaKey: true, shiftKey: true }), defaultShortcuts(true))).toBe("nextWaiting");
    expect(matchAction(key("a", { ctrlKey: true }), defaultShortcuts(false))).toBeNull();
  });

  it("moves between areas on F6 and Shift+F6", () => {
    expect(matchAction(key("F6"), defaultShortcuts(false))).toBe("nextRegion");
    expect(matchAction(key("F6", { shiftKey: true }), defaultShortcuts(true))).toBe("prevRegion");
    expect(matchAction(key("F6", { ctrlKey: true }), defaultShortcuts(false))).toBeNull();
  });

  it("ignores letter case, so Caps Lock doesn't change the shortcut", () => {
    expect(matchAction(key("W", { ctrlKey: true }), defaultShortcuts(false))).toBe("closeTerminal");
  });

  it("tells tab and session navigation apart", () => {
    const b = defaultShortcuts(false);
    expect(matchAction(key("Tab", { ctrlKey: true }), b)).toBe("nextTab");
    expect(matchAction(key("Tab", { ctrlKey: true, shiftKey: true }), b)).toBe("prevTab");
    expect(matchAction(key("ArrowDown", { ctrlKey: true, shiftKey: true }), b)).toBe("nextSession");
    expect(matchAction(key("ArrowUp", { ctrlKey: true, shiftKey: true }), b)).toBe("prevSession");
  });

  it.each([
    ["on Windows and Linux", false, { ctrlKey: true }, { metaKey: true }],
    ["on macOS", true, { metaKey: true }, { ctrlKey: true }],
  ])("zooms with =, - and 0 %s", (_, isMac, mods, others) => {
    const b = defaultShortcuts(isMac);
    expect(["=", "-", "0"].map((k) => matchAction(key(k, mods), b))).toEqual(["zoomIn", "zoomOut", "zoomReset"]);
    expect(["=", "+", "-", "0"].map((k) => matchAction(key(k, others), b))).toEqual([null, null, null, null]);
    expect(matchAction(key("+"), b)).toBeNull();
    expect(matchAction(key("+", { ...mods, altKey: true }), b)).toBeNull();
  });

  it("zooms in with + too, where it has a key of its own, on a keypad or with Shift", () => {
    const b = defaultShortcuts(false);
    expect(matchAction(key("+", { ctrlKey: true }), b)).toBe("zoomIn");
    expect(matchAction(key("+", { ctrlKey: true, shiftKey: true }), b)).toBe("zoomIn");
  });

  it("zooms in with Shift and =, which macOS reports as =, but not with = on another key", () => {
    const mac = defaultShortcuts(true);
    expect(matchAction(key("=", { metaKey: true, shiftKey: true, code: "Equal" }), mac)).toBe("zoomIn");
    // Shift+0 on a German keyboard
    expect(matchAction(key("=", { metaKey: true, shiftKey: true, code: "Digit0" }), mac)).toBeNull();
  });

  it("resets zoom with the 0 key where 0 needs Shift, but leaves other characters on it alone", () => {
    const b = defaultShortcuts(false);
    const zero = (k: string, mods = {}) => matchAction(key(k, { ctrlKey: true, code: "Digit0", ...mods }), b);
    expect(zero("à")).toBe("zoomReset"); // French
    expect(zero("0", { shiftKey: true })).toBe("zoomReset");
    expect(zero(")", { shiftKey: true })).toBeNull();
    expect(zero("9")).toBeNull(); // goes to the ninth tab
    expect(zero("-")).toBe("zoomOut");
    expect(zero("à", { altKey: true })).toBeNull();
    expect(zero("à", { ctrlKey: false })).toBeNull();
  });

  it("can bind the key +, although + also joins the parts", () => {
    const b = { ...defaultShortcuts(false), newTerminal: "Alt++", closeTerminal: "+" };
    expect(matchAction(key("+", { altKey: true }), b)).toBe("newTerminal");
    expect(matchAction(key("+"), b)).toBe("closeTerminal");
    expect(matchAction(key("", { altKey: true }), b)).toBeNull();
  });

  it("needs exactly the bound modifiers", () => {
    const b = defaultShortcuts(false);
    expect(matchAction(key("w"), b)).toBeNull();
    expect(matchAction(key("w", { ctrlKey: true, altKey: true }), b)).toBeNull();
    expect(matchAction(key("w", { ctrlKey: true, metaKey: true }), b)).toBeNull();
  });
});
