import { useEffect, useRef, type RefObject } from "react";

interface OpenModal {
  backdrop: RefObject<HTMLElement | null>;
  onClose: { readonly current: () => void };
}
const openModals = new Set<OpenModal>();

/** The modal painted on top. Backdrops share one z-index, so it is the last in
 *  the document. Not the last mounted: a lazy dialog can finish loading after
 *  one that was opened later. */
const topModal = () =>
  [...openModals].reduce((top, modal) => {
    const [a, b] = [top.backdrop.current, modal.backdrop.current];
    return a && b && a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? modal : top;
  });

const onKey = (e: KeyboardEvent) => {
  if (e.key !== "Escape") return;
  e.preventDefault(); // or macOS also leaves full screen
  if (e.repeat) return; // one press closes one modal
  window.addEventListener("keydown", swallowRepeats, { capture: true });
  topModal().onClose.current();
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
 * and put the returned ref on its backdrop. Modals have no guaranteed focus
 * target, so this listens at the window level while any modal is open. One
 * shared listener, so closing the top modal can't pass the same key on to the
 * next. The callback rides in a ref, so a parent re-rendering with a fresh
 * closure does not re-subscribe.
 */
export function useEscapeToClose<T extends HTMLElement>(onClose: () => void): RefObject<T | null> {
  const backdrop = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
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
