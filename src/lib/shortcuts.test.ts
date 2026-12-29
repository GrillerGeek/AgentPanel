import { describe, expect, it } from "vitest";
import {
  ACTIONS, ariaShortcut, bindingOf, checkBinding, defaultShortcuts, formatShortcut, isBenchmarkKey, matchAction, matchTab,
  resolveShortcuts, spokenShortcut, withShortcut,
} from "./shortcuts";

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

  it("uses Cmd on macOS and leaves Ctrl+P to the shell", () => {
    expect(defaultShortcuts(true).quickOpen).toBe("Meta+P");
    expect(matchAction(key("p", { ctrlKey: true }), defaultShortcuts(true))).toBeNull();
  });

  it("leaves Ctrl with T, F, P, Shift+P and 1 to 9 to the shell on macOS, and only there", () => {
    const pressed = (isMac: boolean, mods: object) => [
      ...["t", "f", "p"].map((k) => matchAction(key(k, mods), defaultShortcuts(isMac))),
      matchAction(key("P", { ...mods, shiftKey: true }), defaultShortcuts(isMac)),
      matchTab(key("1", mods), isMac), matchTab(key("9", mods), isMac),
    ];
    const all = ["newTerminal", "find", "quickOpen", "palette", 1, 9];
    expect(pressed(true, { metaKey: true })).toEqual(all);
    expect(pressed(true, { ctrlKey: true })).toEqual(all.map(() => null));
    expect(pressed(false, { ctrlKey: true })).toEqual(all);
    expect(pressed(false, { metaKey: true })).toEqual(all.map(() => null));
  });

  it("keeps Ctrl+Tab, Ctrl+Shift+arrows and F6 on macOS", () => {
    const { nextTab, prevTab, nextSession, prevSession, nextRegion, prevRegion } = defaultShortcuts(false);
    expect(defaultShortcuts(true)).toMatchObject({ nextTab, prevTab, nextSession, prevSession, nextRegion, prevRegion });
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

describe("keyboards that don't type Latin letters", () => {
  const b = defaultShortcuts(false);
  const ctrl = (k: string, code: string, more = {}) => matchAction(key(k, { ctrlKey: true, code, ...more }), b);

  it.each([
    ["Russian", "е", "KeyT"], ["Russian capital", "Е", "KeyT"], ["Greek", "τ", "KeyT"], ["Hebrew", "א", "KeyT"],
  ])("goes by the place of the key: %s", (_, typed, code) => {
    expect(ctrl(typed, code)).toBe("newTerminal");
    expect(ctrl(typed, code, { shiftKey: true })).toBe("reopenTerminal");
  });

  it("goes by the letter where the keyboard types Latin ones, wherever they are", () => {
    expect(ctrl("t", "KeyK")).toBe("newTerminal"); // Dvorak
    expect(ctrl("y", "KeyT")).toBeNull();
    expect(ctrl(",", "KeyW")).toBeNull();
    expect(ctrl("ł", "KeyW")).toBeNull();
  });

  it("does the same when a shortcut is recorded", () => {
    expect(bindingOf(key("л", { ctrlKey: true, code: "KeyK" }))).toBe("Ctrl+K");
    expect(bindingOf(key("х", { ctrlKey: true, code: "BracketLeft" }))).toBe("Ctrl+[");
  });
});

describe("matchTab", () => {
  it("needs only the one modifier, and a digit from 1 to 9", () => {
    expect(matchTab(key("3", { ctrlKey: true }), false)).toBe(3);
    expect(matchTab(key("3", { ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(matchTab(key("0", { ctrlKey: true }), false)).toBeNull();
    expect(matchTab(key("F1", { ctrlKey: true }), false)).toBeNull();
    expect(matchTab(key("3"), false)).toBeNull();
  });
});

describe("bindingOf", () => {
  it("writes a key press the way bindings are saved", () => {
    expect(bindingOf(key("k", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+K");
    expect(bindingOf(key("K", { metaKey: true, altKey: true }))).toBe("Meta+Alt+K");
    expect(bindingOf(key("F5"))).toBe("F5");
    expect(bindingOf(key(" ", { ctrlKey: true }))).toBe("Ctrl+Space");
    expect(bindingOf(key("ArrowUp", { altKey: true }))).toBe("Alt+ArrowUp");
  });

  it.each(["Control", "Shift", "Alt", "Meta", "CapsLock", "Dead", "Process", "Unidentified", "AudioVolumeUp"])("has none for %s alone", (k) => {
    expect(bindingOf(key(k, { ctrlKey: true }))).toBeNull();
  });

  it("has the letter that Option changes on macOS", () => {
    expect(bindingOf(key("†", { metaKey: true, altKey: true, code: "KeyT" }), true)).toBe("Meta+Alt+T");
    expect(bindingOf(key("Dead", { altKey: true, code: "KeyE" }), true)).toBe("Alt+E");
    expect(bindingOf(key("å", { altKey: true, code: "KeyA" }), true)).toBe("Alt+A");
  });

  it("keeps what Alt was pressed with elsewhere, as on a German keyboard, unless it isn't Latin", () => {
    const press = key("ö", { altKey: true, code: "Semicolon" });
    expect(bindingOf(press, false)).toBe("Alt+Ö");
    const b = (palette: string) => ({ ...defaultShortcuts(false), palette });
    expect(matchAction(press, b("Alt+Ö"), false)).toBe("palette");
    expect(matchAction(press, b("Alt+;"), false)).toBeNull();
    expect(bindingOf(key("Dead", { altKey: true, code: "Equal" }), false)).toBeNull();
    expect(bindingOf(key("л", { altKey: true, code: "KeyK" }), false)).toBe("Alt+K");
  });

  it("matches the press it was made from", () => {
    const presses = [
      key("k", { ctrlKey: true, altKey: true }), key("+", { ctrlKey: true, shiftKey: true, code: "Equal" }), key("+", { altKey: true }),
      key("=", { ctrlKey: true, shiftKey: true, code: "Digit0" }), key(" ", { ctrlKey: true }), key("†", { metaKey: true, altKey: true, code: "KeyT" }),
      key("л", { ctrlKey: true, code: "KeyK" }), key("F5", { shiftKey: true }), key("-", { altKey: true }),
    ];
    const none = resolveShortcuts(false, Object.fromEntries(ACTIONS.map((id) => [id, ""])));
    for (const isMac of [true, false]) {
      for (const press of presses) expect(matchAction(press, { ...none, palette: bindingOf(press, isMac)! }, isMac)).toBe("palette");
    }
  });
});

describe("checkBinding", () => {
  it("explains refused bindings", () => {
    const cur = defaultShortcuts(false);
    expect(checkBinding("Ctrl+T", "palette", cur)).toBe("Already used by New terminal.");
    expect(checkBinding("A", "palette", cur)).toBe("Include Ctrl, Alt or Cmd, or use a function key.");
    expect(checkBinding("Ctrl+C", "palette", cur)).toBe("Terminals need this shortcut.");
  });

  const TERMINAL = "Terminals need this shortcut.";
  const SYSTEM = "Your system uses this shortcut.";
  const MODIFIER = "Include Ctrl, Alt or Cmd, or use a function key.";
  const both = ["Ctrl+C", "Ctrl+D", "Ctrl+Z", "Ctrl+V", "Ctrl+Shift+C", "Ctrl+Shift+V", "Ctrl+["];
  const plain = ["Enter", "Escape", "Tab", "Shift+Tab", "ArrowUp", "Shift+A", "1", "Space", "Delete", "Ctrl", "Ctrl+", "Hyper+K", "Ctrl+Ctrl+K", "Ctrl+Nonsense"];
  const check = (binding: string, isMac: boolean, isWindows = !isMac) => checkBinding(binding, "palette", defaultShortcuts(isMac), isMac, isWindows);

  it.each([
    ["macOS", true, TERMINAL, [...both, "Meta+C", "Meta+V", "Meta+X", "Meta+A"]],
    ["Windows", false, TERMINAL, both],
    ["macOS", true, SYSTEM, ["Meta+Q", "Meta+H", "Alt+Meta+H", "Meta+M", "Meta+Tab", "Meta+Space", "Meta+Z", "Meta+Shift+Z", "Ctrl+Meta+F"]],
    ["Windows", false, SYSTEM, ["Alt+F4", "Alt+Tab", "Alt+Space", "Ctrl+Escape", "Meta+K", "Ctrl+Meta+K", "Meta+F5"]],
    ["macOS", true, MODIFIER, plain],
    ["Windows", false, MODIFIER, plain],
    ["macOS", true, "Already used by Select tab.", ["Meta+1", "Meta+9"]],
    ["Windows", false, "Already used by Select tab.", ["Ctrl+1", "Ctrl+9"]],
    ["macOS", true, "Already used by Save comment.", ["Ctrl+Enter", "Meta+Enter"]],
    ["Windows", false, "Already used by Save comment.", ["Ctrl+Enter"]],
    ["macOS", true, "Already used by Tab menu.", ["F2", "Shift+F10", "ContextMenu", "Ctrl+ContextMenu"]],
    ["Windows", false, "Already used by Tab menu.", ["F2", "Shift+F10", "ContextMenu", "Ctrl+ContextMenu"]],
    ["macOS", true, "Already used by Run benchmark.", ["Ctrl+Shift+B"]],
    ["Windows", false, "Already used by Run benchmark.", ["Ctrl+Shift+B"]],
    ["macOS", true, "Option types characters. Include Ctrl or Cmd too.", ["Alt+K", "Alt+Shift+K", "Alt+7"]],
    ["Windows", false, "Ctrl+Alt types characters on some keyboards. Leave one out.", ["Ctrl+Alt+K", "Ctrl+Alt+Shift+K", "Ctrl+Alt+7"]],
    ["macOS", true, null, ["Ctrl+T", "Ctrl+1", "Ctrl+Alt+K", "Meta+Alt+K", "Alt+F5", "Alt+ArrowUp", "F5", "Shift+F5", "Alt+F4", "Meta+Shift+C", "Ctrl+F2", "F10", "Alt+Enter", ""]],
    ["Windows", false, null, ["Alt+K", "Ctrl+Alt+F5", "Ctrl+K", "F5", "Ctrl+Shift+1", "Ctrl+Shift+ArrowLeft", ""]],
  ])("on %s (%#)", (_, isMac, reason, bindings) => {
    for (const binding of bindings) expect([binding, check(binding, isMac)]).toEqual([binding, reason]);
  });

  it("allows Ctrl+Alt with a letter on Linux, where it types nothing", () => {
    expect(check("Ctrl+Alt+K", false, false)).toBeNull();
  });

  it("allows every default, also for the action that has it", () => {
    for (const isMac of [true, false]) {
      const cur = defaultShortcuts(isMac);
      for (const id of ACTIONS) expect(checkBinding(cur[id], id, cur, isMac, !isMac)).toBeNull();
    }
  });

  it("knows that = and + are one key for zooming", () => {
    for (const same of ["Ctrl++", "Ctrl+Shift++", "Ctrl+="]) expect(check(same, false)).toBe("Already used by Zoom in.");
  });
});

describe("resolveShortcuts", () => {
  const resolve = (overrides: unknown, isMac = false) => resolveShortcuts(isMac, overrides as Record<string, string>, !isMac);

  it("puts what was changed on top of the defaults", () => {
    expect(resolve({})).toEqual(defaultShortcuts(false));
    expect(resolve({ palette: "Ctrl+K", find: "" })).toEqual({ ...defaultShortcuts(false), palette: "Ctrl+K", find: "" });
  });

  it.each([
    ["nothing", undefined], ["null", null], ["a text", "Ctrl+K"], ["a list", ["Ctrl+K"]], ["an unknown action", { fly: "Ctrl+K" }],
    ["values that are no text", { palette: 7, find: null, quickOpen: { key: "K" } }],
    ["malformed bindings", { palette: "Ctrl+", find: "K+Ctrl", quickOpen: "Hyper+K", newTerminal: "ctrl+k", zoomIn: "Ctrl+Foo" }],
    ["forbidden bindings", { palette: "Ctrl+C", find: "K", quickOpen: "Meta+K", newTerminal: "Alt+F4", zoomIn: "Ctrl+1", zoomOut: "Ctrl+Shift+B" }],
    ["keys with a fixed use", { palette: "F2", find: "Shift+F10", quickOpen: "Ctrl+Enter", newTerminal: "ContextMenu" }],
  ])("ignores %s in the saved settings", (_, saved) => {
    expect(resolve(saved)).toEqual(defaultShortcuts(false));
  });

  it("lets a change win over the default of another action, which then has none until changed", () => {
    const b = resolve({ palette: "Ctrl+F" });
    expect(b).toMatchObject({ palette: "Ctrl+F", find: "" });
    expect(matchAction(key("f", { ctrlKey: true }), b)).toBe("palette");
    expect(resolve({ palette: "Ctrl+F", find: "Ctrl+K" }).find).toBe("Ctrl+K");
  });

  it("can swap two defaults, and binds a key saved twice once", () => {
    expect(resolve({ palette: "Ctrl+F", find: "Ctrl+Shift+P" })).toMatchObject({ palette: "Ctrl+F", find: "Ctrl+Shift+P" });
    expect(resolve({ newTerminal: "Ctrl+K", palette: "Ctrl+K" })).toMatchObject({ palette: "Ctrl+K", newTerminal: "Ctrl+T" });
  });

  it("matches nothing for an action without a shortcut", () => {
    expect(matchAction(key(""), resolve({ find: "" }))).toBeNull();
  });
});

describe("showing shortcuts", () => {
  it("prints shortcuts the way each system does", () => expect(formatShortcut("Meta+Shift+P", true)).toBe("⇧⌘P"));

  it.each([
    ["Meta+Alt+Shift+Ctrl+K", "⌃⌥⇧⌘K", "Ctrl+Alt+Shift+Win+K", "Command Control Option Shift K"],
    ["Ctrl+Shift+ArrowDown", "⌃⇧↓", "Ctrl+Shift+↓", "Control Shift Down arrow"],
    ["Ctrl+ArrowLeft", "⌃←", "Ctrl+←", "Control Left arrow"],
    ["Meta+=", "⌘+", "Win++", "Command Plus"],
    ["Ctrl+-", "⌃-", "Ctrl+-", "Control Minus"],
    ["Alt++", "⌥+", "Alt++", "Option Plus"],
    ["Shift+F6", "⇧F6", "Shift+F6", "Shift F6"],
    ["Escape", "Esc", "Esc", "Escape"],
    ["", "", "", ""],
  ])("shows and speaks %s", (binding, mac, other, spoken) => {
    expect(formatShortcut(binding, true)).toBe(mac);
    expect(formatShortcut(binding, false)).toBe(other);
    expect(spokenShortcut(binding, true)).toBe(spoken);
  });

  it("speaks like it looks elsewhere, but with words for symbols", () => {
    expect(spokenShortcut("Ctrl+Shift+P", false)).toBe("Ctrl+Shift+P");
    expect(spokenShortcut("Ctrl+=", false)).toBe("Ctrl+Plus");
    expect(spokenShortcut("Ctrl+Shift+ArrowUp", false)).toBe("Ctrl+Shift+Up arrow");
  });

  it.each([
    [",", "Comma"], [".", "Period"], [";", "Semicolon"], ["'", "Apostrophe"], ["[", "Left bracket"], ["]", "Right bracket"],
    ["\\", "Backslash"], ["/", "Slash"], ["`", "Backtick"], ["ContextMenu", "Menu key"],
  ])("has a word for %s", (k, word) => {
    expect(spokenShortcut(`Alt+${k}`, false)).toBe(`Alt+${word}`);
    expect(spokenShortcut(`Meta+${k}`, true)).toBe(`Command ${word}`);
  });

  it("adds a shortcut to a tooltip only if there is one", () => {
    expect(withShortcut("New terminal", "Meta+T", true)).toBe("New terminal (⌘T)");
    expect(withShortcut("New terminal", "", true)).toBe("New terminal");
  });

  it("writes aria-keyshortcuts as ARIA wants them", () => {
    expect(ariaShortcut("Ctrl+Shift+A")).toBe("Control+Shift+A");
    expect(ariaShortcut("Alt++")).toBe("Alt+Plus");
    expect(ariaShortcut("")).toBeUndefined();
  });
});

it("runs the benchmark only on exactly Ctrl+Shift+B", () => {
  expect(isBenchmarkKey(key("B", { ctrlKey: true, shiftKey: true }))).toBe(true);
  expect(isBenchmarkKey(key("B", { ctrlKey: true, shiftKey: true, altKey: true }))).toBe(false);
});
