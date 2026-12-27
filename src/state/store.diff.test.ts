// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { useStore } from "./store";
import { invoke } from "@tauri-apps/api/core";
import { draftKey } from "../lib/diffDrafts";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  useStore.setState({
    diffComments: {},
    diffDrafts: {},
    diffOpen: false,
    notesOpen: false,
    selectedDiffFile: null,
    repositories: [],
    worktrees: {},
    terminals: [],
    activeTabId: null,
    paneSessions: {},
    notes: {},
  });
  vi.runOnlyPendingTimers();
  localStorage.clear();
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(undefined);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe("diff review comments", () => {
  it("addDiffComment stores a comment with a generated id", () => {
    useStore.getState().addDiffComment("wtA", { file: "a.ts", line: 12, code: "const x = 1;", body: "rename this" });
    const list = useStore.getState().diffComments.wtA;
    expect(list).toHaveLength(1);
    expect(list[0].body).toBe("rename this");
    expect(list[0].id).toBeTruthy();
  });

  it("gives each comment a distinct id", () => {
    const add = useStore.getState().addDiffComment;
    add("wtA", { file: "a.ts", line: 1, code: "a", body: "one" });
    add("wtA", { file: "a.ts", line: 1, code: "a", body: "two" });
    const [first, second] = useStore.getState().diffComments.wtA;
    expect(first.id).not.toBe(second.id);
  });

  it("removeDiffComment drops only that comment", () => {
    const add = useStore.getState().addDiffComment;
    add("wtA", { file: "a.ts", line: 1, code: "a", body: "keep" });
    add("wtA", { file: "a.ts", line: 2, code: "b", body: "drop" });
    const dropId = useStore.getState().diffComments.wtA[1].id;
    useStore.getState().removeDiffComment("wtA", dropId);
    expect(useStore.getState().diffComments.wtA.map((c) => c.body)).toEqual(["keep"]);
  });

  it("clearDiffComments empties one worktree, leaving others", () => {
    const add = useStore.getState().addDiffComment;
    add("wtA", { file: "a.ts", line: 1, code: "a", body: "gone" });
    add("wtB", { file: "b.ts", line: 1, code: "b", body: "stays" });
    useStore.getState().clearDiffComments("wtA");
    expect(useStore.getState().diffComments.wtA ?? []).toEqual([]);
    expect(useStore.getState().diffComments.wtB).toHaveLength(1);
  });

  it("toggleDiff closes the notes panel, and toggleNotes closes the diff panel", () => {
    useStore.setState({ notesOpen: true, diffOpen: false });
    useStore.getState().toggleDiff();
    expect(useStore.getState().diffOpen).toBe(true);
    expect(useStore.getState().notesOpen).toBe(false);

    useStore.getState().toggleNotes();
    expect(useStore.getState().notesOpen).toBe(true);
    expect(useStore.getState().diffOpen).toBe(false);
  });

  it("persists comments to localStorage after the 300ms debounce", () => {
    useStore.getState().addDiffComment("wtA", { file: "a.ts", line: 3, code: "x", body: "note" });
    expect(localStorage.getItem("agentpanel.diffComments")).toBeNull();
    vi.advanceTimersByTime(300);
    const saved = JSON.parse(localStorage.getItem("agentpanel.diffComments")!);
    expect(saved.wtA[0].body).toBe("note");
  });

  it("removeRepository prunes comments for that repo's worktrees, keeping others", async () => {
    useStore.setState({
      repositories: [{ id: "r1", path: "/r1", name: "r1", isGit: true, defaultBranch: null }],
      // id === path, matching git.rs (which sets `id: path.clone()`) — a
      // fixture where they differ describes a worktree that cannot occur.
      worktrees: { r1: [{ id: "/r1", repoId: "r1", path: "/r1", name: "main", branch: "main", isPrimary: true }] },
      diffComments: {
        "/r1": [{ id: "c1", file: "a.ts", line: 1, code: "a", body: "will go" }],
        wtOther: [{ id: "c2", file: "b.ts", line: 1, code: "b", body: "stays" }],
      },
    });
    await useStore.getState().removeRepository("r1");
    expect(useStore.getState().diffComments["/r1"]).toBeUndefined();
    expect(useStore.getState().diffComments.wtOther).toHaveLength(1);
  });

  it("deleteWorktree prunes the removed worktree's comments", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === "delete_worktree" ? [] : undefined));
    useStore.setState({
      worktrees: { r1: [{ id: "/wt1", repoId: "r1", path: "/wt1", name: "b", branch: "b", isPrimary: false }] },
      diffComments: {
        "/wt1": [{ id: "c1", file: "a.ts", line: 1, code: "a", body: "gone soon" }],
        wt2: [{ id: "c2", file: "b.ts", line: 1, code: "b", body: "stays" }],
      },
    });
    const removal = useStore.getState().deleteWorktree("r1", "/wt1");
    await Promise.resolve(); // preflight completes before asking to stop terminals
    expect(useStore.getState().confirmState).not.toBeNull();
    useStore.getState().resolveConfirm(true);
    await removal;
    expect(useStore.getState().diffComments["/wt1"]).toBeUndefined();
    expect(useStore.getState().diffComments.wt2).toHaveLength(1);
  });
});

