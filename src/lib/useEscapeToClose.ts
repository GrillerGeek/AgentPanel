import { useEffect, useRef } from "react";

/** The close callbacks of the open modals, the one opened last at the end. */
const openModals: { readonly current: () => void }[] = [];

const onKey = (e: KeyboardEvent) => {
  if (e.key === "Escape") openModals[openModals.length - 1].current();
};

/**
 * Close a modal on Escape, only the top one if several are open. Modals have no
 * guaranteed focus target (unlike the command palette, whose autofocused input
 * hears its own keydown), so this listens at the window level while any modal is
 * open. One shared listener, so closing the top modal can't pass the same key on
 * to the next. The callback rides in a ref, so a parent re-rendering with a fresh
 * closure keeps the order.
 */
export function useEscapeToClose(onClose: () => void): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (openModals.length === 0) window.addEventListener("keydown", onKey);
    openModals.push(closeRef);
    return () => {
      openModals.splice(openModals.indexOf(closeRef), 1);
      if (openModals.length === 0) window.removeEventListener("keydown", onKey);
    };
  }, []);
}
