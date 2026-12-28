// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useStore } from "../state/store";
import type { DiffFile, PushTarget } from "../types";
import { CommitBox } from "./CommitBox";
import { DiffPanel } from "./DiffPanel";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn().mockResolvedValue(undefined) }));

const TARGET: PushTarget = { remote: "origin", branch: "feat/search", setsUpstream: true, ahead: 2 };
const file = (path: string, uncommitted = true): DiffFile =>
  ({ path, status: "modified", added: 1, removed: 0, binary: false, uncommitted });
const state = () => useStore.getState();

/** What each command answers; a function is called, and may throw. */
let answers: Record<string, unknown>;
const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter(([name]) => name === cmd).map(([, args]) => args);

function renderCommitBox({ files = ["a.ts", "b.ts"], viewed }: { files?: string[]; viewed?: string[] } = {}) {
  const box = (paths: string[]) => (
    <CommitBox
      worktreeId="/wt1"
      path="/wt1"
      files={paths.map((path) => file(path))}
      stateOf={(path) => ((viewed ?? files).includes(path) ? "viewed" : "new")}
      base={{ label: "origin/main", commits: 0 }}
    />
  );
  const view = render(box(files));
  return { ...view, showFiles: (paths: string[]) => view.rerender(box(paths)) };
}
const message = () => screen.getByRole("textbox", { name: "Commit message" });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const answerQuestion = (yes: boolean) => act(async () => state().resolveConfirm(yes));

beforeEach(() => {
  answers = { push_target: { ...TARGET, ahead: 0 }, commit_files: "abc1234", push_branch: null, detect_login_path: "/login/bin" };
  vi.mocked(invoke).mockReset().mockImplementation(async (cmd, args) => {
    const answer = answers[cmd];
    return (typeof answer === "function" ? answer(args) : answer) as never;
  });
  vi.mocked(openUrl).mockClear();
  useStore.setState({ publish: {}, prs: {}, worktrees: {}, repositories: [], confirmState: null });
  state().updateSettings({ terminalEnv: "", syncLoginPath: true, shell: "" });
});
afterEach(cleanup);

describe("committing", () => {
  it("warns about files nobody has viewed", async () => {
    renderCommitBox({ files: ["a.ts", "b.ts"], viewed: ["a.ts"] });
    expect(screen.getByText("1 file hasn't been viewed.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Commit 2 files" })).toBeDisabled(); // no message yet
    await userEvent.click(screen.getByRole("checkbox", { name: "b.ts" }));
    expect(screen.queryByText(/been viewed/)).toBeNull();
  });

  it("commits the ticked files with the terminal's environment, then clears the message", async () => {
    state().updateSettings({ terminalEnv: "TOKEN=x" });
    renderCommitBox({ files: ["a.ts", "b.ts", "c.ts"] });
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "b.ts" }));
    await userEvent.type(message(), "Add search");
    await userEvent.click(button("Commit 2 files"));
    expect(calls("commit_files")).toEqual([
      { path: "/wt1", files: ["a.ts", "c.ts"], message: "Add search", env: { TOKEN: "x", PATH: "/login/bin" } },
    ]);
    expect(await screen.findByText("Committed as abc1234.")).toBeVisible();
    expect(message()).toHaveValue("");
  });

  it("can't commit without files or with a blank message", async () => {
    renderCommitBox({ files: ["a.ts"] });
    await userEvent.type(message(), "  ");
    expect(button("Commit 1 file")).toBeDisabled();
    await userEvent.type(message(), "Add");
    expect(button("Commit 1 file")).toBeEnabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "a.ts" }));
    expect(button("Commit 0 files")).toBeDisabled();
  });

  it("shows git's reason and keeps the message when committing fails", async () => {
    answers.commit_files = () => { throw "lint: a.ts is wrong"; };
    renderCommitBox();
    await userEvent.type(message(), "Add search");
    await userEvent.click(button("Commit 2 files"));
    expect(await screen.findByRole("alert")).toHaveTextContent("lint: a.ts is wrong");
    expect(message()).toHaveValue("Add search");
    expect(button("Commit 2 files")).toBeEnabled();
  });

  it("keeps the message and the choice of files while the box is away", async () => {
    const { unmount } = renderCommitBox();
    await userEvent.type(message(), "Half");
    await userEvent.click(screen.getByRole("checkbox", { name: "b.ts" }));
    unmount();
    renderCommitBox({ files: ["a.ts", "b.ts", "new.ts"] });
    expect(message()).toHaveValue("Half");
    expect(screen.getAllByRole("checkbox").map((box) => (box as HTMLInputElement).checked)).toEqual([true, false, true]);
  });

  it("does one thing at a time, also after the box was away", async () => {
    let finish = (_: string) => {};
    answers.commit_files = () => new Promise<string>((resolve) => { finish = resolve; });
    answers.push_target = TARGET;
    const { unmount } = renderCommitBox();
    await userEvent.type(message(), "Add search");
    await userEvent.click(button("Commit 2 files"));
    unmount();
    renderCommitBox();
    expect(button("Committing…")).toBeDisabled();
    expect(message()).toHaveAttribute("readonly");
    expect(await screen.findByRole("button", { name: "Push 2 commits" })).toBeDisabled();
    await act(async () => finish("abc1234"));
    expect(message()).toHaveValue("");
    expect(button("Push 2 commits")).toBeEnabled();
    expect(calls("commit_files")).toHaveLength(1);
  });
});

