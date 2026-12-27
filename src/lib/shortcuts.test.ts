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

  it("uses Cmd only for close and reopen on macOS", () => {
    const mac = defaultShortcuts(true);
    const other = defaultShortcuts(false);
    expect(mac.reopenTerminal).toBe("Meta+Shift+T");
    expect({ ...mac, closeTerminal: "", reopenTerminal: "" }).toEqual({ ...other, closeTerminal: "", reopenTerminal: "" });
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

  it("needs exactly the bound modifiers", () => {
    const b = defaultShortcuts(false);
    expect(matchAction(key("w"), b)).toBeNull();
    expect(matchAction(key("w", { ctrlKey: true, altKey: true }), b)).toBeNull();
    expect(matchAction(key("w", { ctrlKey: true, metaKey: true }), b)).toBeNull();
  });
});
