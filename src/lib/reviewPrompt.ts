import type { DiffComment } from "../types";

/** Without control characters except tabs and line breaks. An agent can write them into
 *  its code, and the terminal pastes them as they are: an escape sequence could end the
 *  paste, and a carriage return is Enter. */
const printable = (text: string) => text.replace(/[^\P{Cc}\t\n]/gu, "");
const oneLine = (text: string) => printable(text).replaceAll("\n", "");

/**
 * Turn a worktree's review comments into one prompt for the agent.
 *
 * Grouped by file so the agent can batch its edits per file rather than
 * re-opening the same file once per comment. Each anchored comment cites both
 * the line number and the source text: the number may be stale if the agent
 * has edited since, and the text is what makes the comment recoverable when it
 * is. Comments whose id is in `outdated` say that their code has changed, so
 * the agent doesn't trust the line number.
 *
 * No trailing newline — this is written straight into the agent's input box
 * (see the store's sendReviewToAgent), and a trailing newline there reads as a
 * blank line, or on some CLIs submits early.
 */
export function composeReviewPrompt(comments: DiffComment[], outdated: ReadonlySet<string> = new Set()): string {
  if (comments.length === 0) return "";

  const byFile = new Map<string, DiffComment[]>();
  for (const comment of comments) {
    const list = byFile.get(comment.file) ?? [];
    list.push(comment);
    byFile.set(comment.file, list);
  }

  const plural = comments.length === 1 ? "" : "s";
  const parts: string[] = [
    `Please address the following ${comments.length} review comment${plural} on your changes.`,
    "",
  ];

  for (const [file, list] of byFile) {
    parts.push(`${oneLine(file)}:`);
    for (const comment of list) {
      const note = outdated.has(comment.id) ? " (the code has changed since this comment)" : "";
      if (comment.line === null) {
        parts.push(`  (whole file)${note}`);
      } else {
        const code = oneLine(comment.code).trim();
        // `code` is the diff line's text, which is legitimately empty when the
        // comment anchors to a blank line — don't emit a dangling colon.
        parts.push(`  line ${comment.line}${note}${code ? `: ${code}` : ""}`);
      }
      parts.push(`    -> ${printable(comment.body).trim()}`);
    }
    parts.push("");
  }

  return parts.join("\n").trimEnd();
}
