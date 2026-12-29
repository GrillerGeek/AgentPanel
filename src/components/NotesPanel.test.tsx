// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { NotesPanel } from "./NotesPanel";
import { SidePanel } from "./SidePanel";
import { useStore, worktreeLabels } from "../state/store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../state/store", async (importOriginal) => {
  const store = await importOriginal<typeof import("../state/store")>();
  return { ...store, worktreeLabels: vi.fn(store.worktreeLabels) };
});
afterEach(cleanup);

function seed(open: boolean, notes: Record<string, string> = {}) {
  useStore.setState({
    notes,
    notesOpen: open,
    worktrees: {
      r1: [{ id: "wtA", repoId: "r1", path: "wtA", name: "alpha", branch: "alpha", isPrimary: true }],
    },
    terminals: [{ id: "tA", worktreeId: "wtA", cwd: ".", title: "Terminal", panes: [{ id: "pA" }] }],
    activeTabId: "tA",
  });
}

describe("NotesPanel", () => {
  it("renders nothing when closed", () => {
    seed(false);
    const { container } = render(<NotesPanel />);
    expect(container.firstChild).toBeNull();
  });

  it("shows the active session's note when open, with an accessible name", () => {
    seed(true, { wtA: "remember the migration" });
    render(<NotesPanel />);
    expect((screen.getByLabelText("Session notes") as HTMLTextAreaElement).value).toBe(
      "remember the migration",
    );
  });

  it("writes edits back to the active session's note", () => {
    seed(true, {});
    render(<NotesPanel />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "new note" } });
    expect(useStore.getState().notes.wtA).toBe("new note");
  });

  it("takes the focus where it opens over the terminal, and leaves it alone beside the terminal", () => {
    const terminal = document.body.appendChild(document.createElement("button"));
    terminal.focus();
    seed(true);
    render(<NotesPanel />);
    expect(terminal).toHaveFocus();
    cleanup();
    const narrow = document.head.appendChild(document.createElement("style"));
    narrow.textContent = ".notes-panel { position: absolute }";
    render(<NotesPanel />);
    expect(screen.getByRole("textbox")).toHaveFocus();
    narrow.remove();
    terminal.remove();
  });

  it("takes the focus itself where it opens over the terminal without a control", () => {
    const narrow = document.head.appendChild(document.createElement("style"));
    narrow.textContent = "aside { position: absolute }";
    render(<SidePanel name="Review" className="x">Reading changes…</SidePanel>);
    expect(screen.getByRole("complementary", { name: "Review" })).toHaveFocus();
    narrow.remove();
  });

  it("is titled Notes, with the branch beside it and in a tooltip", () => {
    seed(true);
    render(<NotesPanel />);
    expect(screen.getByText("Notes")).toBeInTheDocument();
    expect(screen.getByText("alpha")).toHaveAttribute("title", "alpha");
  });

  it("names an imported terminal as the session list does", () => {
    seed(true);
    useStore.setState({
      worktrees: {},
      terminals: [{
        id: "tA", worktreeId: "herdr:1", cwd: ".", title: "build box", panes: [{ id: "pA" }],
        attachment: { machine: "devbox", session: "work" } as never,
      }],
    });
    render(<NotesPanel />);
    expect(screen.getByText("build box")).toBeInTheDocument();
  });

  it("works out names only while open, and not again on unrelated updates", () => {
    seed(false);
    vi.mocked(worktreeLabels).mockClear();
    render(<NotesPanel />);
    act(() => useStore.setState({ worktrees: { ...useStore.getState().worktrees } }));
    expect(worktreeLabels).not.toHaveBeenCalled();
    act(() => useStore.setState({ notesOpen: true }));
    expect(screen.getByText("alpha")).toBeInTheDocument();
    const calls = vi.mocked(worktreeLabels).mock.calls.length;
    act(() => useStore.getState().setNote("wtA", "typing"));
    expect(screen.getByRole("textbox")).toHaveValue("typing");
    expect(worktreeLabels).toHaveBeenCalledTimes(calls);
  });

  it("renders nothing when there is no active worktree", () => {
    useStore.setState({ notesOpen: true, terminals: [], activeTabId: null });
    const { container } = render(<NotesPanel />);
    expect(container.firstChild).toBeNull();
  });
});
