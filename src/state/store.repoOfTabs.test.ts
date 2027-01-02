// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "./store";
import { draftKey } from "../lib/diffDrafts";
import { repoRemovalCounts } from "../lib/repoRemoval";
import type { Repository, Worktree } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const repo = (id: string): Repository => ({ id, path: `/${id}`, name: id, isGit: true, defaultBranch: null });
const wt = (repoId: string, name: string): Worktree =>
  ({ id: `${repoId}/${name}`, repoId, path: `/${repoId}/${name}`, name, branch: name, isPrimary: name === "main" });
const s = () => useStore.getState();
let listed: Record<string, Worktree[]>;

beforeEach(() => {
  listed = { a: [wt("a", "main"), wt("a", "side")], b: [wt("b", "main")] };
  vi.mocked(invoke).mockReset().mockImplementation((async (cmd: string, args: { repoId: string }) =>
    (cmd === "list_repositories" ? [repo("a"), repo("b")] : cmd === "list_worktrees" ? listed[args.repoId] : undefined)) as typeof invoke);
  useStore.setState({ repositories: [repo("a"), repo("b")], worktrees: listed, terminals: [], activeTabId: null, closedTabs: [],
    paneSessions: {}, notes: {}, diffComments: {}, diffDrafts: {}, repositoryErrors: {}, refreshing: false });
});

/** As after the worktree was removed outside AgentPanel. */
async function dropSide() {
  listed.a = [wt("a", "main")];
  await s().refreshRepositories();
  expect(s().worktrees.a).toHaveLength(1);
}

it("closes and counts the terminals, notes and comments of a worktree that a refresh dropped", async () => {
  s().openWorktreeTerminal(wt("b", "main"));
  s().openWorktreeTerminal(wt("a", "side"));
  s().duplicateActiveTerminal();
  s().runAgentInActive("claude");
  s().closeTab(s().activeTabId!);
  s().reopenLastTab();
  const comment = { id: "c", file: "x", line: 1, code: "", body: "fix" };
  useStore.setState({ notes: { "a/side": "todo", "b/main": "keep" }, diffComments: { "a/side": [comment], "b/main": [comment] },
    diffDrafts: { [draftKey("a/side", "x", 2)]: "draft", [draftKey("b/main", "x", 2)]: "keep" } });
  await dropSide();
  expect(repoRemovalCounts(s(), "a")).toMatchObject({ localTerminals: 3, notes: 1, comments: 2 });

  await s().removeRepository("a");
  expect(s().terminals.map((t) => t.worktreeId)).toEqual(["b/main"]);
  expect(s().notes).toEqual({ "b/main": "keep" });
  expect(Object.keys(s().diffComments)).toEqual(["b/main"]);
  expect(Object.keys(s().diffDrafts)).toEqual([draftKey("b/main", "x", 2)]);
});

it("restores tabs saved without their repository, and learns it from the list", async () => {
  localStorage.setItem("agentpanel.session", JSON.stringify({
    tabs: [{ worktreeId: "a/side", cwd: "/a/side", title: "side", paneIds: ["p1"] }], activeIndex: 0,
  }));
  s().restoreSession();
  localStorage.clear();
  expect(s().terminals).toMatchObject([{ title: "side", repoId: "a" }]);
  await dropSide();
  expect(repoRemovalCounts(s(), "a").localTerminals).toBe(1);
});
