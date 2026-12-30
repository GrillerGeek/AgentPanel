// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ActiveSessions } from "./ActiveSessions";
import { sessionStatusText, type AgentState } from "../state/activity";
import { useStore } from "../state/store";
import type { RemoteTarget, TerminalTab } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

const requestCloseSession = vi.fn();
const remote: RemoteTarget = { endpoint: { executable: "hc", session: "work" }, coreId: "c", machine: "devbox", machineId: "m", session: "dev" };

beforeEach(() => {
  requestCloseSession.mockReset();
  useStore.setState({ repositories: [], worktrees: {}, terminals: [], activeTabId: null, agentStatus: {}, unseenFinished: {}, requestCloseSession });
});
afterEach(cleanup);

describe("closing a session that doesn't ask", () => {
  const close = (name: string) => screen.getByRole("button", { name });
  beforeEach(() => {
    renderSessions({ branch: "a", repo: "api" }, { branch: "b", repo: "api" }, { branch: "c", repo: "api" });
    requestCloseSession.mockImplementation((id: string) =>
      useStore.setState((s) => ({ terminals: s.terminals.filter((t) => t.worktreeId !== id) })));
  });

  it("gives the focus to the session next to it", async () => {
    act(() => close("Close b in api").focus());
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: /^c api/ })).toHaveFocus();
    act(() => close("Close c in api").focus());
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: /^a api/ })).toHaveFocus();
  });

  it("leaves the focus where it is if that is elsewhere", async () => {
    const at = screen.getByRole("button", { name: /^a api/ });
    act(() => at.focus());
    act(() => close("Close b in api").click());
    await act(async () => {});
    expect(at).toHaveFocus();
  });
});

/** One session per entry; `tabs` lists how many panes each of its tabs has. */
function renderSessions(...sessions: { branch: string; repo: string; state?: AgentState; tabs?: number[]; tab?: Partial<TerminalTab> }[]) {
  const terminals: TerminalTab[] = [];
  const agentStatus: Record<string, AgentState> = {};
  for (const { branch, repo, state, tabs = [1], tab } of sessions) {
    const worktreeId = `${repo}/${branch}`;
    tabs.forEach((panes, i) => {
      const id = `${worktreeId}#${i}`;
      terminals.push({
        id, worktreeId, cwd: "/x", title: branch,
        panes: Array.from({ length: panes }, (_, p) => ({ id: `${id}.${p}` })), ...tab,
      });
    });
    if (state) agentStatus[`${worktreeId}#0.0`] = state;
  }
  const repos = [...new Set(sessions.filter((s) => !s.tab?.attachment).map((s) => s.repo))];
  useStore.setState({
    repositories: repos.map((name) => ({ id: name, path: `/${name}`, name, isGit: true, defaultBranch: null })),
    worktrees: Object.fromEntries(repos.map((repoId) => [repoId, sessions.filter((s) => s.repo === repoId).map(({ branch }) => (
      { id: `${repoId}/${branch}`, repoId, path: "/x", name: branch, branch, isPrimary: false }))])),
    terminals,
    agentStatus,
  });
  render(<ActiveSessions />);
}

const session = (name: RegExp) => screen.getByRole("button", { name });

describe("status in words", () => {
  it.each([["awaiting", "Needs your input"], ["running", "Working"], ["idle", "Idle"], ["exited", "Exited"],
           ["failed", "Failed"], ["disconnected", "Disconnected"], ["unknown", "No status"], ["finished", "Finished"], [null, "No status"]] as const)(
    "%s reads as %s", (s, text) => expect(sessionStatusText(s)).toBe(text));

  it("shows the status in the row and names the close button", () => {
    renderSessions({ branch: "main", repo: "shop-api", state: "awaiting" });
    expect(screen.getByText("Needs your input")).toBeVisible();
    expect(screen.getByRole("button", { name: "Close main in shop-api" })).toBeInTheDocument();
  });

  it("says Finished until the finish has been seen, in the tooltip too", () => {
    renderSessions({ branch: "main", repo: "shop-api", state: "idle", tabs: [1, 1] });
    act(() => useStore.setState({ unseenFinished: { "shop-api/main#0.0": true } }));
    expect(session(/^main .* Finished$/)).toHaveAttribute("title", "shop-api / main, 2 terminals — finished");
    act(() => useStore.getState().markSeen("shop-api/main#0"));
    expect(session(/^main .* Idle$/)).toBeInTheDocument();
  });

  it("is part of each session's name, also before any status is known", () => {
    renderSessions({ branch: "main", repo: "shop-api", state: "running" }, { branch: "feat/x", repo: "shop-api" });
    expect(session(/^main shop-api Working$/)).toBeInTheDocument();
    expect(session(/^feat\/x shop-api No status$/)).toBeInTheDocument();
  });
});

