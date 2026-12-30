import { useLayoutEffect, useMemo, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from "react";
import type { DiffHunk } from "./diffParse";
import { useRovingFocus } from "./useRovingFocus";

/** How many lines can be commented on, and which of them is at the first change. */
function lineStops(hunks: DiffHunk[]): { count: number; first: number } {
  const all = hunks.flatMap((h) => h.lines);
  const numbered = (lines: typeof all) => lines.filter((l) => l.newNo !== null).length;
  const count = numbered(all);
  const change = all.findIndex((l) => l.kind === "add" || l.kind === "del");
  // A deleted line has no stop of its own: the next one, or at the end the last.
  return { count, first: Math.max(0, Math.min(numbered(all.slice(0, change)), count - 1)) };
}

/**
 * Makes the line numbers in a diff, the `button.diff-lineno` in `viewRef`, one tab
 * stop, first at the first change. The arrow and page keys, Home and End move between
 * them. Give the buttons `tabIndex(i)` in order, and put the handlers on the view.
 * `source` says whose diff it is: another one starts at its first change again.
 */
export function useLineNavigation(viewRef: RefObject<HTMLElement | null>, hunks: DiffHunk[], source: string) {
  /** The buttons, in order. Kept, since looking for them takes long in a large diff. */
  const buttons = useRef<HTMLButtonElement[]>([]);
  useLayoutEffect(() => {
    buttons.current = [...(viewRef.current?.querySelectorAll<HTMLButtonElement>("button.diff-lineno") ?? [])];
  }, [hunks]);
  const { count, first } = useMemo(() => lineStops(hunks), [hunks]);
  const roving = useRovingFocus(count, "vertical", (i) => buttons.current[i], { wrap: false });
  // Only when lines appear: later the stop stays where the user left it.
  const hasLines = count > 0;
  useLayoutEffect(() => {
    if (hasLines) roving.stopAt(first);
  }, [source, hasLines]);

  const indexOf = (target: EventTarget) => buttons.current.indexOf(target as HTMLButtonElement);

  /** The line a screen further, or the next one if that is taller. */
  const pageFrom = (from: number, step: 1 | -1) => {
    const top = (i: number) => buttons.current[i].getBoundingClientRect().top;
    const [start, height] = [top(from), viewRef.current?.closest(".diff-panel")?.clientHeight ?? 0];
    const inReach = (i: number) => i >= 0 && i < count;
    let to = from + step;
    while (inReach(to + step) && Math.abs(top(to + step) - start) < height) to += step;
    return inReach(to) ? to : from;
  };

  return {
    tabIndex: roving.tabIndex,
    /** The button of the new-side line `line`, if the diff shows it. */
    buttonOf: (line: number | null) => buttons.current.find((b) => b.textContent === String(line)),
    onFocus: (e: FocusEvent) => {
      const i = indexOf(e.target);
      if (i >= 0) roving.stopAt(i);
    },
    onKeyDown: (e: KeyboardEvent) => {
      const step = e.key === "PageDown" ? 1 : e.key === "PageUp" ? -1 : 0;
      if (!step) return roving.onKeyDown(e);
      const from = indexOf(e.target);
      if (from < 0 || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      buttons.current[pageFrom(from, step)].focus();
    },
  };
}