describe("review drafts", () => {
  const KEY = "agentpanel.diffDrafts";
  const drafts = () => useStore.getState().diffDrafts;
  const saved = () => JSON.parse(localStorage.getItem(KEY) ?? "null");
  const restart = async () => {
    vi.resetModules();
    return (await import("./store")).useStore.getState();
  };

  it("persists after the 300ms debounce and loads again", async () => {
    const key = draftKey("wtA", "a.ts", 3);
    useStore.getState().setDiffDraft(key, "half");
    expect(saved()).toBeNull();
    vi.advanceTimersByTime(300);
    expect(saved()).toEqual({ [key]: "half" });
    expect((await restart()).diffDrafts).toEqual({ [key]: "half" });
  });

  it.each([
    ["the window closes", () => window.dispatchEvent(new Event("beforeunload"))],
    ["the window is hidden", () => {
      const spy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      spy.mockRestore();
    }],
  ])("flushes pending comment and draft writes when %s", (_, leave) => {
    const key = draftKey("wtA", "a.ts", 3);
    useStore.getState().addDiffComment("wtA", { file: "a.ts", line: 1, code: "a", body: "saved" });
    useStore.getState().setDiffDraft(key, "last words");
    leave();
    expect(saved()).toEqual({ [key]: "last words" });
    expect(JSON.parse(localStorage.getItem("agentpanel.diffComments")!).wtA[0].body).toBe("saved");
  });

  it.each([["missing", null], ["not JSON", "{oops"], ["null", "null"], ["a list", '["x"]'], ["a string", '"x"']])(
    "starts with no drafts when saved data is %s", async (_, raw) => {
      if (raw !== null) localStorage.setItem(KEY, raw);
      expect((await restart()).diffDrafts).toEqual({});
    });

  it("keeps the valid drafts beside malformed ones", async () => {
    const good = draftKey("wtA", "a.ts", null);
    localStorage.setItem(KEY, JSON.stringify({
      [good]: "ok", [draftKey("wtA", "b.ts", 1)]: 5, [draftKey("wtA", "c.ts", 1)]: " ", nonsense: "x", "[1,2]": "x",
    }));
    expect((await restart()).diffDrafts).toEqual({ [good]: "ok" });
  });

  it("does not keep blank text", () => {
    const key = draftKey("wtA", "a.ts", 1);
    useStore.getState().setDiffDraft(key, "x");
    useStore.getState().setDiffDraft(key, " \n");
    expect(drafts()).toEqual({});
  });

  it("updateDiffComment changes the body and drops only that comment's edit draft", () => {
    useStore.getState().addDiffComment("wtA", { file: "a.ts", line: 1, code: "a", body: "old" });
    const { id } = useStore.getState().diffComments.wtA[0];
    const fresh = draftKey("wtA", "a.ts", 1);
    useStore.setState({ diffDrafts: { [fresh]: "new comment", [draftKey("wtA", "a.ts", 1, id)]: "edit" } });
    useStore.getState().updateDiffComment("wtA", id, "  ");
    expect(useStore.getState().diffComments.wtA[0].body).toBe("old");
    useStore.getState().updateDiffComment("wtA", id, " new ");
    expect(useStore.getState().diffComments.wtA[0].body).toBe("new");
    expect(drafts()).toEqual({ [fresh]: "new comment" });
  });

  const mine = { [draftKey("/wt1", "a.ts", 1)]: "gone", [draftKey("/wt1", "a.ts", 1, "c1")]: "gone too" };
  // Its file name contains the other worktree's id, and its own id extends it.
  const others = { [draftKey("/wt1-b", "/wt1", 1)]: "stays" };
  const wt = { id: "/wt1", repoId: "r1", path: "/wt1", name: "b", branch: "b", isPrimary: false };

  it("removeRepository drops the drafts of its worktrees only", async () => {
    useStore.setState({
      repositories: [{ id: "r1", path: "/r1", name: "r1", isGit: true, defaultBranch: null }],
      worktrees: { r1: [wt] }, diffDrafts: { ...mine, ...others },
    });
    await useStore.getState().removeRepository("r1");
    expect(drafts()).toEqual(others);
  });

  it("deleteWorktree drops the removed worktree's drafts only", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === "delete_worktree" ? [] : undefined));
    useStore.setState({ worktrees: { r1: [wt] }, diffDrafts: { ...mine, ...others } });
    const removal = useStore.getState().deleteWorktree("r1", "/wt1");
    await vi.waitFor(() => expect(useStore.getState().confirmState).not.toBeNull());
    expect(Object.keys(drafts())).toHaveLength(3);
    useStore.getState().resolveConfirm(true);
    await removal;
    expect(drafts()).toEqual(others);
  });
});
