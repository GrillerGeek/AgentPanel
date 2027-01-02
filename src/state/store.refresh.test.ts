// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "./store";
import type { Repository, Worktree } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const repo = (id: string, remote = false): Repository => ({
  id, path: `/${id}`, name: id, isGit: true, defaultBranch: null,
  ...(remote ? { remote: { endpoint: { executable: "hc", session: "work" }, coreId: "c", machine: "devbox", machineId: "m", session: null } } : {}),
});
const wt = (repoId: string, name: string): Worktree =>
  ({ id: `${repoId}/${name}`, repoId, path: `/${repoId}/${name}`, name, branch: name, isPrimary: name === "main" });
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

type Reply = (args: { repoId: string; path: string; worktreePath: string }) => unknown;
/** Answers each backend command from `replies`; anything else resolves to nothing. */
const backend = (replies: Record<string, Reply>) =>
  vi.mocked(invoke).mockImplementation((async (cmd: string, args: never) => replies[cmd]?.(args) ?? null) as typeof invoke);
const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter(([c]) => c === cmd);
const names = (repoId: string) => useStore.getState().worktrees[repoId]?.map((w) => w.name);
const refresh = () => useStore.getState().refreshRepositories();

beforeEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(null);
  vi.spyOn(console, "error").mockImplementation(() => {});
  useStore.setState({
    repositories: [repo("a"), repo("b")],
    worktrees: { a: [wt("a", "main"), wt("a", "gone")], b: [wt("b", "main")] },
    expanded: { a: true }, repositoryErrors: {}, worktreeErrors: {}, statuses: {}, prs: {},
    notes: { "a/gone": "keep" }, diffComments: { "a/gone": [] }, diffDrafts: {}, toasts: [], confirmState: null, removal: null, checkingRemoval: null,
    terminals: [{ id: "t1", worktreeId: "a/gone", repoId: "a", cwd: "/a/gone", title: "agent", panes: [{ id: "p1" }] }],
    activeTabId: "t1", paneSessions: {}, refreshing: false,
  });
});

