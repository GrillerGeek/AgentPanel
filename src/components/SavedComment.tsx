import { useStore } from "../state/store";
import { draftKey } from "../lib/diffDrafts";
import type { DiffComment } from "../types";
import { Button } from "./Button";
import { CommentEditor } from "./CommentEditor";
import { Icon } from "./Icon";

/** One saved review comment, replaced by an editor while it is being edited. */
export function SavedComment({
  worktreeId,
  comment,
  openEditor,
  setOpenEditor,
}: {
  worktreeId: string;
  comment: DiffComment;
  /** the draft key of the one open editor, shared by the whole diff */
  openEditor: string | null;
  setOpenEditor: (key: string | null) => void;
}) {
  const key = draftKey(worktreeId, comment.file, comment.line, comment.id);
  const hasUnsavedEdit = useStore((s) => s.diffDrafts[key] !== undefined);
  const updateDiffComment = useStore((s) => s.updateDiffComment);
  const removeDiffComment = useStore((s) => s.removeDiffComment);

  if (openEditor === key) {
    return (
      <CommentEditor
        draftKey={key}
        savedBody={comment.body}
        label="Edit comment"
        saveLabel="Save comment"
        onSave={(body) => updateDiffComment(worktreeId, comment.id, body)}
        onClose={() => setOpenEditor(null)}
      />
    );
  }

  return (
    <div className="diff-comment">
      <span className="diff-comment-body">{comment.body}</span>
      {hasUnsavedEdit && <span className="diff-draft-mark">Unsaved edit</span>}
      <Button variant="quiet" aria-label="Edit comment" onClick={() => setOpenEditor(key)}>
        Edit
      </Button>
      <Button
        variant="quiet"
        aria-label="Delete comment"
        title="Delete comment"
        onClick={() => removeDiffComment(worktreeId, comment.id)}
      >
        <Icon name="close" />
      </Button>
    </div>
  );
}
