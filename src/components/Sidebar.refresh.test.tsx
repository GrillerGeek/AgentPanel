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

  it("is not shown before there is a repository", () => {
    useStore.setState({ repositories: [] });
    render(<Sidebar />);
    expect(screen.queryByRole("button", { name: "Refresh repositories" })).toBeNull();
  });
});
