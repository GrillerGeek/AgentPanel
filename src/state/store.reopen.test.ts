// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStore } from "./store";
import type { HerdrRuntime, RemoteTarget, TerminalTab, Worktree } from "../types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) =>
    ({ delete_worktree: [], check_worktree_removal: { blockers: [], files: [], noCommit: null, branch: "b", refused: null } })[cmd]),
}));

const herdr: HerdrRuntime = { kind: "herdr", executable: "herdr-core", session: "agentpanel", key: "k" };
const remote: RemoteTarget = {
  endpoint: { executable: "herdr-core", session: "agentpanel" },
  coreId: "c", machine: "devbox", machineId: "m", session: null,
};
const wt: Worktree = { id: "/wt1", repoId: "r", path: "/wt1", name: "feature", branch: "feature", isPrimary: false };
const t1: TerminalTab = { id: "t1", worktreeId: "/wt1", cwd: "/wt1", title: "feature", panes: [{ id: "p1" }] };
const s = () => useStore.getState();

beforeEach(() => {
  if (s().confirmState) s().resolveConfirm(false);
  useStore.setState({
    repositories: [{ id: "r", name: "repo", path: "/repo", isGit: true, defaultBranch: null }],
    worktrees: { r: [wt] },
    terminals: [t1],
    closedTabs: [],
    activeTabId: "t1",
    paneSessions: {},
    agentStatus: {},
    toasts: [],
  });
});

describe("reopenLastTab", () => {
  it("reopens the last closed tab with its name and colour", () => {
    s().renameTab("t1", "API work");
    s().setTabColor("t1", "#7aa2f7");
    s().closeTab("t1");
    s().reopenLastTab();
    expect(s().terminals[0]).toMatchObject({
      title: "API work", titlePinned: true, color: "#7aa2f7", worktreeId: "/wt1", cwd: "/wt1",
    });
    expect(s().activeTabId).toBe(s().terminals[0].id);
    expect(s().closedTabs).toHaveLength(0);
  });

  it("does not keep an agent's name on the plain shell that replaces it", () => {
    useStore.setState({ terminals: [{ ...t1, title: "Fixing the login bug", agent: true, color: "#7aa2f7" }] });
    s().closeTab("t1");
    s().reopenLastTab();
    expect(s().terminals[0]).toMatchObject({ title: "feature", color: "#7aa2f7" });
    expect(s().terminals[0].agent).toBeFalsy();
  });

  it("keeps a name the person gave an agent tab", () => {
    useStore.setState({ terminals: [{ ...t1, title: "feature · claude", agent: true }] });
    s().renameTab("t1", "Login work");
    s().closeTab("t1");
    s().reopenLastTab();
    expect(s().terminals[0]).toMatchObject({ title: "Login work", titlePinned: true });
  });

  it("keeps the name of a tab that was not an agent's", () => {
    useStore.setState({ terminals: [{ ...t1, title: "build" }] });
    s().closeTab("t1");
    s().reopenLastTab();
    expect(s().terminals[0].title).toBe("build");
  });

  it("gives the reopened terminal new tab and pane ids", () => {
    s().closeTab("t1");
    s().reopenLastTab();
    const first = s().terminals[0];
    s().closeTab(first.id);
    s().reopenLastTab();
    expect(s().terminals[0].id).not.toBe(first.id);
    expect(s().terminals[0].panes[0].id).not.toBe(first.panes[0].id);
  });

  it("explains when the worktree is gone", () => {
    s().closeTab("t1");
    useStore.setState({ worktrees: {} });
    s().reopenLastTab();
    expect(s().terminals).toHaveLength(0);
    expect(s().toasts.at(-1)?.message).toBe("That worktree no longer exists.");
  });

  it("drops a gone entry so the next try reaches the one before it", () => {
    useStore.setState({ terminals: [t1, { ...t1, id: "t2", worktreeId: "/gone", title: "gone" }] });
    s().closeTab("t1");
    s().closeTab("t2");
    s().reopenLastTab();
    expect(s().terminals).toHaveLength(0);
    s().reopenLastTab();
    expect(s().terminals.map((t) => t.title)).toEqual(["feature"]);
  });

  it("says so when there is nothing to reopen", () => {
    s().reopenLastTab();
    expect(s().terminals).toEqual([t1]);
    expect(s().toasts).toMatchObject([{ message: "Nothing to reopen.", kind: "info" }]);
  });

  it("keeps only the latest 10, most recent first", () => {
    const tabs = Array.from({ length: 11 }, (_, i) => ({ ...t1, id: `x${i}`, title: `tab ${i}`, panes: [{ id: `q${i}` }] }));
    useStore.setState({ terminals: tabs });
    for (const t of tabs) s().closeTab(t.id);
    expect(s().closedTabs.map((c) => c.title)).toEqual(tabs.slice(1).map((t) => t.title));
    s().reopenLastTab();
    expect(s().terminals.map((t) => t.title)).toEqual(["tab 10"]);
  });
});

describe("what gets recorded", () => {
  it("records a split tab once, when its last pane closes, and brings back one terminal", () => {
    useStore.setState({ terminals: [{ ...t1, panes: [{ id: "p1" }, { id: "p2" }] }] });
    s().closePane("t1", "p1");
    expect(s().closedTabs).toHaveLength(0);
    s().closePane("t1", "p2");
    expect(s().closedTabs).toHaveLength(1);
    s().reopenLastTab();
    expect(s().terminals[0].panes).toHaveLength(1);
  });

  it("does not record Herdr, attached or remote tabs", () => {
    const skipped: Partial<TerminalTab>[] = [
      { panes: [{ id: "p1" }, { id: "p2", runtime: { ...herdr, attachOnly: true } }] },
      { attachment: { machine: "devbox", session: "default" } },
      { remote },
    ];
    for (const extra of skipped) {
      useStore.setState({ terminals: [{ ...t1, ...extra }] });
      s().closeTab("t1");
      expect(s().terminals).toHaveLength(0);
      expect(s().closedTabs).toHaveLength(0);
    }
  });

  it("records every tab of a closed session once", async () => {
    useStore.setState({ terminals: [t1, { ...t1, id: "t2", title: "second", panes: [{ id: "p2" }] }] });
    await s().closeWorktreeTerminals("/wt1");
    expect(s().closedTabs.map((c) => c.title)).toEqual(["feature", "second"]);
  });

  it("records a tab once when it is closed while its session is closing", async () => {
    useStore.setState({ paneSessions: { p1: 7 } });
    const session = s().closeWorktreeTerminals("/wt1");
    s().closeTab("t1");
    await session;
    expect(s().closedTabs).toHaveLength(1);
  });

  it("does not record tabs closed to delete their worktree", async () => {
    const done = s().deleteWorktree("r", "/wt1");
    await vi.waitFor(() => expect(s().confirmState).not.toBeNull());
    s().resolveConfirm(true);
    await done;
    expect(s().terminals).toHaveLength(0);
    expect(s().closedTabs).toHaveLength(0);
  });
});
