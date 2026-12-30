import { useStore } from "../state/store";
import { focusWhenGone } from "../lib/useFocusTrap";
import type { DiffComment } from "../types";
import { Button } from "./Button";
import { CommentEditor } from "./CommentEditor";
import { Icon } from "./Icon";

/** A comment that is not saved yet, replaced by an editor while it is open. */
export function DraftComment({
  worktreeId,
  draftKey,
  place,
  openEditor,
  setOpenEditor,
  onClose,
  afterDelete,
}: {
  worktreeId: string;
  draftKey: string;
  /** what the comment is about once it is saved */
  place: Omit<DiffComment, "id" | "body">;
  /** the draft key of the one open editor, shared by the whole list */
  openEditor: string | null;
  setOpenEditor: (key: string | null) => void;
  /** close the open editor and give the focus back */
  onClose: () => void;
  /** finds what gets the focus from the button that deletes this */
  afterDelete: () => HTMLElement | null | undefined;
}) {
  const text = useStore((s) => s.diffDrafts[draftKey]);
  const addDiffComment = useStore((s) => s.addDiffComment);
  const setDiffDraft = useStore((s) => s.setDiffDraft);

  if (openEditor === draftKey) {
    return (
      <CommentEditor
        draftKey={draftKey}
        label={place.line === null ? "Comment on this file" : `Comment on line ${place.line}`}
        saveLabel="Add comment"
        onSave={(body) => addDiffComment(worktreeId, { ...place, body })}
        onClose={onClose}
      />
    );
  }

  return (
    <div className="diff-comment">
      <span className="diff-comment-body">{text}</span>
      <span className="diff-draft-mark">Draft</span>
      <Button variant="quiet" aria-label="Edit draft" data-edit={draftKey} onClick={() => setOpenEditor(draftKey)}>
        Edit
      </Button>
      <Button
        variant="quiet"
        aria-label="Delete draft"
        title="Delete draft"
        onClick={(e) => {
          focusWhenGone(e.currentTarget, afterDelete);
          setDiffDraft(draftKey, "");
        }}
      >
        <Icon name="close" />
      </Button>
    </div>
  );
}
