// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor, cleanup, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DiffPanel } from "./DiffPanel";
import { registerPaneWriter, unregisterPaneWriter } from "../lib/paneWriters";
import { draftKey } from "../lib/diffDrafts";
import { forgetPane, markAgentPane, noteProgramReport, noteStarted } from "../state/agentRuntime";
import { useStore } from "../state/store";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { DiffBase, DiffFile, RemoteTarget } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
// Its own tests cover it in the panel too.
vi.mock("./CommitBox", () => ({ CommitBox: () => null }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

afterEach(cleanup);

const FILES: DiffFile[] = [
  { path: "src/a.ts", status: "modified", added: 3, removed: 1, binary: false, uncommitted: true },
  { path: "src/new.ts", status: "untracked", added: 9, removed: 0, binary: false, uncommitted: true },
];

function activateWorktree() {
  useStore.setState({
    diffOpen: true,
    diffComments: {},
    selectedDiffFile: null,
    worktrees: { r1: [{ id: "/wt1", repoId: "r1", path: "/wt1", name: "b", branch: "b", isPrimary: false }] },
    terminals: [{ id: "t1", worktreeId: "/wt1", cwd: "/wt1", title: "b", panes: [{ id: "p1" }] }],
    activeTabId: "t1",
  });
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  useStore.setState({ diffOpen: false, selectedDiffFile: null, terminals: [], activeTabId: null });
});

describe("DiffPanel", () => {
  it("renders nothing when the panel is closed", () => {
    const { container } = render(<DiffPanel />);
    expect(container.firstChild).toBeNull();
  });

  it("lists changed files with their counts", async () => {
    vi.mocked(invoke).mockResolvedValue(FILES);
    activateWorktree();
    render(<DiffPanel />);
    expect(await screen.findByText("src/a.ts")).toBeTruthy();
    expect(await screen.findByText("src/new.ts")).toBeTruthy();
    expect(screen.getByText("+3")).toBeTruthy();
    expect(screen.getByText("-1")).toBeTruthy();
  });

  it("says that it is loading until the first answer", async () => {
    let answer: (files: DiffFile[]) => void = () => {};
    vi.mocked(invoke).mockReturnValue(new Promise<DiffFile[]>((r) => { answer = r; }) as never);
    activateWorktree();
    render(<DiffPanel />);
    expect(screen.getByText("Loading changes…")).toBeInTheDocument();
    expect(screen.queryByText(/no changes/i)).toBeNull();
    await act(async () => answer([]));
    expect(screen.getByText(/no changes/i)).toBeInTheDocument();
    expect(screen.queryByText("Loading changes…")).toBeNull();
  });

  it("leaves the focus on the row of a file that is opened by keyboard", async () => {
    vi.mocked(invoke).mockImplementation((async (cmd: string) => {
      if (cmd === "worktree_diff") return FILES;
      if (cmd === "worktree_file_patch") return "@@ -1,0 +1,1 @@\n+const a = 1;\n";
      throw new Error("not asked in this test");
    }) as never);
    activateWorktree();
    render(<DiffPanel />);
    const file = (await screen.findByText("src/a.ts")).closest("button")!;
    act(() => file.focus());
    await userEvent.keyboard("{Enter}");
    await screen.findByText("const a = 1;");
    expect(file).toHaveFocus();
    expect(file).toBeInTheDocument();
  });

  it("shows a calm empty state when nothing changed", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    activateWorktree();
    render(<DiffPanel />);
    expect(await screen.findByText(/no changes/i)).toBeTruthy();
  });

  it("shows the error, not an empty state, when the command fails, and pushes no toast", async () => {
    vi.mocked(invoke).mockRejectedValue("boom");
    activateWorktree();
    render(<DiffPanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't read the changes: boom");
    expect(screen.queryByText(/no changes/i)).toBeNull();
    expect(useStore.getState().toasts).toHaveLength(0);
  });

  it("requests the diff for the active worktree's path", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    activateWorktree();
    render(<DiffPanel />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("worktree_diff", { path: "/wt1" }));
  });

  it("ignores a stale worktree_diff response that resolves after a newer one", async () => {
    let resolveSlow: (v: DiffFile[]) => void = () => {};
    const slow = new Promise<DiffFile[]>((r) => { resolveSlow = r; });
    const FAST: DiffFile[] = [{ path: "new.ts", status: "modified", added: 1, removed: 0, binary: false, uncommitted: true }];

    vi.mocked(invoke).mockImplementation((cmd, args) => {
      if (cmd !== "worktree_diff") return Promise.reject("not asked in this test");
      return ((args as { path: string }).path === "/wt1" ? slow : Promise.resolve(FAST)) as never;
    });

    activateWorktree();
    const { rerender } = render(<DiffPanel />);
    // Switch worktrees, triggering the second fetch. wt2 must be registered in
    // `worktrees` too, so its path resolves (I6) and the fetch actually fires.
    useStore.setState({
      worktrees: {
        r1: [
          { id: "/wt1", repoId: "r1", path: "/wt1", name: "b", branch: "b", isPrimary: false },
          { id: "/wt2", repoId: "r1", path: "/wt2", name: "c", branch: "c", isPrimary: false },
        ],
      },
      terminals: [{ id: "t2", worktreeId: "/wt2", cwd: "/wt2", title: "c", panes: [{ id: "p2" }] }],
      activeTabId: "t2",
    });
    rerender(<DiffPanel />);
    expect(await screen.findByText("new.ts")).toBeTruthy();

    // The older call now resolves with different data — it must be ignored.
    resolveSlow([{ path: "STALE.ts", status: "modified", added: 9, removed: 9, binary: false, uncommitted: true }]);
    await waitFor(() => expect(screen.queryByText("STALE.ts")).toBeNull());
    expect(screen.getByText("new.ts")).toBeTruthy();
  });

  it("clears the previous worktree's files immediately on switch, before the new fetch resolves", async () => {
    vi.mocked(invoke).mockResolvedValue(FILES);
    activateWorktree();
    render(<DiffPanel />);
    expect(await screen.findByText("src/a.ts")).toBeTruthy();

    // Switch to a worktree whose fetch never resolves in this test.
    let neverResolve: (v: DiffFile[]) => void = () => {};
    vi.mocked(invoke).mockReturnValue(new Promise<DiffFile[]>((r) => { neverResolve = r; }) as never);
    useStore.setState({
      worktrees: {
        r1: [
          { id: "/wt1", repoId: "r1", path: "/wt1", name: "b", branch: "b", isPrimary: false },
          { id: "/wt2", repoId: "r1", path: "/wt2", name: "c", branch: "c", isPrimary: false },
        ],
      },
      terminals: [{ id: "t2", worktreeId: "/wt2", cwd: "/wt2", title: "c", panes: [{ id: "p2" }] }],
      activeTabId: "t2",
    });

    // The stale files must be gone right away, well before the pending fetch settles.
    await waitFor(() => expect(screen.queryByText("src/a.ts")).toBeNull());
    void neverResolve; // keep the fetch pending; nothing more to assert on it here
  });

  it("resolves the worktree's path, not its id, for a plain folder (id != path)", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    useStore.setState({
      diffOpen: true,
      diffComments: {},
      selectedDiffFile: null,
      worktrees: {
        r1: [{ id: "folder:/some/folder", repoId: "r1", path: "/some/folder", name: "f", branch: null, isPrimary: false }],
      },
      terminals: [{ id: "t1", worktreeId: "folder:/some/folder", cwd: "/some/folder", title: "f", panes: [{ id: "p1" }] }],
      activeTabId: "t1",
    });
    render(<DiffPanel />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("worktree_diff", { path: "/some/folder" }));
  });

  it("shows the calm empty state, without fetching, when the active worktree can't be resolved", async () => {
    useStore.setState({
      diffOpen: true,
      diffComments: {},
      selectedDiffFile: null,
      worktrees: {},
      terminals: [{ id: "t1", worktreeId: "/gone", cwd: "/gone", title: "b", panes: [{ id: "p1" }] }],
      activeTabId: "t1",
    });
    render(<DiffPanel />);
    expect(await screen.findByText(/no changes/i)).toBeTruthy();
    expect(invoke).not.toHaveBeenCalledWith("worktree_diff", expect.anything());
  });
});

