import { useLayoutEffect, useRef, type KeyboardEvent } from "react";

const KEYS = {
  horizontal: { next: "ArrowRight", previous: "ArrowLeft" },
  vertical: { next: "ArrowDown", previous: "ArrowUp" },
};

/**
 * Makes `count` items one tab stop: the arrow keys of `orientation` move the focus
 * between them and wrap, or stay at the ends if `wrap` is false; Home and End go to
 * the ends. Give each item `tabIndex(i)`, and put `onKeyDown` on what contains them.
 * `elementAt` finds the element of an item. `stopAt` makes an item the tab stop
 * without focusing it.
 *
 * Moving changes the tab stop in the page itself and renders nothing, so it
 * costs the same however many items there are. The stop stays with its element when
 * items appear or vanish around it.
 */
export function useRovingFocus(
  count: number,
  orientation: "horizontal" | "vertical",
  elementAt: (i: number) => HTMLElement | null | undefined,
  { wrap = true }: { wrap?: boolean } = {},
): { tabIndex(i: number): 0 | -1; onKeyDown(e: KeyboardEvent): void; stopAt(i: number): void } {
  const stop = useRef<{ index: number; el: HTMLElement | null }>({ index: 0, el: null });

  const indexOf = (el: EventTarget) => {
    if (elementAt(stop.current.index) === el) return stop.current.index;
    for (let i = 0; i < count; i++) if (elementAt(i) === el) return i;
    return -1;
  };

  const stopAt = (index: number) => {
    const el = elementAt(index) ?? null;
    if (stop.current.el && stop.current.el !== el) stop.current.el.tabIndex = -1;
    if (el) el.tabIndex = 0;
    stop.current = { index, el };
  };

  const last = Math.max(0, count - 1);
  useLayoutEffect(() => {
    const { index, el } = stop.current;
    const rendered = Math.min(index, last); // what `tabIndex` gave the 0 to
    const now = el?.isConnected ? indexOf(el) : -1;
    if (now >= 0 && now !== rendered) {
      const other = elementAt(rendered);
      if (other) other.tabIndex = -1;
    }
    stopAt(now >= 0 ? now : rendered);
  });

  return {
    tabIndex: (i) => (i === Math.min(stop.current.index, last) ? 0 : -1),
    stopAt,
    onKeyDown: (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      const { next, previous } = KEYS[orientation];
      if (![next, previous, "Home", "End"].includes(e.key)) return;
      const from = indexOf(e.target);
      if (from < 0) return; // in a field or button inside an item
      e.preventDefault();
      const step = (to: number) => (wrap ? (to + count) % count : Math.min(Math.max(to, 0), last));
      stopAt(e.key === next ? step(from + 1) : e.key === previous ? step(from - 1) : e.key === "Home" ? 0 : last);
      stop.current.el?.focus();
    },
  };
}
