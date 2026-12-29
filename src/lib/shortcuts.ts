import { IS_MAC, IS_WINDOWS } from "./platform";

/** What a keyboard shortcut can do, with its name in Settings and in the order shown there.
 *  Selecting a tab isn't here: it is nine fixed keys for one action (see matchTab). */
export const ACTION_LABELS = {
  palette: "Command palette",
  quickOpen: "Quick open",
  find: "Find in terminal",
  newTerminal: "New terminal",
  closeTerminal: "Close terminal",
  reopenTerminal: "Reopen closed terminal",
  nextTab: "Next tab",
  prevTab: "Previous tab",
  nextSession: "Next session",
  prevSession: "Previous session",
  nextWaiting: "Next agent that needs you",
  nextRegion: "Next area",
  prevRegion: "Previous area",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomReset: "Reset zoom",
};
export type ActionId = keyof typeof ACTION_LABELS;
export const ACTIONS = Object.keys(ACTION_LABELS) as ActionId[];

/** The shortcut of every action; "" for one that has none. */
export type Shortcuts = Record<ActionId, string>;

/**
 * Bindings are written as modifiers then a `KeyboardEvent.key`, e.g. "Ctrl+Shift+T".
 * "Meta" is Cmd or the Windows key.
 *
 * The key itself can be "+" too, as in "Alt++".
 *
 * On macOS most use Cmd, because the shell needs Ctrl+W, Ctrl+T, Ctrl+P and Ctrl+F.
 */
export function defaultShortcuts(isMac: boolean): Shortcuts {
  const mod = isMac ? "Meta" : "Ctrl";
  return {
    palette: `${mod}+Shift+P`,
    quickOpen: `${mod}+P`,
    find: `${mod}+F`,
    newTerminal: `${mod}+T`,
    closeTerminal: `${mod}+W`,
    reopenTerminal: `${mod}+Shift+T`,
    nextTab: "Ctrl+Tab",
    prevTab: "Ctrl+Shift+Tab",
    nextSession: "Ctrl+Shift+ArrowDown",
    prevSession: "Ctrl+Shift+ArrowUp",
    nextWaiting: `${mod}+Shift+A`,
    nextRegion: "F6",
    prevRegion: "Shift+F6",
    zoomIn: `${mod}+=`,
    zoomOut: `${mod}+-`,
    zoomReset: `${mod}+0`,
  };
}

/** The nine keys that select a tab, as one shortcut to show. */
export const tabKeys = (isMac: boolean) => (isMac ? "Meta+1–9" : "Ctrl+1–9");
/** Runs the performance benchmark. Not shown in the app. */
const BENCHMARK = "Ctrl+Shift+B";

type KeyPress = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"> & { code?: string };

/** Keys that type a letter on some keyboards, but not on a Latin one. */
const PUNCTUATION: Record<string, string> = {
  BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Backquote: "`", Space: "Space",
};

/**
 * What was typed. Where that is a letter that isn't Latin, as on a Russian keyboard, or what
 * Option made of a key on macOS, it is what the key types on a US keyboard, as in other apps.
 * Latin letters are otherwise never looked up: Dvorak and others have them in other places.
 */
export function pressedKey({ key, code = "", altKey }: Pick<KeyPress, "key" | "code" | "altKey">, isMac = IS_MAC): string {
  const notLatin = /^\p{L}$/u.test(key) && !/^\p{Script=Latin}$/u.test(key);
  const byOption = isMac && altKey && (key === "Dead" || /^[^\x20-\x7e]$/u.test(key));
  const typed = key === " " ? "Space" : key;
  return notLatin || byOption ? /^(?:Key|Digit)(.)$/.exec(code)?.[1] ?? PUNCTUATION[code] ?? typed : typed;
}

/** "+" shares a key with "=" on some keyboards, and has one of its own on others and on the
 *  numeric keypad. With Cmd, macOS reports Shift+= as "="; the code tells it from a "=" on
 *  another key, such as the German Shift+0. */
const isPlus = (e: KeyPress) => e.key === "+" || (e.key === "=" && e.shiftKey && e.code === "Equal");

/** Modifiers must match exactly; the key ignores case, so Shift and Caps Lock don't matter to it.
 *  "+" also counts as "=", with or without Shift. */
function matches(e: KeyPress, binding: string, isMac = IS_MAC): boolean {
  if (!binding) return false;
  const key = binding.endsWith("+") ? "+" : binding.slice(binding.lastIndexOf("+") + 1);
  const parts = binding.slice(0, -key.length).split("+");
  const plus = isPlus(e) && (key === "+" || key === "=");
  return (
    (plus || pressedKey(e, isMac).toLowerCase() === key.toLowerCase()) &&
    e.ctrlKey === parts.includes("Ctrl") &&
    e.metaKey === parts.includes("Meta") &&
    (plus || e.shiftKey === parts.includes("Shift")) &&
    e.altKey === parts.includes("Alt")
  );
}