describe("a failed refresh", () => {
  it.each([false, true])("keeps the files and an open comment box (remote: %s)", async (isRemote) => {
    const remote: RemoteTarget = {
      endpoint: { executable: "hc", session: "work" }, coreId: "c", machine: "devbox", machineId: "m", session: null,
    };
    let refresh = () => {};
    vi.mocked(listen).mockImplementation(async (_, handler) => {
      refresh = () => handler({} as never);
      return () => {};
    });
    vi.mocked(invoke).mockImplementation(async (cmd) =>
      (cmd.endsWith("file_patch") ? "@@ -1,1 +1,1 @@\n const a = 1;\n" : FILES) as never);
    activateWorktree();
    useStore.setState({ diffDrafts: {} });
    if (isRemote) {
      useStore.setState({
        worktrees: { r1: [{ id: "/wt1", repoId: "r1", path: "/wt1", name: "b", branch: "b", isPrimary: false, remote }] },
      });
    }
    render(<DiffPanel />);
    await userEvent.click(await screen.findByText("src/a.ts"));
    await userEvent.click(await screen.findByTestId("diff-line-1"));
    await userEvent.type(screen.getByRole("textbox"), "Half");
    const box = screen.getByRole("textbox");

    vi.mocked(invoke).mockRejectedValue("offline");
    act(() => refresh());
    expect(await screen.findByText("Couldn't refresh the changed files, so this list may be out of date: offline")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBe(box);
    expect(box).toHaveFocus();
    expect(box).toHaveValue("Half");
  });
});

describe("refreshing", () => {
  const file = (path: string): DiffFile => ({ path, status: "modified", added: 1, removed: 0, binary: false, uncommitted: true });
  /** The lists asked for and not answered yet. */
  let pending: ((files: DiffFile[]) => void)[];
  let changed = () => {};
  const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
  const settle = () => act(() => vi.advanceTimersByTimeAsync(300));

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    pending = [];
    vi.mocked(listen).mockImplementation(async (_, handler) => {
      changed = () => handler({ payload: "files" } as never);
      return () => {};
    });
    vi.mocked(invoke).mockImplementation((cmd) => {
      if (cmd === "worktree_diff") return new Promise((resolve) => pending.push(resolve as never)) as never;
      return Promise.resolve(cmd === "worktree_diff_base" ? { label: "main", commits: 1, rev: "abc" } : "@@ -1,1 +1,1 @@\n+x\n") as never;
    });
    activateWorktree();
  });
  afterEach(() => { vi.useRealTimers(); useStore.setState({ viewedFiles: {} }); });

  it("waits for the one that runs, then runs once more for all that came meanwhile", async () => {
    render(<DiffPanel />);
    await settle();
    for (let i = 0; i < 3; i++) { changed(); await settle(); }
    expect(pending).toHaveLength(1);
    await act(async () => pending[0]([file("first.ts")]));
    expect(screen.getByText("first.ts")).toBeInTheDocument();
    await settle();
    expect(pending).toHaveLength(2);
    await act(async () => pending[1]([file("last.ts")]));
    expect(screen.getByText("last.ts")).toBeInTheDocument();
    await settle();
    expect(pending).toHaveLength(2);
    changed();
    await settle();
    expect(pending).toHaveLength(3);
  });

  it("does not wait for another worktree, nor read that one again", async () => {
    render(<DiffPanel />);
    await settle();
    changed();
    await settle();
    act(() => useStore.setState({
      worktrees: { r1: ["/wt1", "/wt2"].map((id) => ({ id, repoId: "r1", path: id, name: "b", branch: "b", isPrimary: false })) },
      terminals: [{ id: "t2", worktreeId: "/wt2", cwd: "/wt2", title: "c", panes: [{ id: "p2" }] }],
      activeTabId: "t2",
    }));
    await settle();
    expect(calls("worktree_diff")).toMatchObject([{ path: "/wt1" }, { path: "/wt2" }]);
    await act(async () => { pending[0]([file("old.ts")]); pending[1]([file("new.ts")]); });
    await settle();
    expect(screen.queryByText("old.ts")).toBeNull();
    expect(screen.getByText("new.ts")).toBeInTheDocument();
    expect(pending).toHaveLength(2);
  });

  it("looks the base up once, for the list and all patches", async () => {
    render(<DiffPanel />);
    await settle();
    await act(async () => pending[0]([file("a.ts"), file("b.ts")]));
    await act(async () => screen.getByRole("checkbox", { name: "Viewed b.ts" }).click());
    await act(async () => screen.getByText("a.ts").click());
    vi.mocked(invoke).mockClear();
    changed();
    await settle();
    await act(async () => pending[1]([file("a.ts"), file("b.ts")]));
    await settle();
    expect(calls("worktree_diff_base")).toEqual([{ path: "/wt1" }]);
    expect(calls("worktree_diff")).toEqual([{ path: "/wt1", base: "abc" }]);
    const patches = calls("worktree_file_patch");
    expect(patches).toHaveLength(2);
    for (const name of ["a.ts", "b.ts"]) expect(patches).toContainEqual({ path: "/wt1", file: name, base: "abc" });
  });
});

