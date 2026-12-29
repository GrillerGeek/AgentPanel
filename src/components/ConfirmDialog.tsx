import { useEffect, useId, useRef, useState } from "react";
import { useStore } from "../state/store";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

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
  const detailId = useId();

  const initialRef = req?.danger ? cancelRef : confirmRef;

  // Reset the checkbox and focus whenever a new question opens, including one
  // that replaces a question already on screen, where the dialog stays open.
  useEffect(() => {
    setDontAsk(false);
    initialRef.current?.focus();
  }, [req]);

  if (!req) return null;

  return (
    <Dialog
      title={req.message}
      onClose={() => resolve(false)}
      width={420}
      describedBy={req.detail ? detailId : undefined}
      initialFocus={initialRef}
      footer={
        <>
          <Button ref={cancelRef} onClick={() => resolve(false)}>
            Cancel
          </Button>
          <Button
            ref={confirmRef}
            variant={req.danger ? "danger" : "primary"}
            onClick={() => resolve(true, dontAsk)}
          >
            {req.confirmLabel ?? "Confirm"}
          </Button>
        </>
      }
    >
      {req.detail && <p className="confirm-detail" id={detailId}>{req.detail}</p>}
      {req.dontAskKey && (
        <label className="settings-check">
          <input
            type="checkbox"
            checked={dontAsk}
            onChange={(e) => setDontAsk(e.currentTarget.checked)}
          />
          <span>Don&apos;t ask again</span>
        </label>
      )}
    </Dialog>
  );
}
