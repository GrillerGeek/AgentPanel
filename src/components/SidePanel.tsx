import { useLayoutEffect, useRef, type ReactNode } from "react";
import { tabStops } from "../lib/tabStops";
import { useFocusAfterClose } from "../lib/useFocusTrap";

/** The frame of Review and Notes, beside the terminal. In a narrow window it is over the
 *  terminal instead, and the one with the focus is on top (App.css). */
export function SidePanel({ name, className, children }: { name: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useFocusAfterClose(ref);
  useLayoutEffect(() => {
    const panel = ref.current!;
    // Or it would open behind a terminal that has the focus.
    if (getComputedStyle(panel).position === "absolute") tabStops(panel)[0]?.focus();
  }, []);
  return <aside ref={ref} className={className} data-region="panel" aria-label={name}>{children}</aside>;
}
