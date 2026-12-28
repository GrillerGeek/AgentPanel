import type { CodeAnchor } from "../types";
import type { DiffHunk } from "./diffParse";
import { newSideLines, placeComments } from "./placeComments";

/** Where an unsaved piece of review text belongs. */
export interface DraftAnchor {
  worktreeId: string;
  file: string;
  /** the new-side line number, or null for a comment about the whole file */
  line: number | null;
  /** set when the text is an unfinished edit of this saved comment */
  commentId?: string;
  /** the code a new comment on a line is about; older versions didn't save it */
  anchor?: CodeAnchor;
}

/**
 * The key a draft is stored under. JSON, so no character in a file name can
 * make two places share a key, and the parts can be read back.
 *
 * `about` is the saved comment being edited, or the code a new comment on a line
 * is about. The code is part of the key because the line number alone would give
 * a draft to whatever code is on that line later.
 */
export function draftKey(worktreeId: string, file: string, line: number | null, about?: string | CodeAnchor): string {
  if (about === undefined) return JSON.stringify([worktreeId, file, line]);
  if (typeof about === "string") return JSON.stringify([worktreeId, file, line, about]);
  const { code, before, after } = about;
  return JSON.stringify([worktreeId, file, line, { code, before, after }]);
}

function isCodeAnchor(value: unknown): value is CodeAnchor {
  if (!value || typeof value !== "object") return false;
  const { code, before, after } = value as Record<string, unknown>;
  return typeof code === "string" && [before, after].every((t) => t === undefined || typeof t === "string");
}

/** The parts of a key made by `draftKey`, or null for anything else. */
export function parseDraftKey(key: string): DraftAnchor | null {
  let parts: unknown;
  try {
    parts = JSON.parse(key);
  } catch {
    return null;
  }
  if (!Array.isArray(parts) || parts.length < 3 || parts.length > 4) return null;
  const [worktreeId, file, line, about] = parts;
  if (typeof worktreeId !== "string" || typeof file !== "string") return null;
  if (line !== null && typeof line !== "number") return null;
  if (parts.length === 3) return { worktreeId, file, line };
  if (typeof about === "string") return { worktreeId, file, line, commentId: about };
  return line !== null && isCodeAnchor(about) ? { worktreeId, file, line, anchor: about } : null;
}

/** A draft of a new comment, and the key it is stored under. */
export interface NewCommentDraft extends DraftAnchor {
  key: string;
}

/** The drafts of new comments in a worktree, by file and line. The one being
 *  written, `openKey`, is included while it is still blank. */
export function newCommentDrafts(drafts: Record<string, string>, worktreeId: string, openKey: string | null): NewCommentDraft[] {
  const keys = new Set([...Object.keys(drafts), ...(openKey === null ? [] : [openKey])]);
  return [...keys]
    .flatMap((key) => {
      const anchor = parseDraftKey(key);
      return anchor && anchor.worktreeId === worktreeId && anchor.commentId === undefined ? [{ key, ...anchor }] : [];
    })
    .sort((a, b) => a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0) || (a.key < b.key ? -1 : 1));
}

/** Where the code of each draft on a line of one file is now, by the rules of
 *  `placeComments`; null if it is outdated. */
export function placeDrafts<T extends DraftAnchor>(drafts: T[], hunks: DiffHunk[]): (T & { placed: number | null })[] {
  const lines = newSideLines(hunks);
  const taken = new Set<number>();
  return drafts.map((draft) => {
    const { file, line, anchor } = draft;
    // Without its code, all there is to go by is the number.
    let placed = anchor
      ? placeComments([{ id: "", file, line, body: "", ...anchor }], hunks)[0].line
      : line !== null && lines.has(line) ? line : null;
    // A line opens one draft, so a second one there must be shown elsewhere.
    if (placed !== null && taken.has(placed)) placed = null;
    if (placed !== null) taken.add(placed);
    return { ...draft, placed };
  });
}

/** `drafts` without those whose place matches `drop`. */
export function withoutDrafts(
  drafts: Record<string, string>,
  drop: (anchor: DraftAnchor) => boolean,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(drafts).filter(([key]) => {
      const anchor = parseDraftKey(key);
      return !anchor || !drop(anchor);
    }),
  );
}
