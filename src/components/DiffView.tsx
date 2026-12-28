import { Fragment, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useStore } from "../state/store";
import { hunkTitle, parseUnifiedDiff } from "../lib/diffParse";
import { draftKey, newCommentDrafts, placeDrafts } from "../lib/diffDrafts";
import { anchorAt, newSideLines, placeComments } from "../lib/placeComments";
import { readFilePatch } from "../lib/reviewDiff";
import { TOO_LARGE } from "../lib/reviewProgress";
import type { DiffComment } from "../types";
import { Button } from "./Button";
import { OldPlace } from "./DetachedComments";
import { DraftComment } from "./DraftComment";
import { SavedComment } from "./SavedComment";

// Stable reference for "no comments yet": a fresh `[]` on every selector call
// would make zustand's useSyncExternalStore see a "changed" value on every
// render and re-render forever (no shallow-equal in zustand v5 by default).
const EMPTY_COMMENTS: DiffComment[] = [];

/**
 * One file's unified diff, with a comment affordance on every numbered line.
 *
 * Comments anchor to the **new-side** line number: that is the line that exists
 * in the agent's current file, so it is the one the agent can act on. Deleted
 * lines have no new-side number and are therefore not commentable — comment on
 * the surrounding context instead, or use the file-level comment.
 *
 * Each comment and draft is shown where its code is now (see `placeComments`).
 * Those whose code has changed are above the diff, with the code they were about. If
 * the diff can't be read, all are listed that way under the error.
 *
 * `worktreeId` and `path` are deliberately separate: `worktreeId` keys the
 * comment store (matching `notes`, `terminals`, etc. everywhere else in the
 * app), while `path` is the filesystem path handed to the Rust `worktree_*`
 * commands. They coincide for a real git worktree but not for a plain folder
 * (whose id is `"folder:" + path`) — passing the id where a path is expected
 * broke `worktree_file_patch` for that case.
 */
