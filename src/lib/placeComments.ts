import type { CodeAnchor, DiffComment } from "../types";
import type { DiffHunk } from "./diffParse";

/** Where a comment's code is now. */
export interface PlacedComment {
  comment: DiffComment;
  /** the new-side line, or null when it is outdated or about the whole file */
  line: number | null;
  status: "current" | "moved" | "outdated";
}

/** The text of every line of the new file that the diff shows, by number. */
export function newSideLines(hunks: DiffHunk[]): Map<number, string> {
  return new Map(hunks.flatMap((h) => h.lines).flatMap((l) => (l.newNo === null ? [] : [[l.newNo, l.text] as const])));
}

/** What to save with a comment on `line`, so that its code can be found again. */
export function anchorAt(lines: Map<number, string>, line: number): CodeAnchor {
  const [before, after] = [lines.get(line - 1), lines.get(line + 1)];
  return {
    code: lines.get(line) ?? "",
    ...(before !== undefined && { before }),
    ...(after !== undefined && { after }),
  };
}

const same = (a: string | undefined, b: string | undefined) => a?.trim() === b?.trim();

/**
 * Find the code that each comment on one file is about in that file's diff.
 *
 * A comment stays on its line while the text there is the same and no neighbour
 * differs. Otherwise it goes to the line with the same text and the most matching
 * neighbours, or to the only line with that text. If that leaves a choice, or
 * nothing, it is outdated: a wrong line is worse than none.
 */
export function placeComments(comments: DiffComment[], hunks: DiffHunk[]): PlacedComment[] {
  const lines = newSideLines(hunks);
  return comments.map((comment) => {
    if (comment.line === null) return { comment, line: null, status: "current" };
    const line = findLine(comment, comment.line, lines);
    return { comment, line, status: line === null ? "outdated" : line === comment.line ? "current" : "moved" };
  });
}

function findLine({ code, before, after }: CodeAnchor, saved: number, lines: Map<number, string>): number | null {
  const agrees = (text: string | undefined, no: number) =>
    text === undefined || !lines.has(no) || same(text, lines.get(no));
  if (lines.has(saved) && same(code, lines.get(saved)) && agrees(before, saved - 1) && agrees(after, saved + 1)) return saved;

  // A blank neighbour is too common to say anything.
  const matches = (text: string | undefined, no: number) => (text?.trim() && same(text, lines.get(no)) ? 1 : 0);
  const found = [...lines.keys()]
    .filter((no) => same(code, lines.get(no)))
    .map((no) => ({ no, score: matches(before, no - 1) + matches(after, no + 1) }));
  const top = found.reduce((max, f) => Math.max(max, f.score), 0);
  const best = found.filter((f) => f.score === top);
  // Blank lines and lone brackets are everywhere.
  if (best.length !== 1 || (top === 0 && code.trim().length <= 1)) return null;
  return best[0].no;
}
