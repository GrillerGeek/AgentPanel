// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Sidebar } from "./Sidebar";
import { useStore } from "../state/store";
import type { Repository, Worktree } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const repo = (name: string): Repository => ({ id: name, path: `/${name}`, name, isGit: true, defaultBranch: null });
const wt = (repoId: string, name: string, isPrimary = false): Worktree =>
  ({ id: `${repoId}/${name}`, repoId, path: `/${repoId}/${name}`, name, branch: name, isPrimary });
const deleteWorktree = vi.fn();

beforeEach(() => {
  deleteWorktree.mockReset();
  useStore.setState({
    repositories: [repo("shop-api"), repo("web-app")],
    worktrees: {
      "shop-api": [wt("shop-api", "main", true), wt("shop-api", "feat/x")],
      "web-app": [wt("web-app", "main", true)],
    },
    expanded: { "shop-api": true },
    statuses: { "shop-api/feat/x": { branch: "feat/x", dirty: 3, ahead: 2, behind: 1, lastCommit: "abc fix search" } },
    worktreeErrors: {},
    prs: {},
    terminals: [],
    activeTabId: null,
    deleteWorktree,
  });
});
afterEach(cleanup);

const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("worktree rows", () => {
  it("marks the repository's own checkout as primary, and offers no removal for it", () => {
    render(<Sidebar />);
    expect(button(/^main primary$/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove worktree main/ })).toBeNull();
  });

  it("keeps everything a narrow row may hide in its tooltip", () => {
    render(<Sidebar />);
    expect(button(/^feat\/x/)).toHaveAttribute(
      "title",
      "feat/x\n/shop-api/feat/x\nabc fix search\n2 ahead of upstream, 1 behind upstream",
    );
  });

  it("says Unavailable when Git's status can't be read, with the reason in a tooltip", () => {
    useStore.setState({ worktreeErrors: { "shop-api/main": "machine offline" } });
    render(<Sidebar />);
    expect(button(/^main primary Unavailable$/)).toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toHaveAttribute("title", "Status unavailable: machine offline");
    expect(screen.queryByText("No status")).toBeNull();
    expect(screen.getByRole("img", { name: "What the symbols mean" })).toHaveAttribute("title", expect.stringContaining("\nUnavailable: "));
  });

  it("removes the worktree its button and tooltip name", async () => {
    render(<Sidebar />);
    const remove = button("Remove worktree feat/x in shop-api");
    expect(remove).toHaveAttribute("title", expect.stringContaining("Remove worktree feat/x in shop-api"));
    await userEvent.click(remove);
    expect(deleteWorktree).toHaveBeenCalledExactlyOnceWith("shop-api", "/shop-api/feat/x");
  });
});

describe("sidebar controls", () => {
  it("names each one with what it does", async () => {
    render(<Sidebar />);
    for (const name of ["Remove shop-api from AgentPanel", "Remove web-app from AgentPanel", "New worktree", "Add", "Sort repositories by name"])
      expect(button(name)).toBeInTheDocument();
    await userEvent.click(button("Collapse all repositories"));
    expect(screen.queryByRole("button", { name: "New worktree" })).toBeNull();
    expect(button("Expand all repositories")).toBeInTheDocument();
  });

  it("filters by repository or branch name", async () => {
    render(<Sidebar />);
    await userEvent.type(screen.getByRole("textbox", { name: "Filter repositories" }), "feat");
    expect(button(/^feat\/x/)).toBeInTheDocument();
    expect(screen.queryByText("web-app")).toBeNull();
  });

  it("opens Machines & terminals from the end of the sidebar", async () => {
    const onBrowseMachines = vi.fn();
    render(<Sidebar onBrowseMachines={onBrowseMachines} />);
    const buttons = within(screen.getByRole("complementary")).getAllByRole("button");
    expect(buttons[buttons.length - 1]).toHaveAccessibleName("Machines & terminals");
    await userEvent.click(buttons[buttons.length - 1]);
    expect(onBrowseMachines).toHaveBeenCalledOnce();
  });

  it("uses the names of the real controls in the first steps", () => {
    useStore.setState({ repositories: [], worktrees: {} });
    render(<Sidebar />);
    const steps = screen.getByRole("list");
    for (const label of ["Add", "New worktree", "claude", "codex"]) expect(within(steps).getByText(label)).toBeInTheDocument();
    expect(steps).not.toHaveTextContent(/[+▶]/);
  });
});