export function DiffView({
  worktreeId,
  path,
  file,
  refreshNonce,
  remoteRepoId,
  base,
  onShown,
}: {
  worktreeId: string;
  path: string;
  file: string;
  /** Bumped by DiffPanel after each refresh of the file list, so an open diff
   *  re-fetches instead of going stale. */
  refreshNonce: number;
  remoteRepoId?: string;
  /** What the file list was compared with; see `ReviewSource`. */
  base?: string;
  /** Told which patch is on screen, and null when none is. Must be stable. */
  onShown?: (file: string, patch: string | null) => void;
}) {
  // Results carry the file they belong to, so another file's never show, while a
  // refresh of the same file leaves the current diff on screen until it lands.
  const source = JSON.stringify([worktreeId, path, file, remoteRepoId]);
  const [loaded, setLoaded] = useState<{ source: string; patch: string; version: number } | null>(null);
  const [failure, setFailure] = useState<{ source: string; message: string } | null>(null);
  const current = loaded?.source === source ? loaded : null;
  const error = failure?.source === source ? failure.message : null;
  const patch = current?.patch ?? "";
  const hunks = useMemo(() => parseUnifiedDiff(patch), [patch]);
  const [binary, tooLarge] = useMemo(() => {
    const lines = patch.split("\n");
    return [lines.some((line) => line.startsWith("Binary files ")), lines.includes(TOO_LARGE)];
  }, [patch]);
  // The draft key of the one open editor. A key names a line, the whole file or
  // a saved comment being edited, so no two editors can both read as open.
  const [openEditor, setOpenEditor] = useState<string | null>(null);
  // An editor takes the focus when it appears, so don't bring one back later.
  const [editorSource, setEditorSource] = useState(source);
  if (editorSource !== source) {
    setEditorSource(source);
    setOpenEditor(null);
  }
  const comments = useStore((s) => s.diffComments[worktreeId] ?? EMPTY_COMMENTS);
  const wrap = useStore((s) => s.settings.wrapDiff);
  // Not their texts, so typing doesn't render the whole diff again.
  const draftKeys = useStore(useShallow((s) => Object.keys(s.diffDrafts)));

  useEffect(() => {
    let cancelled = false;
    void readFilePatch({ path, remoteRepoId, base }, file)
      .then((patch) => {
        if (cancelled) return;
        setLoaded((prev) => prev?.source === source && prev.patch === patch
          ? prev
          : { source, patch, version: (prev?.version ?? 0) + 1 });
        setFailure(null);
      })
      .catch((err) => {
        if (!cancelled) setFailure({ source, message: String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [source, path, file, refreshNonce, remoteRepoId, base]);

  const shown = current ? current.patch : null;
  useEffect(() => {
    onShown?.(file, shown);
    return () => onShown?.(file, null);
  }, [onShown, file, shown]);

  const unread = current === null;
  const lines = useMemo(() => newSideLines(hunks), [hunks]);
  const fileComments = useMemo(() => comments.filter((c) => c.file === file), [comments, file]);
  const placedComments = useMemo(
    () => placeComments(fileComments.filter((c) => c.line !== null), hunks),
    [fileComments, hunks],
  );
  const placedDrafts = useMemo(
    () => placeDrafts(newCommentDrafts(draftKeys, worktreeId, openEditor).filter((d) => d.file === file && d.line !== null), hunks),
    [draftKeys, worktreeId, openEditor, file, hunks],
  );

  if (unread && error === null) return <p className="diff-loading">Loading diff…</p>;

  const editing = { worktreeId, openEditor, setOpenEditor };
  const fileKey = draftKey(worktreeId, file, null);
  const toggleEditor = (key: string) => setOpenEditor(openEditor === key ? null : key);

  // Every comment and draft on a line, with the line its code is on now.
  const items = [
    ...placedComments.map(({ comment, line, status }) => ({
      key: draftKey(worktreeId, file, comment.line, comment.id),
      isDraft: false,
      savedLine: comment.line,
      code: comment.code,
      line,
      outdated: status === "outdated",
      node: <SavedComment key={comment.id} comment={comment} {...editing} />,
    })),
    ...placedDrafts.map(({ key, line: savedLine, anchor, placed, outdated }) => ({
      key,
      isDraft: true,
      savedLine,
      code: anchor?.code,
      line: placed,
      outdated,
      node: (
        <DraftComment
          key={key}
          draftKey={key}
          place={placed === null
            ? { file, line: savedLine, code: "", ...anchor }
            : { file, line: placed, ...anchorAt(lines, placed) }}
          {...editing}
        />
      ),
    })),
  ];
  const unplaced = items.filter((i) => i.line === null);

  // The open editor must stay mounted when a refresh moves its code, or it would lose
  // its caret, and take the focus back from elsewhere. So everything below is one flat
  // list, with the editor as an item of its own. React can then move it, and gives it
  // back its focus and caret if it had them.
  const open = items.find((i) => i.key === openEditor);
  const editor = open && <Fragment key={`editor-${open.key}`}>{open.node}</Fragment>;

  const withOldPlace = (list: typeof items) => list.flatMap((i) => [
    <div key={i.key} className="diff-detached">
      <OldPlace line={i.savedLine} code={i.code} />
      {i !== open && i.node}
    </div>,
    i === open && editor,
  ]);
  const titled = (title: string, list: typeof items) =>
    list.length === 0 ? [] : [<p key={title} className="diff-unplaced-title">{title}</p>, ...withOldPlace(list)];

  return (
    <div className={wrap ? "diff-view diff-wrap" : "diff-view"}>
      {error !== null && (
        <p role="alert">
          {!unread ? "Couldn't refresh this diff, so it may be out of date"
            : remoteRepoId ? "Remote patch unavailable" : "Couldn't read this diff"}: {error}
        </p>
      )}
      <div className="diff-file-comment">
        <Button onClick={() => toggleEditor(fileKey)}>Comment on this file</Button>
        {draftKeys.includes(fileKey) && <span className="diff-draft-mark">Draft</span>}

        {fileComments.filter((c) => c.line === null).map((c) => <SavedComment key={c.id} comment={c} {...editing} />)}

        {openEditor === fileKey && (
          <DraftComment key={fileKey} draftKey={fileKey} place={{ file, line: null, code: "" }} {...editing} />
        )}
      </div>

      {[
        // Without the diff, nothing is known about where they belong.
        ...(unread ? withOldPlace(unplaced) : [
          ...titled("The code has changed since these comments", unplaced.filter((i) => i.outdated)),
          ...titled("Other drafts", unplaced.filter((i) => !i.outdated)),
        ]),
        !unread && hunks.length === 0 && (
          <p key="empty" className="diff-empty">{binary ? "Binary file — no text diff." : tooLarge ? "This file is too large to show." : "Nothing to show for this file."}</p>
        ),
        // Lines are keyed by number, so that they stay when a refresh changes the
        // hunks around them. The other rows are keyed by version, so React never
        // moves a line past them.
        ...hunks.flatMap((hunk, hi) => [
          <div className="diff-hunk-header" key={`${current?.version}-${hi}`}>{hunkTitle(hunk.header)}</div>,
          ...hunk.lines.flatMap((line, li) => {
            const no = line.newNo;
            const here = no === null ? [] : items.filter((i) => i.line === no);
            const draft = here.find((i) => i.isDraft);
            return [
              <div key={no === null ? `${current?.version}-${hi}-${li}` : `line-${no}`}>
                <div
                  className={`diff-row diff-row-${line.kind}`}
                  data-testid={no === null ? undefined : `diff-line-${no}`}
                  onClick={() => {
                    if (no !== null) toggleEditor(draft?.key ?? draftKey(worktreeId, file, no, anchorAt(lines, no)));
                  }}
                >
                  <span className="diff-lineno diff-lineno-old">{line.oldNo ?? ""}</span>
                  <span className="diff-lineno diff-lineno-new">{line.newNo ?? ""}</span>
                  {draft && draftKeys.includes(draft.key) && <span className="diff-draft-mark">Draft</span>}
                  <code className="diff-text">{line.text}</code>
                </div>

                {here.filter((i) => !i.isDraft && i !== open).map((i) => i.node)}
              </div>,
              no !== null && open?.line === no && editor,
            ];
          }),
        ]),
      ]}
    </div>
  );
}
