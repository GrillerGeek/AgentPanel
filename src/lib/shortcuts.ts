/** What a keyboard shortcut can do. Ctrl+1–9 isn't here: it is nine keys for one action. */
export type ActionId =
  | "newTerminal"
  | "closeTerminal"
  | "reopenTerminal"
  | "nextTab"
  | "prevTab"
  | "nextSession"
  | "prevSession"
  | "nextWaiting"
  | "nextRegion"
  | "prevRegion"
  | "quickOpen"
  | "palette";

/**
 * Bindings are written as modifiers then a `KeyboardEvent.key`, e.g. "Ctrl+Shift+T".
 *
 * On macOS closing uses Cmd, because the shell needs Ctrl+W to delete a word.
 */
export function defaultShortcuts(isMac: boolean): Record<ActionId, string> {
  return {
    newTerminal: "Ctrl+T",
    closeTerminal: isMac ? "Meta+W" : "Ctrl+W",
    reopenTerminal: isMac ? "Meta+Shift+T" : "Ctrl+Shift+T",
    nextTab: "Ctrl+Tab",
    prevTab: "Ctrl+Shift+Tab",
    nextSession: "Ctrl+Shift+ArrowDown",
    prevSession: "Ctrl+Shift+ArrowUp",
    nextWaiting: isMac ? "Meta+Shift+A" : "Ctrl+Shift+A",
    nextRegion: "F6",
    prevRegion: "Shift+F6",
    quickOpen: "Ctrl+P",
    palette: "Ctrl+Shift+P",
  };
}

type KeyPress = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

/** Modifiers must match exactly; the key ignores case, so Shift and Caps Lock don't matter to it. */
function matches(e: KeyPress, binding: string): boolean {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  return (
    e.key.toLowerCase() === key.toLowerCase() &&
    e.ctrlKey === parts.includes("Ctrl") &&
    e.metaKey === parts.includes("Meta") &&
    e.shiftKey === parts.includes("Shift") &&
    e.altKey === parts.includes("Alt")
  );
}

/** The action a key press is bound to, or null if it should go to the terminal. */
export function matchAction(e: KeyPress, bindings: Record<ActionId, string>): ActionId | null {
  return (Object.keys(bindings) as ActionId[]).find((id) => matches(e, bindings[id])) ?? null;
}