describe("the comparison", () => {
  const remote: RemoteTarget = {
    endpoint: { executable: "hc", session: "work" }, coreId: "c", machine: "devbox", machineId: "m", session: null,
  };
  const file = (path: string, uncommitted: boolean): DiffFile =>
    ({ path, status: "modified", added: 1, removed: 0, binary: false, uncommitted });
  const answerWith = (files: DiffFile[], base: Omit<DiffBase, "rev"> | null) =>
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd.endsWith("file_patch")) return "@@ -1,1 +1,1 @@\n const a = 1;\n" as never;
      if (cmd !== "worktree_diff_base") return files as never;
      if (!base) throw "not a git repository";
      return { ...base, rev: "abc" } as never;
    });
  /** The group titles and files, in the order shown. */
  const rows = () => within(screen.getByRole("list")).getAllByRole("listitem")
    .map((li) => li.querySelector("h3, .diff-file-path")?.textContent);

  it.each([
    [{ label: "main", commits: 3 }, "Compared with main, 3 commits"],
    [{ label: "main", commits: 1 }, "Compared with main, 1 commit"],
    [{ label: "origin/main", commits: 0 }, "Compared with origin/main, no commits yet"],
    [{ label: "HEAD", commits: 0 }, "Uncommitted changes only"],
  ])("says what the review is compared with: %o", async (base, words) => {
    answerWith([], base);
    activateWorktree();
    render(<DiffPanel />);
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("worktree_diff_base", { path: "/wt1" });
  });

  it("shows the files without a comparison when there is none to read", async () => {
    answerWith([file("a.ts", true)], null);
    activateWorktree();
    render(<DiffPanel />);
    expect(await screen.findByText("a.ts")).toBeInTheDocument();
    expect(screen.queryByText(/compared with|changes only/i)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["with a comparison", { label: "main", commits: 1 }],
    ["without a comparison", null],
  ])("has a checkbox for wrapping long lines %s", async (_, base) => {
    answerWith([file("a.ts", true)], base);
    activateWorktree();
    useStore.getState().updateSettings({ wrapDiff: true });
    render(<DiffPanel />);
    await screen.findByText("a.ts");
    const toggle = screen.getByRole("checkbox", { name: "Wrap lines" });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(useStore.getState().settings.wrapDiff).toBe(false);
    useStore.getState().updateSettings({ wrapDiff: true });
  });

  it("groups uncommitted files before committed ones", async () => {
    answerWith([file("a.ts", false), file("b.ts", true), file("c.ts", false)], { label: "main", commits: 1 });
    activateWorktree();
    render(<DiffPanel />);
    await screen.findByText("a.ts");
    expect(rows()).toEqual(["Uncommitted", "b.ts", "Committed", "a.ts", "c.ts"]);
  });

  it("leaves out an empty group", async () => {
    answerWith([file("a.ts", false)], { label: "main", commits: 1 });
    activateWorktree();
    render(<DiffPanel />);
    await screen.findByText("a.ts");
    expect(rows()).toEqual(["Committed", "a.ts"]);
  });

  it("shows remote files in one list, with no comparison", async () => {
    answerWith([file("a.ts", false), file("b.ts", false)], { label: "main", commits: 1 });
    activateWorktree();
    useStore.setState({
      worktrees: { r1: [{ id: "/wt1", repoId: "r1", path: "/wt1", name: "b", branch: "b", isPrimary: false, remote }] },
    });
    render(<DiffPanel />);
    await screen.findByText("a.ts");
    expect(rows()).toEqual(["a.ts", "b.ts"]);
    expect(screen.queryByText(/compared with/i)).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("worktree_diff_base", expect.anything());
  });

  it("keeps an open comment box when its file is committed", async () => {
    let refresh = () => {};
    vi.mocked(listen).mockImplementation(async (_, handler) => {
      refresh = () => handler({} as never);
      return () => {};
    });
    answerWith([file("a.ts", true), file("b.ts", true), file("c.ts", false)], { label: "main", commits: 1 });
    activateWorktree();
    useStore.setState({ diffDrafts: {} });
    render(<DiffPanel />);
    await userEvent.click(await screen.findByText("a.ts"));
    await userEvent.click(await screen.findByTestId("diff-line-1"));
    const box = screen.getByRole<HTMLTextAreaElement>("textbox");
    await userEvent.type(box, "Half");
    box.setSelectionRange(2, 2);

    answerWith([file("a.ts", false), file("b.ts", true), file("c.ts", false)], { label: "main", commits: 2 });
    act(() => refresh());
    expect(await screen.findByText("Compared with main, 2 commits")).toBeInTheDocument();
    expect(rows()).toEqual(["Uncommitted", "b.ts", "Committed", "a.ts", "c.ts"]);
    expect(screen.getByRole("textbox")).toBe(box);
    expect(box).toHaveFocus();
    expect(box).toHaveValue("Half");
    expect(box.selectionStart).toBe(2);
    useStore.setState({ diffDrafts: {} });
  });
});

