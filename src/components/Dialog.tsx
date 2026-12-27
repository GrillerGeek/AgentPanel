import { useId, type ReactNode } from "react";
import { useEscapeToClose } from "../lib/useEscapeToClose";

/** The frame of every dialog: a title, a body that scrolls, and a footer that
 *  stays in view, with Cancel before the main action. */
export function Dialog({ title, onClose, footer, width = 480, describedBy, children }: {
  title: string;
  /** called on Escape and on a click beside the dialog */
  onClose: () => void;
  footer?: ReactNode;
  width?: number;
  /** id of the text a screen reader should read after the title */
  describedBy?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  const backdropRef = useEscapeToClose<HTMLDivElement>(onClose);
  return (
    // App.tsx finds an open dialog by the backdrop's class.
    <div ref={backdropRef} className="palette-backdrop" onClick={onClose}>
      <div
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
