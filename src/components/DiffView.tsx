import { Fragment, useEffect, useMemo, useState } from "react";
import { useStore } from "../state/store";
import { hunkTitle, parseUnifiedDiff } from "../lib/diffParse";
import { draftKey, newCommentDrafts, placeDrafts } from "../lib/diffDrafts";
import { anchorAt, newSideLines, placeComments } from "../lib/placeComments";
import { readFilePatch } from "../lib/reviewDiff";
import type { DiffComment } from "../types";
import { Button } from "./Button";
import { DetachedComments, OldPlace } from "./DetachedComments";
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
 * Those whose code has changed are above the diff, with the code they were about.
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
}: {
  worktreeId: string;
  path: string;
  file: string;
  /** Bumped by DiffPanel on every worktrees-changed event, so an open diff
   *  re-fetches instead of going stale while the file list beneath it updates. */
  refreshNonce: number;
  remoteRepoId?: string;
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
  const binary = patch.split("\n").some((line) => line.startsWith("Binary files "));
  // The draft key of the one open editor. A key names a line, the whole file or
  // a saved comment being edited, so no two editors can both read as open.
  const [openEditor, setOpenEditor] = useState<string | null>(null);
  const comments = useStore((s) => s.diffComments[worktreeId] ?? EMPTY_COMMENTS);
  const drafts = useStore((s) => s.diffDrafts);

  useEffect(() => {
    let cancelled = false;
    void readFilePatch({ path, remoteRepoId }, file)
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
  }, [source, path, file, refreshNonce, remoteRepoId]);

  const fileComments = comments.filter((c) => c.file === file);
  const fileDrafts = newCommentDrafts(drafts, worktreeId, openEditor).filter((d) => d.file === file);
  const editing = { worktreeId, openEditor, setOpenEditor };

  if (!current) {
    if (error === null) return <p className="diff-loading">Loading diff…</p>;
    return (
      <>
        <p role="alert">{remoteRepoId ? "Remote patch unavailable" : "Couldn't read this diff"}: {error}</p>
        <DetachedComments comments={fileComments} drafts={fileDrafts} {...editing} />
      </>
    );
  }

  const fileKey = draftKey(worktreeId, file, null);
  const toggleEditor = (key: string) => setOpenEditor(openEditor === key ? null : key);

  // Every comment and draft on a line, with the line its code is on now.
  const lines = newSideLines(hunks);
  const items = [
    ...placeComments(fileComments.filter((c) => c.line !== null), hunks).map(({ comment, line }) => ({
      key: draftKey(worktreeId, file, comment.line, comment.id),
      isDraft: false,
      savedLine: comment.line,
      code: comment.code,
      line,
      node: <SavedComment key={comment.id} comment={comment} {...editing} />,
    })),
    ...placeDrafts(fileDrafts.filter((d) => d.line !== null), hunks).map(({ key, line: savedLine, anchor, placed }) => ({
      key,
      isDraft: true,
      savedLine,
      code: anchor?.code,
      line: placed,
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
  const outdated = items.filter((i) => i.line === null);

  // The open editor must stay mounted when a refresh moves its code, or it would lose
  // its caret, and take the focus back from elsewhere. So everything below is one flat
  // list, with the editor as an item of its own. React can then move it, and gives it
  // back its focus and caret if it had them.
  const open = items.find((i) => i.key === openEditor);
  const editor = open && <Fragment key={`editor-${open.key}`}>{open.node}</Fragment>;

  return (
    <div className="diff-view">
      {error !== null && <p role="alert">Couldn't refresh this diff, so it may be out of date: {error}</p>}
      <div className="diff-file-comment">
        <Button onClick={() => toggleEditor(fileKey)}>Comment on this file</Button>
        {drafts[fileKey] !== undefined && <span className="diff-draft-mark">Draft</span>}

        {fileComments.filter((c) => c.line === null).map((c) => <SavedComment key={c.id} comment={c} {...editing} />)}

        {openEditor === fileKey && (
          <DraftComment key={fileKey} draftKey={fileKey} place={{ file, line: null, code: "" }} {...editing} />
        )}
      </div>

      {[
        outdated.length > 0 && <p key="outdated" className="diff-outdated-title">The code has changed since these comments</p>,
        ...outdated.flatMap((i) => [
          <div key={i.key} className="diff-detached">
            <OldPlace line={i.savedLine} code={i.code} />
            {i !== open && i.node}
          </div>,
          i === open && editor,
        ]),
        hunks.length === 0 && (
          <p key="empty" className="diff-empty">{binary ? "Binary file — no text diff." : "Nothing to show for this file."}</p>
        ),
        // Lines are keyed by number, so that they stay when a refresh changes the
        // hunks around them. The other rows are keyed by version, so React never
        // moves a line past them.
        ...hunks.flatMap((hunk, hi) => [
          <div className="diff-hunk-header" key={`${current.version}-${hi}`}>{hunkTitle(hunk.header)}</div>,
          ...hunk.lines.flatMap((line, li) => {
            const no = line.newNo;
            const here = no === null ? [] : items.filter((i) => i.line === no);
            const draft = here.find((i) => i.isDraft);
            return [
              <div key={no === null ? `${current.version}-${hi}-${li}` : `line-${no}`}>
                <div
                  className={`diff-row diff-row-${line.kind}`}
                  data-testid={no === null ? undefined : `diff-line-${no}`}
                  onClick={() => {
                    if (no !== null) toggleEditor(draft?.key ?? draftKey(worktreeId, file, no, anchorAt(lines, no)));
                  }}
                >
                  <span className="diff-lineno diff-lineno-old">{line.oldNo ?? ""}</span>
                  <span className="diff-lineno diff-lineno-new">{line.newNo ?? ""}</span>
                  {draft && drafts[draft.key] !== undefined && <span className="diff-draft-mark">Draft</span>}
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
