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
  | "zoomIn"
  | "zoomOut"
  | "zoomReset"
  | "quickOpen"
  | "palette";

/**
 * Bindings are written as modifiers then a `KeyboardEvent.key`, e.g. "Ctrl+Shift+T".
 *
 * The key itself can be "+" too, as in "Alt++".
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
    zoomIn: isMac ? "Meta+=" : "Ctrl+=",
    zoomOut: isMac ? "Meta+-" : "Ctrl+-",
    zoomReset: isMac ? "Meta+0" : "Ctrl+0",
    quickOpen: "Ctrl+P",
    palette: "Ctrl+Shift+P",
  };
}

type KeyPress = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"> & { code?: string };

/**
 * Modifiers must match exactly; the key ignores case, so Shift and Caps Lock don't matter to it.
 *
 * "+" also counts as "=", with or without Shift: it shares that key on some keyboards, and has
 * one of its own on others and on the numeric keypad. With Cmd, macOS reports Shift+= as "=";
 * the code tells it from a "=" on another key, such as the German Shift+0.
 */
function matches(e: KeyPress, binding: string): boolean {
  const key = binding.endsWith("+") ? "+" : binding.slice(binding.lastIndexOf("+") + 1);
  const parts = binding.slice(0, -key.length).split("+");
  const isPlus = (e.key === "+" || (e.key === "=" && e.shiftKey && e.code === "Equal")) && (key === "+" || key === "=");
  return (
    (isPlus || e.key.toLowerCase() === key.toLowerCase()) &&
    e.ctrlKey === parts.includes("Ctrl") &&
    e.metaKey === parts.includes("Meta") &&
    (isPlus || e.shiftKey === parts.includes("Shift")) &&
    e.altKey === parts.includes("Alt")
  );
}

/** The action a key press is bound to, or null if it should go to the terminal. */
export function matchAction(e: KeyPress, bindings: Record<ActionId, string>): ActionId | null {
  const find = (press: KeyPress) => (Object.keys(bindings) as ActionId[]).find((id) => matches(press, bindings[id]));
  // Where 0 needs Shift, as in French, its key works with and without. Only if what it types is
  // bound to nothing, neither here nor as Ctrl+1–9.
  const isZero = e.code === "Digit0" && (e.shiftKey ? e.key === "0" : !/^[1-9]$/.test(e.key));
  return find(e) ?? (isZero ? find({ key: "0", shiftKey: false, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey }) : undefined) ?? null;
}
