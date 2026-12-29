import { useLayoutEffect, useRef, type RefObject } from "react";

interface OpenModal {
  backdrop: RefObject<HTMLElement | null>;
  onClose: { readonly current: () => void };
  /** Only a dialog has one (useFocusTrap), not a menu. */
  trap?: FocusTrap;
}
interface FocusTrap {
  dialog: HTMLElement;
  /** What gets the focus back when the dialog closes: the first that can take it. */
  returnTo: HTMLElement[];
  onTab: (e: KeyboardEvent) => void;
}
const openModals = new Set<OpenModal>();

/** The modal painted on top. Backdrops share one z-index, so it is the last in
 *  the document. Not the last mounted: a lazy dialog can finish loading after
 *  one that was opened later. */
const topOf = (modals: OpenModal[]): OpenModal | undefined =>
  modals.slice(1).reduce((top, modal) => {
    const [a, b] = [top.backdrop.current, modal.backdrop.current];
    return a && b && a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? modal : top;
  }, modals[0]);

/** The top dialog. A menu that is still open under or over it does not count. */
export const topTrap = () => topOf([...openModals].filter((modal) => modal.trap))?.trap;

/** Make the open modal around `trap.dialog` a dialog that holds the focus. */
export function setTrap(trap: FocusTrap) {
  const modal = [...openModals].find((m) => m.backdrop.current?.contains(trap.dialog));
  if (!modal) throw new Error("useFocusTrap needs useEscapeToClose, called before it, on the backdrop");
  modal.trap = trap;
}

const onKey = (e: KeyboardEvent) => {
  if (e.key === "Tab") topTrap()?.onTab(e);
  if (e.key !== "Escape") return;
  e.preventDefault(); // or macOS also leaves full screen
  if (e.repeat) return; // one press closes one modal
  window.addEventListener("keydown", swallowRepeats, { capture: true });
  topOf([...openModals])?.onClose.current();
};

/** Outlives the modals: a key still held after closing the last one must not
 *  leave full screen or reach the terminal. The next press ends it. */
const swallowRepeats = (e: KeyboardEvent) => {
  if (e.key !== "Escape") return;
  if (e.repeat) {
    e.preventDefault();
    e.stopPropagation();
  } else {
    window.removeEventListener("keydown", swallowRepeats, { capture: true });
  }
};

/**
 * Close a modal on Escape, only the top one if several are open. Every modal,
 * the command palette included, must use this rather than listen for itself,
 * and put the returned ref on its backdrop. The focus can be outside the modal,
 * so this listens at the window level while any modal is open. One shared
 * listener, which also serves useFocusTrap, so closing the top modal can't
 * pass the same key on to the next. The callback rides in a ref, so a parent
 * re-rendering with a fresh closure does not re-subscribe.
 */
export function useEscapeToClose<T extends HTMLElement>(onClose: () => void): RefObject<T | null> {
  const backdrop = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Before the page is painted, and before useFocusTrap looks for the modal.
  useLayoutEffect(() => {
    const modal: OpenModal = { backdrop, onClose: closeRef };
    if (openModals.size === 0) window.addEventListener("keydown", onKey);
    openModals.add(modal);
    return () => {
      openModals.delete(modal);
      if (openModals.size === 0) window.removeEventListener("keydown", onKey);
    };
  }, []);
  return backdrop;
}
