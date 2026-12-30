// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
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
    repositoriesLoad: { state: "loaded" },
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
      "feat/x\n/shop-api/feat/x\nabc fix search\n2 commits to push, 1 commit to pull",
    );
  });

  it("says Unavailable when Git's status can't be read, with the reason in a tooltip", () => {
    useStore.setState({ worktreeErrors: { "shop-api/main": "machine offline" } });
    render(<Sidebar />);
    expect(button(/^main primary Unavailable$/)).toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toHaveAttribute("title", "Status unavailable: machine offline");
    expect(screen.queryByText("No status")).toBeNull();
  });

  it("removes the worktree its button and tooltip name", async () => {
    render(<Sidebar />);
    const remove = button("Remove worktree feat/x in shop-api");
    expect(remove).toHaveAttribute("title", expect.stringContaining("Remove worktree feat/x in shop-api"));
    await userEvent.click(remove);
    expect(deleteWorktree).toHaveBeenCalledExactlyOnceWith("shop-api", "/shop-api/feat/x");
  });
});

describe("while something runs", () => {
  afterEach(() => useStore.setState({ checkingRemoval: null, addStep: null }));

  it("shows and announces which worktree is checked before its removal, and keeps the focus there", async () => {
    render(<Sidebar />);
    const remove = button("Remove worktree feat/x in shop-api");
    remove.focus();
    act(() => useStore.setState({ checkingRemoval: "shop-api/feat/x" }));
    expect(screen.getByRole("status")).toHaveTextContent('Checking what removing worktree "feat/x" would delete…');
    expect(remove).toHaveAttribute("aria-disabled", "true");
    expect(remove).toHaveTextContent("…");
    expect(remove).toHaveFocus();
    act(() => useStore.setState({ checkingRemoval: null }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(remove).not.toHaveAttribute("aria-disabled");
  });

  it("shows and announces that a folder is searched", () => {
    render(<Sidebar />);
    act(() => useStore.setState({ addStep: "choose" }));
    expect(button("Add")).not.toHaveAttribute("aria-disabled");
    act(() => useStore.setState({ addStep: "search" }));
    expect(screen.getByRole("status")).toHaveTextContent("Looking for repositories in the folder…");
    expect(button("Searching…")).toHaveAttribute("aria-disabled", "true");
  });
});

describe("before the repositories are known", () => {
  const loadRepositories = vi.fn();
  const real = useStore.getState().loadRepositories;
  beforeEach(() => {
    loadRepositories.mockReset();
    useStore.setState({ repositories: [], worktrees: {}, loadRepositories, repositoriesLoad: { state: "loading" } });
  });
  afterEach(() => useStore.setState({ loadRepositories: real, repositoriesLoad: { state: "loaded" } }));

  it("says that they load, and welcomes only someone who has none", () => {
    render(<Sidebar />);
    expect(screen.getByText("Loading repositories…")).toBeInTheDocument();
    expect(screen.queryByText("Run AI coding agents in parallel.")).toBeNull();
    act(() => useStore.setState({ repositoriesLoad: { state: "loaded" } }));
    expect(screen.queryByText("Loading repositories…")).toBeNull();
    expect(screen.getByText("Run AI coding agents in parallel.")).toBeInTheDocument();
  });

  it("says why they couldn't be loaded, and tries again without losing the focus", async () => {
    useStore.setState({ repositoriesLoad: { state: "failed", error: "disk error" } });
    render(<Sidebar />);
    expect(screen.getByText("Couldn't load your repositories: disk error")).toHaveAttribute("role", "status");
    expect(screen.queryByText("Run AI coding agents in parallel.")).toBeNull();
    loadRepositories.mockImplementation(async () => {
      useStore.setState({ repositoriesLoad: { state: "loading", error: "disk error" } });
    });
    await userEvent.click(button("Try again"));
    expect(screen.getByText("Loading repositories…")).toBeInTheDocument();
    expect(button("Try again")).toHaveFocus();
    await userEvent.click(button("Try again"));
    expect(loadRepositories).toHaveBeenCalledTimes(1);
    act(() => useStore.setState({ repositories: [repo("shop-api")], repositoriesLoad: { state: "loaded" } }));
    await waitFor(() => expect(document.querySelector(".sidebar")).toContainElement(document.activeElement as HTMLElement));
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
