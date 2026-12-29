import { describe, expect, it } from "vitest";
import type { DiffComment } from "../types";
import type { DiffHunk } from "./diffParse";
import { parseUnifiedDiff } from "./diffParse";
import { anchorAt, newSideLines, placeComments } from "./placeComments";

const cm = (over: Partial<DiffComment> = {}): DiffComment => ({ id: "c", file: "a.ts", line: 1, code: "", body: "b", ...over });
/** One hunk with these new-side lines, by number. */
const hunksOf = (lines: Record<number, string>): DiffHunk[] => [{
  header: "@@",
  lines: Object.entries(lines).map(([no, text]) => ({ kind: "context", text, oldNo: null, newNo: Number(no) })),
}];
const OUTDATED = { line: null, status: "outdated" };

describe("placeComments", () => {
  it("follows code that moved", () => {
    expect(placeComments([cm({ line: 4, code: "return a;" })], hunksOf({ 9: "return a;" }))[0]).toMatchObject({ line: 9, status: "moved" });
  });

  it("uses neighbours when the line repeats", () => {
    const h = hunksOf({ 5: "}", 6: "x", 20: "foo()", 21: "}", 22: "bar()" });
    expect(placeComments([cm({ line: 5, code: "}", before: "foo()", after: "bar()" })], h)[0]).toMatchObject({ line: 21, status: "moved" });
  });

  it("marks changed code outdated instead of guessing", () => {
    expect(placeComments([cm({ line: 4, code: "old" })], hunksOf({ 4: "new" }))[0]).toMatchObject(OUTDATED);
  });

  it("stays on the same line, whatever its indentation", () => {
    const h = hunksOf({ 3: "a", 4: "    return a;", 5: "b" });
    expect(placeComments([cm({ line: 4, code: "  return a;", before: " a", after: "b" })], h)[0]).toMatchObject({ line: 4, status: "current" });
  });

  it.each(["", "}", "return;"])("keeps a comment without neighbours, as older versions saved it, on its line: %j", (code) => {
    expect(placeComments([cm({ line: 4, code })], hunksOf({ 4: code, 8: code }))[0]).toMatchObject({ line: 4, status: "current" });
  });

  it("stays when a neighbour is no longer shown", () => {
    const h = hunksOf({ 4: "}", 5: "b" });
    expect(placeComments([cm({ line: 4, code: "}", before: "a", after: "b" })], h)[0]).toMatchObject({ line: 4, status: "current" });
  });

  it("stays when only one neighbour changed", () => {
    const h = hunksOf({ 3: "a", 4: "}", 5: "new", 9: "}" });
    expect(placeComments([cm({ line: 4, code: "}", before: "a", after: "b" })], h)[0]).toMatchObject({ line: 4, status: "current" });
  });

  it("does not choose between equal matches", () => {
    const h = hunksOf({ 5: "return null;", 9: "return null;" });
    expect(placeComments([cm({ line: 2, code: "return null;" })], h)[0]).toMatchObject(OUTDATED);
  });

  it.each(["", "  ", "}"])("does not follow %j without a matching neighbour", (code) => {
    expect(placeComments([cm({ line: 2, code, before: "a", after: "b" })], hunksOf({ 8: "x", 9: code, 10: "y" }))[0]).toMatchObject(OUTDATED);
  });

  it("does not take a blank neighbour for a match", () => {
    expect(placeComments([cm({ line: 2, code: "}", before: "a", after: "" })], hunksOf({ 8: "x", 9: "}", 10: "" }))[0]).toMatchObject(OUTDATED);
  });

  it("never matches a deleted line", () => {
    const hunks = parseUnifiedDiff("@@ -4,1 +4,1 @@\n-old\n+new\n");
    expect(placeComments([cm({ line: 4, code: "old" })], hunks)[0]).toMatchObject(OUTDATED);
  });

  it("keeps a comment on the whole file current", () => {
    expect(placeComments([cm({ line: null })], [])[0]).toMatchObject({ line: null, status: "current" });
  });

  it("returns every comment, unchanged and in order", () => {
    const comments = [cm({ id: "1", line: 4, code: "a" }), cm({ id: "2", line: 5, code: "gone" })];
    expect(placeComments(comments, hunksOf({ 9: "a" })).map((p) => p.comment)).toEqual(comments);
  });
});

describe("anchorAt", () => {
  it("takes the neighbours from the new side, and leaves out those not shown", () => {
    const lines = newSideLines(parseUnifiedDiff("@@ -1,3 +1,3 @@\n a\n-old\n+new\n c\n@@ -9,1 +9,1 @@\n z\n"));
    expect(anchorAt(lines, 2)).toEqual({ code: "new", before: "a", after: "c" });
    expect(anchorAt(lines, 3)).toEqual({ code: "c", before: "new" });
  });
});
