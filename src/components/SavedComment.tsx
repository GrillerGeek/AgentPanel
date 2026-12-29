import { useStore } from "../state/store";
import { draftKey } from "../lib/diffDrafts";
import type { DiffComment } from "../types";
import { Button } from "./Button";
import { CommentEditor } from "./CommentEditor";
import { Icon } from "./Icon";
import { SendAgain } from "./SendReview";

/** One saved review comment, replaced by an editor while it is being edited, and
 *  folded away once it is resolved. */
export function SavedComment({
  worktreeId,
  comment,
  openEditor,
  setOpenEditor,
  onClose,
}: {
  worktreeId: string;
  comment: DiffComment;
  /** the draft key of the one open editor, shared by the whole diff */
  openEditor: string | null;
  setOpenEditor: (key: string | null) => void;
  /** close the open editor and give the focus back */
  onClose: () => void;
}) {
  const key = draftKey(worktreeId, comment.file, comment.line, comment.id);
  const hasUnsavedEdit = useStore((s) => s.diffDrafts[key] !== undefined);
  const updateDiffComment = useStore((s) => s.updateDiffComment);
  const removeDiffComment = useStore((s) => s.removeDiffComment);
  const setResolved = useStore((s) => s.setResolved);

  if (openEditor === key) {
    return (
      <CommentEditor
        draftKey={key}
        savedBody={comment.body}
        label="Edit comment"
        saveLabel="Save comment"
        onSave={(body) => updateDiffComment(worktreeId, comment.id, body)}
        onClose={onClose}
      />
    );
  }

  const deleteButton = (
    <Button
      variant="quiet"
      aria-label="Delete comment"
      title="Delete comment"
      onClick={() => removeDiffComment(worktreeId, comment.id)}
    >
      <Icon name="close" />
    </Button>
  );

  if (comment.resolved) {
    return (
      <details className="diff-resolved">
        <summary>Resolved comment</summary>
        <div className="diff-comment">
          <span className="diff-comment-body">{comment.body}</span>
          <div className="diff-comment-actions">
            <Button variant="quiet" onClick={() => setResolved(worktreeId, comment.id, false)}>Reopen</Button>
            {deleteButton}
          </div>
        </div>
      </details>
    );
  }

  return (
    <div className={`diff-comment${comment.sentAt ? " diff-comment-sent" : ""}`}>
      <span className="diff-comment-body">{comment.body}</span>
      {comment.sentAt && <span className="diff-sent-mark">Sent</span>}
      {hasUnsavedEdit && <span className="diff-draft-mark">Unsaved edit</span>}
      <div className="diff-comment-actions">
        {comment.sentAt && (
          <>
            <Button variant="quiet" onClick={() => setResolved(worktreeId, comment.id, true)}>Resolve</Button>
            <SendAgain worktreeId={worktreeId} commentId={comment.id} />
          </>
        )}
        <Button variant="quiet" aria-label="Edit comment" data-edit={key} onClick={() => setOpenEditor(key)}>
          Edit
        </Button>
        {deleteButton}
      </div>
    </div>
  );
}
