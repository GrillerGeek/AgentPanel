// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { NotesPanel } from "./NotesPanel";
import { useStore } from "../state/store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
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

  it("renders nothing when there is no active worktree", () => {
    useStore.setState({ notesOpen: true, terminals: [], activeTabId: null });
    const { container } = render(<NotesPanel />);
    expect(container.firstChild).toBeNull();
  });
});
