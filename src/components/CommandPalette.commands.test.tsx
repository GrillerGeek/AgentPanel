// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CommandPalette } from "./CommandPalette";
import { Dialog } from "./Dialog";
import { Sidebar } from "./Sidebar";
import { useStore } from "../state/store";
import type { AgentState } from "../state/activity";
import type { Repository, Worktree } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const repo: Repository = { id: "r1", path: "/shop-api", name: "shop-api", isGit: true, defaultBranch: "main" };
const worktree = (name: string): Worktree =>
  ({ id: `/wt/${name}`, repoId: "r1", path: `/wt/${name}`, name, branch: name, isPrimary: name === "main" });
const noop = () => {};

/** One terminal in each named worktree, with its agent in that state. */
function setSessions(sessions: Record<string, AgentState>) {
  const names = Object.keys(sessions);
  useStore.setState({
    repositories: [repo],
    worktrees: { r1: names.map(worktree) },
    terminals: names.map((n) => ({ id: `t-${n}`, worktreeId: `/wt/${n}`, cwd: `/wt/${n}`, title: n, panes: [{ id: `p-${n}` }] })),
    activeTabId: names.length ? `t-${names[0]}` : null,
    agentStatus: Object.fromEntries(names.map((n) => [`p-${n}`, sessions[n]])),
  });
}

function openPalette({ sessions = { main: "idle" } }: { sessions?: Record<string, AgentState> } = {}) {
  setSessions(sessions);
  return render(<CommandPalette mode="commands" onClose={noop} onOpenSettings={noop} onOpenPrDashboard={noop} />);
}

const groupHeadings = () =>
  screen.queryAllByRole("group").map((g) => document.getElementById(g.getAttribute("aria-labelledby")!)!.textContent);
const input = () => screen.getByPlaceholderText("Jump to a worktree or run a command…");
const type = (text: string) => userEvent.type(input(), text);
const titles = (group: string) =>
  within(screen.getByRole("group", { name: group })).getAllByRole("option").map((o) => o.querySelector(".palette-title")!.textContent);

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn(); // jsdom has none
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  useStore.setState({ expanded: {}, unseenFinished: {}, prs: {}, statuses: {}, toasts: [], newWorktreeRequest: null });
  useStore.getState().updateSettings({ agentCommands: ["claude"], editorCommand: "code" });
});
afterEach(cleanup);

describe("groups", () => {
  it("starts with sessions, waiting first, and ends with themes", () => {
    openPalette({ sessions: { main: "idle", feat: "awaiting" } });
    expect(groupHeadings()).toEqual(["Sessions", "Actions", "Worktrees", "Themes"]);
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("feat");
  });

  it("puts a session with an unseen finish before the others, which keep their order", () => {
    setSessions({ main: "idle", a: "running", b: "idle" });
    useStore.setState({ unseenFinished: { "p-b": true } });
    render(<CommandPalette mode="commands" onClose={noop} onOpenSettings={noop} onOpenPrDashboard={noop} />);
    expect(titles("Sessions")).toEqual(["Go to b", "Go to main", "Go to a"]);
  });

  it("does not move rows when an agent changes while it is open", () => {
    openPalette({ sessions: { main: "idle", feat: "running" } });
    act(() => useStore.setState({ agentStatus: { "p-main": "idle", "p-feat": "awaiting" } }));
    expect(titles("Sessions")).toEqual(["Go to main", "Go to feat"]);
  });

  it("moves with the arrow keys in the order on screen", async () => {
    openPalette({ sessions: { main: "idle", feat: "awaiting" } });
    const options = screen.getAllByRole("option");
    for (const option of options.slice(0, 4)) {
      expect(input()).toHaveAttribute("aria-activedescendant", option.id);
      expect(option).toHaveAttribute("aria-selected", "true");
      await userEvent.keyboard("{ArrowDown}");
    }
  });

  it("keeps the groups in order while their matches are equally good", async () => {
    openPalette();
    await type("main");
    expect(groupHeadings().slice(0, 2)).toEqual(["Sessions", "Worktrees"]);
  });

  it("puts a group with a whole-word match before groups with only scattered letters", async () => {
    openPalette({ sessions: { "s-o-l-a-r": "idle" } });
    await type("solar");
    expect(groupHeadings()[0]).toBe("Themes");
    expect(input()).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0].id);
    expect(screen.getAllByRole("option")[0]).toHaveTextContent(/Solarized/);
  });

  it("leaves out themes that only share one of the words", async () => {
    openPalette();
    await type("light nord");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("No matches");
  });

  it("has no headings in quick open", () => {
    setSessions({ main: "idle" });
    render(<CommandPalette mode="files" onClose={noop} onOpenSettings={noop} onOpenPrDashboard={noop} />);
    expect(screen.queryAllByRole("group")).toHaveLength(0);
  });
});