describe("pushing", () => {
  it("offers nothing when there is nothing to push", async () => {
    const { container } = renderCommitBox({ files: [] });
    await waitFor(() => expect(calls("push_target")).toEqual([{ path: "/wt1" }]));
    expect(container).toBeEmptyDOMElement();
  });

  it("asks first, naming the target, and pushes exactly that", async () => {
    answers.push_target = TARGET;
    renderCommitBox({ files: [] });
    await userEvent.click(await screen.findByRole("button", { name: "Push 2 commits" }));
    expect(state().confirmState).toMatchObject({ message: "Push feat/search to origin?", detail: "This pushes 2 commits.", confirmLabel: "Push" });
    expect(state().confirmState?.dontAskKey).toBeUndefined();
    await answerQuestion(false);
    expect(calls("push_branch")).toEqual([]);

    await userEvent.click(button("Push 2 commits"));
    answers.push_target = { ...TARGET, setsUpstream: false, ahead: 0 };
    await answerQuestion(true);
    expect(calls("push_branch")).toEqual([{ path: "/wt1", target: TARGET, env: { PATH: "/login/bin" } }]);
    expect(await screen.findByText("Pushed feat/search to origin.")).toBeVisible();
    expect(screen.getByText("Next: open a pull request to bring this into main.")).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Push/ })).toBeNull());
  });

  it("says so when the push goes straight to the default branch", async () => {
    answers.push_target = { ...TARGET, branch: "main", ahead: 1 };
    renderCommitBox({ files: [] });
    await userEvent.click(await screen.findByRole("button", { name: "Push 1 commit" }));
    expect(state().confirmState).toMatchObject({
      message: "Push main to origin?",
      detail: "This pushes 1 commit. It goes straight to main, the default branch.",
    });
    await answerQuestion(true);
    expect(await screen.findByText("Pushed main to origin.")).toBeVisible();
    expect(screen.queryByText(/pull request/)).toBeNull();
  });

  it.each([
    ["OPEN", true],
    ["MERGED", false],
  ])("after a push, links to the pull request if it is open: %s", async (prState, linked) => {
    answers.push_target = TARGET;
    answers.worktree_pr = { number: 7, state: prState, title: "Search", url: "https://example.com/7", checks: "none" };
    useStore.setState({
      repositories: [{ id: "r1", path: "/wt1", name: "r", isGit: true, defaultBranch: null }],
      worktrees: { r1: [{ id: "/wt1", repoId: "r1", path: "/wt1", name: "b", branch: "b", isPrimary: false }] },
    });
    renderCommitBox({ files: [] });
    await userEvent.click(await screen.findByRole("button", { name: "Push 2 commits" }));
    await answerQuestion(true);
    await waitFor(() => expect(state().prs["/wt1"]).toBeTruthy());
    if (!linked) {
      expect(screen.getByText(/^Next: open a pull request/)).toBeVisible();
      return;
    }
    await userEvent.click(button("Open pull request #7"));
    expect(openUrl).toHaveBeenCalledWith("https://example.com/7");
    expect(screen.queryByText(/^Next:/)).toBeNull();
  });

  it.each([
    ["push-rejected", "origin has newer commits. Ask the agent to bring them in, then push again."],
    ["remote: main is protected", "remote: main is protected"],
  ])("explains a failed push: %s", async (error, words) => {
    answers.push_target = TARGET;
    answers.push_branch = () => { throw error; };
    renderCommitBox({ files: [] });
    await userEvent.click(await screen.findByRole("button", { name: "Push 2 commits" }));
    await answerQuestion(true);
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(button("Push 2 commits")).toBeEnabled();
  });

  it.each([
    ["no-remote", "This repository has no remote to push to."],
    ["detached-head", "No branch is checked out here, so there is nothing to push."],
    ["fatal: bad config", "Couldn't check what there is to push: fatal: bad config"],
  ])("says why it can't push: %s", async (error, words) => {
    answers.push_target = () => { throw error; };
    renderCommitBox();
    expect(await screen.findByText(words)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Push/ })).toBeNull();
    expect(button("Commit 2 files")).toBeInTheDocument();
  });

  it("looks again when the files were read again", async () => {
    const { showFiles } = renderCommitBox({ files: ["a.ts"] });
    await waitFor(() => expect(calls("push_target")).toHaveLength(1));
    answers.push_target = { ...TARGET, ahead: 1 };
    showFiles([]);
    expect(await screen.findByRole("button", { name: "Push 1 commit" })).toBeEnabled();
  });
});

