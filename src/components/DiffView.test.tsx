// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DiffView } from "./DiffView";
import { useStore } from "../state/store";
import { invoke } from "@tauri-apps/api/core";
import { draftKey } from "../lib/diffDrafts";
import { placeComments } from "../lib/placeComments";
import type { DiffComment } from "../types";

const platform = vi.hoisted(() => ({ mac: false }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../lib/placeComments", async (original) => {
  const real = await original<typeof import("../lib/placeComments")>();
  return { ...real, placeComments: vi.fn(real.placeComments) };
});
vi.mock("../lib/platform", async (original) => ({
  ...(await original<typeof import("../lib/platform")>()),
  get IS_MAC() { return platform.mac; },
}));

afterEach(cleanup);

const PATCH = `--- a/src/a.ts
+++ b/src/a.ts
@@ -10,2 +10,3 @@
 const a = 1;
+const b = 2;
`;

// worktreeId (the comment-store key) and path (the filesystem path handed to
// Rust) are deliberately different values here — I6 was DiffView passing the
// id where a path belongs, so a test using the same string for both would let
// that bug slip back in unnoticed.
const WORKTREE_ID = "wtid1";
const PATH = "/real/wt1";

function renderDiffView(overrides: Partial<{ file: string; refreshNonce: number }> = {}) {
  return render(
    <DiffView
      worktreeId={WORKTREE_ID}
      path={PATH}
      file={overrides.file ?? "src/a.ts"}
      refreshNonce={overrides.refreshNonce ?? 0}
    />,
  );
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(PATCH);
  useStore.setState({ diffComments: {}, diffDrafts: {} });
  platform.mac = false;
});

describe("DiffView", () => {
  it("requests the patch using the worktree's path, not its id", async () => {
    renderDiffView();
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("worktree_file_patch", { path: PATH, file: "src/a.ts" }),
    );
  });

  it("wraps long lines unless that setting is off, without opening the file again", async () => {
    renderDiffView();
    const view = (await screen.findByRole("button", { name: "Comment on this file" })).closest(".diff-view");
    expect(view).toHaveClass("diff-wrap");
    act(() => useStore.getState().updateSettings({ wrapDiff: false }));
    expect(view).not.toHaveClass("diff-wrap");
    act(() => useStore.getState().updateSettings({ wrapDiff: true }));
  });

  it("says when a file is too large to show", async () => {
    vi.mocked(invoke).mockResolvedValue("diff --git a/src/a.ts b/src/a.ts\nnew file mode 100644\nindex 00..11\nToo large to show\n");
    renderDiffView();
    expect(await screen.findByText("This file is too large to show.")).toBeInTheDocument();
  });

  it("re-fetches the patch when the refresh nonce changes", async () => {
    const { rerender } = renderDiffView({ refreshNonce: 0 });
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));

    rerender(<DiffView worktreeId={WORKTREE_ID} path={PATH} file="src/a.ts" refreshNonce={1} />);
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  });

  it("renders the diff lines with new-side line numbers", async () => {
    renderDiffView();
    expect(await screen.findByText("const a = 1;")).toBeTruthy();
    expect(screen.getByText("const b = 2;")).toBeTruthy();
    expect(screen.getByText("11")).toBeTruthy(); // the added line's new number
  });

  it("adds a comment anchored to the clicked line", async () => {
    renderDiffView();
    const row = await screen.findByTestId("diff-line-11");
    fireEvent.click(row);
    fireEvent.change(screen.getByPlaceholderText(/comment/i), { target: { value: "too clever" } });
    fireEvent.click(screen.getByRole("button", { name: /add comment/i }));

    const stored = useStore.getState().diffComments[WORKTREE_ID];
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ file: "src/a.ts", line: 11, code: "const b = 2;", before: "const a = 1;", body: "too clever" });
  });

  it("will not add an empty comment", async () => {
    renderDiffView();
    fireEvent.click(await screen.findByTestId("diff-line-11"));
    fireEvent.click(screen.getByRole("button", { name: /add comment/i }));
    expect(useStore.getState().diffComments[WORKTREE_ID] ?? []).toHaveLength(0);
  });

  it("shows existing comments for the file and can delete one", async () => {
    useStore.setState({
      diffComments: { [WORKTREE_ID]: [{ id: "c1", file: "src/a.ts", line: 11, code: "const b = 2;", body: "existing" }] },
    });
    renderDiffView();
    expect(await screen.findByText("existing")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /delete comment/i }));
    expect(useStore.getState().diffComments[WORKTREE_ID]).toHaveLength(0);
  });

  it("shows the error, not an empty diff, when the first load fails, and still the comments", async () => {
    useStore.setState({ diffComments: { [WORKTREE_ID]: [{ id: "c1", file: "src/a.ts", line: 11, code: "const b = 2;", body: "existing" }] } });
    vi.mocked(invoke).mockRejectedValue("index file corrupt");
    renderDiffView();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't read this diff: index file corrupt");
    expect(screen.queryByText(/nothing to show/i)).toBeNull();
    expect(screen.getByText("existing")).toBeInTheDocument();
    expect(screen.queryByText("The code has changed since these comments")).toBeNull();
  });

  it("shows a message instead of an empty pane when the patch is empty", async () => {
    vi.mocked(invoke).mockResolvedValue("");
    renderDiffView();
    expect(await screen.findByText(/nothing to show/i)).toBeTruthy();
  });

  it("can add a comment on the file as a whole, stored with line: null", async () => {
    renderDiffView();
    await screen.findByText("const a = 1;"); // wait for the patch to load
    fireEvent.click(screen.getByRole("button", { name: /comment on this file/i }));
    fireEvent.change(screen.getByPlaceholderText(/comment/i), { target: { value: "overall looks good" } });
    fireEvent.click(screen.getByRole("button", { name: /add comment/i }));

    const stored = useStore.getState().diffComments[WORKTREE_ID];
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ file: "src/a.ts", line: null, body: "overall looks good" });
  });

  it("renders an existing file-level comment", async () => {
    useStore.setState({
      diffComments: { [WORKTREE_ID]: [{ id: "c1", file: "src/a.ts", line: null, code: "", body: "whole-file note" }] },
    });
    renderDiffView();
    expect(await screen.findByText("whole-file note")).toBeTruthy();
  });
});

