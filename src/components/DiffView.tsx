import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { useStore } from "../state/store";
import { hunkTitle, parseUnifiedDiff, type DiffHunk } from "../lib/diffParse";
import { draftKey, newCommentDrafts, placeDrafts } from "../lib/diffDrafts";
import { anchorAt, newSideLines, placeComments } from "../lib/placeComments";
import { readFilePatch } from "../lib/reviewDiff";
import { TOO_LARGE } from "../lib/reviewProgress";
import { editButton, useCommentEditor } from "../lib/useCommentEditor";
import { useRovingFocus } from "../lib/useRovingFocus";
import type { DiffComment } from "../types";
import { Button } from "./Button";
import { OldPlace } from "./DetachedComments";
import { DraftComment } from "./DraftComment";
import { SavedComment } from "./SavedComment";

// Stable reference for "no comments yet": a fresh `[]` on every selector call
// would make zustand's useSyncExternalStore see a "changed" value on every
// render and re-render forever (no shallow-equal in zustand v5 by default).
const EMPTY_COMMENTS: DiffComment[] = [];

/** How many lines can be commented on, and which of them is at the first change. */
function lineStops(hunks: DiffHunk[]): { count: number; first: number } {
  const all = hunks.flatMap((h) => h.lines);
  const numbered = (lines: typeof all) => lines.filter((l) => l.newNo !== null).length;
  const count = numbered(all);
  const change = all.findIndex((l) => l.kind === "add" || l.kind === "del");
  // A deleted line has no stop of its own: the next one, or at the end the last.
  return { count, first: Math.max(0, Math.min(numbered(all.slice(0, change)), count - 1)) };
}

/** What is selected, to compare. */
const selectionEnds = () => {
  const s = window.getSelection();
  return s && !s.isCollapsed ? [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] : null;
};

