import { describe, it, expect } from "vitest";
import { parseUnifiedDiff } from "./diffParse";
import { draftKey, newCommentDrafts, parseDraftKey, placeDrafts } from "./diffDrafts";

describe("draftKey", () => {
  it("round-trips any file name", () => {
    for (const file of ['a "b", 1].ts', "a\\b|c:3\n.ts", "null"]) {
      expect(parseDraftKey(draftKey("folder:/x", file, 3))).toEqual({ worktreeId: "folder:/x", file, line: 3 });
      expect(parseDraftKey(draftKey("w", file, null, "c1"))).toEqual({ worktreeId: "w", file, line: null, commentId: "c1" });
    }
  });

  it("keeps the line's text and neighbours", () => {
    const anchor = { code: "}", before: "a", after: "b" };
    expect(parseDraftKey(draftKey("w", "a", 3, anchor))).toEqual({ worktreeId: "w", file: "a", line: 3, anchor });
    expect(parseDraftKey(draftKey("w", "a", 3, { code: "" }))).toEqual({ worktreeId: "w", file: "a", line: 3, anchor: { code: "" } });
  });

  it("gives every place its own key", () => {
    const keys = [
      draftKey("w", "a", 1), draftKey("w", "a", 11), draftKey("w", "a", null), draftKey("w", "null", null),
      draftKey("w", "a", 1, "c1"), draftKey("w,a", "", 1), draftKey("w", "a,1", null),
      draftKey("w", "a", 1, { code: "x" }), draftKey("w", "a", 1, { code: "x", after: "y" }), draftKey("w", "a", 1, { code: "x", before: "y" }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("rejects keys it did not make", () => {
    for (const key of ["", "nonsense", "null", "{}", "[]", '["w","a"]', '["w","a","1"]', '["w","a",1,2]', '["w","a",1,"c","x"]',
      '["w","a",1,null]', '["w","a",1,{}]', '["w","a",1,{"code":"x","before":2}]', '["w","a",null,{"code":"x"}]'])
      expect(parseDraftKey(key)).toBeNull();
  });
});

describe("newCommentDrafts", () => {
  it("lists one worktree's drafts of new comments by place, with the open one even while blank", () => {
    const open = draftKey("w", "a", 2, { code: "x" });
    const drafts = [draftKey("w", "b", 1), draftKey("w", "a", 9), draftKey("other", "a", 1), draftKey("w", "a", 1, "c1")];
    expect(newCommentDrafts(drafts, "w", open).map((d) => [d.file, d.line])).toEqual([["a", 2], ["a", 9], ["b", 1]]);
    expect(newCommentDrafts(drafts, "w", draftKey("w", "a", 1, "c1"))).toHaveLength(2);
  });
});

describe("placeDrafts", () => {
  const hunks = parseUnifiedDiff("@@ -4,2 +4,2 @@\n one\n two\n");
  const place = (...keys: string[]) =>
    placeDrafts(newCommentDrafts(keys, "w", null), hunks).map((d) => d.placed);

  it("follows the code, and finds none for code that changed", () => {
    expect(place(draftKey("w", "a", 1, { code: "two" }))).toEqual([5]);
    expect(place(draftKey("w", "a", 4, { code: "gone" }))).toEqual([null]);
  });

  it("goes by the number for a draft from an older version", () => {
    expect(place(draftKey("w", "a", 4), draftKey("w", "a", 8))).toEqual([4, null]);
  });

  it("puts one draft on a line, so none is hidden behind another", () => {
    expect(place(draftKey("w", "a", 1, { code: "two" }), draftKey("w", "a", 5))).toEqual([5, null]);
  });

  it("calls only code that was looked for outdated", () => {
    const drafts = [draftKey("w", "a", 1, { code: "gone" }), draftKey("w", "a", 2, { code: "two" }), draftKey("w", "a", 5), draftKey("w", "a", 80)];
    expect(placeDrafts(newCommentDrafts(drafts, "w", null), hunks).map((d) => d.outdated)).toEqual([true, false, false, false]);
  });
});
