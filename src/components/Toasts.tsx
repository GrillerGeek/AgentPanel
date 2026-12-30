import { useEffect, useRef, useState } from "react";
import { focusFallback } from "../lib/useFocusTrap";
import { topTrap } from "../lib/useEscapeToClose";
import { useStore } from "../state/store";
import type { Toast } from "../types";
import { Icon } from "./Icon";

const SHOWN_MS = 6000;

const textId = (toast: Toast) => `toast-text-${toast.id}`;

/** The messages in the corner. They vanish by themselves, but not while the focus or
 *  the pointer is on them, and never take the focus. */
export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const boxRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

  const close = (toast: Toast, go: boolean) => {
    const { dismissToast, setActiveTab } = useStore.getState();
    const hadFocus = !!boxRef.current?.contains(document.activeElement);
    if (go && toast.focusTabId) setActiveTab(toast.focusTabId);
    dismissToast(toast.id);
    // What is removed under the pointer or with the focus doesn't report that they left.
    setHovered(false);
    setFocused(false);
    if (!hadFocus) return;
    const dialog = topTrap()?.dialog;
    if (dialog) dialog.focus();
    else focusFallback();
  };

  // Screen readers only notice new text in a region that was there before. This is their one
  // copy of the message, and describes the buttons: the visible one is hidden from them.
  const announced = (kind: Toast["kind"]) => toasts.filter((t) => t.kind === kind).map((t) => <div key={t.id} id={textId(t)}>{t.message}</div>);

  return (
    <div
      ref={boxRef}
      className="toasts"
      data-region="toasts"
      role="group"
      aria-label="Messages"
      onPointerOver={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => setFocused(e.currentTarget.contains(e.relatedTarget))}
    >
      <div className="visually-hidden" role="status" aria-atomic={false}>{announced("info")}</div>
      <div className="visually-hidden" role="alert" aria-atomic={false}>{announced("error")}</div>
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} held={hovered || focused} onClose={(go) => close(t, go)} />
      ))}
    </div>
  );
}

function ToastItem({ toast, held, onClose }: { toast: Toast; held: boolean; onClose: (go: boolean) => void }) {
  const { id, message, kind, focusTabId } = toast;
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => useStore.getState().dismissToast(id), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [id, held]);

  return (
    // A click anywhere on it goes to the terminal or dismisses it, also one on the
    // first button, which is there for the keyboard.
    <div
      className={`toast toast-${kind} ${focusTabId ? "toast-action" : ""}`}
      title={focusTabId ? undefined : "Dismiss"}
      onClick={() => onClose(true)}
    >
      {focusTabId ? (
        <button className="toast-go" aria-label="Go to this terminal" aria-describedby={textId(toast)} title="Go to this terminal">
          <span aria-hidden>{message}</span>
        </button>
      ) : <span aria-hidden>{message}</span>}
      <button
        className="toast-close"
        aria-label="Dismiss"
        aria-describedby={textId(toast)}
        title="Dismiss"
        onClick={(e) => {
          e.stopPropagation();
          onClose(false);
        }}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}