describe("comments on files that left the diff", () => {
  const TITLE = "No longer in this diff";
  const gone = { id: "c1", file: "src/gone.ts", line: 4, code: "old()", body: "Rename it" };
  const draft = draftKey("/wt1", "src/gone.ts", 7, { code: "x()", before: "w()" });
  const group = () => within(screen.getByRole("region", { name: TITLE }));
  const state = () => useStore.getState();
  const renderPanel = async () => {
    activateWorktree();
    useStore.setState({
      diffComments: { "/wt1": [gone, { ...gone, id: "c2", file: "src/a.ts", body: "Still there" }] },
      diffDrafts: { [draft]: "Half", [draftKey("/wt2", "src/gone.ts", 1)]: "Elsewhere" },
    });
    render(<DiffPanel />);
    await screen.findByText("src/a.ts");
  };
  beforeEach(() => void vi.mocked(invoke).mockResolvedValue(FILES));
  afterEach(() => useStore.setState({ diffDrafts: {} }));

  it("lists them at the end with their code, and no others", async () => {
    await renderPanel();
    expect(group().getByText("src/gone.ts")).toBeInTheDocument();
    for (const text of ["Line 4", "old()", "Rename it", "Line 7", "x()", "Half"]) expect(group().getByText(text)).toBeInTheDocument();
    expect(screen.queryByText("Still there")).toBeNull();
    expect(screen.queryByText("Elsewhere")).toBeNull();
  });

  it("edits and deletes a comment there", async () => {
    await renderPanel();
    await userEvent.click(group().getByRole("button", { name: "Edit comment" }));
    await userEvent.type(group().getByRole("textbox"), "!");
    await userEvent.click(group().getByRole("button", { name: "Save comment" }));
    expect(state().diffComments["/wt1"][0]).toEqual({ ...gone, body: "Rename it!" });
    await userEvent.click(group().getByRole("button", { name: "Delete comment" }));
    expect(state().diffComments["/wt1"].map((c) => c.id)).toEqual(["c2"]);
  });

  it("opens, saves and discards a draft there", async () => {
    await renderPanel();
    await userEvent.click(group().getByRole("button", { name: "Edit draft" }));
    await userEvent.type(group().getByRole("textbox"), " done");
    await userEvent.click(group().getByRole("button", { name: "Add comment" }));
    expect(state().diffComments["/wt1"].at(-1)).toMatchObject({ file: "src/gone.ts", line: 7, code: "x()", before: "w()", body: "Half done" });
    expect(state().diffDrafts).not.toHaveProperty([draft]);

    act(() => state().setDiffDraft(draft, "Again"));
    await userEvent.click(group().getByRole("button", { name: "Delete draft" }));
    expect(group().queryByText("Again")).toBeNull();
  });

  it("gives the focus back when an editor there closes", async () => {
    await renderPanel();
    for (const name of ["Edit comment", "Edit draft"]) {
      await userEvent.click(group().getByRole("button", { name }));
      await userEvent.keyboard("{Escape}");
      expect(group().getByRole("button", { name })).toHaveFocus();
    }
    await userEvent.click(group().getByRole("button", { name: "Edit draft" }));
    await userEvent.click(group().getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("region", { name: TITLE })).toContainElement(document.activeElement as HTMLElement);

    act(() => useStore.setState({ diffComments: {}, diffDrafts: { [draft]: "Last" } }));
    await userEvent.click(group().getByRole("button", { name: "Edit draft" }));
    await userEvent.click(group().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(screen.getByRole("complementary", { name: "Review" })).toContainElement(document.activeElement as HTMLElement);
  });

  it("goes to Edit of the comment that a draft there became", async () => {
    await renderPanel();
    await userEvent.click(group().getByRole("button", { name: "Edit draft" }));
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(state().diffComments["/wt1"]).toHaveLength(3);
    const edit = within(group().getByText("Half").closest<HTMLElement>(".diff-comment")!).getByRole("button", { name: "Edit comment" });
    expect(edit).toHaveFocus();
  });

  it("keeps the focus there when a button deletes its comment or draft, and then in Review", async () => {
    await renderPanel();
    await userEvent.click(group().getByRole("button", { name: "Delete comment" }));
    expect(group().getByRole("button", { name: "Edit draft" })).toHaveFocus();
    await userEvent.click(group().getByRole("button", { name: "Delete draft" }));
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(document.body).not.toHaveFocus();
    expect(screen.getByRole("complementary", { name: "Review" })).toContainElement(document.activeElement as HTMLElement);
  });

  it.each<[string, (files: (next: DiffFile[]) => void) => Promise<void>]>([
    ["another worktree was shown", async () => {
      const { terminals } = state();
      act(() => useStore.setState({
        worktrees: { r1: ["/wt1", "/wt2"].map((id) => ({ id, repoId: "r1", path: id, name: "b", branch: "b", isPrimary: false })) },
        terminals: [...terminals, { id: "t2", worktreeId: "/wt2", cwd: "/wt2", title: "c", panes: [{ id: "p2" }] }],
        activeTabId: "t2",
      }));
      await screen.findByText("Elsewhere");
      act(() => useStore.setState({ activeTabId: "t1" }));
    }],
    ["its file was back in the diff", async (refreshWith) => {
      refreshWith([...FILES, { ...FILES[0], path: "src/gone.ts" }]);
      await waitFor(() => expect(screen.queryByText(TITLE)).toBeNull());
      refreshWith(FILES);
    }],
    ["the panel was closed", async () => {
      act(() => useStore.setState({ diffOpen: false }));
      act(() => useStore.setState({ diffOpen: true }));
    }],
  ])("does not open a comment box again after %s", async (_, leaveAndReturn) => {
    let refresh = () => {};
    vi.mocked(listen).mockImplementation(async (_, handler) => {
      refresh = () => handler({} as never);
      return () => {};
    });
    await renderPanel();
    await userEvent.click(group().getByRole("button", { name: "Edit draft" }));
    expect(group().getByRole("textbox")).toHaveFocus();
    await leaveAndReturn((next) => {
      vi.mocked(invoke).mockResolvedValue(next);
      act(() => refresh());
    });
    expect(await screen.findByText("Half")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("says nothing about the files when the list can't be read", async () => {
    vi.mocked(invoke).mockRejectedValue("offline");
    activateWorktree();
    useStore.setState({ diffComments: { "/wt1": [gone] } });
    render(<DiffPanel />);
    await screen.findByRole("alert");
    expect(screen.queryByText(TITLE)).toBeNull();
  });
});

describe("Clear", () => {
  const comment = (id: string) => ({ id, file: "src/a.ts", line: 1, code: "a", body: id });
  const newDraft = draftKey("/wt1", "src/a.ts", 5);
  const clickClear = async (count: number) => {
    vi.mocked(invoke).mockResolvedValue(FILES);
    activateWorktree();
    useStore.setState({
      diffComments: { "/wt1": ["c1", "c2"].slice(0, count).map(comment) },
      diffDrafts: { [newDraft]: "keep me", [draftKey("/wt1", "src/a.ts", 1, "c1")]: "half an edit" },
      confirmState: null,
    });
    render(<DiffPanel />);
    await screen.findByText("src/a.ts");
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  };

  it("asks before clearing, and keeps everything when declined", async () => {
    await clickClear(2);
    const request = useStore.getState().confirmState;
    expect(request).toMatchObject({ message: "Delete 2 review comments?", confirmLabel: "Delete comments", danger: true });
    expect(request?.dontAskKey).toBeUndefined();
    expect(useStore.getState().diffComments["/wt1"]).toHaveLength(2);
    await act(async () => useStore.getState().resolveConfirm(false));
    expect(useStore.getState().diffComments["/wt1"]).toHaveLength(2);
    expect(Object.keys(useStore.getState().diffDrafts)).toHaveLength(2);
  });

  it("deletes the comments and their unfinished edits when accepted, but not new drafts", async () => {
    await clickClear(1);
    expect(useStore.getState().confirmState?.message).toBe("Delete 1 review comment?");
    await act(async () => useStore.getState().resolveConfirm(true));
    expect(useStore.getState().diffComments["/wt1"]).toEqual([]);
    expect(useStore.getState().diffDrafts).toEqual({ [newDraft]: "keep me" });
  });
});

describe("review details", () => {
  const renderPanel = async (files: DiffFile[], patch = "") => {
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd.endsWith("file_patch") ? patch : files) as never);
    activateWorktree();
    useStore.setState({ diffDrafts: {} });
    render(<DiffPanel />);
    await screen.findByText(files[0].path);
  };
  const file = (status: string, added: number, removed: number): DiffFile =>
    ({ path: "a.ts", status, added, removed, binary: false, uncommitted: true });

  it("hides zero counts", async () => {
    await renderPanel([file("added", 5, 0)]);
    expect(screen.getByText("+5")).toBeInTheDocument();
    expect(screen.queryByText("-0")).toBeNull();
    expect(screen.getByRole("img", { name: "5 lines added" })).toBeInTheDocument();
  });

  it("shows no counts when nothing was added or removed", async () => {
    await renderPanel([file("modified", 0, 0)]);
    expect(screen.queryByText("+0")).toBeNull();
    expect(screen.queryByText("-0")).toBeNull();
    expect(screen.queryByRole("img", { name: /line/ })).toBeNull();
  });

  it("names the counts in words", async () => {
    await renderPanel([file("modified", 1, 2)]);
    expect(screen.getByRole("button", { name: /1 line added, 2 removed/ })).toBeInTheDocument();
  });

  it.each([
    ["modified", "M", "Modified"],
    ["added", "A", "Added"],
    ["deleted", "D", "Deleted"],
    ["untracked", "?", "New, not yet in git"],
  ])("says what the %s mark means", async (status, mark, words) => {
    await renderPanel([file(status, 1, 0)]);
    const letter = screen.getByRole("img", { name: words });
    expect(letter).toHaveTextContent(mark);
    expect(letter).toHaveAttribute("title", words);
  });

  it("says Binary in place of the counts", async () => {
    await renderPanel([{ ...file("modified", 0, 0), binary: true }]);
    expect(screen.getByText("Binary")).toBeInTheDocument();
  });

  it("describes a hunk in words", async () => {
    await renderPanel([file("modified", 1, 0)], "@@ -15,3 +15,4 @@ function load() {\n+const a = 1;\n");
    await userEvent.click(screen.getByText("a.ts"));
    expect(await screen.findByText("Lines 15 to 18 · function load() {")).toBeInTheDocument();
  });

  it("makes Send the primary action only when there is something to send", async () => {
    await renderPanel([file("modified", 1, 0)]);
    const send = screen.getByRole("button", { name: "Send to agent" });
    expect(send).toBeDisabled();
    expect(send).not.toHaveClass("btn-primary");
    expect(screen.getByRole("button", { name: "Clear" })).toHaveClass("btn-quiet");
    act(() => useStore.setState({ diffComments: { "/wt1": [{ id: "c", file: "a.ts", line: 1, code: "a", body: "b" }] } }));
    expect(screen.getByRole("button", { name: "Start claude to send" })).toHaveClass("btn-primary");
  });
});

describe("sending the review", () => {
  const comment = (id: string) => ({ id, file: "a.ts", line: 1, code: "a", body: "b" });
  const sendReviewToAgent = vi.fn();
  const runAgentInActive = vi.fn();
  const real = useStore.getState();
  /** The panel with two comments, and these tabs in its worktree. */
  const renderWith = (...tabs: { id: string; title: string; panes: string[] }[]) => {
    vi.mocked(invoke).mockResolvedValue([]);
    activateWorktree();
    useStore.setState({
      terminals: tabs.map((t) => ({ ...t, worktreeId: "/wt1", cwd: "/wt1", panes: t.panes.map((id) => ({ id })) })),
      activeTabId: tabs[0].id,
      diffComments: { "/wt1": [comment("c1"), comment("c2")] },
      diffDrafts: {},
      settings: { ...real.settings, agentCommands: ["claude --continue", "codex"] },
      sendReviewToAgent, runAgentInActive,
    });
    render(<DiffPanel />);
  };
  const button = (name: string) => screen.getByRole("button", { name });
  /** Start an agent and let it get ready. */
  const runAgent = (paneId: string, command: string) => { markAgentPane(paneId, command); noteStarted(paneId); };

  beforeEach(() => { sendReviewToAgent.mockReset(); runAgentInActive.mockReset(); });
  afterEach(() => {
    vi.useRealTimers();
    for (const id of ["p1", "p2", "p3"]) forgetPane(id);
    useStore.setState({
      sendReviewToAgent: real.sendReviewToAgent, runAgentInActive: real.runAgentInActive, settings: real.settings, diffDrafts: {},
    });
  });

  it("names the only agent, also when another tab is showing", async () => {
    runAgent("p2", "codex");
    renderWith({ id: "t1", title: "b", panes: ["p1"] }, { id: "t2", title: "b · codex", panes: ["p2"] });
    await userEvent.click(button("Send 2 to codex"));
    expect(sendReviewToAgent).toHaveBeenCalledExactlyOnceWith("/wt1", "p2");
  });

  it("lets you choose between several agents by tab name and status", async () => {
    runAgent("p1", "claude");
    noteProgramReport("p2", { state: "blocked", app: "codex" });
    renderWith({ id: "t1", title: "b · claude", panes: ["p1"] }, { id: "t2", title: "fix login", panes: ["p2"] });
    const send = button("Send 2 to agent");
    expect(send).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(send);
    expect(sendReviewToAgent).not.toHaveBeenCalled();
    const items = screen.getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["claudeIdle", "fix loginNeeds your input"]);
    expect(items[0]).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(sendReviewToAgent).toHaveBeenCalledExactlyOnceWith("/wt1", "p2");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes the menu on Escape and returns the focus to the button", async () => {
    runAgent("p1", "claude");
    runAgent("p2", "claude");
    renderWith({ id: "t1", title: "b", panes: ["p1", "p2"] });
    await userEvent.click(button("Send 2 to agent"));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button("Send 2 to agent")).toHaveFocus();
    expect(sendReviewToAgent).not.toHaveBeenCalled();
  });

  it("starts the first agent when none runs, once, and offers to send when it does", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWith({ id: "t1", title: "b", panes: ["p1"] });
    await user.click(button("Start claude to send"));
    expect(runAgentInActive).toHaveBeenCalledExactlyOnceWith("claude --continue", "/wt1");
    expect(sendReviewToAgent).not.toHaveBeenCalled();
    expect(button("Starting claude…")).toBeDisabled();
    runAgent("p1", "claude");
    act(() => vi.advanceTimersByTime(1100));
    expect(button("Send 2 to claude")).toBeEnabled();
  });

  it("says that the agent is starting until a program with bracketed paste on is in front", async () => {
    vi.useFakeTimers();
    let bracketed = false;
    registerPaneWriter("p1", vi.fn(), { bracketedPaste: () => bracketed });
    markAgentPane("p1", "claude");
    renderWith({ id: "t1", title: "b", panes: ["p1"] });
    vi.mocked(invoke).mockImplementation(async (c) => (c === "pty_foreground_busy" ? true : []) as never);
    useStore.setState({ paneSessions: { p1: 7 } });
    const tick = () => act(() => vi.advanceTimersByTimeAsync(1000));
    await tick();
    expect(button("Starting claude…")).toBeDisabled();
    bracketed = true;
    await tick();
    expect(button("Send 2 to claude")).toBeEnabled();
    unregisterPaneWriter("p1");
  });

  it("stops saying so when the start period is over", async () => {
    vi.useFakeTimers();
    markAgentPane("p1", "claude");
    renderWith({ id: "t1", title: "b", panes: ["p1"] });
    expect(button("Starting claude…")).toBeDisabled();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(button("Send 2 to claude")).toBeEnabled();
  });

  it("sends once on a double-click", async () => {
    runAgent("p1", "claude");
    renderWith({ id: "t1", title: "b", panes: ["p1"] });
    await userEvent.dblClick(button("Send 2 to claude"));
    expect(sendReviewToAgent).toHaveBeenCalledOnce();
  });

  it("offers to start the agent again when it did not start", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWith({ id: "t1", title: "b", panes: ["p1"] });
    await user.click(button("Start claude to send"));
    act(() => vi.advanceTimersByTime(10_100));
    expect(button("Start claude to send")).toBeEnabled();
  });

  it("notices within a second that the agent quit, though nothing in the store changed", () => {
    vi.useFakeTimers();
    noteProgramReport("p1", { state: "idle", app: "claude" });
    renderWith({ id: "t1", title: "b", panes: ["p1"] });
    expect(button("Send 2 to claude")).toBeEnabled();
    noteProgramReport("p1", { state: "clear" });
    act(() => vi.advanceTimersByTime(1000));
    expect(button("Start claude to send")).toBeEnabled();
  });

  it("says how many drafts of this worktree are not included", () => {
    runAgent("p1", "claude");
    renderWith({ id: "t1", title: "b", panes: ["p1"] });
    expect(screen.queryByText(/not included/)).toBeNull();
    act(() => useStore.setState({ diffDrafts: { [draftKey("/wt1", "a.ts", 9)]: "x", [draftKey("/wt2", "a.ts", 9)]: "y" } }));
    expect(screen.getByText("1 draft not included")).toBeInTheDocument();
    // In the header it would push the buttons to a second line.
    expect(screen.getByText("1 draft not included").closest("header")).toBeNull();
    act(() => useStore.getState().setDiffDraft(draftKey("/wt1", "a.ts", 1, "c1"), "an unfinished edit"));
    expect(screen.getByText("2 drafts not included")).toBeInTheDocument();
  });
});

