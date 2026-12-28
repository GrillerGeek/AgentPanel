import type { NewCommentDraft } from "../lib/diffDrafts";
import type { DiffComment } from "../types";
import { DraftComment } from "./DraftComment";
import { SavedComment } from "./SavedComment";

/** The place a comment was written for, when the diff no longer shows it. */
export function OldPlace({ line, code = "" }: { line: number | null; code?: string }) {
  return (
    <div className="diff-old-place">
      <span>{line === null ? "Whole file" : `Line ${line}`}</span>
      {code.trim() && <code>{code}</code>}
    </div>
  );
}

/** One file's comments and drafts without its diff, each with its original code. */
export function DetachedComments({
  worktreeId,
  comments,
  drafts,
  openEditor,
  setOpenEditor,
}: {
  worktreeId: string;
  comments: DiffComment[];
  drafts: NewCommentDraft[];
  openEditor: string | null;
  setOpenEditor: (key: string | null) => void;
}) {
  const editing = { worktreeId, openEditor, setOpenEditor };
  return (
    <>
      {comments.map((c) => (
        <div key={c.id} className="diff-detached">
          <OldPlace line={c.line} code={c.code} />
          <SavedComment comment={c} {...editing} />
        </div>
      ))}
      {drafts.map(({ key, file, line, anchor }) => (
        <div key={key} className="diff-detached">
          <OldPlace line={line} code={anchor?.code} />
          <DraftComment draftKey={key} place={{ file, line, code: "", ...anchor }} {...editing} />
        </div>
      ))}
    </>
  );
}
