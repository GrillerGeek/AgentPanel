import { useEffect, useRef, useState } from "react";
import { useStore } from "../state/store";
import { IS_MAC } from "../lib/platform";
import { ariaShortcut, formatShortcut } from "../lib/shortcuts";
import { Button } from "./Button";

/**
 * The text box for a new review comment, or for editing a saved one.
 *
 * Every change is kept as a draft in the store, so closing or unmounting the
 * editor loses nothing. Only Cancel and saving delete the draft; Escape keeps it.
 */
export function CommentEditor({
  draftKey,
  savedBody = "",
  label,
  saveLabel,
  onSave,
  onClose,
}: {
  draftKey: string;
  /** the text of the comment being edited; empty for a new one */
  savedBody?: string;
  label: string;
  saveLabel: string;
  /** receives trimmed, non-empty text; the draft is deleted afterwards */
  onSave: (body: string) => void;
  /** saved, cancelled or left with Escape: the focus was in here and needs a new place */
  onClose: () => void;
}) {
  const setDiffDraft = useStore((s) => s.setDiffDraft);
  // Held here as well as in the store, which does not keep blank text.
  const [text, setText] = useState(() => useStore.getState().diffDrafts[draftKey] ?? savedBody);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  // Continue at the end of the existing text rather than in front of it.
  useEffect(() => {
    const box = boxRef.current;
    box?.setSelectionRange(box.value.length, box.value.length);
  }, []);

  const change = (next: string) => {
    setText(next);
    setDiffDraft(draftKey, next.trim() === savedBody.trim() ? "" : next);
  };

  const save = () => {
    const body = text.trim();
    if (!body) return;
    onSave(body);
    setDiffDraft(draftKey, "");
    onClose();
  };

  const saveKeys = IS_MAC ? "Meta+Enter" : "Ctrl+Enter";

  return (
    <div
      className="diff-comment-editor"
      onKeyDown={(e) => {
        // WebKit can send the key that ends a composition after compositionend,
        // marked only by keyCode 229.
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault(); // or macOS also leaves full screen
          e.stopPropagation(); // it closes only this
          onClose();
        } else if (e.key === "Enter" && e.target === boxRef.current && !e.shiftKey
          && !e.altKey /* AltGr is Ctrl+Alt on Windows */ && (e.ctrlKey || (IS_MAC && e.metaKey))) {
          e.preventDefault();
          save();
        }
      }}
    >
      <textarea
        ref={boxRef}
        autoFocus
        value={text}
        aria-label={label}
        placeholder={`${label}…`}
        onChange={(e) => change(e.target.value)}
      />
      <Button
        onClick={() => {
          setDiffDraft(draftKey, "");
          onClose();
        }}
      >
        Cancel
      </Button>
      <Button variant="primary" aria-keyshortcuts={ariaShortcut(saveKeys)} title={formatShortcut(saveKeys, IS_MAC)} onClick={save}>{saveLabel}</Button>
    </div>
  );
}
