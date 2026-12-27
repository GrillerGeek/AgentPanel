// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor, cleanup, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DiffPanel } from "./DiffPanel";
import { draftKey } from "../lib/diffDrafts";
import { useStore } from "../state/store";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { DiffFile, RemoteTarget } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

afterEach(cleanup);

const FILES: DiffFile[] = [
  { path: "src/a.ts", status: "modified", added: 3, removed: 1, binary: false },
  { path: "src/new.ts", status: "untracked", added: 9, removed: 0, binary: false },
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

  it("shows a calm empty state when nothing changed", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    activateWorktree();
    render(<DiffPanel />);
    expect(await screen.findByText(/no changes/i)).toBeTruthy();
  });

  it("shows a calm empty state when the command fails, and pushes no error toast", async () => {
    vi.mocked(invoke).mockRejectedValue("boom");
    activateWorktree();
    render(<DiffPanel />);
    await waitFor(() => expect(screen.getByText(/no changes/i)).toBeTruthy());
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
    const FAST: DiffFile[] = [{ path: "new.ts", status: "modified", added: 1, removed: 0, binary: false }];

    vi.mocked(invoke)
      .mockReturnValueOnce(slow as never)          // first (older) worktree
      .mockResolvedValueOnce(FAST as never);       // second (newer) worktree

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
    resolveSlow([{ path: "STALE.ts", status: "modified", added: 9, removed: 9, binary: false }]);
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
    vi.mocked(invoke).mockReturnValueOnce(new Promise<DiffFile[]>((r) => { neverResolve = r; }) as never);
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
