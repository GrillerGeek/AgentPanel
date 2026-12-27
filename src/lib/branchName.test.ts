import { describe, expect, it } from "vitest";
import { normalizeBranchName } from "./branchName";

describe("normalizeBranchName", () => {
  it.each([
    ["fix login page", "fix-login-page"],
    ["  feat/a  b ", "feat/a-b"],
    ["a \t\n b", "a-b"],
  ])("turns %j into %s", (input, name) => {
    expect(normalizeBranchName(input)).toEqual({ name, changed: true });
  });

  it.each(["feat", "feat/search", "Fix_#12", "a.b", "a@b", "a-", "feat/-x", "lock", "a.lockx", "héllo"])(
    "leaves %s alone",
    (input) => {
      expect(normalizeBranchName(input)).toEqual({ name: input, changed: false });
    },
  );

  it.each([
    ["", "Enter a branch name."],
    ["  \t ", "Enter a branch name."],
    ["a..b", 'Branch names can\'t contain "..".'],
    ["a~b", 'Branch names can\'t contain "~".'],
    ["a^b", 'Branch names can\'t contain "^".'],
    ["a:b", 'Branch names can\'t contain ":".'],
    ["a?b", 'Branch names can\'t contain "?".'],
    ["a*b", 'Branch names can\'t contain "*".'],
    ["a[b", 'Branch names can\'t contain "[".'],
    ["a\\b", 'Branch names can\'t contain "\\".'],
    ["a\x01b", "Branch names can't contain control characters."],
    ["a\x7fb", "Branch names can't contain control characters."],
    ["a@{b", 'Branch names can\'t contain "@{".'],
    ["@", 'Branch names can\'t be just "@".'],
    ["HEAD", 'Branch names can\'t be just "HEAD".'],
    ["-a", 'Branch names can\'t start with "-".'],
    ["/a", 'Branch names can\'t start with "/".'],
    ["a/", 'Branch names can\'t end with "/".'],
    ["a//b", 'Branch names can\'t contain "//".'],
    [".a", 'Branch names can\'t start with "." or contain "/.".'],
    ["a/.b", 'Branch names can\'t start with "." or contain "/.".'],
    ["a.lock", 'Branch names can\'t end with ".lock" or contain ".lock/".'],
    ["a.lock/b", 'Branch names can\'t end with ".lock" or contain ".lock/".'],
    ["a.", 'Branch names can\'t end with ".".'],
  ])("rejects %j", (input, error) => {
    expect(normalizeBranchName(input).error).toBe(error);
  });
});
