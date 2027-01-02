// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { registerPaneFocus } from "../lib/focusRegions";
import { useStore } from "../state/store";
import type { Blocker, RemovalCheck, RemoteTarget, Worktree } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { RemoveWorktreeDialog } from "./RemoveWorktreeDialog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const wt: Worktree = { id: "/wt", repoId: "r", path: "/wt", name: "feature", branch: "feat/search", isPrimary: false };
const blockers = (kind: Blocker["kind"], ...paths: string[]): Blocker[] => paths.map((path) => ({ path, kind }));
const check = (work: string[], ignored: string[] = [], noCommit: string | null = null): RemovalCheck => ({
  blockers: [...blockers("changed", ...work), ...blockers("ignored", ...ignored)],
  files: noCommit ? [] : work.map((path) => ({ path, kept: false, stamp: `stamp of ${path}` })),
  noCommit,
  branch: noCommit ? null : "feat/live",
  refused: null,
});

/** What each command answers, one after the other, the last one again and again; an Error is thrown as its text. */
let answers: Record<string, unknown[]>;
const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter(([name]) => name === cmd).map(([, args]) => args);
/** The commands that look at, change or stop something, in order. */
const order = () => vi.mocked(invoke).mock.calls.map(([cmd]) => cmd).filter((cmd) => /_removal|commit|close|delete/.test(cmd));
const state = () => useStore.getState();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => userEvent.click(button(name));
const files = () => within(screen.getByRole("list")).getAllByRole("listitem").map((li) => li.textContent);
const message = () => screen.getByRole("textbox", { name: "Commit message" });

/** Press the remove button in the sidebar; `checks` is what each look at the files finds. */
async function remove(...checks: unknown[]) {
  answers.check_worktree_removal = checks;
  render(<><RemoveWorktreeDialog /><ConfirmDialog /></>);
  await act(async () => { void state().deleteWorktree("r", "/wt"); });
}

beforeEach(() => {
  answers = { delete_worktree: [[]], commit_all_files: ["abc1234"] };
  vi.mocked(invoke).mockReset().mockImplementation(async (cmd) => {
    const queue = answers[cmd] ?? [undefined];
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    if (answer instanceof Error) throw answer.message;
    return await answer as never;
  });
  useStore.setState({
    repositories: [{ id: "r", path: "/r", name: "repo", isGit: true, defaultBranch: null }],
    worktrees: { r: [wt] }, notes: { "/wt": "todo" }, diffComments: {}, diffDrafts: {}, viewedFiles: {}, publish: {},
    terminals: [{ id: "t1", worktreeId: "/wt", cwd: "/wt", title: "agent", panes: [{ id: "p1" }] }],
    activeTabId: null, paneSessions: { p1: 7 }, toasts: [], confirmState: null, removal: null,
  });
});
afterEach(cleanup);

