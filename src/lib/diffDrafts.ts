/** Where an unsaved piece of review text belongs. */
export interface DraftAnchor {
  worktreeId: string;
  file: string;
  /** the new-side line number, or null for a comment about the whole file */
  line: number | null;
  /** set when the text is an unfinished edit of this saved comment */
  commentId?: string;
}

/**
 * The key a draft is stored under. JSON, so no character in a file name can
 * make two places share a key, and the parts can be read back.
 */
export function draftKey(worktreeId: string, file: string, line: number | null, commentId?: string): string {
  return JSON.stringify(commentId === undefined ? [worktreeId, file, line] : [worktreeId, file, line, commentId]);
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
  const [worktreeId, file, line, commentId] = parts;
  if (typeof worktreeId !== "string" || typeof file !== "string") return null;
  if (line !== null && typeof line !== "number") return null;
  if (parts.length === 3) return { worktreeId, file, line };
  return typeof commentId === "string" ? { worktreeId, file, line, commentId } : null;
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
