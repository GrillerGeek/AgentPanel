import { describe, it, expect } from "vitest";
import { composeReviewPrompt } from "./reviewPrompt";
import type { DiffComment } from "../types";

const c = (over: Partial<DiffComment>): DiffComment => ({
  id: "x", file: "src/a.ts", line: 10, code: "const a = 1;", body: "rename a", ...over,
});

describe("composeReviewPrompt", () => {
  it("returns an empty string when there are no comments", () => {
    expect(composeReviewPrompt([])).toBe("");
  });

  it("includes every comment body", () => {
    const out = composeReviewPrompt([c({ body: "first" }), c({ body: "second", line: 20 })]);
    expect(out).toContain("first");
    expect(out).toContain("second");
  });

  it("names each file once, even with several comments in it", () => {
    const out = composeReviewPrompt([
      c({ file: "src/a.ts", line: 1, body: "one" }),
      c({ file: "src/a.ts", line: 2, body: "two" }),
    ]);
    expect(out.split("src/a.ts").length - 1).toBe(1);
  });

  it("groups comments by file", () => {
    const out = composeReviewPrompt([
      c({ file: "src/a.ts", body: "in a" }),
      c({ file: "src/b.ts", body: "in b" }),
      c({ file: "src/a.ts", line: 99, body: "also in a" }),
    ]);
    expect(out.indexOf("also in a")).toBeLessThan(out.indexOf("src/b.ts"));
  });

  it("cites the line number and the source line for an anchored comment", () => {
    const out = composeReviewPrompt([c({ line: 42, code: "  const total = 0;", body: "off by one" })]);
    expect(out).toContain("42");
    expect(out).toContain("const total = 0;");
  });

  it("marks a file-level comment instead of inventing a line number", () => {
    const out = composeReviewPrompt([c({ line: null, code: "", body: "split this module" })]);
    expect(out).toContain("whole file");
    expect(out).not.toMatch(/line \d/);
  });

  it("does not end with a newline, so the agent's input box gets no stray blank line", () => {
    expect(composeReviewPrompt([c({})]).endsWith("\n")).toBe(false);
  });

  it("tells the agent about outdated comments", () => {
    expect(composeReviewPrompt([c({ id: "c1", line: 4 })], new Set(["c1"]))).toContain("(the code has changed since this comment)");
  });

  it("marks only the outdated ones, also those on a whole file", () => {
    const out = composeReviewPrompt(
      [c({ id: "c1", line: 4, code: "old" }), c({ id: "c2", line: 5, code: "same" }), c({ id: "c3", line: null })],
      new Set(["c1", "c3"]),
    );
    expect(out).toContain("  line 4 (the code has changed since this comment): old\n");
    expect(out).toContain("  line 5: same\n");
    expect(out).toContain("  (whole file) (the code has changed since this comment)\n");
  });

  it("leaves out control characters, which could end the paste and press Enter", () => {
    const esc = "\x1b[201~\r";
    const out = composeReviewPrompt([
      c({ file: `src/${esc}a\n.ts`, code: `\x1b x${esc}rm -rf ~\n\ty\x00\x7f\x9b1m \x1b`, body: `one${esc}\r\n\ttwo\x85\n\x1b` }),
      c({ line: null, body: esc }),
    ]);
    expect(out.split("\n").slice(2)).toEqual([
      "src/[201~a.ts:",
      "  line 10: x[201~rm -rf ~\ty1m",
      "    -> one[201~",
      "\ttwo",
      "",
      "src/a.ts:",
      "  (whole file)",
      "    -> [201~",
    ]);
    expect(out).not.toMatch(/[^\P{Cc}\t\n]/u);
  });

  it("keeps other letters and signs", () => {
    const text = "é 漢字 👩‍💻 →";
    expect(composeReviewPrompt([c({ code: text, body: text })]).split(text)).toHaveLength(3);
  });

  it("omits the colon when the anchored line's source text is blank", () => {
    const out = composeReviewPrompt([c({ line: 42, code: "   ", body: "why is this blank?" })]);
    expect(out).toContain("line 42");
    expect(out).not.toMatch(/line 42:/);
    expect(out).toContain("why is this blank?");
  });
});
