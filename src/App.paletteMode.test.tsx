// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";

const platform = vi.hoisted(() => ({ IS_MAC: false, IS_WINDOWS: true }));
vi.mock("./lib/platform", () => platform);

import { paletteModeForKey } from "./App";
import { useStore } from "./state/store";

// A new object, so that the shortcuts are worked out again for the platform.
const shortcuts = (changed = {}) => useStore.getState().updateSettings({ shortcuts: { ...changed } });
afterEach(() => {
  platform.IS_MAC = false;
  shortcuts();
});

const ev = (over: Partial<KeyboardEvent>): KeyboardEvent =>
  ({ key: "p", ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, ...over }) as KeyboardEvent;

describe("paletteModeForKey", () => {
  it("maps Ctrl+P to file mode", () => {
    expect(paletteModeForKey(ev({}))).toBe("files");
  });

  it("maps Ctrl+Shift+P to command mode", () => {
    expect(paletteModeForKey(ev({ shiftKey: true, key: "P" }))).toBe("commands");
  });

  it("uses Cmd on macOS, and leaves Ctrl to the shell", () => {
    platform.IS_MAC = true;
    shortcuts();
    const cmd = { ctrlKey: false, metaKey: true };
    expect(paletteModeForKey(ev(cmd))).toBe("files");
    expect(paletteModeForKey(ev({ ...cmd, shiftKey: true }))).toBe("commands");
    expect(paletteModeForKey(ev({}))).toBeNull();
    expect(paletteModeForKey(ev({ shiftKey: true }))).toBeNull();
  });

  it("follows a change at once", () => {
    shortcuts({ quickOpen: "Ctrl+K", palette: "" });
    expect(paletteModeForKey(ev({ key: "k" }))).toBe("files");
    expect(paletteModeForKey(ev({}))).toBeNull();
    expect(paletteModeForKey(ev({ shiftKey: true }))).toBeNull();
  });

  it("ignores plain P", () => {
    expect(paletteModeForKey(ev({ ctrlKey: false }))).toBeNull();
  });

  it("ignores Ctrl+Alt+P so it can't shadow an OS or terminal binding", () => {
    expect(paletteModeForKey(ev({ altKey: true }))).toBeNull();
  });

  it("ignores Ctrl+Meta+P", () => {
    expect(paletteModeForKey(ev({ metaKey: true }))).toBeNull();
  });

  it("is case-insensitive", () => {
    expect(paletteModeForKey(ev({ key: "P" }))).toBe("files");
    expect(paletteModeForKey(ev({ key: "p", shiftKey: true }))).toBe("commands");
  });
});
