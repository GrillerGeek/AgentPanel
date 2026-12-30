// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "./store";
import { draftKey } from "../lib/diffDrafts";
import type { RemoteTarget, RemovalCheck, Worktree } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const wt: Worktree = { id: "/repo-wt", repoId: "/repo", path: "/repo-wt", name: "feature", branch: "feature", isPrimary: false };
const clean: RemovalCheck = { blockers: [], files: [], noCommit: null, branch: "feature", refused: null };
const withIgnored: RemovalCheck = { ...clean, blockers: [{ path: ".env", kind: "ignored" }] };

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  useStore.setState({
    worktrees: { "/repo": [wt] }, notes: { [wt.id]: "keep notes" },
    diffComments: { [wt.id]: [] }, diffDrafts: {}, repositories: [], toasts: [], confirmState: null, removal: null,
    checkingRemoval: null, repositoryErrors: {},
    terminals: [{ id: "t1", worktreeId: wt.id, cwd: wt.path, title: "agent", panes: [{ id: "p1" }] }],
    activeTabId: "t1", paneSessions: { p1: 42 },
  });
});

describe("safe worktree removal", () => {
  it("leaves agents, notes and checkout state intact when preflight rejects", async () => {
    vi.mocked(invoke).mockRejectedValue("fatal: bad index");
    await useStore.getState().deleteWorktree("/repo", wt.path);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("check_worktree_removal", { repoId: "/repo", worktreePath: wt.path });
    expect(useStore.getState().terminals).toHaveLength(1);
    expect(useStore.getState().paneSessions.p1).toBe(42);
    expect(useStore.getState().notes[wt.id]).toBe("keep notes");
    expect(useStore.getState().confirmState).toBeNull();
    expect(useStore.getState().removal).toMatchObject({ worktree: wt, check: null, error: "fatal: bad index" });
    expect(useStore.getState().toasts).toEqual([]);
  });

  it("requires confirmation before stopping terminals and honors cancellation", async () => {
    vi.mocked(invoke).mockResolvedValue(clean);
    const removal = useStore.getState().deleteWorktree("/repo", wt.path);
    await vi.waitFor(() => expect(useStore.getState().confirmState).not.toBeNull());
    expect(useStore.getState().confirmState?.dontAskKey).toBeUndefined();
    expect(invoke).toHaveBeenCalledTimes(1);
    useStore.getState().resolveConfirm(false);
    await removal;
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(useStore.getState().terminals).toHaveLength(1);
  });

  const askToRemove = async () => {
    vi.mocked(invoke).mockResolvedValue(clean);
    const removal = useStore.getState().deleteWorktree("/repo", wt.path);
    await vi.waitFor(() => expect(useStore.getState().confirmState).not.toBeNull());
    const request = useStore.getState().confirmState!;
    useStore.getState().resolveConfirm(false);
    await removal;
    return request;
  };
  const comment = (id: string) => ({ id, file: "a.ts", line: 1, code: "", body: "fix" });

  it.each([false, true])("says which notes, comments and drafts will be deleted (remote: %s)", async (isRemote) => {
    const remote: RemoteTarget = {
      endpoint: { executable: "hc", session: "work" }, coreId: "c", machine: "devbox", machineId: "m", session: null,
    };
    if (isRemote) {
      useStore.setState({
        repositories: [{ id: "/repo", path: "/repo", name: "repo", isGit: true, defaultBranch: null, remote }],
        worktrees: { "/repo": [{ ...wt, remote }] },
      });
    }
    useStore.setState({
      notes: { [wt.id]: "todo", "/other": "keep" },
      diffComments: { [wt.id]: [comment("c1"), comment("c2")], "/other": [comment("c3")] },
      diffDrafts: {
        [draftKey(wt.id, "a.ts", 2)]: "new",
        [draftKey(wt.id, "a.ts", 1, "c1")]: "an edit of a comment already counted",
        [draftKey("/other", "a.ts", 2)]: "elsewhere",
      },
    });
    const { detail, dontAskKey } = await askToRemove();
    expect(detail).toContain(isRemote ? "Deletes the remote directory /repo-wt. " : "deletes its directory. ");
    expect(detail).toContain("Also deletes 1 note and 3 review comments. The branch is kept.");
    expect(dontAskKey).toBeUndefined();
  });

  it("adds nothing when no notes or comments would be lost", async () => {
    useStore.setState({ notes: { [wt.id]: " \n" } });
    expect((await askToRemove()).detail).toBe(
      "Stops all terminals in this worktree and deletes its directory. The branch is kept. If files that are in no commit turn up before that, nothing is deleted and AgentPanel asks again.",
    );
  });

  it("stops terminals only after consent, removes safely, then clears notes", async () => {
    const calls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      calls.push(cmd);
      return (cmd === "delete_worktree" ? [] : clean) as never;
    });
    const removal = useStore.getState().deleteWorktree("/repo", wt.path);
    await vi.waitFor(() => expect(useStore.getState().confirmState).not.toBeNull());
    useStore.getState().resolveConfirm(true);
    await removal;
    expect(calls).toEqual(["check_worktree_removal", "pty_close", "delete_worktree"]);
    expect(useStore.getState().terminals).toHaveLength(0);
    expect(useStore.getState().notes[wt.id]).toBeUndefined();
    expect(useStore.getState().worktrees["/repo"]).toEqual([]);
  });

  it("keeps notes and checkout state if execution recheck or Git fails", async () => {
    const checks = [clean, withIgnored];
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "delete_worktree") throw "changed since preflight";
      return (cmd === "check_worktree_removal" ? checks.shift() : cmd === "list_worktrees" ? [wt] : undefined) as never;
    });
    const removal = useStore.getState().deleteWorktree("/repo", wt.path);
    await vi.waitFor(() => expect(useStore.getState().confirmState).not.toBeNull());
    useStore.getState().resolveConfirm(true);
    await removal;
    expect(useStore.getState().worktrees["/repo"]).toEqual([wt]);
    expect(useStore.getState().notes[wt.id]).toBe("keep notes");
    expect(useStore.getState().removal).toEqual({ worktree: wt, check: withIgnored, error: "changed since preflight" });
  });

  it("refuses primary and unknown paths before any backend or process operation", async () => {
    await useStore.getState().deleteWorktree("/repo", "/unrelated");
    useStore.setState({ worktrees: { "/repo": [{ ...wt, isPrimary: true }] } });
    await useStore.getState().deleteWorktree("/repo", wt.path);
    expect(invoke).not.toHaveBeenCalled();
    expect(useStore.getState().terminals).toHaveLength(1);
  });

  it("aborts deletion and retains terminal records if stopping a PTY fails", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === "pty_close") throw "cannot stop process";
        return (cmd === "list_worktrees" ? [wt] : clean) as never;
      });
      const removal = useStore.getState().deleteWorktree("/repo", wt.path);
      await vi.waitFor(() => expect(useStore.getState().confirmState).not.toBeNull());
      useStore.getState().resolveConfirm(true);
      await removal;
      expect(invoke).not.toHaveBeenCalledWith("delete_worktree", expect.anything());
      expect(useStore.getState().removal?.error).toContain("Could not stop all terminals");
      expect(useStore.getState().terminals).toHaveLength(1);
      expect(useStore.getState().notes[wt.id]).toBe("keep notes");
    } finally {
      errorLog.mockRestore();
    }
  });

  it("asks in its own dialog when files would be lost, and stops nothing", async () => {
    vi.mocked(invoke).mockResolvedValue(withIgnored);
    await useStore.getState().deleteWorktree("/repo", wt.path);
    expect(useStore.getState().removal).toEqual({ worktree: wt, check: withIgnored });
    expect(useStore.getState().confirmState).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(useStore.getState().terminals).toHaveLength(1);
  });

  it("sends exactly the accepted files, after the terminals have stopped", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "delete_worktree" ? [] : undefined) as never);
    await useStore.getState().finishRemoval(wt, [".env"]);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["pty_close", { id: 42 }],
      ["delete_worktree", { repoId: "/repo", worktreePath: wt.path, acceptIgnored: [".env"] }],
    ]);
    expect(useStore.getState().removal).toBeNull();
  });

  it("runs one removal at a time, and can't be closed meanwhile", async () => {
    let finish!: () => void;
    vi.mocked(invoke).mockImplementation((cmd) => (cmd === "delete_worktree"
      ? new Promise((resolve) => { finish = () => resolve([]); }) : Promise.resolve(undefined)) as never);
    const first = useStore.getState().finishRemoval(wt, []);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("delete_worktree", expect.anything()));
    await useStore.getState().finishRemoval(wt, []);
    await useStore.getState().deleteWorktree("/repo", wt.path);
    useStore.getState().closeRemoval();
    expect(useStore.getState().removal?.busy).toBe("remove");
    expect(invoke).toHaveBeenCalledTimes(2);
    finish();
    await first;
    expect(useStore.getState().removal).toBeNull();
  });

  it("says why nothing happened when another worktree is busy after the person agreed", async () => {
    vi.mocked(invoke).mockResolvedValue(clean);
    const removal = useStore.getState().deleteWorktree("/repo", wt.path);
    await vi.waitFor(() => expect(useStore.getState().confirmState).not.toBeNull());
    const other = { worktree: { ...wt, id: "/other", path: "/other", name: "other" }, check: clean, busy: "commit" as const };
    useStore.setState({ removal: other });
    useStore.getState().resolveConfirm(true);
    await removal;
    expect(useStore.getState().removal).toBe(other);
    expect(useStore.getState().toasts[0].message).toBe(
      'Worktree "feature" was not removed, because AgentPanel is still busy with worktree "other". Try again when that is done.',
    );
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  /** Agree to the removal, whose `delete_worktree` fails; git then lists `left`, or fails to. */
  const failToRemove = async (left: Worktree[] | string, check: RemovalCheck | string) => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "delete_worktree") throw "failed to delete '/repo-wt': Directory not empty";
      if (cmd === "check_worktree_removal" && typeof check === "string") throw check;
      if (cmd === "list_worktrees" && typeof left === "string") throw left;
      return (cmd === "list_worktrees" ? left : cmd === "check_worktree_removal" ? check : undefined) as never;
    });
    await useStore.getState().finishRemoval(wt, []);
    errorLog.mockRestore();
    return useStore.getState().removal!;
  };

  it("says what is left when git took the worktree off its list but couldn't delete its folder", async () => {
    const removal = await failToRemove([], "This directory is not a registered worktree of this repository.");
    expect(useStore.getState().worktrees["/repo"]).toEqual([]);
    expect(removal).toMatchObject({ worktree: wt, check: null, gone: true });
    expect(removal.busy).toBeUndefined();
    expect(removal.error).toContain("no longer lists this worktree");
    expect(removal.error).toContain("/repo-wt");
    expect(removal.error).toContain("Directory not empty");
    expect(useStore.getState().notes[wt.id]).toBe("keep notes");
  });

  it("reads the list again after any failure, and asks again if the worktree is still in it", async () => {
    const removal = await failToRemove([{ ...wt, branch: "other" }], withIgnored);
    expect(useStore.getState().worktrees["/repo"]).toEqual([{ ...wt, branch: "other" }]);
    expect(removal).toEqual({ worktree: wt, check: withIgnored, error: "failed to delete '/repo-wt': Directory not empty" });
  });

  it("doesn't claim that git dropped the worktree when its list can't be read", async () => {
    const removal = await failToRemove("git is busy", clean);
    expect(removal.gone).toBeUndefined();
    expect(removal.error).toBe("failed to delete '/repo-wt': Directory not empty");
  });

  it("looks at one worktree at a time, so that a second removal can't take the place of the first one's question", async () => {
    const other = { ...wt, id: "/other", path: "/other", name: "other" };
    useStore.setState({ worktrees: { "/repo": [wt, other] } });
    let answer!: (check: RemovalCheck) => void;
    vi.mocked(invoke).mockImplementation(() => new Promise((resolve) => { answer = resolve as typeof answer; }));
    const first = useStore.getState().deleteWorktree("/repo", wt.path);
    expect(useStore.getState().checkingRemoval).toBe(wt.id);
    await useStore.getState().deleteWorktree("/repo", other.path);
    await useStore.getState().deleteWorktree("/repo", wt.path);
    expect(invoke).toHaveBeenCalledTimes(1);
    answer(clean);
    await vi.waitFor(() => expect(useStore.getState().confirmState?.message).toBe('Remove worktree "feature"?'));
    expect(useStore.getState().checkingRemoval).toBeNull();
    await useStore.getState().deleteWorktree("/repo", other.path); // nor while it is open
    expect(useStore.getState().confirmState?.message).toBe('Remove worktree "feature"?');
    expect(invoke).toHaveBeenCalledTimes(1);
    useStore.getState().resolveConfirm(false);
    await first;
  });

  it("says so and reads the list again when the folder is already gone", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "check_worktree_removal") throw "worktree-gone";
      return [] as never;
    });
    await useStore.getState().deleteWorktree("/repo", wt.path);
    expect(useStore.getState().removal).toMatchObject({ gone: true, check: null });
    expect(useStore.getState().removal?.error).toContain("/repo-wt is already gone");
    expect(useStore.getState().removal?.error).toContain('run "git worktree prune" in its repository, then choose Refresh repositories.');
    await vi.waitFor(() => expect(useStore.getState().worktrees["/repo"]).toEqual([]));
  });
});