describe("open in editor", () => {
  it("opens the active local worktree with the configured command", async () => {
    openPalette();
    await type("open in editor{Enter}");
    expect(invoke).toHaveBeenCalledWith("open_in_editor", { command: "code", path: "/wt/main" });
  });

  it("says why it could not", async () => {
    vi.mocked(invoke).mockRejectedValue("boom");
    vi.spyOn(console, "error").mockImplementation(noop);
    openPalette();
    await type("open in editor{Enter}");
    await waitFor(() => expect(useStore.getState().toasts.map((t) => t.message))
      .toContain('Couldn\'t run "code" — is it on your PATH?'));
    vi.mocked(console.error).mockRestore();
  });

  it("is not offered for a remote worktree", () => {
    setSessions({ main: "idle" });
    const remote = { machine: "linux" } as Worktree["remote"];
    useStore.setState({ worktrees: { r1: [{ ...worktree("main"), remote }] } });
    render(<CommandPalette mode="commands" onClose={noop} onOpenSettings={noop} onOpenPrDashboard={noop} />);
    expect(screen.queryByText("Open in editor")).toBeNull();
  });
});

describe("new worktree", () => {
  const listBranches = vi.fn().mockResolvedValue(["main"]);

  function Harness({ behind }: { behind?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open palette</button>
        <Sidebar />
        {behind && <Dialog title="Behind" onClose={noop}>text</Dialog>}
        {open && <CommandPalette mode="commands" onClose={() => setOpen(false)} onOpenSettings={noop} onOpenPrDashboard={noop} />}
      </>
    );
  }
  const nameField = () => screen.getByRole("textbox", { name: "New branch name" });
  async function choose() {
    await userEvent.click(screen.getByRole("button", { name: "Open palette" }));
    await type("new worktree shop{Enter}");
    expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull();
  }

  beforeEach(() => {
    useStore.setState({ repositories: [repo], worktrees: { r1: [worktree("main")] }, terminals: [], activeTabId: null, listBranches });
  });

  it("is offered for each git repository only", () => {
    useStore.setState({ repositories: [repo, { id: "r2", path: "/docs", name: "docs", isGit: false, defaultBranch: null }] });
    render(<CommandPalette mode="commands" onClose={noop} onOpenSettings={noop} onOpenPrDashboard={noop} />);
    expect(screen.getByText("New worktree in shop-api…")).toBeInTheDocument();
    expect(screen.queryByText("New worktree in docs…")).toBeNull();
  });

  it("is not offered while the repository's worktrees can't be read, as in the sidebar", () => {
    useStore.setState({ worktrees: { r1: [] }, repositoryErrors: { r1: "fatal: made up" } });
    const { rerender } = render(<CommandPalette mode="commands" onClose={noop} onOpenSettings={noop} onOpenPrDashboard={noop} />);
    expect(screen.queryByText("New worktree in shop-api…")).toBeNull();
    act(() => useStore.setState({ worktrees: { r1: [worktree("main")] } }));
    rerender(<CommandPalette mode="commands" onClose={noop} onOpenSettings={noop} onOpenPrDashboard={noop} />);
    expect(screen.getByText("New worktree in shop-api…")).toBeInTheDocument();
    useStore.setState({ repositoryErrors: {} });
  });

  it("expands the repository and focuses the branch name", async () => {
    render(<Harness />);
    await choose();
    await waitFor(() => expect(nameField()).toHaveFocus());
    expect(useStore.getState().expanded.r1).toBe(true);
    expect(useStore.getState().newWorktreeRequest).toBeNull();
  });

  it("focuses the field of a form that is already open", async () => {
    useStore.setState({ expanded: { r1: true } });
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "New worktree" }));
    await userEvent.type(nameField(), "half");
    await choose();
    await waitFor(() => expect(nameField()).toHaveFocus());
    expect(nameField()).toHaveValue("half");
  });

  it("clears a filter that hides the form", async () => {
    render(<Harness />);
    await userEvent.type(screen.getByRole("textbox", { name: "Filter repositories" }), "nothing");
    await userEvent.click(screen.getByRole("button", { name: "Uncommitted" }));
    await choose();
    await waitFor(() => expect(nameField()).toHaveFocus());
    expect(screen.getByRole("textbox", { name: "Filter repositories" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "Uncommitted" })).toHaveAttribute("aria-pressed", "false");
  });

  it("leaves the focus in a dialog that is still open", async () => {
    render(<Harness behind />);
    await choose();
    await waitFor(() => expect(nameField()).toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "Behind" })).toContainElement(document.activeElement as HTMLElement);
  });
});

