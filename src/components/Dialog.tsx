import { useId, useRef, type ReactNode, type RefObject } from "react";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { focusFallback, useFocusTrap } from "../lib/useFocusTrap";

/** The frame of every dialog: a title, a body that scrolls, and a footer that
 *  stays in view, with Cancel before the main action. */
export function Dialog({ title, onClose, footer, width = 480, describedBy, initialFocus, children }: {
  title: string;
  /** called on Escape and on a click beside the dialog */
  onClose: () => void;
  footer?: ReactNode;
  width?: number;
  /** id of the text a screen reader should read after the title */
  describedBy?: string;
  /** starts with the focus; without it a field with autoFocus does, or the dialog itself */
  initialFocus?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const titleId = useId();
  const backdropRef = useEscapeToClose<HTMLDivElement>(onClose);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, { initial: initialFocus, fallback: focusFallback });
  return (
    // App.tsx finds an open dialog by the backdrop's class.
    <div ref={backdropRef} className="palette-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        style={{ width }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="dialog-title" id={titleId}>{title}</h2>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-footer">{footer}</div>}
      </div>
    </div>
  );
}
