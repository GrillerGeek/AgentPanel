import { useEffect, useRef, useState } from "react";
import { useStore } from "../state/store";
import { useEscapeToClose } from "../lib/useEscapeToClose";

/**
 * The single confirmation dialog, driven by `confirmState` in the store and the
 * promise-based `requestConfirm` action. Renders nothing until a confirm is
 * requested. Starts on Cancel when the answer could lose something, so a key
 * meant for the terminal can't confirm it. Offers an optional "don't ask again" that persists per action.
 */
export function ConfirmDialog() {
  const req = useStore((s) => s.confirmState);
  const resolve = useStore((s) => s.resolveConfirm);
  const [dontAsk, setDontAsk] = useState(false);

  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // Reset the checkbox and focus whenever a new question opens, including one
  // that replaces a question already on screen.
  useEffect(() => {
    setDontAsk(false);
    (req?.danger ? cancelRef : confirmRef).current?.focus();
  }, [req]);

  // Escape = cancel (same as clicking the backdrop). This component stays
  // mounted with no dialog open, so gate on `req` — a bare Escape (e.g. typed
  // into a terminal) must not touch the store.
  useEscapeToClose(() => {
    if (req) resolve(false);
  });

  if (!req) return null;

  return (
    <div className="palette-backdrop" onClick={() => resolve(false)}>
      <div className="confirm" onClick={(e) => e.stopPropagation()}>
        <p className="confirm-message">{req.message}</p>
        {req.detail && <p className="confirm-detail">{req.detail}</p>}
        {req.dontAskKey && (
          <label className="settings-check confirm-dontask">
            <input
              type="checkbox"
              checked={dontAsk}
              onChange={(e) => setDontAsk(e.currentTarget.checked)}
            />
            <span>Don&apos;t ask again</span>
          </label>
        )}
        <div className="settings-actions">
          <button
            ref={confirmRef}
            className={req.danger ? "danger-btn" : "add-btn"}
            onClick={() => resolve(true, dontAsk)}
          >
            {req.confirmLabel ?? "Confirm"}
          </button>
          <button ref={cancelRef} className="icon-btn" onClick={() => resolve(false)}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