/** The action a key press is bound to, or null if it should go to the terminal. */
export function matchAction(e: KeyPress, bindings: Shortcuts, isMac = IS_MAC): ActionId | null {
  const find = (press: KeyPress) => (Object.keys(bindings) as ActionId[]).find((id) => matches(press, bindings[id], isMac));
  // Where 0 needs Shift, as in French, its key works with and without. Only if what it types is
  // bound to nothing, neither here nor to select a tab.
  const isZero = e.code === "Digit0" && (e.shiftKey ? e.key === "0" : !/^[1-9]$/.test(e.key));
  return find(e) ?? (isZero ? find({ key: "0", shiftKey: false, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey }) : undefined) ?? null;
}

/** The number of the tab, from 1, that a key press selects, or null. */
export function matchTab(e: KeyPress, isMac: boolean): number | null {
  const [mod, other] = isMac ? [e.metaKey, e.ctrlKey] : [e.ctrlKey, e.metaKey];
  return mod && !other && !e.altKey && !e.shiftKey && /^[1-9]$/.test(e.key) ? Number(e.key) : null;
}

export const isBenchmarkKey = (e: KeyPress) => matches(e, BENCHMARK);

const NAMED_KEY = /^(?:F(?:[1-9]|1\d|2[0-4])|Arrow(?:Up|Down|Left|Right)|Enter|Escape|Tab|Space|Backspace|Delete|Insert|Home|End|PageUp|PageDown|ContextMenu)$/;
const isKey = (key: string) => /^[^\s\p{C}]$/u.test(key) || NAMED_KEY.test(key);

/** The binding for a key press, or null if it can't be one, such as a modifier alone. */
export function bindingOf(e: KeyPress, isMac = IS_MAC): string | null {
  const plus = isPlus(e);
  const typed = plus ? "=" : pressedKey(e, isMac);
  if (!isKey(typed)) return null;
  const upper = typed.toUpperCase();
  return [
    e.ctrlKey && "Ctrl", e.metaKey && "Meta", e.altKey && "Alt", e.shiftKey && !plus && "Shift",
    [...upper].length === 1 ? upper : typed, // not "ß", which becomes two letters
  ].filter(Boolean).join("+");
}

/** Null if it is not written as a binding should be. */
function parse(binding: string): { mods: string[]; key: string } | null {
  const [, prefix, key] = /^((?:(?:Ctrl|Meta|Alt|Shift)\+)*)(.+)$/u.exec(binding) ?? [];
  if (!key || !isKey(key)) return null;
  const mods = prefix.split("+").filter(Boolean);
  return new Set(mods).size === mods.length ? { mods, key } : null;
}

/** Whether one key press could match both. */
function sameKeys(a: string, b: string): boolean {
  const normal = (binding: string) => {
    const { mods = [], key = "" } = parse(binding) ?? {};
    const plus = key === "+" || key === "=";
    return [...mods.filter((mod) => !plus || mod !== "Shift").sort(), plus ? "=" : key.toLowerCase()].join(" ");
  };
  return normal(a) === normal(b);
}

const inUse = (name: string) => `Already used by ${name}.`;

/** Why no action can have this shortcut, or null if one can. */
function refusal(binding: string, isMac: boolean, isWindows: boolean): string | null {
  const parsed = parse(binding);
  const mods = parsed?.mods ?? [];
  const [ctrl, meta, alt] = ["Ctrl", "Meta", "Alt"].map((mod) => mods.includes(mod));
  const isOneOf = (...bindings: string[]) => bindings.some((b) => sameKeys(b, binding));
  if (parsed?.key === "ContextMenu" || isOneOf("F2", "Shift+F10")) return inUse("Tab menu"); // see TabBar
  if (!parsed || (!ctrl && !meta && !alt && !/^F\d/.test(parsed.key))) {
    return "Include Ctrl, Alt or Cmd, or use a function key.";
  }
  if (
    isOneOf("Ctrl+C", "Ctrl+D", "Ctrl+Z", "Ctrl+V", "Ctrl+Shift+C", "Ctrl+Shift+V", "Ctrl+[") ||
    (isMac && isOneOf("Meta+C", "Meta+V", "Meta+X", "Meta+A"))
  ) return "Terminals need this shortcut.";
  // On macOS also the keys of the app's menu (see macos_menu in lib.rs), which gets them first.
  if (isMac
    ? isOneOf("Meta+Q", "Meta+H", "Alt+Meta+H", "Meta+M", "Meta+Tab", "Meta+Space", "Meta+Z", "Meta+Shift+Z", "Ctrl+Meta+F")
    : meta || isOneOf("Alt+F4", "Alt+Tab", "Alt+Space", "Ctrl+Escape")) {
    return "Your system uses this shortcut.";
  }
  if (/^[1-9]$/.test(parsed.key) && mods.join() === (isMac ? "Meta" : "Ctrl")) return inUse("Select tab");
  if (isOneOf("Ctrl+Enter") || (isMac && isOneOf("Meta+Enter"))) return inUse("Save comment"); // see CommentEditor
  if (isOneOf(BENCHMARK)) return inUse("Run benchmark");
  const types = parsed.key === "Space" || [...parsed.key].length === 1;
  if (isMac && alt && !ctrl && !meta && types) return "Option types characters. Include Ctrl or Cmd too.";
  if (isWindows && ctrl && alt && types) return "Ctrl+Alt types characters on some keyboards. Leave one out.";
  return null;
}

