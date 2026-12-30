// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Sidebar } from "./Sidebar";
import { useStore } from "../state/store";
import type { PrInfo, Repository, TerminalTab, Worktree, WorktreeStatus } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const repo = (name: string): Repository => ({ id: name, path: `/${name}`, name, isGit: true, defaultBranch: null });
const wt = (repoId: string, name: string): Worktree =>
  ({ id: `${repoId}/${name}`, repoId, path: `/${repoId}/${name}`, name, branch: name, isPrimary: false });
const status = (dirty: number): WorktreeStatus => ({ branch: null, dirty, ahead: 0, behind: 0, lastCommit: null });
const pr = (checks: string): PrInfo => ({ number: 7, state: "OPEN", title: "Fix", url: "https://example.com", checks });
const tab = (worktreeId: string): TerminalTab =>
  ({ id: `tab ${worktreeId}`, worktreeId, cwd: "/x", title: "x", panes: [{ id: `pane ${worktreeId}` }] });

/** What stands in place of the repositories. */
const emptyText = () => document.querySelector('.repo-list [role="status"]');

const NAMES = ["asks", "busy", "edited", "plain", "red"];

beforeEach(() => {
  const ids = [...NAMES.map((n) => `shop/${n}`), "web/other"];
  useStore.setState({
    repositories: [repo("shop"), repo("web")],
    worktrees: { shop: NAMES.map((n) => wt("shop", n)), web: [wt("web", "other")] },
    expanded: {},
    statuses: { ...Object.fromEntries(ids.map((id) => [id, status(0)])), "shop/edited": status(2) },
    prs: { ...Object.fromEntries(ids.map((id) => [id, null])), "shop/red": pr("failing") },
    repositoryErrors: {}, worktreeErrors: {},
    terminals: [tab("shop/asks"), tab("shop/busy")],
    activeTabId: null,
    agentStatus: { "pane shop/asks": "awaiting", "pane shop/busy": "running" },
    unseenFinished: {},
  });
});
afterEach(cleanup);

const toggle = (name: string) => screen.getByRole("button", { name });
const search = () => screen.getByRole("textbox", { name: "Filter repositories" });
const rows = () => [...document.querySelectorAll(".wt-name")].map((el) => el.textContent);
const quiet = () => useStore.setState({ agentStatus: {}, prs: Object.fromEntries(Object.keys(useStore.getState().prs).map((id) => [id, null])) });
const clean = () => useStore.setState((s) => ({ statuses: { ...s.statuses, "shop/edited": status(0) } }));
const UNSURE = "Nothing found, but some worktrees have not been checked.";

describe("the filters", () => {
  it("keeps what needs you: not work in progress or changed files", async () => {
    render(<Sidebar />);
    await userEvent.click(toggle("Needs attention"));
    expect(toggle("Needs attention")).toHaveAttribute("aria-pressed", "true");
    expect(toggle("Uncommitted")).toHaveAttribute("aria-pressed", "false");
    expect(rows()).toEqual(["asks", "red"]);
    act(() => useStore.setState({ unseenFinished: { "pane shop/busy": true } }));
    expect(rows()).toEqual(["asks", "busy", "red"]);
  });

  it("shows changed files on their own, and either with both on", async () => {
    render(<Sidebar />);
    await userEvent.click(toggle("Uncommitted"));
    expect(rows()).toEqual(["edited"]);
    await userEvent.click(toggle("Needs attention"));
    expect(rows()).toEqual(["asks", "edited", "red"]);
  });

  it("narrows by text too, also when it matches the repository", async () => {
    render(<Sidebar />);
    await userEvent.click(toggle("Needs attention"));
    await userEvent.type(search(), "shop");
    expect(rows()).toEqual(["asks", "red"]);
    await userEvent.clear(search());
    await userEvent.type(search(), "web");
    expect(rows()).toEqual([]);
    expect(screen.queryByText("web")).toBeNull();
    expect(screen.getByText("No matches.")).toBeInTheDocument();
  });
});