describe("refreshing the repository list", () => {
  it("reloads every repository, then statuses and pull requests, and leaves the rest alone", async () => {
    backend({ list_worktrees: ({ repoId }) => [wt(repoId, "main")] });
    const before = useStore.getState();
    await refresh();
    expect(names("a")).toEqual(["main"]);
    expect(calls("list_worktrees").map(([, a]) => a)).toEqual([{ repoId: "a" }, { repoId: "b" }]);
    expect(calls("worktree_status")).toHaveLength(2);
    expect(calls("worktree_pr")).toHaveLength(2);
    const after = useStore.getState();
    expect(after.expanded).toBe(before.expanded);
    expect(after.repositories).toBe(before.repositories);
    expect(after.terminals).toBe(before.terminals);
    expect(after.notes).toBe(before.notes);
    expect(after.diffComments).toBe(before.diffComments);
  });

  it("keeps the listed worktrees of a repository that fails, and reloads the others", async () => {
    backend({ list_worktrees: ({ repoId }) => {
      if (repoId === "a") throw "git failed";
      return [wt("b", "main"), wt("b", "new")];
    } });
    await refresh();
    expect(names("a")).toEqual(["main", "gone"]);
    expect(names("b")).toEqual(["main", "new"]);
    expect(useStore.getState().repositoryErrors).toEqual({ a: "git failed" });
    expect(useStore.getState().refreshing).toBe(false);
  });

  it("still empties a local repository whose first load fails", async () => {
    useStore.setState({ worktrees: {} });
    backend({ list_worktrees: () => { throw "git failed"; } });
    await refresh();
    expect(names("a")).toEqual([]);
  });

  it("does nothing while a refresh runs", async () => {
    const list = deferred<Worktree[]>();
    backend({ list_worktrees: () => list.promise });
    const first = refresh();
    expect(useStore.getState().refreshing).toBe(true);
    await refresh();
    expect(calls("list_worktrees")).toHaveLength(2);
    list.resolve([]);
    await first;
    expect(useStore.getState().refreshing).toBe(false);
  });

  it("shows local rows and pull requests before a slow remote repository answers", async () => {
    useStore.setState({ repositories: [repo("remote", true), repo("a")] });
    const slow = deferred<Worktree[]>();
    backend({ list_worktrees: ({ repoId }) => (repoId === "remote" ? slow.promise : [wt("a", "new")]) });
    const running = refresh();
    await vi.waitFor(() => expect(calls("worktree_pr")).toHaveLength(1));
    expect(names("a")).toEqual(["new"]);
    expect(useStore.getState().refreshing).toBe(true);
    slow.resolve([]);
    await running;
  });

  it.each(["resolves", "fails"])("brings nothing back for a repository removed meanwhile (the load %s)", async (outcome) => {
    const list = deferred<Worktree[]>();
    backend({ list_worktrees: ({ repoId }) => (repoId === "a" ? list.promise : [wt("b", "main")]) });
    const running = refresh();
    await useStore.getState().removeRepository("a");
    if (outcome === "resolves") list.resolve([wt("a", "main")]);
    else list.reject("repository not found");
    await running;
    expect(useStore.getState().worktrees).not.toHaveProperty("a");
    expect(useStore.getState().repositoryErrors).toEqual({});
  });

  it("doesn't drop a worktree created meanwhile", async () => {
    const list = deferred<Worktree[]>();
    backend({
      list_worktrees: ({ repoId }) => (repoId === "a" ? list.promise : [wt("b", "main")]),
      create_worktree: () => [wt("a", "main"), wt("a", "new")],
    });
    const running = refresh();
    await useStore.getState().createWorktree("a", "new");
    list.resolve([wt("a", "main")]);
    await running;
    expect(names("a")).toEqual(["main", "new"]);
  });

  it("doesn't bring back a worktree removed meanwhile", async () => {
    const list = deferred<Worktree[]>();
    backend({
      list_worktrees: ({ repoId }) => (repoId === "a" ? list.promise : [wt("b", "main")]),
      delete_worktree: () => [wt("a", "main")],
    });
    const running = refresh();
    const removing = useStore.getState().deleteWorktree("a", "/a/gone");
    await vi.waitFor(() => expect(useStore.getState().confirmState).not.toBeNull());
    useStore.getState().resolveConfirm(true);
    await removing;
    list.resolve([wt("a", "main"), wt("a", "gone")]);
    await running;
    expect(names("a")).toEqual(["main"]);
  });

  const status = (dirty: number) => ({ branch: "x", dirty, ahead: 0, behind: 0, lastCommit: null });
  const statusPaths = () => calls("worktree_status").map(([, a]) => (a as { path: string }).path);

  it("waits for a running status pass and then reads the statuses once more", async () => {
    const stuck = deferred<unknown>();
    let passes = 0;
    backend({
      list_worktrees: ({ repoId }) => (repoId === "a" ? [wt("a", "main"), wt("a", "new")] : [wt("b", "main")]),
      worktree_status: () => (++passes <= 3 ? stuck.promise : status(1)),
    });
    const poll = useStore.getState().refreshStatuses();
    const running = refresh();
    await vi.waitFor(() => expect(calls("worktree_pr")).toHaveLength(3));
    expect(useStore.getState().refreshing).toBe(true);
    expect(statusPaths()).not.toContain("/a/new");
    stuck.resolve(status(0));
    await Promise.all([poll, running]);
    expect(useStore.getState().statuses["a/new"]).toEqual(status(1));
    expect(calls("worktree_status")).toHaveLength(6);
  });

  it("still doesn't let ordinary polling pile up", async () => {
    const stuck = deferred<unknown>();
    backend({ worktree_status: () => stuck.promise });
    const first = useStore.getState().refreshStatuses();
    await useStore.getState().refreshStatuses();
    expect(calls("worktree_status")).toHaveLength(3);
    stuck.resolve(status(0));
    await first;
  });

  it.each([false, true])("reads local statuses before a slow remote list answers (a pass already running: %s)", async (polling) => {
    useStore.setState({
      repositories: [repo("remote", true), repo("a")],
      worktrees: { remote: [{ ...wt("remote", "main"), remote: repo("remote", true).remote }], a: [wt("a", "main")] },
    });
    const slowList = deferred<Worktree[]>();
    const slowStatus = deferred<unknown>();
    backend({
      list_worktrees: ({ repoId }) => (repoId === "remote" ? slowList.promise : [wt("a", "new")]),
      worktree_status: () => status(2),
      remote_worktree_status: () => slowStatus.promise,
    });
    const poll = polling ? useStore.getState().refreshStatuses() : undefined;
    const running = refresh();
    await vi.waitFor(() => expect(useStore.getState().statuses["a/new"]).toEqual(status(2)));
    expect(useStore.getState().refreshing).toBe(true);
    slowList.resolve([]);
    slowStatus.resolve(status(0));
    await Promise.all([poll, running]);
  });

  const remoteRow = (name: string): Worktree => ({ ...wt("remote", name), remote: repo("remote", true).remote });
  const confirmRemoval = async (repoId: string, path: string) => {
    const removing = useStore.getState().deleteWorktree(repoId, path);
    await vi.waitFor(() => expect(useStore.getState().confirmState).not.toBeNull());
    useStore.getState().resolveConfirm(true);
    return { removing };
  };

  it("keeps a removed remote worktree gone while its terminals detach, and accepts newer lists then", async () => {
    useStore.setState({
      repositories: [repo("remote", true)],
      worktrees: { remote: [remoteRow("main"), remoteRow("gone")] },
      notes: { "remote/gone": "n" },
      terminals: [{ id: "t1", worktreeId: "remote/gone", cwd: "/remote/gone", title: "agent", panes: [{ id: "p1" }] }],
      paneSessions: { p1: 42 },
    });
    const older = deferred<Worktree[]>();
    const detach = deferred<void>();
    let loads = 0;
    backend({
      list_worktrees: () => (++loads === 1 ? older.promise : [remoteRow("main"), remoteRow("later")]),
      remote_delete_worktree: () => [remoteRow("main")],
      pty_close: () => detach.promise,
    });
    const first = useStore.getState().loadWorktrees("remote");
    const { removing } = await confirmRemoval("remote", "/remote/gone");
    await vi.waitFor(() => expect(calls("pty_close")).toHaveLength(1));
    older.resolve([remoteRow("main"), remoteRow("gone")]);
    await first;
    expect(names("remote")).toEqual(["main"]);
    await useStore.getState().loadWorktrees("remote");
    expect(names("remote")).toEqual(["main", "later"]);
    detach.resolve();
    await removing;
    expect(names("remote")).toEqual(["main", "later"]);
    expect(useStore.getState().notes).not.toHaveProperty("remote/gone");
  });

  it.each(["creating", "removing"])("clears a repository's error when %s a worktree gives a fresh list", async (action) => {
    useStore.setState({ repositoryErrors: { a: "git failed", b: "still broken" } });
    backend({ create_worktree: () => [wt("a", "main"), wt("a", "new")], delete_worktree: () => [wt("a", "main")] });
    if (action === "creating") await useStore.getState().createWorktree("a", "new");
    else await (await confirmRemoval("a", "/a/gone")).removing;
    expect(useStore.getState().repositoryErrors).toEqual({ b: "still broken" });
  });

  it("doesn't let an older status pass overwrite newer statuses", async () => {
    useStore.setState({
      repositories: [repo("remote", true), repo("a")],
      worktrees: { remote: [remoteRow("main")], a: [wt("a", "main")] },
    });
    const slowList = deferred<Worktree[]>();
    const older = deferred<unknown>();
    let passes = 0;
    backend({
      list_worktrees: ({ repoId }) => (repoId === "remote" ? slowList.promise : [wt("a", "main")]),
      worktree_status: () => (++passes === 1 ? older.promise : status(2)),
      remote_worktree_status: () => status(1),
    });
    const poll = useStore.getState().refreshStatuses();
    const running = refresh();
    await vi.waitFor(() => expect(useStore.getState().statuses["a/main"]).toEqual(status(2)));
    older.resolve(status(0));
    await poll;
    expect(useStore.getState().statuses["a/main"]).toEqual(status(2));
    // Rows only the older pass read still get its answer.
    expect(useStore.getState().statuses["remote/main"]).toEqual(status(1));
    slowList.resolve([remoteRow("main")]);
    await running;
  });

  it("doesn't let an older success undo a newer failure", async () => {
    const older = deferred<Worktree[]>();
    let loads = 0;
    backend({ list_worktrees: () => { if (++loads === 1) return older.promise; throw "git failed"; } });
    const first = useStore.getState().loadWorktrees("a");
    await useStore.getState().loadWorktrees("a");
    older.resolve([wt("a", "main")]);
    await first;
    expect(names("a")).toEqual(["main", "gone"]);
    expect(useStore.getState().repositoryErrors).toEqual({ a: "git failed" });
  });

  it("applies the first load, and restores the saved tabs, though a refresh failed while it ran", async () => {
    useStore.setState({ repositories: [], worktrees: {}, terminals: [], activeTabId: null });
    localStorage.setItem("agentpanel.session", JSON.stringify({
      tabs: [{ worktreeId: "a/main", repoId: "a", cwd: "/a/main", title: "saved", paneIds: ["p7"] }],
      activeIndex: 0,
    }));
    const startup = deferred<Worktree[]>();
    let loads = 0;
    backend({
      list_repositories: () => [repo("a")],
      list_worktrees: () => { if (++loads === 1) return startup.promise; throw "git failed"; },
    });
    const loading = useStore.getState().loadRepositories();
    await vi.waitFor(() => expect(calls("list_worktrees")).toHaveLength(1));
    await refresh();
    startup.resolve([wt("a", "main")]);
    await loading;
    expect(names("a")).toEqual(["main"]);
    expect(useStore.getState().repositoryErrors).toEqual({});
    expect(useStore.getState().terminals.map((t) => t.title)).toEqual(["saved"]);
    localStorage.clear();
  });

  it("says when it has finished, and whether a repository couldn't be read", async () => {
    let fail = false;
    const list = deferred<Worktree[]>();
    backend({ list_worktrees: ({ repoId }) => {
      if (fail && repoId === "a") throw "git failed";
      return list.promise;
    } });
    const first = refresh();
    expect(useStore.getState().refreshResult).toBe("");
    list.resolve([]);
    await first;
    expect(useStore.getState().refreshResult).toBe("Repositories refreshed");
    fail = true;
    await refresh();
    expect(useStore.getState().refreshResult).toBe("Some repositories couldn't be read");
  });

  it("doesn't let an older load overwrite a newer one", async () => {
    const older = deferred<Worktree[]>();
    let loads = 0;
    backend({ list_worktrees: () => (++loads === 1 ? older.promise : [wt("a", "main")]) });
    const first = useStore.getState().loadWorktrees("a");
    await useStore.getState().loadWorktrees("a");
    older.resolve([wt("a", "main"), wt("a", "gone")]);
    await first;
    expect(names("a")).toEqual(["main"]);
  });

  it("reads a few local repositories at a time, and remote ones beside them", async () => {
    const local = Array.from({ length: 12 }, (_, i) => repo(`l${i}`));
    const remote = Array.from({ length: 6 }, (_, i) => repo(`r${i}`, true));
    useStore.setState({ repositories: [...local, ...remote], worktrees: {} });
    let loading = 0;
    let most = 0;
    const hosts = deferred<Worktree[]>();
    backend({ list_worktrees: async ({ repoId }) => {
      if (repoId.startsWith("r")) return hosts.promise;
      most = Math.max(most, ++loading);
      await new Promise((done) => setTimeout(done));
      loading--;
      return [wt(repoId, "main")];
    } });
    const running = refresh();
    expect(calls("list_worktrees").filter(([, a]) => (a as { repoId: string }).repoId.startsWith("r"))).toHaveLength(6);
    await vi.waitFor(() => expect(names("l11")).toEqual(["main"]));
    expect(most).toBe(4);
    hosts.resolve([]);
    await running;
    expect(calls("list_worktrees")).toHaveLength(18);
  });
});
