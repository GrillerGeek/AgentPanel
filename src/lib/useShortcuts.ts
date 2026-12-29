import { useStore } from "../state/store";
import type { Settings } from "../types";
import { IS_MAC } from "./platform";
import { resolveShortcuts, type Shortcuts } from "./shortcuts";

let last: { overrides: Settings["shortcuts"]; resolved: Shortcuts } | null = null;

/** Worked out once per change, not for every key. */
function resolve(overrides: Settings["shortcuts"]): Shortcuts {
  if (!last || last.overrides !== overrides) last = { overrides, resolved: resolveShortcuts(IS_MAC, overrides) };
  return last.resolved;
}

/** The shortcuts at this moment. Key handlers call it for each key, so that a change in Settings
 *  works at once. */
export const currentShortcuts = (): Shortcuts => resolve(useStore.getState().settings.shortcuts);

/** The same for a component, which is drawn again when they change. */
export const useShortcuts = (): Shortcuts => resolve(useStore((s) => s.settings.shortcuts));