describe("viewed files", () => {
  const file = (path: string): DiffFile => ({ path, status: "modified", added: 1, removed: 0, binary: false, uncommitted: true });
  const FILE_LIST = ["a.ts", "b.ts", "c.ts"].map(file);
  let patches: Record<string, string>;
  let refresh = () => {};
  /** Patches asked for so far, in order. */
  const asked = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === "worktree_file_patch").map(([, args]) => (args as { file: string }).file);
  const box = (path: string) => screen.getByRole("checkbox", { name: `Viewed ${path}` });
  const patch = (line: string) => `@@ -1,1 +1,1 @@\n-old\n+${line}\n`;
  const refreshAndSettle = async () => { act(() => refresh()); await act(() => vi.advanceTimersByTimeAsync(300)); };
  const renderPanel = async () => {
    render(<DiffPanel />);
    await screen.findByText("a.ts");
  };
  let user: ReturnType<typeof userEvent.setup>;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    patches = { "a.ts": patch("a"), "b.ts": patch("b"), "c.ts": patch("c") };
    vi.mocked(listen).mockImplementation(async (_, handler) => {
      refresh = () => handler({} as never);
      return () => {};
    });
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "worktree_file_patch") return patches[(args as { file: string }).file] as never;
      if (cmd === "worktree_diff") return [...FILE_LIST] as never;
      return { label: "main", commits: 1 } as never;
    });
    activateWorktree();
    useStore.setState({ viewedFiles: {}, diffDrafts: {}, toasts: [] });
  });
  afterEach(() => { vi.useRealTimers(); useStore.setState({ viewedFiles: {} }); });

  it("counts the files you mark, and reads the patches of no others", async () => {
    await renderPanel();
    expect(screen.getByText("0 of 3 viewed")).toBeInTheDocument();
    expect(asked()).toEqual([]);
    await user.click(box("a.ts"));
    await user.click(box("b.ts"));
    expect(screen.getByText("2 of 3 viewed")).toBeInTheDocument();
    await user.click(box("b.ts"));
    expect(screen.getByText("1 of 3 viewed")).toBeInTheDocument();
    expect(box("a.ts")).toBeChecked();
    expect(box("b.ts")).not.toBeChecked();
    expect(Object.keys(useStore.getState().viewedFiles["/wt1"])).toEqual(["a.ts"]);
    vi.mocked(invoke).mockClear();
    await refreshAndSettle();
    expect(asked()).toEqual(["a.ts"]);
  });

  it("takes no built-in name for a viewed file", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) =>
      (cmd === "worktree_diff" ? [file("a.ts"), file("constructor")] : patch("x")) as never);
    useStore.setState({ viewedFiles: { "/wt1": {} } });
    await renderPanel();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(asked()).toEqual([]);
    expect(screen.queryByText("Changed")).toBeNull();
    await user.click(box("constructor"));
    expect(screen.getByText("1 of 2 viewed")).toBeInTheDocument();
  });

  it("colours the whole row of the open file, with its checkbox", async () => {
    await renderPanel();
    await user.click(screen.getByText("a.ts"));
    expect(box("a.ts").closest(".selected")).toContainElement(screen.getByText("a.ts"));
    expect(box("b.ts").closest(".selected")).toBeNull();
  });

  it("does not mark a file because it was opened", async () => {
    await renderPanel();
    await user.click(screen.getByText("a.ts"));
    await screen.findByTestId("diff-line-1");
    expect(box("a.ts")).not.toBeChecked();
  });

  it("says when a viewed file has changed, until it is marked again", async () => {
    await renderPanel();
    await user.click(box("a.ts"));
    await user.click(box("b.ts"));
    patches["a.ts"] = patch("a2");
    await refreshAndSettle();
    expect(screen.getByText("1 of 3 viewed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /a\.ts.*Changed/ })).toBeInTheDocument();
    expect(screen.getAllByText("Changed")).toHaveLength(1);
    expect(box("a.ts")).not.toBeChecked();
    await user.click(box("a.ts"));
    expect(screen.queryByText("Changed")).toBeNull();
    expect(screen.getByText("2 of 3 viewed")).toBeInTheDocument();
  });

  it("knows what was viewed after a restart", async () => {
    await renderPanel();
    await user.click(box("a.ts"));
    await user.click(box("b.ts"));
    cleanup();
    patches["b.ts"] = patch("b2");
    await renderPanel();
    await waitFor(() => expect(box("a.ts")).toBeChecked());
    expect(await screen.findByText("Changed")).toBeInTheDocument();
    expect(box("b.ts")).not.toBeChecked();
  });

  it("marks the diff on screen, not a newer one that you haven't seen", async () => {
    await renderPanel();
    await user.click(screen.getByText("a.ts"));
    await screen.findByTestId("diff-line-1");
    patches["a.ts"] = patch("written just now");
    await user.click(box("a.ts"));
    expect(await screen.findByText("Changed")).toBeInTheDocument();
    expect(box("a.ts")).not.toBeChecked();
  });

  it("says so when a file can't be marked", async () => {
    await renderPanel();
    vi.mocked(invoke).mockRejectedValue("too large");
    await user.click(box("a.ts"));
    expect(useStore.getState().toasts.at(-1)?.message).toBe("Couldn't mark a.ts as viewed: too large");
    expect(box("a.ts")).not.toBeChecked();
  });

  describe("with slow answers", () => {
    let pending: { file: string; answer: (patch: string) => void }[];
    beforeEach(async () => {
      await renderPanel();
      for (const { path } of FILE_LIST) await user.click(box(path));
      await waitFor(() => expect(screen.getByText("3 of 3 viewed")).toBeInTheDocument());
      await act(() => vi.advanceTimersByTimeAsync(0));
      pending = [];
      const real = vi.mocked(invoke).getMockImplementation()!;
      vi.mocked(invoke).mockImplementation((cmd, args) => (cmd !== "worktree_file_patch" ? real(cmd, args)
        : new Promise((answer) => { pending.push({ file: (args as { file: string }).file, answer }); })) as never);
    });
    const answer = (index: number, text: string) => act(async () => pending[index].answer(patch(text)));

    it("reads one patch at a time, and checks every file though refreshes keep coming", async () => {
      await refreshAndSettle();
      await refreshAndSettle();
      await refreshAndSettle();
      expect(pending.map((p) => p.file)).toEqual(["a.ts"]);
      await answer(0, "a"); await answer(1, "b"); await answer(2, "changed");
      expect(box("c.ts")).not.toBeChecked();
      // Only a.ts was asked for before the last refresh.
      await answer(3, "a");
      expect(pending.map((p) => p.file)).toEqual(["a.ts", "b.ts", "c.ts", "a.ts"]);
      expect(screen.getByText("2 of 3 viewed")).toBeInTheDocument();
    });

    it("checks only the file that you tick, and forgets no other that waits", async () => {
      await user.click(box("b.ts"));
      await user.click(screen.getByText("b.ts"));
      await answer(0, "b"); // for the diff on screen
      await user.click(box("b.ts"));
      expect(pending.map((p) => p.file)).toEqual(["b.ts", "b.ts"]);
      await answer(1, "b");
      expect(pending).toHaveLength(2);
      expect(screen.getByText("3 of 3 viewed")).toBeInTheDocument();

      await refreshAndSettle(); // asks for the open diff and for a.ts
      await user.click(box("b.ts"));
      await user.click(box("b.ts"));
      for (let i = 2; i < pending.length; i++) await answer(i, pending[i].file[0]);
      expect(pending.slice(2).map((p) => p.file).sort()).toEqual(["a.ts", "b.ts", "b.ts", "c.ts"]);
      expect(screen.getByText("3 of 3 viewed")).toBeInTheDocument();
    });

    it("ignores an answer that arrives after another worktree was shown", async () => {
      await refreshAndSettle();
      act(() => useStore.setState((s) => ({
        worktrees: { r1: ["/wt1", "/wt2"].map((id) => ({ id, repoId: "r1", path: id, name: "b", branch: "b", isPrimary: false })) },
        terminals: [...s.terminals, { id: "t2", worktreeId: "/wt2", cwd: "/wt2", title: "c", panes: [{ id: "p2" }] }],
        viewedFiles: { ...s.viewedFiles, "/wt2": { "a.ts": "something else" } },
        activeTabId: "t2",
      })));
      await waitFor(() => expect(pending).toHaveLength(2));
      await answer(0, "a");
      expect(screen.getByText("0 of 3 viewed")).toBeInTheDocument();
      expect(screen.queryByText("Changed")).toBeNull();
      expect(pending).toHaveLength(2); // the old check has stopped
      await answer(1, "a");
      expect(screen.getByText("Changed")).toBeInTheDocument();
    });
  });
});