describe("changed files", () => {
  it("lists them, says what will be lost, and starts on Cancel", async () => {
    await remove(check(["a.ts", "src/b.ts"]));
    expect(screen.getByRole("dialog", { name: 'Remove worktree "feature"?' })).toBeVisible();
    expect(files()).toEqual(["a.ts", "src/b.ts"]);
    expect(screen.getByText(/Also deletes 1 note\. The branch is kept\./)).toBeVisible();
    // The one that is checked out now, not the one in the sidebar's list.
    expect(screen.getByText(/keep them on the branch feat\/live\./)).toBeVisible();
    expect(button("Cancel")).toHaveFocus();
    expect(button("Commit and remove")).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(order()).toEqual(["check_worktree_removal"]);
  });

  it("commits what is listed, looks again, stops the terminals, then removes", async () => {
    await remove(check(["a.ts"]), check([]));
    await userEvent.type(message(), "Save work");
    await click("Commit and remove");
    expect(calls("commit_all_files")).toEqual([
      expect.objectContaining({ path: "/wt", branch: "feat/live", listed: check(["a.ts"]).files, message: "Save work" }),
    ]);
    expect(order()).toEqual(["check_worktree_removal", "commit_all_files", "check_worktree_removal", "pty_close", "delete_worktree"]);
    expect(calls("delete_worktree")).toEqual([{ repoId: "r", worktreePath: "/wt", acceptIgnored: [] }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(state().notes["/wt"]).toBeUndefined();
    expect(state().toasts[0].message).toBe("Committed as abc1234 on feat/live and removed the worktree.");
  });

  it("shows why a commit failed, keeps the message, and removes nothing", async () => {
    answers.commit_all_files = [new Error("lint: a.ts is wrong")];
    await remove(check(["a.ts"]), check(["a.ts", "formatted.ts"]));
    await userEvent.type(message(), "Save work");
    await click("Commit and remove");
    expect(screen.getByRole("alert")).toHaveTextContent("lint: a.ts is wrong");
    expect(message()).toHaveValue("Save work");
    expect(files()).toEqual(["a.ts", "formatted.ts"]);
    expect(button("Cancel")).toHaveFocus();
    expect(calls("delete_worktree")).toEqual([]);
    expect(calls("pty_close")).toEqual([]);
  });

  it("asks separately about ignored files that are left after the commit", async () => {
    await remove(check(["a.ts"], [".env"]), check([], [".env"]));
    expect(files()).toEqual(["a.ts"]);
    expect(screen.getByText(/1 more that git ignores/)).toBeVisible();
    await userEvent.type(message(), "Save work");
    await click("Commit and remove");
    expect(screen.getByRole("status")).toHaveTextContent("Committed as abc1234.");
    expect(files()).toEqual([".env"]);
    expect(button("Cancel")).toHaveFocus();
    expect(calls("delete_worktree")).toEqual([]);
    await click("Delete these files and remove");
    expect(calls("delete_worktree")).toEqual([{ repoId: "r", worktreePath: "/wt", acceptIgnored: [".env"] }]);
  });

  it("offers no commit where it can't be done, and says why", async () => {
    await remove(check(["sub/"], [], "sub/ is a repository inside this one, so it can't be committed here."));
    expect(screen.getByText(/sub\/ is a repository inside this one/)).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /remove/ })).toBeNull();
    expect(button("Open terminal")).toBeVisible();
  });

  it("commits once, and Cancel while it runs keeps the worktree", async () => {
    let finish!: (hash: string) => void;
    answers.commit_all_files = [new Promise((resolve) => { finish = resolve; })];
    await remove(check(["a.ts"]), check([]));
    await userEvent.type(message(), "Save work");
    await userEvent.dblClick(button("Commit and remove"));
    expect(button("Committing…")).toBeDisabled();
    expect(message()).toHaveAttribute("readonly");
    await click("Cancel");
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => finish("abc1234"));
    expect(calls("commit_all_files")).toHaveLength(1);
    expect(calls("delete_worktree")).toEqual([]);
    expect(calls("pty_close")).toEqual([]);
    expect(state().removal).toBeNull();
  });
});

describe("ignored files only", () => {
  it("shows the first 20 and lets the person see the rest", async () => {
    const ignored = Array.from({ length: 34 }, (_, i) => `out/${i}.log`);
    await remove(check([], ignored));
    expect(files()).toEqual(ignored.slice(0, 20));
    expect(screen.getByText(/34 files or folders/)).toBeVisible();
    expect(button("Cancel")).toHaveFocus();
    await click("Show all 34");
    expect(files()).toEqual(ignored);
    expect(screen.getByText("out/20.log")).toHaveFocus();
    await userEvent.tab();
    expect(button("Show the first 20")).toHaveFocus();
    await click("Delete these files and remove");
    expect(calls("delete_worktree")).toEqual([{ repoId: "r", worktreePath: "/wt", acceptIgnored: ignored }]);
  });

  it("deletes nothing on Escape, or on a key meant for the terminal", async () => {
    await remove(check([], [".env"]));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(order()).toEqual(["check_worktree_removal"]);
  });

  it("shows the new list when the files have changed since", async () => {
    answers.delete_worktree = [new Error("The files in this worktree have changed, so nothing was deleted."), []];
    await remove(check([], [".env"]), check([], [".env", "new.log"]));
    await click("Delete these files and remove");
    expect(screen.getByRole("alert")).toHaveTextContent("nothing was deleted");
    expect(files()).toEqual([".env", "new.log"]);
    expect(button("Cancel")).toHaveFocus();
    await click("Delete these files and remove");
    expect(calls("delete_worktree").at(-1)).toMatchObject({ acceptIgnored: [".env", "new.log"] });
  });

  it("can't be submitted twice or closed while it removes", async () => {
    let finish!: (list: Worktree[]) => void;
    answers.delete_worktree = [new Promise((resolve) => { finish = resolve; })];
    await remove(check([], [".env"]));
    await userEvent.dblClick(button("Delete these files and remove"));
    expect(screen.getByRole("status")).toHaveTextContent("Stopping its terminals and deleting its folder");
    expect(screen.getByRole("status")).toHaveFocus();
    expect(screen.queryByRole("button")).toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeVisible();
    await act(async () => finish([]));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls("delete_worktree")).toHaveLength(1);
  });
});

