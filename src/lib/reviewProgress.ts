import type { DiffComment } from "../types";

/** Git's header lines that say where a change is, not what it is. */
const HEADER = /^(diff --git |index |--- |\+\+\+ |new file mode 100644)/;

/** The backend's line in place of the text of a large new file (`large_file_patch`). */
export const TOO_LARGE = "Too large to show";

/** `record[key]`, but not what every object inherits: a file can be called "constructor". */
export const own = (record: Record<string, string> | undefined, key: string): string | undefined =>
  (record && Object.hasOwn(record, key) ? record[key] : undefined);

/**
 * A short text that is the same for two patches of a file if they change the same
 * lines. It leaves out what committing the file, or a base that moved, can alter:
 * headers, line numbers and carriage returns. The text around a change counts, so
 * the same line added elsewhere is another change.
 */
export function patchHash(patch: string): string {
  const kept: string[] = [];
  let inHunk = false;
  let newId = "";
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@ ")) {
      inHunk = true;
      kept.push("@@");
    } else if (inHunk || !HEADER.test(line)) {
      // Without its text, the id of a file's new content is all there is to compare.
      const noText = !inHunk && (line.startsWith("Binary files ") || line === TOO_LARGE);
      if (line) kept.push(noText ? `content ${newId}` : line.replace(/\r+$/, ""));
    } else if (line.startsWith("index ")) {
      newId = /\.\.([0-9a-f]+)/.exec(line)?.[1] ?? "";
    }
  }
  return hash(kept.join("\n"));
}

/** cyrb53: fast, and 53 bits are plenty to notice a change. Not for security. */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export type ViewState = "new" | "viewed" | "changed";

/** `saved` is the hash of the patch that was marked as viewed, if one was. */
export function viewState(saved: string | undefined, current: string): ViewState {
  if (saved === undefined) return "new";
  return saved === current ? "viewed" : "changed";
}

/** Whether "Send" includes this comment. */
export const isUnsent = (c: DiffComment) => !c.sentAt && !c.resolved;
