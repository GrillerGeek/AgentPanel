import { describe, expect, it } from "vitest";
import { isUnsent, patchHash, viewState } from "./reviewProgress";

describe("viewState", () => {
  it("notices changes after viewing", () => {
    const h = patchHash("+a");
    expect(viewState(undefined, h)).toBe("new");
    expect(viewState(h, h)).toBe("viewed");
    expect(viewState(h, patchHash("+b"))).toBe("changed");
  });
});

describe("patchHash", () => {
  const HEAD = "diff --git a/a.ts b/a.ts\nindex 1111..2222 100644\n--- a/a.ts\n+++ b/a.ts\n";
  const BODY = "@@ -1,2 +1,2 @@ function f() {\n one\n-two\n+three\n";
  const NEW = "--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1 @@\n+one\n";
  const binary = (ids: string) => `diff --git a/a.png b/a.png\nindex ${ids}\nBinary files a/a.png and b/a.png differ\n`;

  it.each([
    ["the base moved, and the lines with it", HEAD + BODY,
      HEAD.replace("1111..2222", "3333..4444") + BODY.replace("@@ -1,2 +1,2 @@ function f() {", "@@ -9,2 +8,2 @@ class A {")],
    ["a new file was committed", `diff --git a/a.ts b/a.ts\n${NEW}`,
      `diff --git a/a.ts b/a.ts\nnew file mode 100644\nindex 0000..2222\n${NEW}`],
    ["git turned CRLF into LF", NEW.replace("+one\n", "+one\r\n"), NEW],
    ["the base of a binary file moved", binary("1111..2222 100644"), binary("3333..2222 100644")],
  ])("is the same when %s", (_, before, after) => {
    expect(patchHash(after)).toBe(patchHash(before));
  });

  it.each([
    ["a changed line", HEAD + BODY, HEAD + BODY.replace("three", "four")],
    ["the same line added elsewhere", HEAD + BODY, HEAD + BODY.replace(" one", " zero")],
    ["a removed line that looks like a header", HEAD + BODY, `${HEAD}${BODY}--- a/a.ts\n`],
    ["a missing final newline", NEW, NEW + "\\ No newline at end of file\n"],
    ["another binary file", binary("1111..2222 100644"), binary("1111..5555 100644")],
    ["a file that may now be run", "", "diff --git a/a.sh b/a.sh\nold mode 100644\nnew mode 100755\n"],
    ["a new file that may now be run", `diff --git a/a.ts b/a.ts\nnew file mode 100644\n${NEW}`, `diff --git a/a.ts b/a.ts\nnew file mode 100755\n${NEW}`],
    ["another file that is too large to show", "index 0000..2222\nToo large to show\n", "index 0000..5555\nToo large to show\n"],
    ["a new empty file, now deleted", "diff --git a/a b/a\nnew file mode 100644\n", "diff --git a/a b/a\ndeleted file mode 100644\n"],
  ])("tells %s apart", (_, before, after) => {
    expect(patchHash(after)).not.toBe(patchHash(before));
  });
});

describe("isUnsent", () => {
  const comment = { id: "c", file: "a.ts", line: 1, code: "", body: "b" };
  it("counts comments without either mark, as older versions saved them", () => {
    expect(isUnsent(comment)).toBe(true);
    expect(isUnsent({ ...comment, resolved: false })).toBe(true);
    expect(isUnsent({ ...comment, sentAt: 1 })).toBe(false);
    expect(isUnsent({ ...comment, resolved: true })).toBe(false);
  });
});