describe("review drafts", () => {
  const line = (no: number) => screen.findByTestId(`diff-line-${no}`);
  const box = () => screen.getByRole("textbox");
  const drafts = () => useStore.getState().diffDrafts;

  it("keeps a draft when another line is opened, and after a refresh", async () => {
    const { rerender } = renderDiffView();
    await userEvent.click(await line(10));
    await userEvent.type(box(), "Trim first");
    await userEvent.click(await line(11));
    expect(box()).toHaveValue("");
    rerender(<DiffView worktreeId={WORKTREE_ID} path={PATH} file="src/a.ts" refreshNonce={1} />);
    await userEvent.click(await line(10));
    expect(box()).toHaveValue("Trim first");
  });

  it("keeps the open editor and its text through a refresh", async () => {
    const { rerender } = renderDiffView();
    await userEvent.click(await line(10));
    await userEvent.type(box(), "Half");
    rerender(<DiffView worktreeId={WORKTREE_ID} path={PATH} file="src/a.ts" refreshNonce={1} />);
    await line(10);
    await userEvent.keyboard(" done");
    expect(box()).toHaveValue("Half done");
  });

  it("marks only the line that has a draft, and not for blank text", async () => {
    renderDiffView();
    await userEvent.click(await line(10));
    await userEvent.type(box(), "  ");
    expect(screen.queryByText("Draft")).toBeNull();
    expect(drafts()).toEqual({});
    await userEvent.type(box(), "x");
    expect(within(await line(10)).getByText("Draft")).toBeInTheDocument();
    expect(within(await line(11)).queryByText("Draft")).toBeNull();
  });

  it("keeps and marks a draft of a comment on the whole file", async () => {
    renderDiffView();
    await line(10);
    const open = () => userEvent.click(screen.getByRole("button", { name: "Comment on this file" }));
    await open();
    await userEvent.type(box(), "Overall");
    await userEvent.click(await line(10));
    expect(box()).toHaveValue("");
    expect(screen.getByText("Draft")).toBeInTheDocument();
    await open();
    expect(box()).toHaveValue("Overall");
  });

  it("puts Cancel before the main button, one Tab from the text", async () => {
    renderDiffView();
    await userEvent.click(await screen.findByTestId("diff-line-11"));
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Add comment" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Add comment" })).toHaveClass("btn-primary");
  });

  it("deletes the draft on Cancel", async () => {
    renderDiffView();
    await userEvent.click(await line(10));
    await userEvent.type(box(), "Never mind");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(drafts()).toEqual({});
    await userEvent.click(await line(10));
    expect(box()).toHaveValue("");
  });

  it("deletes the draft once the comment is saved", async () => {
    renderDiffView();
    await userEvent.click(await line(10));
    await userEvent.type(box(), "Done");
    await userEvent.click(screen.getByRole("button", { name: "Add comment" }));
    expect(useStore.getState().diffComments[WORKTREE_ID][0].body).toBe("Done");
    expect(drafts()).toEqual({});
    expect(screen.queryByText("Draft")).toBeNull();
  });

  it("does not show a draft in another file or worktree", async () => {
    const { rerender } = renderDiffView();
    await userEvent.click(await line(10));
    await userEvent.type(box(), "Only here");
    for (const [worktreeId, file] of [[WORKTREE_ID, "src/b.ts"], ["wtid2", "src/a.ts"]]) {
      rerender(<DiffView worktreeId={worktreeId} path={PATH} file={file} refreshNonce={0} />);
      await userEvent.click(await line(10));
      expect(box()).toHaveValue("");
      expect(screen.queryByText("Draft")).toBeNull();
    }
  });
});

