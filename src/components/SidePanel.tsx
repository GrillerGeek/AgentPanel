import { useLayoutEffect, useRef, type ReactNode } from "react";
import { tabStops } from "../lib/tabStops";
import { useFocusAfterClose } from "../lib/useFocusTrap";
import { useStore } from "../state/store";

/** The frame of Review and Notes, beside the terminal. In a narrow window it is over the
 *  terminal instead, or behind it (`panelBehind`). */
export function SidePanel({ name, className, children }: { name: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const behind = useStore((s) => s.panelBehind);
  const opened = useRef(false);
  useFocusAfterClose(ref);
  // Over the terminal it takes the focus when it opens or comes to the front, or the
  // terminal behind it would keep it.
  useLayoutEffect(() => {
    const panel = ref.current!;
    if (behind && opened.current) return;
    opened.current = true;
    if (getComputedStyle(panel).position !== "absolute" || panel.contains(document.activeElement)) return;
    (tabStops(panel)[0] ?? panel).focus();
  }, [behind]);
  return <aside ref={ref} className={className} data-region="panel" aria-label={name} tabIndex={-1}>{children}</aside>;
}