describe("what Enter runs", () => {
  const actions = ["runAgentInActive", "duplicateActiveTerminal", "splitActiveTab", "setActiveWorktree"] as const;
  const real = Object.fromEntries(actions.map((n) => [n, useStore.getState()[n]]));
  const run = { runAgentInActive: vi.fn(), duplicateActiveTerminal: vi.fn(), splitActiveTab: vi.fn(), setActiveWorktree: vi.fn(), openSettings: vi.fn() };

  beforeEach(() => {
    for (const fn of Object.values(run)) fn.mockReset();
    const { openSettings: _, ...inStore } = run;
    useStore.setState(inStore);
    useStore.getState().updateSettings({ agentCommands: ["claude", "codex"] });
  });
  afterEach(() => useStore.setState(real));

  async function enter(query: string, repoName = "shop-api") {
    setSessions({ main: "idle", feat: "awaiting" });
    useStore.setState({ repositories: [{ ...repo, name: repoName }, { ...repo, id: "r2", name: "web-app" }] });
    render(<CommandPalette mode="commands" onClose={noop} onOpenSettings={run.openSettings} onOpenPrDashboard={noop} />);
    await type(`${query}{Enter}`);
  }

  it.each(["new terminal", "new term"])("opens a new terminal for %j", async (query) => {
    await enter(query);
    expect(run.duplicateActiveTerminal).toHaveBeenCalledOnce();
    expect(run.runAgentInActive).not.toHaveBeenCalled();
  });

  it.each(["new worktree", "new work", "worktree new"])("asks for a new worktree for %j", async (query) => {
    await enter(query);
    expect(useStore.getState().newWorktreeRequest).toBe("r1");
    expect(run.duplicateActiveTerminal).not.toHaveBeenCalled();
  });

  it("takes words from the title and the subtitle", async () => {
    await enter("web worktree");
    expect(useStore.getState().newWorktreeRequest).toBe("r2");
  });

  it("splits for split", async () => {
    await enter("split");
    expect(run.splitActiveTab).toHaveBeenCalledOnce();
  });

  it("starts claude for start claude", async () => {
    await enter("start claude");
    expect(run.runAgentInActive).toHaveBeenCalledWith("claude");
  });

  it.each(["shop-api", "settings-service"])("opens settings for settings, with a repository named %s", async (name) => {
    await enter("settings", name);
    expect(run.openSettings).toHaveBeenCalledOnce();
  });

  describe("with branches named like commands", () => {
    const branches = ["feat/worktree-new", "fix/terminal-new-tab", "feat/settings-page", "split"];
    async function enterAmong(query: string) {
      setSessions(Object.fromEntries(["main", ...branches].map((n) => [n, "idle"])));
      render(<CommandPalette mode="commands" onClose={noop} onOpenSettings={run.openSettings} onOpenPrDashboard={noop} />);
      await type(`${query}{Enter}`);
    }

    it.each([
      ["new worktree", () => expect(useStore.getState().newWorktreeRequest).toBe("r1")],
      ["new terminal", () => expect(run.duplicateActiveTerminal).toHaveBeenCalledOnce()],
      ["new term", () => expect(run.duplicateActiveTerminal).toHaveBeenCalledOnce()],
      ["settings", () => expect(run.openSettings).toHaveBeenCalledOnce()],
      ["sett", () => expect(run.openSettings).toHaveBeenCalledOnce()],
    ])("runs the command for %j", async (query, ran) => {
      await enterAmong(query);
      ran();
      expect(run.setActiveWorktree).not.toHaveBeenCalled();
    });

    it.each([
      ...branches.map((b) => [b, b]),
      ["settings-page", "feat/settings-page"],
      ["worktree-new", "feat/worktree-new"],
      ["terminal-new", "fix/terminal-new-tab"],
    ])("goes to the session for %j", async (query, branch) => {
      await enterAmong(query);
      expect(run.setActiveWorktree).toHaveBeenCalledWith(`/wt/${branch}`);
    });

    it("keeps the fixed order without a query", () => {
      setSessions({ main: "idle", "feat/settings-page": "awaiting" });
      render(<CommandPalette mode="commands" onClose={noop} onOpenSettings={noop} onOpenPrDashboard={noop} />);
      expect(groupHeadings()).toEqual(["Sessions", "Actions", "Worktrees", "Themes"]);
      expect(titles("Sessions")[0]).toBe("Go to feat/settings-page");
    });
  });
});

describe("Split and run", () => {
  const title = "Split and run quest-watch";
  const actions = () => titles("Actions");
  const change = (over: object) => act(() => useStore.setState((st) => ({ terminals: st.terminals.map((t) => ({ ...t, ...over })) })));
  beforeEach(() => useStore.getState().updateSettings({ sidePaneCommand: "quest-watch" }));
  afterEach(() => useStore.getState().updateSettings({ sidePaneCommand: "" }));

  it("splits the terminal and runs the command there, while a plain split stays the first for split", async () => {
    openPalette();
    await type("split");
    expect(actions().slice(0, 2)).toEqual(["Split: second terminal beside this one", title]);
    await userEvent.click(screen.getByText(title));
    expect(useStore.getState().terminals[0].panes[1].startupCommand).toBe("quest-watch");
  });

  it("is there only with a command, for a local terminal that isn't split", () => {
    openPalette();
    expect(actions()).toContain(title);
    change({ panes: [{ id: "a" }, { id: "b" }] });
    expect(actions()).not.toContain(title);
    const endpoint = { executable: "hc", session: "work" };
    change({ panes: [{ id: "a" }], remote: { endpoint, coreId: "c", machine: "box", machineId: "m", session: null } });
    expect(actions()).not.toContain(title);
    change({ remote: undefined });
    expect(actions()).toContain(title);
    act(() => useStore.getState().updateSettings({ sidePaneCommand: "" }));
    expect(actions().join()).not.toContain("Split and run");
  });
});