describe("refreshing an open diff", () => {
  // A line was added above, so every header and position in the patch changes.
  const SHIFTED = `--- a/src/a.ts
+++ b/src/a.ts
@@ -2,1 +2,2 @@
 const top = 0;
+const added = 0;
@@ -9,3 +10,4 @@
-const gone = 1;
 const a = 1;
+const b = 3;
`;
  const view = (nonce: number, props: Partial<{ worktreeId: string; path: string; file: string; remoteRepoId: string }> = {}) => (
    <DiffView worktreeId={WORKTREE_ID} path={PATH} file="src/a.ts" refreshNonce={nonce} {...props} />
  );
  const box = () => screen.getByRole<HTMLTextAreaElement>("textbox");
  /** The next patch request, answered by the test. */
  const nextPatch = () => {
    let resolve!: (patch: string) => void;
    let reject!: (error: string) => void;
    vi.mocked(invoke).mockReturnValueOnce(new Promise<string>((res, rej) => { resolve = res; reject = rej; }));
    return { resolve: (p: string) => act(async () => resolve(p)), reject: (e: string) => act(async () => reject(e)) };
  };

  it("keeps the same comment box, its focus, text and caret", async () => {
    const { rerender } = render(view(0));
    await userEvent.click(await screen.findByTestId("diff-line-11"));
    await userEvent.type(box(), "Half");
    const before = box();
    before.setSelectionRange(2, 2);
    const patch = nextPatch();
    rerender(view(1));
    await userEvent.keyboard("x");
    await patch.resolve(SHIFTED);
    expect(screen.getByText("const b = 3;")).toBeInTheDocument();
    expect(box()).toBe(before);
    expect(before).toHaveFocus();
    expect(before).toHaveValue("Haxlf");
    expect(before.selectionStart).toBe(3);
  });

  it("moves an open comment box with its line, without taking its focus or caret", async () => {
    const lineOf = (el: HTMLElement) => el.closest(".diff-comment-editor")!.previousElementSibling!.querySelector("[data-testid]")?.getAttribute("data-testid");
    vi.mocked(invoke).mockResolvedValue("@@ -10,4 +10,4 @@\n const a = 1;\n+const b = 2;\n x\n y\n");
    const { rerender } = render(view(0));
    await userEvent.click(await screen.findByTestId("diff-line-11"));
    await userEvent.type(box(), "Half");
    const before = box();
    before.setSelectionRange(2, 2);
    expect(lineOf(before)).toBe("diff-line-11");
    // Down past lines that stay, away as outdated, and back up again.
    for (const [nonce, patch, line] of [
      [1, "@@ -10,2 +10,4 @@\n const a = 1;\n+new\n+more\n+const b = 2;\n", "diff-line-13"],
      [2, "@@ -10,2 +10,4 @@\n const a = 1;\n+new\n+more\n+const c = 2;\n", undefined],
      [3, PATCH, "diff-line-11"],
    ] as const) {
      vi.mocked(invoke).mockResolvedValue(patch);
      rerender(view(nonce));
      await waitFor(() => expect(lineOf(box())).toBe(line));
      expect(box()).toBe(before);
      expect(before).toHaveFocus();
      expect(before.selectionStart).toBe(2);
    }
  });

  const onLine: DiffComment = { id: "c1", file: "src/a.ts", line: 11, code: "const b = 2;", body: "Why?" };
  it.each<[string, DiffComment[], Record<string, string>, string]>([
    ["an edit", [onLine], {}, "Edit comment"],
    ["an edit of a comment on the file", [{ ...onLine, line: null, code: "" }], {}, "Edit comment"],
    ["a draft", [], { [draftKey(WORKTREE_ID, "src/a.ts", 11, { code: "const b = 2;" })]: "Why?" }, "Edit draft"],
  ])("keeps the box of %s that was opened before the diff could be read", async (_, comments, diffDrafts, name) => {
    useStore.setState({ diffComments: { [WORKTREE_ID]: comments }, diffDrafts });
    vi.mocked(invoke).mockRejectedValueOnce("offline");
    const { rerender } = render(view(0));
    await userEvent.click(await screen.findByRole("button", { name }));
    await userEvent.type(box(), " Really");
    const before = box();
    before.setSelectionRange(2, 2);
    rerender(view(1));
    await screen.findByText("const a = 1;");
    expect(box()).toBe(before);
    expect(before).toHaveFocus();
    expect(before.selectionStart).toBe(2);
  });

  it("does not open the comment box again when its file comes back", async () => {
    const { rerender } = render(view(0));
    await userEvent.click(await screen.findByTestId("diff-line-11"));
    await userEvent.type(box(), "Half");
    rerender(view(0, { file: "src/b.ts" }));
    await screen.findByText("const a = 1;");
    rerender(view(0));
    await screen.findByText("const a = 1;");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("does not take focus from elsewhere, or refill an emptied edit", async () => {
    useStore.setState({
      diffComments: { [WORKTREE_ID]: [{ id: "c1", file: "src/a.ts", line: 10, code: "const a = 1;", body: "Original" }] },
    });
    const page = (nonce: number) => <><button>Terminal</button>{view(nonce)}</>;
    const { rerender } = render(page(0));
    await userEvent.click(await screen.findByRole("button", { name: "Edit comment" }));
    await userEvent.clear(box());
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    const patch = nextPatch();
    rerender(page(1));
    await patch.resolve(SHIFTED);
    expect(screen.getByText("const b = 3;")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Terminal" })).toHaveFocus();
    expect(box()).toHaveValue("");
  });

  it.each([undefined, "r1"])("keeps the diff and the comment box when a refresh fails (remote: %s)", async (remoteRepoId) => {
    const { rerender } = render(view(0, { remoteRepoId }));
    await userEvent.click(await screen.findByTestId("diff-line-10"));
    await userEvent.type(box(), "Half");
    const before = box();
    const failing = nextPatch();
    rerender(view(1, { remoteRepoId }));
    await failing.reject("offline");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't refresh this diff, so it may be out of date: offline");
    expect(box()).toBe(before);
    expect(before).toHaveFocus();
    rerender(view(2, { remoteRepoId }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(box()).toBe(before);
  });

  it("ignores an older response that arrives after a newer one", async () => {
    const older = nextPatch();
    const { rerender } = render(view(0));
    const newer = nextPatch();
    rerender(view(1));
    await newer.resolve(SHIFTED);
    await older.resolve(PATCH);
    expect(screen.getByText("const b = 3;")).toBeInTheDocument();
    expect(screen.queryByText("const b = 2;")).toBeNull();
  });

  it.each([{ worktreeId: "wtid2" }, { path: "/real/wt2" }, { file: "src/b.ts" }])("clears the old diff at once for %o", async (changed) => {
    const { rerender } = render(view(0));
    await screen.findByText("const a = 1;");
    nextPatch();
    rerender(view(0, changed));
    expect(screen.queryByText("const a = 1;")).toBeNull();
    expect(screen.getByText("Loading diff…")).toBeInTheDocument();
  });
});

describe("editing a saved comment", () => {
  const box = () => screen.getByRole("textbox");
  const saved = () => useStore.getState().diffComments[WORKTREE_ID];
  const startEditing = async () => userEvent.click(await screen.findByRole("button", { name: "Edit comment" }));

  beforeEach(() => {
    useStore.setState({
      diffComments: { [WORKTREE_ID]: [{ id: "c1", file: "src/a.ts", line: 10, code: "const a = 1;", body: "Original" }] },
    });
  });

  it("edits a saved comment in place", async () => {
    renderDiffView();
    await startEditing();
    expect(box()).toHaveValue("Original");
    await userEvent.clear(box());
    await userEvent.type(box(), "Updated{Control>}{Enter}{/Control}");
    expect(saved()).toEqual([{ id: "c1", file: "src/a.ts", line: 10, code: "const a = 1;", body: "Updated" }]);
    expect(useStore.getState().diffDrafts).toEqual({});
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("keeps an unfinished edit, marked, without changing the comment", async () => {
    renderDiffView();
    await startEditing();
    await userEvent.type(box(), " and more");
    await userEvent.click(screen.getByTestId("diff-line-11"));
    expect(saved()[0].body).toBe("Original");
    expect(screen.getByText("Original")).toBeInTheDocument();
    expect(screen.getByText("Unsaved edit")).toBeInTheDocument();
    expect(screen.queryByText("Draft")).toBeNull();
    await startEditing();
    expect(box()).toHaveValue("Original and more");
  });

  it("discards the edit on Cancel and keeps the comment", async () => {
    renderDiffView();
    await startEditing();
    await userEvent.type(box(), "!!");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(saved()[0].body).toBe("Original");
    expect(useStore.getState().diffDrafts).toEqual({});
    expect(screen.queryByText("Unsaved edit")).toBeNull();
  });

  it("does nothing when an emptied edit is saved", async () => {
    renderDiffView();
    await startEditing();
    await userEvent.clear(box());
    await userEvent.click(screen.getByRole("button", { name: "Save comment" }));
    expect(box()).toHaveValue("");
    expect(saved()[0].body).toBe("Original");
  });

  it("is not marked once the text matches the saved comment again", async () => {
    renderDiffView();
    await startEditing();
    await userEvent.type(box(), "x{Backspace}");
    expect(useStore.getState().diffDrafts).toEqual({});
  });

  it("drops the unfinished edit when the comment is deleted", async () => {
    useStore.getState().setDiffDraft(draftKey(WORKTREE_ID, "src/a.ts", 10, "c1"), "Half an edit");
    renderDiffView();
    await userEvent.click(await screen.findByRole("button", { name: "Delete comment" }));
    expect(useStore.getState().diffDrafts).toEqual({});
  });
});

describe("saving with the keyboard", () => {
  it.each([[false, "Control+Enter"], [true, "Meta+Enter"]])("is named on the button (macOS: %s)", async (mac, keys) => {
    platform.mac = mac;
    renderDiffView();
    await userEvent.click(await screen.findByTestId("diff-line-10"));
    expect(screen.getByRole("button", { name: "Add comment" })).toHaveAttribute("aria-keyshortcuts", keys);
  });

  const open = async () => {
    renderDiffView();
    await userEvent.click(await screen.findByTestId("diff-line-10"));
    const box = screen.getByRole("textbox");
    await userEvent.type(box, "Hi");
    return box;
  };
  const count = () => useStore.getState().diffComments[WORKTREE_ID]?.length ?? 0;

  it.each([
    ["Ctrl+Enter", false, { ctrlKey: true }, 1],
    ["Ctrl+Enter on macOS", true, { ctrlKey: true }, 1],
    ["Cmd+Enter on macOS", true, { metaKey: true }, 1],
    ["Win+Enter elsewhere", false, { metaKey: true }, 0],
    ["Enter alone", false, {}, 0],
    ["Ctrl+Shift+Enter", false, { ctrlKey: true, shiftKey: true }, 0],
    ["Cmd+Shift+Enter on macOS", true, { metaKey: true, shiftKey: true }, 0],
    ["AltGr+Enter, which Windows reports as Ctrl+Alt+Enter", false, { ctrlKey: true, altKey: true }, 0],
    ["Ctrl+Enter while composing", false, { ctrlKey: true, isComposing: true }, 0],
    // WebKit sends the Enter that ends a composition after compositionend.
    ["Ctrl+Enter that ends a composition in WebKit", false, { ctrlKey: true, keyCode: 229 }, 0],
  ])("%s", async (_, mac, keys, saved) => {
    platform.mac = mac;
    fireEvent.keyDown(await open(), { key: "Enter", ...keys });
    expect(count()).toBe(saved);
  });
});

describe("comments whose code moved or changed", () => {
  const MOVED = "@@ -10,2 +10,4 @@\n+top\n+more\n const a = 1;\n+const b = 2;\n";
  const CHANGED = "@@ -10,1 +10,2 @@\n const a = 1;\n+const b = 3;\n";
  const OUTDATED = "The code has changed since these comments";
  const comment: DiffComment = { id: "c1", file: "src/a.ts", line: 11, code: "const b = 2;", before: "const a = 1;", body: "Why?" };
  const oldDraft = draftKey(WORKTREE_ID, "src/a.ts", 11, { code: "const b = 2;", before: "const a = 1;" });
  const saved = () => useStore.getState().diffComments[WORKTREE_ID];
  const drafts = () => useStore.getState().diffDrafts;
  const box = () => screen.getByRole("textbox");
  const button = (name: string) => screen.getByRole("button", { name });
  const show = async (patch: string, state: { comments?: DiffComment[]; diffDrafts?: Record<string, string> }) => {
    vi.mocked(invoke).mockResolvedValue(patch);
    useStore.setState({ diffComments: { [WORKTREE_ID]: state.comments ?? [] }, diffDrafts: state.diffDrafts ?? {} });
    renderDiffView();
    await screen.findByText("const a = 1;");
  };

  it("shows a comment below its code, and leaves the saved one as it is", async () => {
    await show(MOVED, { comments: [comment] });
    expect(within(screen.getByTestId("diff-line-13").parentElement!).getByText("Why?")).toBeInTheDocument();
    expect(screen.queryByText(OUTDATED)).toBeNull();
    expect(saved()).toEqual([comment]);
  });

  it("shows an outdated comment above the diff with its original code", async () => {
    await show(CHANGED, { comments: [comment] });
    const old = screen.getByText("const b = 2;");
    expect(screen.getByText(OUTDATED).compareDocumentPosition(old)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(old.compareDocumentPosition(screen.getByTestId("diff-line-10"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByText("Line 11")).toBeInTheDocument();
    expect(screen.getByText("Why?")).toBeInTheDocument();
  });

  it("edits and deletes an outdated comment", async () => {
    await show(CHANGED, { comments: [comment] });
    await userEvent.click(button("Edit comment"));
    await userEvent.type(box(), " Really");
    await userEvent.click(button("Save comment"));
    expect(saved()).toEqual([{ ...comment, body: "Why? Really" }]);
    await userEvent.click(button("Delete comment"));
    expect(saved()).toEqual([]);
    expect(screen.queryByText(OUTDATED)).toBeNull();
  });

  it("shows outdated comments when the diff has no text left", async () => {
    vi.mocked(invoke).mockResolvedValue("Binary files a/src/a.ts and b/src/a.ts differ\n");
    useStore.setState({ diffComments: { [WORKTREE_ID]: [comment, { ...comment, id: "c2", line: null, code: "", body: "All of it" }] } });
    renderDiffView();
    expect(await screen.findByText("Binary file — no text diff.")).toBeInTheDocument();
    expect(screen.getByText("Why?")).toBeInTheDocument();
    expect(screen.getByText("All of it")).toBeInTheDocument();
  });

  it("opens a draft on the line its code moved to, and saves it there", async () => {
    await show(MOVED, { diffDrafts: { [oldDraft]: "Half" } });
    expect(within(screen.getByTestId("diff-line-13")).getByText("Draft")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("diff-line-11"));
    expect(box()).toHaveValue("");
    await userEvent.click(screen.getByTestId("diff-line-13"));
    expect(box()).toHaveValue("Half");
    await userEvent.click(button("Add comment"));
    expect(saved()).toEqual([{ id: expect.any(String), file: "src/a.ts", line: 13, code: "const b = 2;", before: "const a = 1;", body: "Half" }]);
    expect(drafts()).toEqual({});
  });

  it("does not say that the code changed for drafts where it can't know", async () => {
    const key = (line: number, code?: string) => draftKey(WORKTREE_ID, "src/a.ts", line, code === undefined ? undefined : { code });
    await show(CHANGED, { diffDrafts: { [key(10, "const a = 1;")]: "First", [key(10)]: "Second", [key(80)]: "Old" } });
    expect(screen.queryByText(OUTDATED)).toBeNull();
    const title = screen.getByText("Other drafts");
    for (const text of [screen.getByText("Old"), screen.queryByText("Second") ?? screen.getByText("First")])
      expect(title.compareDocumentPosition(text)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("tells outdated drafts from the others", async () => {
    await show(CHANGED, { diffDrafts: { [oldDraft]: "Changed", [draftKey(WORKTREE_ID, "src/a.ts", 80)]: "Old" } });
    const texts = [OUTDATED, "Changed", "Other drafts", "Old"].map((t) => screen.getByText(t));
    for (const [i, el] of texts.slice(1).entries())
      expect(texts[i].compareDocumentPosition(el)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("does not look for the code again while you type", async () => {
    await show(MOVED, { comments: [comment], diffDrafts: { [oldDraft]: "Half" } });
    await userEvent.click(screen.getByTestId("diff-line-13"));
    vi.mocked(placeComments).mockClear();
    await userEvent.type(box(), " done");
    expect(Object.values(drafts())).toEqual(["Half done"]);
    expect(placeComments).not.toHaveBeenCalled();
  });

  it("looks for the code of all comments at once, and of all drafts", async () => {
    vi.mocked(placeComments).mockClear();
    await show(MOVED, {
      comments: [comment, { ...comment, id: "c2" }],
      diffDrafts: { [oldDraft]: "Half", [draftKey(WORKTREE_ID, "src/a.ts", 10, { code: "const a = 1;" })]: "x" },
    });
    for (const [list] of vi.mocked(placeComments).mock.calls) expect(list).toHaveLength(2);
  });

  it("opens and saves an outdated draft with its original code", async () => {
    await show(CHANGED, { diffDrafts: { [oldDraft]: "Half" } });
    expect(screen.getByText(OUTDATED)).toBeInTheDocument();
    expect(screen.getByText("Half")).toBeInTheDocument();
    await userEvent.click(button("Edit draft"));
    await userEvent.type(box(), " done");
    await userEvent.click(button("Add comment"));
    expect(saved()).toEqual([{ ...comment, id: expect.any(String), body: "Half done" }]);
    expect(drafts()).toEqual({});
  });

  it("keeps an outdated draft open while its text is empty, and discards it on Cancel", async () => {
    await show(CHANGED, { diffDrafts: { [oldDraft]: "Half" } });
    await userEvent.click(button("Edit draft"));
    await userEvent.clear(box());
    await userEvent.type(box(), "New");
    expect(drafts()).toEqual({ [oldDraft]: "New" });
    await userEvent.click(button("Cancel"));
    expect(drafts()).toEqual({});
    expect(screen.queryByText(OUTDATED)).toBeNull();
  });

  it("deletes an outdated draft without opening it", async () => {
    await show(CHANGED, { diffDrafts: { [oldDraft]: "Half" } });
    await userEvent.click(button("Delete draft"));
    expect(drafts()).toEqual({});
  });

  it("shows drafts from an older version by their line number", async () => {
    await show(CHANGED, {
      diffDrafts: { [draftKey(WORKTREE_ID, "src/a.ts", 10)]: "On ten", [draftKey(WORKTREE_ID, "src/a.ts", 80)]: "On eighty" },
    });
    expect(screen.getByText("Line 80")).toBeInTheDocument();
    expect(screen.getByText("On eighty")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("diff-line-10"));
    expect(box()).toHaveValue("On ten");
    await userEvent.click(button("Add comment"));
    expect(saved()[0]).toMatchObject({ line: 10, code: "const a = 1;", after: "const b = 3;" });
    expect(Object.values(drafts())).toEqual(["On eighty"]);
  });
});

describe("commenting without a mouse", () => {
  // Line 17 and 19 are context, 18 and 20 added, with a deleted line between 18 and 19.
  const LINES = "@@ -17,3 +17,4 @@\n const top = 0;\n+const added = 1;\n-const gone = 2;\n const kept = 3;\n+const last = 4;\n";
  const FILE = "Comment on this file";
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  const box = () => screen.getByRole("textbox");
  const saved = () => useStore.getState().diffComments[WORKTREE_ID];
  const drafts = () => Object.values(useStore.getState().diffDrafts);
  /** The line buttons that Tab reaches. */
  const stops = () => screen.queryAllByRole("button", { name: /^Comment on line/ }).filter((b) => b.tabIndex === 0).map((b) => b.textContent);
  const view = (nonce = 0) => <DiffView worktreeId={WORKTREE_ID} path={PATH} file="src/a.ts" refreshNonce={nonce} />;
  const show = async (patch = LINES) => {
    vi.mocked(invoke).mockResolvedValue(patch);
    const { rerender } = render(view());
    await screen.findByRole("button", { name: /^Comment on line 18/ });
    let nonce = 0;
    return async (next: string, text: string) => {
      vi.mocked(invoke).mockResolvedValue(next);
      rerender(view(++nonce));
      await screen.findByText(text);
    };
  };

  it("comments on a line without a mouse", async () => {
    platform.mac = true;
    await show();
    act(() => button("Comment on line 18").focus());
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await userEvent.type(screen.getByRole("textbox", { name: "Comment on line 19" }), "Rename this{Meta>}{Enter}{/Meta}");
    expect(saved()[0]).toMatchObject({ line: 19, body: "Rename this" });
    expect(button("Comment on line 19, 1 comment")).toHaveFocus();
  });

  it("is one tab stop, first at the first change, and skips deleted lines", async () => {
    await show();
    expect(stops()).toEqual(["18"]);
    button(FILE).focus();
    await userEvent.tab();
    for (const [key, line] of [["ArrowDown", 19], ["ArrowUp", 18], ["Home", 17], ["End", 20]] as const) {
      await userEvent.keyboard(`{${key}}`);
      expect(button(`Comment on line ${line}`)).toHaveFocus();
      expect(stops()).toEqual([String(line)]);
    }
    await userEvent.tab();
    expect(document.body).toHaveFocus();
  });

  it.each([
    ["the line after a deletion", "@@ -17,4 +17,3 @@\n a\n-b\n c\n d\n", "18"],
    ["the last line, before a deletion at the end", "@@ -17,3 +17,2 @@\n a\n b\n-c\n", "18"],
  ])("starts at %s", async (_, patch, line) => {
    await show(patch);
    expect(stops()).toEqual([line]);
  });

  it("keeps its tab stop when a refresh adds lines", async () => {
    const refresh = await show();
    act(() => button("Comment on line 19").focus());
    await refresh(LINES.replace(" const top", "+first\n const top"), "first");
    expect(stops()).toEqual(["19"]);
    expect(button("Comment on line 19")).toHaveFocus();
  });

  it("moves by what fits in the panel with Page Up and Page Down", async () => {
    vi.mocked(invoke).mockResolvedValue("@@ -1,0 +1,100 @@\n" + Array.from({ length: 100 }, (_, i) => `+x${i}\n`).join(""));
    render(<div className="diff-panel">{view()}</div>);
    const first = await screen.findByRole("button", { name: "Comment on line 1" });
    vi.spyOn(first.closest(".diff-panel")!, "clientHeight", "get").mockReturnValue(210);
    const rect = vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) { return { top: Number(this.textContent) * 20 } as DOMRect; });
    act(() => first.focus());
    for (const [key, line] of [["PageDown", 11], ["PageDown", 21], ["PageUp", 11], ["PageUp", 1], ["PageUp", 1], ["End", 100], ["PageDown", 100]] as const) {
      await userEvent.keyboard(`{${key}}`);
      expect(button(`Comment on line ${line}`)).toHaveFocus();
      expect(stops()).toEqual([String(line)]);
    }
    rect.mockRestore();
  });

  it("opens and closes the editor while text is selected", async () => {
    await show();
    const line = button("Comment on line 18");
    act(() => line.focus());
    window.getSelection()!.selectAllChildren(screen.getByText("const kept = 3;"));
    fireEvent.click(line, { detail: 0 }); // as the browser does for Enter, and screen readers
    expect(box()).toHaveFocus();
    window.getSelection()!.selectAllChildren(screen.getByText("const kept = 3;"));
    fireEvent.click(line, { detail: 0 });
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("stays on the first and the last line", async () => {
    await show();
    act(() => button("Comment on line 18").focus());
    for (const [end, key, line] of [["Home", "ArrowUp", 17], ["End", "ArrowDown", 20]] as const) {
      await userEvent.keyboard(`{${end}}{${key}}`);
      expect(button(`Comment on line ${line}`)).toHaveFocus();
      expect(stops()).toEqual([String(line)]);
    }
  });

  it("leaves the arrow and page keys to the text", async () => {
    await show();
    await userEvent.click(button("Comment on line 18"));
    for (const key of ["ArrowDown", "PageDown", "Home"]) expect(fireEvent.keyDown(box(), { key })).toBe(true);
    expect(box()).toHaveFocus();
  });

  it("says in the name what a line has, and in its description the code", async () => {
    useStore.setState({
      diffComments: { [WORKTREE_ID]: ["a", "b"].map((id) => ({ id, file: "src/a.ts", line: 18, code: "const added = 1;", body: id })) },
      diffDrafts: { [draftKey(WORKTREE_ID, "src/a.ts", 18, { code: "const added = 1;" })]: "x", [draftKey(WORKTREE_ID, "src/a.ts", 19, { code: "const kept = 3;" })]: "y" },
    });
    await show();
    expect(button("Comment on line 18, draft, 2 comments")).toHaveAccessibleDescription("Added const added = 1;");
    expect(button("Comment on line 19, draft")).toHaveAccessibleDescription("const kept = 3;");
    expect(within(screen.getByText("const gone = 2;").parentElement!).getByRole("img", { name: "Deleted" })).toBeInTheDocument();
  });

  it("marks added and deleted lines with a sign that is neither copied nor read out", async () => {
    await show();
    const row = (code: string) => screen.getByText(code).parentElement!;
    const sign = (code: string) => row(code).querySelector(".diff-sign");
    expect(["const added = 1;", "const gone = 2;", "const kept = 3;"].map((code) => sign(code)?.getAttribute("data-sign"))).toEqual(["+", "−", null]);
    for (const code of ["const added = 1;", "const gone = 2;"]) {
      expect(sign(code)).toHaveAttribute("aria-hidden", "true");
      expect(row(code).textContent).not.toMatch(/[+−]/);
      expect(within(row(code)).getAllByRole("img")).toHaveLength(1); // "Added" or "Deleted", once
    }
  });

  it.each([
    ["Cancel", async () => userEvent.click(button("Cancel")), []],
    ["Escape", async () => userEvent.keyboard("{Escape}"), ["Half"]],
  ])("gives the focus back after %s, and deletes the draft only on Cancel", async (_, close, left) => {
    const onKey = vi.fn();
    window.addEventListener("keydown", onKey);
    await show();
    for (const name of ["Comment on line 19", FILE]) {
      act(() => button(name).focus());
      await userEvent.keyboard("{Enter}");
      await userEvent.type(box(), "Half");
      onKey.mockClear();
      await close();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(button(new RegExp(`^${name}`))).toHaveFocus();
      expect(drafts()).toEqual(left);
      expect(onKey).not.toHaveBeenCalled(); // nothing else may close
      useStore.setState({ diffDrafts: {} });
    }
    window.removeEventListener("keydown", onKey);
  });

  it("closes on Escape from the buttons of the editor too, but not during composition", async () => {
    await show();
    await userEvent.click(button("Comment on line 18"));
    fireEvent.keyDown(box(), { key: "Escape", isComposing: true });
    fireEvent.keyDown(box(), { key: "Escape", keyCode: 229 });
    expect(box()).toHaveFocus();
    await userEvent.tab();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(button("Comment on line 18")).toHaveFocus();
  });

  it("gives the focus to the line that the code is on now, or without one to the file", async () => {
    const refresh = await show();
    await userEvent.click(button("Comment on line 18"));
    await userEvent.type(box(), "Half");
    await refresh(LINES.replace(" const top", "+first\n const top"), "first");
    expect(screen.getByRole("textbox", { name: "Comment on line 19" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(button("Comment on line 19, draft")).toHaveFocus();
    expect(stops()).toEqual(["19"]);

    await userEvent.keyboard("{Enter}");
    await refresh(LINES.replace("added", "changed"), "const changed = 1;");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(saved()).toHaveLength(1);
    expect(button(FILE)).toHaveFocus();
  });

  it("goes back to Edit after editing a saved comment", async () => {
    useStore.setState({ diffComments: { [WORKTREE_ID]: [
      { id: "c1", file: "src/a.ts", line: 18, code: "const added = 1;", body: "One" },
      { id: "c2", file: "src/a.ts", line: null, code: "", body: "All" },
    ] } });
    await show();
    for (const keys of ["{Escape}", "!{Control>}{Enter}{/Control}"]) {
      for (const i of [0, 1]) {
        const edit = () => screen.getAllByRole("button", { name: "Edit comment" })[i];
        act(() => edit().focus());
        await userEvent.keyboard("{Enter}");
        await userEvent.keyboard(keys);
        expect(edit()).toHaveFocus();
      }
    }
    expect(saved().map((c) => c.body)).toEqual(["One!", "All!"]);
  });

  describe("a button that goes with what it did", () => {
    const comment = { id: "c1", file: "src/a.ts", line: 18, code: "const added = 1;", body: "One" };
    const show1 = async (...comments: object[]) => {
      useStore.setState({ diffComments: { [WORKTREE_ID]: comments as never } });
      await show();
    };
    const pressEnter = (name: string) => {
      act(() => button(name).focus());
      return userEvent.keyboard("{Enter}");
    };

    it("gives the focus to the line, or to the file, when it deletes a comment", async () => {
      await show1(comment, { ...comment, id: "c2", line: null, code: "", body: "All" });
      act(() => screen.getAllByRole("button", { name: "Delete comment" })[1].focus());
      await userEvent.keyboard("{Enter}");
      expect(button("Comment on line 18")).toHaveFocus();
      await pressEnter("Delete comment");
      expect(button(FILE)).toHaveFocus();
      expect(saved()).toEqual([]);
    });

    it("moves between Resolve and the resolved comment", async () => {
      await show1({ ...comment, sentAt: 1 });
      await pressEnter("Resolve");
      const summary = screen.getByText("Resolved comment");
      expect(summary).toHaveFocus();
      act(() => { summary.closest("details")!.open = true; });
      await pressEnter("Reopen");
      expect(button("Resolve")).toHaveFocus();
    });

    it("gives the focus to the file when it deletes a draft that has no line", async () => {
      useStore.setState({ diffDrafts: { [draftKey(WORKTREE_ID, "src/a.ts", 18, { code: "other()" })]: "Half" } });
      await show();
      await pressEnter("Delete draft");
      expect(drafts()).toEqual([]);
      expect(button(FILE)).toHaveFocus();
    });

    it("deletes one comment however long the key is held", async () => {
      await show1(comment);
      const remove = button("Delete comment");
      act(() => remove.focus());
      fireEvent.keyDown(remove, { key: "Enter" });
      fireEvent.click(remove); // as the browser does for Enter
      const line = button(/^Comment on line 18/);
      await waitFor(() => expect(line).toHaveFocus());
      expect(fireEvent.keyDown(line, { key: "Enter", repeat: true })).toBe(false);
      fireEvent.keyUp(line, { key: "Enter" });
    });

    it("leaves the focus alone if it is elsewhere", async () => {
      await show1(comment);
      act(() => button(FILE).focus());
      fireEvent.click(button("Delete comment"));
      await act(async () => {});
      expect(button(FILE)).toHaveFocus();
      act(() => (document.activeElement as HTMLElement).blur());
      act(() => useStore.setState({ diffComments: { [WORKTREE_ID]: [comment] } }));
      fireEvent.click(button("Delete comment"));
      await act(async () => {});
      expect(document.body).toHaveFocus();
    });
  });

  it("acts once on a held key", async () => {
    await show();
    const line = button("Comment on line 18");
    act(() => line.focus());
    fireEvent.keyDown(line, { key: "Enter" });
    fireEvent.click(line); // as the browser does for Enter
    expect(fireEvent.keyDown(box(), { key: "Enter", repeat: true })).toBe(false);
    fireEvent.keyUp(box(), { key: "Enter" });
    await userEvent.type(box(), "Hi");
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    expect(line).toHaveFocus();
    expect(fireEvent.keyDown(line, { key: "Enter", ctrlKey: true, repeat: true })).toBe(false);
    expect(saved()).toHaveLength(1);
  });
});

describe("commenting with a mouse", () => {
  const row = (no: number) => screen.findByTestId(`diff-line-${no}`);
  const box = () => screen.queryByRole("textbox");
  const selected = () => String(window.getSelection());

  it("opens the editor from the line number, once", async () => {
    renderDiffView();
    await row(11);
    await userEvent.click(screen.getByRole("button", { name: "Comment on line 11" }));
    expect(box()).toHaveFocus();
  });

  it.each([["in a line", "const a = 1;", "const a = 1;"], ["across lines", "const a = 1;", "const b = 2;"]])("does not open it when text was selected %s", async (_, from, to) => {
    renderDiffView();
    await row(11);
    await userEvent.pointer([
      { keys: "[MouseLeft>]", target: screen.getByText(from), offset: 0 },
      { target: screen.getByText(to), offset: 5 },
      { keys: "[/MouseLeft]" },
    ]);
    expect(selected()).toContain("const");
    expect(box()).toBeNull();
  });

  // By hand, since jsdom drops the selection when the comment box loses the focus.
  it.each([["", 11], [" on the line that the first click moved there", 10]])("does not leave it open when a double-click selects a word%s", async (_, second) => {
    renderDiffView();
    const first = await row(11);
    fireEvent.mouseDown(first, { detail: 1 });
    fireEvent.click(first, { detail: 1 });
    expect(box()).toBeInTheDocument();
    fireEvent.mouseDown(await row(second), { detail: 2 });
    const text = within(await row(second)).getByText(/const/).firstChild!;
    window.getSelection()!.setBaseAndExtent(text, 0, text, 5);
    fireEvent.click(await row(second), { detail: 2 });
    expect(box()).toBeNull();
    expect(selected()).toBe("const");
  });

  it("still opens it while text that was selected before stays selected", async () => {
    renderDiffView();
    const line = await row(11);
    window.getSelection()!.selectAllChildren(screen.getByText("const a = 1;"));
    fireEvent.mouseDown(line, { detail: 1 });
    fireEvent.click(line, { detail: 1 });
    expect(box()).toHaveFocus();
  });
});
