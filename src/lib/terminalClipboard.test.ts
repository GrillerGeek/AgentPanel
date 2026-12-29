import { describe, it, expect, vi } from "vitest";
import {
  makeCopyPasteKeyHandler,
  makeContextMenuHandler,
  makeRightButtonGuard,
} from "./terminalClipboard";

// Issue #31: paste doubled. The custom key handler must BOTH suppress the
// WebView's native paste (preventDefault) and be the only paste pipeline
// (exactly one term.paste call, never a raw pty_write).

function keyEvent(overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    type: "keydown",
    key: "v",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    preventDefault: vi.fn(),
    ...overrides,
  } as unknown as KeyboardEvent;
}

function makeDeps(overrides: Partial<Parameters<typeof makeCopyPasteKeyHandler>[0]> = {}) {
  return {
    isMac: false,
    readClipboard: vi.fn().mockResolvedValue("CLIP"),
    writeClipboard: vi.fn().mockResolvedValue(undefined),
    pasteToTerminal: vi.fn(),
    getSelection: vi.fn().mockReturnValue(""),
    hasSelection: vi.fn().mockReturnValue(false),
    clearSelection: vi.fn(),
    isFind: vi.fn().mockReturnValue(false),
    openSearch: vi.fn(),
    ...overrides,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("paste key chord (issue #31)", () => {
  it("Ctrl+V on Windows: prevents the native paste and pastes exactly once via the terminal", async () => {
    const deps = makeDeps({ isMac: false });
    const handler = makeCopyPasteKeyHandler(deps);
    const e = keyEvent({ ctrlKey: true });

    const result = handler(e);
    await flush();

    expect(result).toBe(false); // xterm must not process the chord
    expect(e.preventDefault).toHaveBeenCalled(); // native WebView paste suppressed
    expect(deps.pasteToTerminal).toHaveBeenCalledTimes(1);
    expect(deps.pasteToTerminal).toHaveBeenCalledWith("CLIP");
  });

  it("Cmd+V on macOS: prevents the native paste and pastes exactly once", async () => {
    const deps = makeDeps({ isMac: true });
    const handler = makeCopyPasteKeyHandler(deps);
    const e = keyEvent({ metaKey: true });

    const result = handler(e);
    await flush();

    expect(result).toBe(false);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(deps.pasteToTerminal).toHaveBeenCalledTimes(1);
  });

  it("macOS Ctrl+V (not Cmd) falls through to the shell untouched", async () => {
    const deps = makeDeps({ isMac: true });
    const handler = makeCopyPasteKeyHandler(deps);
    const e = keyEvent({ ctrlKey: true });

    expect(handler(e)).toBe(true);
    await flush();
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(deps.pasteToTerminal).not.toHaveBeenCalled();
  });

  it("empty clipboard pastes nothing", async () => {
    const deps = makeDeps({ readClipboard: vi.fn().mockResolvedValue("") });
    const handler = makeCopyPasteKeyHandler(deps);
    handler(keyEvent({ ctrlKey: true }));
    await flush();
    expect(deps.pasteToTerminal).not.toHaveBeenCalled();
  });

  it("Ctrl+C with a selection copies and clears; without a selection falls through as interrupt", async () => {
    const deps = makeDeps({
      hasSelection: vi.fn().mockReturnValue(true),
      getSelection: vi.fn().mockReturnValue("SEL"),
    });
    const handler = makeCopyPasteKeyHandler(deps);
    expect(handler(keyEvent({ ctrlKey: true, key: "c" }))).toBe(false);
    expect(deps.writeClipboard).toHaveBeenCalledWith("SEL");
    expect(deps.clearSelection).toHaveBeenCalled();

    const deps2 = makeDeps({ hasSelection: vi.fn().mockReturnValue(false) });
    const handler2 = makeCopyPasteKeyHandler(deps2);
    expect(handler2(keyEvent({ ctrlKey: true, key: "c" }))).toBe(true);
    expect(deps2.writeClipboard).not.toHaveBeenCalled();
  });
});

describe("find, and other keyboards", () => {
  it("opens the search on its shortcut of the moment, and keeps the key from the page and the shell", () => {
    const deps = makeDeps({ isFind: (e) => e.key === "k" });
    const handler = makeCopyPasteKeyHandler(deps);
    expect(handler(keyEvent({ key: "f", ctrlKey: true }))).toBe(true);
    expect(deps.openSearch).not.toHaveBeenCalled();
    const e = keyEvent({ key: "k", ctrlKey: true });
    expect(handler(e)).toBe(false);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(deps.openSearch).toHaveBeenCalledOnce();
  });

  it("pastes with the V key of a Russian keyboard", async () => {
    const deps = makeDeps();
    expect(makeCopyPasteKeyHandler(deps)(keyEvent({ key: "м", code: "KeyV", ctrlKey: true }))).toBe(false);
    await flush();
    expect(deps.pasteToTerminal).toHaveBeenCalledExactlyOnceWith("CLIP");
  });
});

describe("right-click QuickEdit (issue #31)", () => {
  it("with no selection: suppresses the menu and pastes exactly once via the terminal", async () => {
    const deps = makeDeps();
    const handler = makeContextMenuHandler(deps);
    const e = { preventDefault: vi.fn() } as unknown as MouseEvent;

    handler(e);
    await flush();

    expect(e.preventDefault).toHaveBeenCalled();
    expect(deps.pasteToTerminal).toHaveBeenCalledTimes(1);
    expect(deps.pasteToTerminal).toHaveBeenCalledWith("CLIP");
  });

  it("with a selection: copies instead of pasting", async () => {
    const deps = makeDeps({
      hasSelection: vi.fn().mockReturnValue(true),
      getSelection: vi.fn().mockReturnValue("SEL"),
    });
    const handler = makeContextMenuHandler(deps);
    handler({ preventDefault: vi.fn() } as unknown as MouseEvent);
    await flush();

    expect(deps.writeClipboard).toHaveBeenCalledWith("SEL");
    expect(deps.pasteToTerminal).not.toHaveBeenCalled();
  });
});

// Right-click pasted twice in Claude Code: with mouse tracking on, xterm also
// forwarded the right button to the app, which pasted on its own.
describe("right-button guard", () => {
  const mouseEvent = (button: number) =>
    ({ button, stopPropagation: vi.fn() }) as unknown as MouseEvent;

  it("swallows right-button press/release while the app tracks the mouse", () => {
    const guard = makeRightButtonGuard(() => true);
    const e = mouseEvent(2);
    guard(e);
    expect(e.stopPropagation).toHaveBeenCalled();
  });

  it("leaves right-clicks alone when the app isn't tracking the mouse", () => {
    const guard = makeRightButtonGuard(() => false);
    const e = mouseEvent(2);
    guard(e);
    expect(e.stopPropagation).not.toHaveBeenCalled();
  });

  it("never touches left or middle clicks, even while tracking", () => {
    const guard = makeRightButtonGuard(() => true);
    for (const button of [0, 1]) {
      const e = mouseEvent(button);
      guard(e);
      expect(e.stopPropagation).not.toHaveBeenCalled();
    }
  });
});
