// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EmptyState, StoreEmptyState } from "./EmptyState";
import { useStore } from "../state/store";
import type { Repository, Worktree } from "../types";

vi.mock("../lib/platform", () => ({ IS_MAC: false, IS_WINDOWS: false }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

const repo = (id: string): Repository => ({ id, path: `/${id}`, name: id, isGit: true, defaultBranch: null });
const wt = (name: string, repoId = "shop"): Worktree =>
  ({ id: `${repoId}/${name}`, repoId, path: `/${repoId}/${name}`, name, branch: name, isPrimary: name === "main" });
const addRepository = vi.fn();
const openWorktreeTerminal = vi.fn();

beforeEach(() => {
  addRepository.mockReset();
  openWorktreeTerminal.mockReset();
  useStore.setState({
    repositories: [repo("shop")], worktrees: { shop: [wt("main")] }, statuses: {}, repositoryErrors: {},
    worktreeErrors: {}, closedTabs: [], addRepository, openWorktreeTerminal, repositoriesLoad: { state: "loaded" },
    settings: { ...useStore.getState().settings, shortcuts: {} },
  });
});
afterEach(cleanup);

const openButtons = () => screen.queryAllByRole("button", { name: /^Open / }).map((b) => b.getAttribute("aria-label"));

it("points to the next step", async () => {
  render(<EmptyState repositories={0} />);
  await userEvent.click(screen.getByRole("button", { name: "Add repository" }));
  expect(addRepository).toHaveBeenCalled();
  expect(screen.queryByText(/command palette/)).toBeNull();
});

it("lists worktrees to open once there are repositories", async () => {
  useStore.setState({ statuses: { "shop/main": { branch: "main", dirty: 0, ahead: 0, behind: 0, lastCommit: "abc123 Fix cart" } } });
  render(<EmptyState repositories={1} worktrees={[wt("main")]} />);
  const button = screen.getByRole("button", { name: "Open main" });
  expect(button).toHaveAccessibleDescription("main · shop abc123 Fix cart");
  await userEvent.click(button);
  expect(openWorktreeTerminal).toHaveBeenCalledWith(wt("main"));
  expect(screen.queryByRole("button", { name: "Add repository" })).toBeNull();
});

it("says when a worktree's status can't be read", () => {
  useStore.setState({ worktreeErrors: { "shop/main": "offline" } });
  render(<EmptyState repositories={1} worktrees={[wt("main")]} />);
  expect(screen.getByRole("button", { name: "Open main" })).toHaveAccessibleDescription("main · shop Status unavailable");
});

it("shows no more than five", () => {
  render(<EmptyState repositories={1} worktrees={["a", "b", "c", "d", "e", "f"].map((n) => wt(n))} />);
  expect(openButtons()).toHaveLength(5);
});

it("tells worktrees with the same name apart, by repository or else by folder", () => {
  useStore.setState({ repositories: [repo("shop"), repo("web"), { ...repo("web2"), name: "web" }] });
  render(<EmptyState repositories={3} worktrees={[wt("main"), wt("fix"), wt("main", "web"), wt("main", "web2")]} />);
  expect(openButtons()).toEqual(["Open main in shop", "Open fix", "Open main in /web/main", "Open main in /web2/main"]);
});

describe("the palette shortcut", () => {
  it("is shown when one is set", () => {
    render(<EmptyState repositories={1} worktrees={[wt("main")]} />);
    expect(screen.getByText(/command palette/)).toHaveTextContent("Ctrl+Shift+P");
  });

  it("is left out when it was removed", () => {
    useStore.setState({ settings: { ...useStore.getState().settings, shortcuts: { palette: "" } } });
    render(<EmptyState repositories={1} worktrees={[wt("main")]} />);
    expect(screen.queryByText(/command palette/)).toBeNull();
  });
});

describe("with the app's worktrees", () => {
  it("puts those whose terminals were closed last first, then the sidebar's order", () => {
    useStore.setState({
      repositories: [repo("shop"), repo("web")],
      worktrees: { shop: [wt("zeta"), wt("alpha"), wt("main")], web: [wt("one", "web"), wt("two", "web")] },
      closedTabs: ["web/two", "gone", "shop/zeta", "web/two"].map((id) => ({ worktreeId: id, cwd: "/x", title: "x" })),
    });
    render(<StoreEmptyState />);
    expect(openButtons()).toEqual(["Open two", "Open zeta", "Open main", "Open alpha", "Open one"]);
  });

  it("doesn't say that there is nothing before the repositories are known", () => {
    useStore.setState({ repositories: [], worktrees: {}, repositoriesLoad: { state: "loading" } });
    render(<StoreEmptyState />);
    expect(screen.getByText("Loading repositories…")).toBeInTheDocument();
    expect(screen.queryByText("Nothing to open yet")).toBeNull();
    act(() => useStore.setState({ repositoriesLoad: { state: "loaded" } }));
    expect(screen.getByText("Nothing to open yet")).toBeInTheDocument();
  });

  it("says why the repositories couldn't be loaded, and tries again", async () => {
    const real = useStore.getState().loadRepositories;
    const loadRepositories = vi.fn();
    useStore.setState({ repositories: [], worktrees: {}, repositoriesLoad: { state: "failed", error: "disk error" }, loadRepositories });
    render(<StoreEmptyState />);
    expect(screen.getByText("Couldn't load your repositories: disk error")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(loadRepositories).toHaveBeenCalledOnce();
    useStore.setState({ loadRepositories: real });
  });

  it("says that worktrees are loading", () => {
    useStore.setState({ worktrees: {} });
    render(<StoreEmptyState />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading worktrees…");
  });

  it("says where to look when a repository couldn't be read", () => {
    useStore.setState({ worktrees: {}, repositoryErrors: { shop: "offline" } });
    render(<StoreEmptyState />);
    expect(screen.getByRole("status")).toHaveTextContent("Some worktrees couldn't be loaded. See the sidebar.");
  });

  it("says when there are none", () => {
    useStore.setState({ worktrees: { shop: [] } });
    render(<StoreEmptyState />);
    expect(screen.getByText("No worktrees to open yet.")).toBeInTheDocument();
  });
});