/**
 * One file's unified diff, with a comment affordance on every numbered line.
 *
 * Comments anchor to the **new-side** line number: that is the line that exists
 * in the agent's current file, so it is the one the agent can act on. Deleted
 * lines have no new-side number and are therefore not commentable — comment on
 * the surrounding context instead, or use the file-level comment.
 *
 * The number of a line is a button that opens its editor. All of them are one tab
 * stop, and the arrow keys move between them without rendering anything.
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
  const { openEditor, setOpenEditor, closeEditor, forgetEditor } = useCommentEditor();
  // An editor takes the focus when it appears, so don't bring one back later.
  const [editorSource, setEditorSource] = useState(source);
  if (editorSource !== source) {
    setEditorSource(source);
    forgetEditor();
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

  const viewRef = useRef<HTMLDivElement>(null);
  const fileButtonRef = useRef<HTMLButtonElement>(null);
  const textId = useId();
  /** The buttons of the lines, in order. Kept, since looking for them takes long in a large diff. */
  const lineButtons = useRef<HTMLButtonElement[]>([]);
  useLayoutEffect(() => {
    lineButtons.current = [...(viewRef.current?.querySelectorAll<HTMLButtonElement>("button.diff-lineno") ?? [])];
  }, [hunks]);
  const { count: stopCount, first: firstStop } = useMemo(() => lineStops(hunks), [hunks]);
  const roving = useRovingFocus(stopCount, "vertical", (i) => lineButtons.current[i]);
  // Only when lines appear: later the stop stays where the user left it.
  const hasLines = stopCount > 0;
  useLayoutEffect(() => {
    if (hasLines) roving.stopAt(firstStop);
  }, [source, hasLines]);
  /** what was selected when the mouse button went down */
  const selectedBefore = useRef<ReturnType<typeof selectionEnds>>(null);
  /** the editor that the last click on a line opened */
  const openedByClick = useRef<string | null>(null);

  if (unread && error === null) return <p className="diff-loading">Loading diff…</p>;

  const editing = { worktreeId, openEditor, setOpenEditor };
  const fileKey = draftKey(worktreeId, file, null);
  const toggleEditor = (key: string) => setOpenEditor(openEditor === key ? null : key);
  const focusLine = (line: number | null) => () =>
    lineButtons.current.find((b) => b.textContent === String(line)) ?? fileButtonRef.current;
  const focusEdit = (key: string) => () => editButton(viewRef.current, key) ?? fileButtonRef.current;

  const onLineClick = (e: MouseEvent, key: string) => {
    const now = selectionEnds();
    const selects = now?.some((end, i) => end !== selectedBefore.current?.[i]);
    if (!selects) {
      openedByClick.current = openEditor === key ? null : key;
      toggleEditor(key);
    } else if (e.detail > 1 && openEditor === openedByClick.current) {
      // A double-click, whose first click opened it. That can have moved the lines, so
      // this one may be on another.
      setOpenEditor(null);
    }
  };

  /** The line a screen further, or the next one if that is taller. */
  const pageFrom = (from: number, step: 1 | -1) => {
    const top = (i: number) => lineButtons.current[i].getBoundingClientRect().top;
    const [start, height] = [top(from), viewRef.current?.closest(".diff-panel")?.clientHeight ?? 0];
    const inReach = (i: number) => i >= 0 && i < stopCount;
    let to = from + step;
    while (inReach(to + step) && Math.abs(top(to + step) - start) < height) to += step;
    return inReach(to) ? to : from;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "PageDown" ? 1 : e.key === "PageUp" ? -1 : 0;
    if (!step) return roving.onKeyDown(e);
    const from = lineButtons.current.indexOf(e.target as HTMLButtonElement);
    if (from < 0 || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    lineButtons.current[pageFrom(from, step)].focus();
  };

  // Every comment and draft on a line, with the line its code is on now.
  const items = [
    ...placedComments.map(({ comment, line, status }) => ({
      key: draftKey(worktreeId, file, comment.line, comment.id),
      isDraft: false,
      savedLine: comment.line,
      code: comment.code,
      line,
      outdated: status === "outdated",
      node: (
        <SavedComment
          key={comment.id}
          comment={comment}
          {...editing}
          onClose={() => closeEditor(focusEdit(draftKey(worktreeId, file, comment.line, comment.id)))}
        />
      ),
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
          onClose={() => closeEditor(focusLine(placed))}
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

  let stop = 0; // counts the lines that can be commented on

  return (
    <div
      ref={viewRef}
      className={wrap ? "diff-view diff-wrap" : "diff-view"}
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        const i = lineButtons.current.indexOf(e.target as Element as HTMLButtonElement);
        if (i >= 0) roving.stopAt(i);
      }}
      onMouseDown={() => { selectedBefore.current = selectionEnds(); }}
    >
      <span id={`${textId}-added`} hidden>Added</span>
      {error !== null && (
        <p role="alert">
          {!unread ? "Couldn't refresh this diff, so it may be out of date"
            : remoteRepoId ? "Remote patch unavailable" : "Couldn't read this diff"}: {error}
        </p>
      )}
      <div className="diff-file-comment">
        <Button ref={fileButtonRef} onClick={() => toggleEditor(fileKey)}>Comment on this file</Button>
        {draftKeys.includes(fileKey) && <span className="diff-draft-mark">Draft</span>}

        {fileComments.filter((c) => c.line === null).map((c) => (
          <SavedComment
            key={c.id}
            comment={c}
            {...editing}
            onClose={() => closeEditor(focusEdit(draftKey(worktreeId, file, null, c.id)))}
          />
        ))}

        {openEditor === fileKey && (
          <DraftComment
            key={fileKey}
            draftKey={fileKey}
            place={{ file, line: null, code: "" }}
            {...editing}
            onClose={() => closeEditor(() => fileButtonRef.current)}
          />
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
            const hasDraft = draft !== undefined && draftKeys.includes(draft.key);
            const saved = here.filter((i) => !i.isDraft).length;
            const added = line.kind === "add";
            return [
              <div key={no === null ? `${current?.version}-${hi}-${li}` : `line-${no}`}>
                <div
                  className={`diff-row diff-row-${line.kind}`}
                  data-testid={no === null ? undefined : `diff-line-${no}`}
                  onClick={(e) => {
                    if (no !== null) onLineClick(e, draft?.key ?? draftKey(worktreeId, file, no, anchorAt(lines, no)));
                  }}
                >
                  {/* The empty number of an added or deleted line says in words which it is. */}
                  {added
                    ? <span className="diff-lineno" role="img" aria-label="Added" />
                    : <span className="diff-lineno">{line.oldNo ?? ""}</span>}
                  {no !== null ? (
                    <button
                      type="button"
                      className="diff-lineno"
                      tabIndex={roving.tabIndex(stop++)}
                      aria-label={`Comment on line ${no}${hasDraft ? ", draft" : ""}${saved ? `, ${saved} comment${saved === 1 ? "" : "s"}` : ""}`}
                      aria-describedby={`${added ? `${textId}-added ` : ""}${textId}-${no}`}
                    >
                      {no}
                    </button>
                  ) : line.kind === "del"
                    ? <span className="diff-lineno" role="img" aria-label="Deleted" />
                    : <span className="diff-lineno" />}
                  {hasDraft && <span className="diff-draft-mark">Draft</span>}
                  {/* Chromium makes a line that scrolls a tab stop of its own. */}
                  <code id={no === null ? undefined : `${textId}-${no}`} className="diff-text" tabIndex={wrap ? undefined : -1}>{line.text}</code>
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
