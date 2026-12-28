/**
 * Paste-capable writers for every live terminal pane, in a plain module-level
 * Map — NOT in the Zustand store — for the same reason `scrollbackRegistry.ts`
 * keeps its serializers out of the store: this must be reachable from
 * `store.ts` (which lives outside React), and a pane's writer is an imperative
 * handle onto a live xterm instance, not serializable UI state.
 *
 * This is a separate registry from `scrollbackRegistry.ts` on purpose: that one
 * lives for the lifetime of the pane and is read on a snapshot/flush cadence,
 * while this one exists purely so `sendReviewToAgent` can hand text to
 * `term.paste()` — a different lifetime, a different purpose, and mixing the
 * two would make either one harder to reason about.
 */
const writers = new Map<string, { write: (text: string) => void } & PaneTerminal>();

interface PaneTerminal {
  focus?: () => void;
  /** Undefined when the terminal can't tell. */
  bracketedPaste?: () => boolean | undefined;
}

/** `write` must throw when the terminal can't take the text. */
export function registerPaneWriter(paneId: string, write: (text: string) => void, terminal: PaneTerminal = {}): void {
  writers.set(paneId, { ...terminal, write });
}

export function unregisterPaneWriter(paneId: string): void {
  writers.delete(paneId);
}

/**
 * Paste `text` into the pane's terminal via its registered writer (`term.paste`),
 * so bracketed paste is honored exactly like a real clipboard paste — never a
 * raw `pty_write`, which would be interpreted as keystrokes (see terminalClipboard.ts).
 *
 * Returns `false` (rather than throwing) when there is no live writer for the
 * pane, or the writer itself throws (e.g. the terminal disposed mid-call), so
 * callers can fall back to a user-facing toast instead of an unhandled error.
 */
export function pasteToPane(paneId: string, text: string): boolean {
  const writer = writers.get(paneId);
  if (!writer) return false;
  try {
    writer.write(text);
    return true;
  } catch {
    return false;
  }
}

/** Whether the program in the pane has bracketed paste on. Without it, every line
 *  break in pasted text is an Enter. Undefined when that isn't known. */
export function bracketedPaste(paneId: string): boolean | undefined {
  return writers.get(paneId)?.bracketedPaste?.();
}

/** Put the keyboard focus in the pane's terminal, if it is there. */
export function focusPane(paneId: string): void {
  writers.get(paneId)?.focus?.();
}

/** Runs a command in the shell of a local pane, for as long as that is connected. */
const shells = new Map<string, (command: string) => void>();

export function registerPaneShell(paneId: string, run: (command: string) => void): void {
  shells.set(paneId, run);
}

export function unregisterPaneShell(paneId: string): void {
  shells.delete(paneId);
}

/**
 * Run `command` in the pane's own shell, as if typed there with Enter, and focus
 * the terminal. Only for a shell at an empty prompt. Returns `false` when the
 * shell isn't connected. `true` means that the command was sent to a connected
 * shell, not that it arrived or ran: the terminal reports a failed write itself.
 */
export function runInPane(paneId: string, command: string): boolean {
  const run = shells.get(paneId);
  if (!run) return false;
  run(command);
  return true;
}
