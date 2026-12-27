import { describe, it, expect } from "vitest";
import { draftKey, parseDraftKey } from "./diffDrafts";

describe("draftKey", () => {
  it("round-trips any file name", () => {
    for (const file of ['a "b", 1].ts', "a\\b|c:3\n.ts", "null"]) {
      expect(parseDraftKey(draftKey("folder:/x", file, 3))).toEqual({ worktreeId: "folder:/x", file, line: 3 });
      expect(parseDraftKey(draftKey("w", file, null, "c1"))).toEqual({ worktreeId: "w", file, line: null, commentId: "c1" });
    }
  });

  it("gives every place its own key", () => {
    const keys = [
      draftKey("w", "a", 1), draftKey("w", "a", 11), draftKey("w", "a", null), draftKey("w", "null", null),
      draftKey("w", "a", 1, "c1"), draftKey("w,a", "", 1), draftKey("w", "a,1", null),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("rejects keys it did not make", () => {
    for (const key of ["", "nonsense", "null", "{}", "[]", '["w","a"]', '["w","a","1"]', '["w","a",1,2]', '["w","a",1,"c","x"]'])
      expect(parseDraftKey(key)).toBeNull();
  });
});