it("names edits that git was told to ignore, and offers only a terminal", async () => {
  const why = "Git was told to ignore changes in local.conf, so a commit would leave them out.";
  await remove({ ...check([], [], why), blockers: blockers("hidden", "local.conf") });
  expect(screen.getByText(new RegExp(why))).toBeVisible();
  expect(files()).toEqual(["local.conf hidden from git"]);
  expect(screen.queryByRole("button", { name: /remove/ })).toBeNull();
});

it("shows what makes removal impossible before it asks, commits or stops anything", async () => {
  const refused = 'This worktree is locked, with the reason "on a disk". To remove it, run "git worktree unlock" in a terminal first.';
  await remove({ ...check(["a.ts"], [".env"]), refused });
  expect(screen.getByRole("dialog", { name: 'Couldn\'t remove worktree "feature"' })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent(refused);
  expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Close", "Open terminal"]);
  expect(order()).toEqual(["check_worktree_removal"]);
});

it("does not go on to remove when that became impossible during the commit", async () => {
  await remove(check(["a.ts"]), { ...check([]), refused: "This worktree is locked." });
  await userEvent.type(message(), "Save work");
  await click("Commit and remove");
  expect(screen.getByRole("status")).toHaveTextContent("Committed as abc1234.");
  expect(screen.getByRole("alert")).toHaveTextContent("This worktree is locked.");
  expect(calls("pty_close")).toEqual([]);
  expect(calls("delete_worktree")).toEqual([]);
});

it("claims that a branch is kept only if one is checked out", async () => {
  await remove({ ...check([]), branch: null });
  const question = screen.getByRole("dialog", { name: 'Remove worktree "feature"?' });
  expect(question).toHaveTextContent("No branch is checked out here, but a branch or tag has all its commits.");
  expect(question).not.toHaveTextContent("The branch is kept");
  await click("Cancel");
  answers.check_worktree_removal = [{ ...check([], [".env"]), branch: null }];
  await act(async () => { void state().deleteWorktree("r", "/wt"); });
  expect(screen.getByRole("dialog")).not.toHaveTextContent("The branch is kept");
  expect(screen.getByRole("dialog")).toHaveTextContent("a branch or tag has all its commits");
});

it("opens the worktree's terminal and focuses it", async () => {
  const focusPane = vi.fn(() => true);
  const forget = registerPaneFocus("p1", focusPane);
  await remove(check(["a.ts"]));
  await click("Open terminal");
  expect(state().activeTabId).toBe("t1");
  expect(state().terminals).toHaveLength(1);
  expect(focusPane).toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  forget();
});

it("shows git's reason when it refuses, as for a locked worktree", async () => {
  answers.delete_worktree = [new Error("fatal: cannot remove a locked working tree")];
  await remove(check([]));
  await click("Stop terminals and remove");
  expect(screen.getByRole("dialog", { name: 'Couldn\'t remove worktree "feature"' })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("locked working tree");
  expect(button("Close")).toHaveFocus();
});

it("says that the worktree is gone, without offering a terminal in it", async () => {
  answers.list_worktrees = [[]];
  await remove(new Error("worktree-gone"));
  expect(screen.getByRole("alert")).toHaveTextContent("The folder /wt is already gone");
  expect(screen.queryByRole("button", { name: "Open terminal" })).toBeNull();
});

it("shows why a remote worktree can't be removed", async () => {
  const remote: RemoteTarget = { endpoint: { executable: "hc", session: "work" }, coreId: "c", machine: "devbox", machineId: "m", session: null };
  useStore.setState({
    repositories: [{ id: "r", path: "/r", name: "repo", isGit: true, defaultBranch: null, remote }],
    worktrees: { r: [{ ...wt, remote }] },
  });
  answers.remote_check_worktree_removal = [new Error("Remote worktree contains modified, untracked, or ignored files.")];
  await remove();
  expect(screen.getByRole("dialog", { name: 'Couldn\'t remove worktree "feature" on devbox' })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("Remote worktree contains modified");
  expect(state().toasts).toEqual([]);
  expect(order()).toEqual(["remote_check_worktree_removal"]);
});
