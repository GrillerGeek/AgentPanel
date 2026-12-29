import { useRef, type ReactNode } from "react";
import { useFocusAfterClose } from "../lib/useFocusTrap";

/** The frame of Review and Notes, beside the terminal. */
export function SidePanel({ name, className, children }: { name: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useFocusAfterClose(ref);
  return <aside ref={ref} className={className} data-region="panel" aria-label={name}>{children}</aside>;
}
