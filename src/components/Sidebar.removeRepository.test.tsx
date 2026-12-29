// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialog } from "./ConfirmDialog";
import { Sidebar } from "./Sidebar";
import { useStore } from "../state/store";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const repo = { id: "r1", path: "/shop-api", name: "shop-api", isGit: false, defaultBranch: null };

beforeEach(() => {
  vi.mocked(invoke).mockClear();
  useStore.setState({
    repositories: [repo],
    worktrees: { r1: [{ id: "w1", repoId: "r1", path: repo.path, name: "shop-api", branch: null, isPrimary: true }] },
    terminals: [{ id: "t1", worktreeId: "w1", cwd: repo.path, title: "shop-api", panes: [{ id: "p1" }, { id: "p2" }] }],
    activeTabId: "t1",
    notes: { w1: "todo" },
    diffComments: {},
    confirmState: null,
  });
});
afterEach(cleanup);

describe("Remove repository", () => {
  it("says what will be lost, and Cancel removes nothing", async () => {
    render(<Sidebar />);
    fireEvent.click(screen.getByRole("button", { name: "Remove shop-api from AgentPanel" }));
    expect(useStore.getState().confirmState?.detail).toBe(
      "This stops 2 terminals and deletes 1 note. Your folder, code and git history are not changed.",
    );
    await act(async () => useStore.getState().resolveConfirm(false));
    expect(invoke).not.toHaveBeenCalledWith("remove_repository", expect.anything());
    expect(useStore.getState().repositories).toEqual([repo]);
    expect(useStore.getState().terminals).toHaveLength(1);
    expect(useStore.getState().notes).toEqual({ w1: "todo" });
  });

  it("does not leave the focus on the button that goes with the repository", async () => {
    let removed!: () => void;
    render(<><ConfirmDialog /><Sidebar /></>);
    const remove = screen.getByRole("button", { name: "Remove shop-api from AgentPanel" });
    await userEvent.click(remove);
    vi.mocked(invoke).mockImplementationOnce(() => new Promise<void>((resolve) => { removed = resolve; }));
    await userEvent.click(screen.getByRole("button", { name: "Stop terminals and remove" }));
    expect(remove).toHaveFocus();
    await act(async () => removed());
    expect(remove).not.toBeInTheDocument();
    // The first control in the sidebar: the session of the repository is gone too.
    await waitFor(() => expect(screen.getByRole("button", { name: "What the symbols mean" })).toHaveFocus());
  });
});
