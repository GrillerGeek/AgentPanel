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

/** Whether a dialog or menu is open, over the terminals and tabs. */
export const isModalOpen = () => openModals.size > 0;

/** Call this when something behind should get the focus. While a dialog is open, that keeps
 *  the focus, and closing it leads to the first of `next` that can take it, or else to its
 *  fallback, the terminal, not to what had the focus before. False if none is open. */
export function keepFocusInDialog(next: HTMLElement[] = []): boolean {
  const top = topTrap()?.dialog;
  if (!top) return false;
  const traps = [...openModals].flatMap((modal) => modal.trap ?? []);
  for (const trap of traps) {
    trap.returnTo = [...trap.returnTo.filter((el) => traps.some(({ dialog }) => dialog.contains(el))), ...next];
  }
  if (!top.contains(document.activeElement)) top.focus();
  return true;
}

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
  swallowHeldKey();
  topOf([...openModals])?.onClose.current();
};

/** The key that is down, and the one whose repeats go nowhere. */
let held: string | null = null;
let swallowed: string | null = null;

/** Call this when something closes or gives the focus away: if a key did that and
 *  is still held, its repeats must not reach what has the focus next, such as the
 *  terminal, or leave full screen. Ends when the key is released or pressed again. */
export function swallowHeldKey() {
  swallowed = held;
}

// Lower case, since releasing Shift first changes it.
window.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  if (!e.repeat) {
    held = key;
    if (swallowed === key) swallowed = null;
  } else if (swallowed === key) {
    e.preventDefault();
    e.stopPropagation();
  }
}, { capture: true });
window.addEventListener("keyup", (e) => {
  const key = e.key.toLowerCase();
  if (held === key) held = null;
  if (swallowed === key) swallowed = null;
}, { capture: true });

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
