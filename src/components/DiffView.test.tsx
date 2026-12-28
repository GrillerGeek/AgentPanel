// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DiffView } from "./DiffView";
import { useStore } from "../state/store";
import { invoke } from "@tauri-apps/api/core";
import { draftKey } from "../lib/diffDrafts";

const platform = vi.hoisted(() => ({ mac: false }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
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
    expect(stored[0]).toMatchObject({ file: "src/a.ts", line: 11, code: "const b = 2;", body: "too clever" });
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
    ["Ctrl+Enter while composing", false, { ctrlKey: true, isComposing: true }, 0],
    // WebKit sends the Enter that ends a composition after compositionend.
    ["Ctrl+Enter that ends a composition in WebKit", false, { ctrlKey: true, keyCode: 229 }, 0],
  ])("%s", async (_, mac, keys, saved) => {
    platform.mac = mac;
    fireEvent.keyDown(await open(), { key: "Enter", ...keys });
    expect(count()).toBe(saved);
  });
});