describe("terminal count", () => {
  it("is written out from two terminals, counting both halves of a split", () => {
    renderSessions(
      { branch: "one", repo: "shop-api" },
      { branch: "split", repo: "shop-api", tabs: [2] },
      { branch: "many", repo: "shop-api", tabs: [1, 2] },
    );
    expect(session(/^one/)).not.toHaveTextContent(/terminal/);
    expect(session(/^split/)).toHaveTextContent("shop-api, 2 terminals");
    expect(session(/^many/)).toHaveTextContent("shop-api, 3 terminals");
  });
});

describe("row", () => {
  it("has the full names in its tooltip", () => {
    renderSessions({ branch: "feat/a-very-long-branch-name", repo: "shop-api", state: "awaiting", tabs: [2] });
    expect(session(/^feat/)).toHaveAttribute("title", "shop-api / feat/a-very-long-branch-name, 2 terminals — waiting for input");
  });

  it("closes its own session, by keyboard too", async () => {
    renderSessions({ branch: "main", repo: "shop-api" }, { branch: "main", repo: "web-app" });
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Close main in shop-api" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(requestCloseSession).toHaveBeenCalledExactlyOnceWith("shop-api/main");
  });

  it("says Detach where the program keeps running", () => {
    renderSessions(
      { branch: "main", repo: "remote-api", tab: { remote } },
      { branch: "claude", repo: "imported", tab: { attachment: { machine: "buildbox", session: "agentpanel" } } },
    );
    expect(screen.getByRole("button", { name: "Detach main from remote-api" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Detach claude from buildbox" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Close/ })).toBeNull();
    expect(session(/^claude/)).toHaveAttribute("title", "claude\nbuildbox / agentpanel / /x");
  });
});

describe("what needs you", () => {
  const heading = () => screen.queryByRole("button", { name: /needs? you/ });

  it("counts sessions, not terminals", () => {
    renderSessions(
      { branch: "a", repo: "r", state: "awaiting", tabs: [2, 1] },
      { branch: "b", repo: "r", state: "failed" },
      { branch: "c", repo: "r", state: "idle" },
      { branch: "d", repo: "r", state: "disconnected" },
    );
    act(() => useStore.setState((s) => ({ agentStatus: { ...s.agentStatus, "r/a#0.1": "awaiting", "r/a#1.0": "awaiting" } })));
    expect(heading()).toHaveTextContent("2 need you");
    act(() => useStore.setState({ unseenFinished: { "r/c#0.0": true } }));
    expect(heading()).toHaveTextContent("3 need you");
  });

  it("says what a click does, and is not there when nothing needs you", () => {
    renderSessions({ branch: "a", repo: "r", state: "awaiting" });
    expect(heading()).toHaveAccessibleName("1 needs you: go to the next one");
    act(() => useStore.setState({ agentStatus: { "r/a#0.0": "running" } }));
    expect(heading()).toBeNull();
  });

  it("goes to each tab in list order, wraps, and drops a finish once seen", async () => {
    // Opened in turn: a, b, a again. The list shows a's tabs together.
    renderSessions({ branch: "a", repo: "r", tabs: [1, 1] }, { branch: "b", repo: "r" }, { branch: "c", repo: "r" });
    const [a0, a1, b, c] = useStore.getState().terminals;
    act(() => useStore.setState({
      terminals: [a0, b, a1, c], activeTabId: a0.id,
      agentStatus: { "r/a#1.0": "awaiting", "r/b#0.0": "idle", "r/c#0.0": "awaiting" },
      unseenFinished: { "r/b#0.0": true },
    }));
    expect(heading()).toHaveTextContent("3 need you");
    const visited = [];
    for (let i = 0; i < 4; i++) {
      await userEvent.click(heading()!);
      visited.push(useStore.getState().activeTabId);
    }
    expect(visited).toEqual([a1.id, b.id, c.id, a1.id]);
    expect(heading()).toHaveTextContent("2 need you");
  });

  it("keeps rows where they are when their state changes or they are used", () => {
    renderSessions({ branch: "a", repo: "r", state: "idle" }, { branch: "b", repo: "r", state: "idle" });
    const rows = () => screen.getAllByRole("button", { name: /^[ab] r/ }).map((el) => el.textContent![0]);
    act(() => useStore.setState({ agentStatus: { "r/b#0.0": "awaiting" }, activeTabId: "r/b#0" }));
    expect(rows()).toEqual(["a", "b"]);
  });
});
