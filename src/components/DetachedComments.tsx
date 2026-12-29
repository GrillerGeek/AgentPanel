import { useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { draftKey, newCommentDrafts, parseDraftKey } from "../lib/diffDrafts";
import { tabStops } from "../lib/tabStops";
import { editButton, useCommentEditor } from "../lib/useCommentEditor";
import { useStore } from "../state/store";
import type { DiffComment, DiffFile } from "../types";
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

/**
 * The comments and drafts on files that are not among `files`, each with its
 * original code.
 *
 * An editor takes the focus when it appears, so it must be forgotten when it goes
 * out of sight. Unmounting does that; mount one of these per worktree.
 */
export function DetachedComments({ worktreeId, comments, files }: {
  worktreeId: string;
  comments: DiffComment[];
  files: DiffFile[];
}) {
  const { openEditor, setOpenEditor, closeEditor, forgetEditor } = useCommentEditor();
  const listRef = useRef<HTMLElement>(null);
  const draftKeys = useStore(useShallow((s) => Object.keys(s.diffDrafts)));

  const inDiff = new Set(files.map((f) => f.path));
  const openFile = openEditor === null ? undefined : parseDraftKey(openEditor)?.file;
  if (openFile !== undefined && inDiff.has(openFile)) forgetEditor();

  const goneComments = comments.filter((c) => !inDiff.has(c.file));
  const goneDrafts = newCommentDrafts(draftKeys, worktreeId, openEditor).filter((d) => !inDiff.has(d.file));
  const goneFiles = [...new Set([...goneComments, ...goneDrafts].map((c) => c.file))];
  if (goneFiles.length === 0) return null;

  /** The first control that is left here, or else in the panel. */
  const firstLeft = () => {
    const rest = listRef.current ?? document.querySelector<HTMLElement>('[data-region="panel"]');
    return rest && tabStops(rest)[0];
  };
  const editing = { worktreeId, openEditor, setOpenEditor, afterDelete: firstLeft };
  // To its Edit button, which for a saved draft is that of the new comment.
  const close = (key: string) => closeEditor(() => {
    const added = useStore.getState().diffComments[worktreeId]?.find((c) => !comments.some(({ id }) => id === c.id));
    const editKey = added ? draftKey(worktreeId, added.file, added.line, added.id) : key;
    return editButton(listRef.current, editKey) ?? firstLeft();
  });
  return (
    <section ref={listRef} className="diff-gone" aria-labelledby="diff-gone-title">
      <h3 id="diff-gone-title">No longer in this diff</h3>
      {goneFiles.map((file) => (
        <div key={file}>
          <div className="diff-gone-file" title={file}>{file}</div>
          {goneComments.filter((c) => c.file === file).map((c) => (
            <div key={c.id} className="diff-detached">
              <OldPlace line={c.line} code={c.code} />
              <SavedComment comment={c} {...editing} onClose={() => close(draftKey(worktreeId, c.file, c.line, c.id))} />
            </div>
          ))}
          {goneDrafts.filter((d) => d.file === file).map(({ key, line, anchor }) => (
            <div key={key} className="diff-detached">
              <OldPlace line={line} code={anchor?.code} />
              <DraftComment draftKey={key} place={{ file, line, code: "", ...anchor }} {...editing} onClose={() => close(key)} />
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