describe("sent and resolved comments", () => {
  const comment = (id: string, over = {}) => ({ id, file: "gone.ts", line: 1, code: "a", body: `body ${id}`, ...over });
  const real = useStore.getState().sendReviewToAgent;
  const sendReviewToAgent = vi.fn();
  const comments = () => useStore.getState().diffComments["/wt1"];
  const renderPanel = async (...list: ReturnType<typeof comment>[]) => {
    vi.mocked(invoke).mockResolvedValue([]);
    activateWorktree();
    useStore.setState({ diffComments: { "/wt1": list }, diffDrafts: {}, toasts: [], sendReviewToAgent });
    render(<DiffPanel />);
    await screen.findByText("body c1");
  };
  const button = (name: string) => screen.getByRole("button", { name });
  beforeEach(() => sendReviewToAgent.mockReset());
  afterEach(() => {
    for (const id of ["p1", "p2"]) forgetPane(id);
    useStore.setState({ sendReviewToAgent: real });
  });

  it("offers to send only what is neither sent nor resolved", async () => {
    noteProgramReport("p1", { state: "idle", app: "claude" });
    await renderPanel(comment("c1", { sentAt: 1 }), comment("c2"), comment("c3", { sentAt: 1, resolved: true }));
    expect(button("Send 1 to claude")).toBeEnabled();
    expect(screen.getAllByText("Sent")).toHaveLength(1);
    act(() => useStore.getState().removeDiffComment("/wt1", "c2"));
    expect(button("Send to claude")).toBeDisabled();
    expect(button("Clear")).toBeEnabled();
  });

  it("folds a resolved comment away, and brings it back", async () => {
    await renderPanel(comment("c1", { sentAt: 1 }));
    await userEvent.click(button("Resolve"));
    expect(comments()[0].resolved).toBe(true);
    expect(screen.getByText("body c1")).not.toBeVisible();
    await userEvent.click(screen.getByText("Resolved comment"));
    expect(screen.getByText("body c1")).toBeVisible();
    await userEvent.click(button("Reopen"));
    expect(comments()[0].resolved).toBe(false);
    expect(screen.getByText("Sent")).toBeInTheDocument();
  });

  it("has nothing to resolve or send again before it was sent", async () => {
    await renderPanel(comment("c1"));
    expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
  });

  it("sends one comment again to the only agent, once on a double-click", async () => {
    noteProgramReport("p1", { state: "idle", app: "claude" });
    await renderPanel(comment("c1", { sentAt: 1 }));
    await userEvent.dblClick(button("Send again"));
    expect(sendReviewToAgent).toHaveBeenCalledExactlyOnceWith("/wt1", "p1", "c1");
  });

  it("lets you choose between several agents", async () => {
    for (const id of ["p1", "p2"]) noteProgramReport(id, { state: "idle", app: "claude" });
    await renderPanel(comment("c1", { sentAt: 1 }));
    act(() => useStore.setState((s) => ({ terminals: [{ ...s.terminals[0], panes: [{ id: "p1" }, { id: "p2" }] }] })));
    await userEvent.click(button("Send again"));
    await userEvent.keyboard("{Escape}");
    expect(button("Send again")).toHaveFocus();
    await userEvent.click(button("Send again"));
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(sendReviewToAgent).toHaveBeenCalledExactlyOnceWith("/wt1", "p2", "c1");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("says so when no agent runs", async () => {
    await renderPanel(comment("c1", { sentAt: 1 }));
    await userEvent.click(button("Send again"));
    expect(sendReviewToAgent).not.toHaveBeenCalled();
    expect(useStore.getState().toasts.at(-1)?.message).toBe("No agent is running in this worktree. Start one, then send the comment again.");
  });
});