describe("collapsing while a filter is on", () => {
  it("collapses and expands what is shown, and leaves the list without a filter alone", async () => {
    useStore.setState({ expanded: { web: true } });
    render(<Sidebar />);
    await userEvent.type(search(), "e");
    expect(rows()).toEqual(["edited", "red", "other"]);
    await userEvent.click(toggle("Collapse all repositories"));
    expect(rows()).toEqual([]);
    await userEvent.click(toggle("Expand all repositories"));
    expect(rows()).toEqual(["edited", "red", "other"]);
    await userEvent.click(toggle("shop"));
    expect(rows()).toEqual(["other"]);
    await userEvent.click(toggle("Collapse all repositories"));
    expect(toggle("Expand all repositories")).toBeInTheDocument();
    await userEvent.clear(search());
    expect(rows()).toEqual(["other"]);
  });

  it("goes by the repositories that are shown", async () => {
    render(<Sidebar />);
    await userEvent.type(search(), "other");
    await userEvent.click(toggle("web"));
    expect(toggle("Expand all repositories")).toBeInTheDocument();
  });

  it("offers nothing to expand when no repository is shown", async () => {
    render(<Sidebar />);
    await userEvent.type(search(), "zzz");
    expect(toggle("Expand all repositories")).toBeDisabled();
    await userEvent.clear(search());
    expect(toggle("Expand all repositories")).toBeEnabled();
  });

  it("keeps one closed while any filter is on, also when it was not shown for a while", async () => {
    render(<Sidebar />);
    await userEvent.type(search(), "other");
    await userEvent.click(toggle("web"));
    await userEvent.type(search(), "x");
    expect(screen.queryByRole("button", { name: "web" })).toBeNull();
    await userEvent.type(search(), "{Backspace}");
    expect(rows()).toEqual([]);
    await userEvent.clear(search());
    await userEvent.type(search(), "other");
    expect(rows()).toEqual(["other"]);
  });
});

describe("an empty result", () => {
  it("says so for each filter", async () => {
    quiet();
    clean();
    render(<Sidebar />);
    await userEvent.click(toggle("Needs attention"));
    expect(emptyText()).toHaveTextContent("Nothing needs you right now.");
    await userEvent.click(toggle("Uncommitted"));
    expect(emptyText()).toHaveTextContent("No matches.");
    await userEvent.click(toggle("Needs attention"));
    expect(emptyText()).toHaveTextContent("No uncommitted changes.");
    await userEvent.click(toggle("Uncommitted"));
    expect(emptyText()).toBeNull();
    await userEvent.type(search(), " zzz ");
    expect(emptyText()).toHaveTextContent('Nothing matches "zzz".');
  });

  it.each([
    ["a repository that is not loaded", "Needs attention", () => useStore.setState((s) => ({ worktrees: { shop: s.worktrees.shop } }))],
    ["a repository that could not be read", "Uncommitted", () => useStore.setState({ repositoryErrors: { web: "offline" } })],
    ["a missing Git status", "Uncommitted", () => useStore.setState({ statuses: {} })],
    ["checks not looked up yet", "Needs attention", () => useStore.setState({ prs: {} })],
  ])("claims nothing about %s", async (_, filter, setUp) => {
    quiet();
    clean();
    setUp();
    render(<Sidebar />);
    await userEvent.click(toggle(filter));
    expect(emptyText()).toHaveTextContent(UNSURE);
  });

  it("does not wait for what is never looked up: a folder's status and a remote pull request", async () => {
    quiet();
    const remote = { ...wt("web", "other"), remote: {} as Worktree["remote"] };
    useStore.setState({
      repositories: [{ ...repo("shop"), isGit: false }, repo("web")],
      worktrees: { shop: [wt("shop", "plain")], web: [remote] }, prs: {}, statuses: {},
    });
    render(<Sidebar />);
    await userEvent.click(toggle("Needs attention"));
    expect(emptyText()).toHaveTextContent("Nothing needs you right now.");
  });

  it("points to Sessions when a terminal outside the repositories needs you", async () => {
    quiet();
    useStore.setState({ terminals: [tab("imported")], agentStatus: { "pane imported": "awaiting" } });
    render(<Sidebar />);
    await userEvent.click(toggle("Needs attention"));
    expect(emptyText()).toHaveTextContent("Nothing here needs you. See Sessions above.");
  });
});