/** Why `action` can't have this shortcut, for people to read, or null if it can. */
export function checkBinding(
  binding: string, action: ActionId, current: Shortcuts, isMac = IS_MAC, isWindows = IS_WINDOWS,
): string | null {
  if (!binding) return null;
  const refused = refusal(binding, isMac, isWindows);
  if (refused) return refused;
  const other = ACTIONS.find((id) => id !== action && current[id] && sameKeys(current[id], binding));
  return other ? inUse(ACTION_LABELS[other]) : null;
}

/**
 * The defaults with the user's changes on top, where "" means no shortcut. What can't be used
 * in the saved changes is ignored. If one is the default of another action, as can happen when
 * an update adds an action, that has none until the user changes it.
 */
export function resolveShortcuts(
  isMac: boolean, overrides: Partial<Shortcuts> | null | undefined, isWindows = IS_WINDOWS,
): Shortcuts {
  const changed: Partial<Shortcuts> = {};
  const isTaken = (binding: string) => Object.values(changed).some((b) => b && sameKeys(b, binding));
  for (const id of ACTIONS) {
    const saved: unknown = overrides?.[id];
    if (typeof saved !== "string") continue;
    if (!saved || (!refusal(saved, isMac, isWindows) && !isTaken(saved))) changed[id] = saved;
  }
  const resolved = defaultShortcuts(isMac);
  for (const id of ACTIONS) resolved[id] = changed[id] ?? (isTaken(resolved[id]) ? "" : resolved[id]);
  return resolved;
}

/** Modifiers in the order each system writes them, with how that looks. */
const MAC_SYMBOLS = [["Ctrl", "⌃"], ["Alt", "⌥"], ["Shift", "⇧"], ["Meta", "⌘"]];
const MAC_WORDS = [["Meta", "Command"], ["Ctrl", "Control"], ["Alt", "Option"], ["Shift", "Shift"]];
const OTHER_NAMES = [["Ctrl", "Ctrl"], ["Alt", "Alt"], ["Shift", "Shift"], ["Meta", "Win"]];
const KEY_SYMBOLS: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", "=": "+", Escape: "Esc", ContextMenu: "Menu" };
const KEY_WORDS: Record<string, string> = {
  ArrowUp: "Up arrow", ArrowDown: "Down arrow", ArrowLeft: "Left arrow", ArrowRight: "Right arrow",
  "=": "Plus", "+": "Plus", "-": "Minus", "1–9": "1 to 9", ContextMenu: "Menu key",
  ",": "Comma", ".": "Period", ";": "Semicolon", "'": "Apostrophe", "[": "Left bracket", "]": "Right bracket",
  "\\": "Backslash", "/": "Slash", "`": "Backtick",
};

function print(binding: string, modifiers: string[][], keys: Record<string, string>, separator: string): string {
  if (!binding) return "";
  const key = binding.endsWith("+") ? "+" : binding.slice(binding.lastIndexOf("+") + 1);
  const mods = binding.slice(0, -key.length).split("+");
  return [...modifiers.filter(([mod]) => mods.includes(mod)).map(([, name]) => name), keys[key] ?? key].join(separator);
}

/** A shortcut as this system writes it: "⇧⌘P" or "Ctrl+Shift+P". */
export function formatShortcut(binding: string, isMac: boolean): string {
  return isMac ? print(binding, MAC_SYMBOLS, KEY_SYMBOLS, "") : print(binding, OTHER_NAMES, KEY_SYMBOLS, "+");
}

/** The same for screen readers, with words for symbols: "Command Shift P". */
export function spokenShortcut(binding: string, isMac: boolean): string {
  return isMac ? print(binding, MAC_WORDS, KEY_WORDS, " ") : print(binding, OTHER_NAMES, KEY_WORDS, "+");
}

/** A tooltip that names the shortcut, if there is one. */
export function withShortcut(text: string, binding: string, isMac: boolean): string {
  return binding ? `${text} (${formatShortcut(binding, isMac)})` : text;
}

/** The tooltip of a Settings button, which also tells how to open the command palette. */
export function settingsTitle(palette: string, isMac: boolean): string {
  return palette ? `Settings — command palette: ${formatShortcut(palette, isMac)}` : "Settings";
}

/** For the attribute aria-keyshortcuts. */
export function ariaShortcut(binding: string): string | undefined {
  return binding ? binding.replace(/\+$/, "Plus").replace("Ctrl+", "Control+") : undefined;
}