describe("in the review panel", () => {
  const openPanel = (remote = false) => {
    const target = { endpoint: { executable: "hc", session: "work" }, coreId: "c", machine: "devbox", machineId: "m", session: null };
    useStore.setState({
      diffOpen: true,
      diffComments: {},
      worktrees: { r1: [{ id: "/wt1", repoId: "r1", path: "/wt1", name: "b", branch: "b", isPrimary: false, ...(remote && { remote: target }) }] },
      terminals: [{ id: "t1", worktreeId: "/wt1", cwd: "/wt1", title: "b", panes: [{ id: "p1" }] }],
      activeTabId: "t1",
    });
    render(<DiffPanel />);
  };
  const box = () => screen.queryByRole("region", { name: "Commit and push" });
  beforeEach(() => {
    answers.worktree_diff = answers.remote_worktree_diff = [file("a.ts"), file("done.ts", false)];
    answers.worktree_diff_base = { label: "origin/main", commits: 1 };
    answers.worktree_file_patch = answers.remote_worktree_file_patch = "";
  });
  afterEach(() => useStore.setState({ diffOpen: false, terminals: [], activeTabId: null }));

  it("lists only uncommitted files, and refreshes the review after a commit", async () => {
    openPanel();
    await screen.findByRole("textbox", { name: "Commit message" });
    expect(within(box()!).getAllByRole("checkbox")).toHaveLength(1);
    expect(within(box()!).getByRole("checkbox", { name: "a.ts" })).toBeChecked();
    await userEvent.type(message(), "Add search");
    answers.worktree_diff = [file("a.ts", false), file("done.ts", false)];
    answers.push_target = { ...TARGET, branch: "main", ahead: 1 };
    await userEvent.click(button("Commit 1 file"));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Commit message" })).toBeNull());
    expect(screen.getByText("Committed as abc1234.")).toBeVisible();

    await userEvent.click(await screen.findByRole("button", { name: "Push 1 commit" }));
    expect(state().confirmState?.detail).toContain("straight to main");
  });

  it("is hidden for a remote worktree", async () => {
    openPanel(true);
    await screen.findByText("a.ts");
    expect(box()).toBeNull();
    expect(calls("push_target")).toEqual([]);
  });

  it("is hidden for a plain folder", async () => {
    answers.worktree_diff = [];
    answers.worktree_diff_base = () => { throw "not a git repository: /wt1"; };
    openPanel();
    await screen.findByText(/no changes/i);
    expect(box()).toBeNull();
    expect(calls("push_target")).toEqual([]);
  });

  it("forgets what was typed when the worktree goes", async () => {
    useStore.setState({ publish: { "/wt1": { message: "Half", unticked: [] }, "/wt2": { message: "Other", unticked: [] } } });
    openPanel();
    await act(() => state().removeRepository("r1"));
    expect(Object.keys(state().publish)).toEqual(["/wt2"]);
  });
});
