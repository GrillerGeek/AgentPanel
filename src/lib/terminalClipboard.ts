/**
 * Terminal copy/paste handlers (issue #31: paste was doubled).
 *
 * There must be exactly ONE paste pipeline. The key handler both suppresses
 * the WebView's native paste (`preventDefault()` — xterm's custom-key-handler
 * "return false" alone does NOT cancel the browser default, so the native
 * paste event would fire into xterm's textarea as a second paste) and feeds
 * the clipboard through `pasteToTerminal` (xterm's `term.paste()`), which
 * applies bracketed-paste wrapping before the bytes reach the PTY.
 */

import { pressedKey } from "./shortcuts";

export interface ClipboardDeps {
  isMac: boolean;
  /** Tauri clipboard-manager readText */
  readClipboard: () => Promise<string | null>;
  /** Tauri clipboard-manager writeText */
  writeClipboard: (text: string) => Promise<void>;
  /** xterm term.paste — the single entry point for pasted text */
  pasteToTerminal: (text: string) => void;
  /** Undefined means copying is explicitly unavailable for this renderer. */
  getSelection: () => string | undefined;
  hasSelection: () => boolean;
  clearSelection: () => void;
  /** whether this key press is the shortcut for find at this moment */
  isFind: (e: KeyboardEvent) => boolean;
  /** open the search UI */
  openSearch: () => void;
}

const copySelection = (deps: ClipboardDeps) => {
  const sel = deps.getSelection();
  if (sel) void deps.writeClipboard(sel);
};

const pasteClipboard = (deps: ClipboardDeps) => {
  void deps.readClipboard().then((text) => {
    if (text) deps.pasteToTerminal(text);
  });
};

/** Handler for xterm's attachCustomKeyEventHandler. */
export function makeCopyPasteKeyHandler(deps: ClipboardDeps) {
  return (e: KeyboardEvent): boolean => {
    if (e.type !== "keydown") return true;
    if (deps.isFind(e)) {
      e.preventDefault(); // or the WebView may open a search of its own, or type the key into ours
      deps.openSearch();
      return false;
    }
    // Copy/paste use the platform's primary modifier; require the *other*
    // modifier to be absent so e.g. macOS Ctrl+C still interrupts the shell.
    const copyPasteMod = deps.isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (copyPasteMod && !e.altKey && !e.shiftKey) {
      const key = pressedKey(e).toLowerCase();
      // Copy when text is selected; with no selection, fall through so the
      // shell receives the interrupt — the key that stops a runaway agent.
      if (key === "c") {
        if (deps.hasSelection()) {
          copySelection(deps);
          deps.clearSelection();
          return false;
        }
        return true;
      }
      if (key === "v") {
        e.preventDefault();
        pasteClipboard(deps);
        return false;
      }
    }
    return true;
  };
}

/**
 * Right-click follows the Windows-console "QuickEdit" model: copy the
 * selection if there is one, otherwise paste. Prevent the default so the
 * webview doesn't clear the selection or show its own context menu.
 */
export function makeContextMenuHandler(deps: ClipboardDeps) {
  return (e: MouseEvent): void => {
    e.preventDefault();
    if (deps.hasSelection()) {
      copySelection(deps);
      deps.clearSelection();
    } else {
      pasteClipboard(deps);
    }
  };
}

/**
 * Right-click belongs to the terminal, not the app. When an app enables mouse
 * tracking (Claude Code does), xterm forwards the right button's press/release
 * to the PTY as mouse reports — and an app that pastes on right-click then
 * pastes a second time on top of the contextmenu handler's paste. Attach this
 * in the CAPTURE phase on xterm's container for mousedown/mouseup: stopping
 * propagation there keeps the event from reaching xterm's own listeners, while
 * the contextmenu event (and its single paste) is unaffected.
 */
export function makeRightButtonGuard(isMouseTracking: () => boolean) {
  return (e: MouseEvent): void => {
    if (e.button === 2 && isMouseTracking()) e.stopPropagation();
  };
}
