// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Sidebar } from "./Sidebar";
import { useStore } from "../state/store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const refreshRepositories = vi.fn();
const button = () => screen.getByRole("button", { name: "Refresh repositories" });

beforeEach(() => {
  refreshRepositories.mockReset();
  useStore.setState({
    repositories: [{ id: "a", path: "/a", name: "a", isGit: true, defaultBranch: null }],
    worktrees: { a: [] }, expanded: {}, terminals: [], activeTabId: null, refreshing: false, refreshRepositories,
  });
});
afterEach(cleanup);

describe("a repository whose worktrees can't be read", () => {
  beforeEach(() => useStore.setState({ expanded: { a: true }, repositoryErrors: { a: "fatal: made up" } }));
  afterEach(() => useStore.setState({ repositoryErrors: {} }));

  it("shows only that and why while nothing of it is listed", () => {
    render(<Sidebar />);
    expect(screen.getByText("Couldn't read the worktrees: fatal: made up")).toHaveAttribute("role", "status");
    expect(screen.queryByText(/stale|No worktrees|Loading/)).toBeNull();
    expect(screen.queryByRole("button", { name: "New worktree" })).toBeNull();
  });

  it("says that what is listed may be stale, and can still add to it", () => {
    useStore.setState({ worktrees: { a: [{ id: "w", repoId: "a", path: "/a", name: "a", branch: "main", isPrimary: true }] } });
    render(<Sidebar />);
    expect(screen.getByText(/fatal: made up.*may be stale/)).toBeVisible();
    expect(screen.getByRole("button", { name: "New worktree" })).toBeVisible();
  });
});

describe("the Refresh repositories button", () => {
  it("is named and has a tooltip, and works from the keyboard", async () => {
    render(<Sidebar />);
    expect(button()).toHaveAttribute("title", "Refresh repositories");
    button().focus();
    await userEvent.keyboard("{Enter}");
    expect(refreshRepositories).toHaveBeenCalledTimes(1);
  });

  it("is disabled and busy while a refresh runs, without losing the focus", async () => {
    render(<Sidebar />);
    button().focus();
    useStore.setState({ refreshing: true });
    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-busy", "true"));
    expect(button()).toHaveAttribute("aria-disabled", "true");
    expect(button()).toHaveFocus();
    await userEvent.click(button());
    expect(refreshRepositories).not.toHaveBeenCalled();
  });

  it("announces the end of a refresh politely, in a region that is always there", async () => {
    useStore.setState({ refreshResult: "" });
    const { container } = render(<Sidebar />);
    const status = container.querySelector('[aria-live="polite"]');
    expect(status).toBeEmptyDOMElement();
    expect(status).toHaveClass("visually-hidden");
    useStore.setState({ refreshResult: "Repositories refreshed" });
    await vi.waitFor(() => expect(status).toHaveTextContent("Repositories refreshed"));
  });

  it("is not shown before there is a repository", () => {
    useStore.setState({ repositories: [] });
    render(<Sidebar />);
    expect(screen.queryByRole("button", { name: "Refresh repositories" })).toBeNull();
  });
});
