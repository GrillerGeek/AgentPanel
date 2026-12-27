// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStore } from "./store";
import { invoke } from "@tauri-apps/api/core";
import type { HerdrRuntime, RemoteTarget, TerminalTab } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

const herdr: HerdrRuntime = { kind: "herdr", executable: "herdr-core", session: "agentpanel", key: "k" };
const remote: RemoteTarget = {
  endpoint: { executable: "herdr-core", session: "agentpanel" },
  coreId: "c", machine: "devbox", machineId: "m", session: null,
};
const t1: TerminalTab = {
  id: "t1", worktreeId: "/wt1", cwd: "/wt1", title: "feature", panes: [{ id: "p1" }, { id: "p2" }],
};
const s = () => useStore.getState();

beforeEach(() => {
  if (s().confirmState) s().resolveConfirm(false);
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(undefined);
  useStore.setState({
    repositories: [{ id: "r", name: "repo", path: "/wt1", isGit: true, defaultBranch: null }],
    worktrees: { r: [{ id: "/wt1", repoId: "r", path: "/wt1", name: "feature", branch: "feature", isPrimary: true }] },
    terminals: [t1],
    activeTabId: "t1",
    paneSessions: { p1: 7, p2: 8 },
    agentStatus: {},
    toasts: [],
    settings: { ...s().settings, confirmsDisabled: [] },
  });
});

describe("requestCloseTab", () => {
  it("asks when any pane is working, and keeps the tab on Cancel", async () => {
    useStore.setState({ agentStatus: { p1: "idle", p2: "running" } });
    const done = s().requestCloseTab("t1");
    expect(s().confirmState).toMatchObject({ danger: true, dontAskKey: "close-running-tab" });
    s().resolveConfirm(false);
    await done;
    expect(s().terminals).toHaveLength(1);
  });

  it("asks when a finished pane sits beside a working one", () => {
    useStore.setState({ agentStatus: { p1: "exited", p2: "running" } });
    void s().requestCloseTab("t1");
    expect(s().confirmState?.detail).toBe("An agent here is running — closing ends its session.");
  });

  it("names the tab as the tab bar does, and closes it when confirmed", async () => {
    useStore.setState({ terminals: [t1, { ...t1, id: "t2", panes: [{ id: "p3" }] }], agentStatus: { p3: "awaiting" } });
    const done = s().requestCloseTab("t2");
    expect(s().confirmState?.message).toBe('Close "Terminal 2"?');
    s().resolveConfirm(true);
    await done;
    expect(s().terminals.map((t) => t.id)).toEqual(["t1"]);
  });

  it("ignores a second request while the question is open", async () => {
    useStore.setState({ agentStatus: { p1: "awaiting" } });
    void s().requestCloseTab("t1");
    const first = s().confirmState;
    await s().requestCloseTab("t1");
    await s().requestClosePane("t1", "p2");
    await s().requestCloseSession("/wt1");
    expect(s().confirmState).toBe(first);
    expect(s().terminals).toEqual([t1]);
  });

  it("closes idle tabs without asking", async () => {
    useStore.setState({ agentStatus: { p1: "idle" } });
    await s().requestCloseTab("t1");
    expect(s().confirmState).toBeNull();
    expect(s().terminals).toHaveLength(0);
  });

  it("detaches attached and remote tabs without asking or stopping them", async () => {
    for (const extra of [{ attachment: { machine: "devbox", session: "default" } }, { remote }]) {
      const runtime = "remote" in extra ? { ...herdr, target: remote } : { ...herdr, attachOnly: true };
      useStore.setState({ terminals: [{ ...t1, ...extra, panes: [{ id: "p1", runtime }] }], agentStatus: { p1: "running" } });
      await s().requestCloseTab("t1");
      expect(s().confirmState).toBeNull();
      expect(s().terminals).toHaveLength(0);
    }
    expect(invoke).not.toHaveBeenCalledWith("herdr_terminate", expect.anything());
  });

  it("honours an earlier \"don't ask again\"", async () => {
    useStore.setState({ agentStatus: { p1: "running" }, settings: { ...s().settings, confirmsDisabled: ["close-running-tab"] } });
    await s().requestCloseTab("t1");
    expect(s().terminals).toHaveLength(0);
  });

  it("asks only the Herdr question when a pane never connected", async () => {
    useStore.setState({
      terminals: [{ ...t1, panes: [{ id: "p1" }, { id: "p2", runtime: herdr }] }],
      paneSessions: { p1: 7 },
      agentStatus: { p1: "running" },
    });
    await s().requestCloseTab("t1");
    expect(s().confirmState?.message).toBe("Forget unconnected panes in this tab?");
    s().resolveConfirm(true);
    await vi.waitFor(() => expect(s().terminals).toHaveLength(0));
    expect(s().confirmState).toBeNull();
  });
});

describe("requestClosePane", () => {
  it("asks about the working pane and closes only that one", async () => {
    useStore.setState({ agentStatus: { p1: "running" } });
    const done = s().requestClosePane("t1", "p1");
    expect(s().confirmState?.dontAskKey).toBe("close-running-tab");
    s().resolveConfirm(true);
    await done;
    expect(s().terminals[0].panes.map((p) => p.id)).toEqual(["p2"]);
  });

  it("closes an idle pane without asking, even beside a working one", async () => {
    useStore.setState({ agentStatus: { p1: "running", p2: "idle" } });
    await s().requestClosePane("t1", "p2");
    expect(s().confirmState).toBeNull();
    expect(s().terminals[0].panes.map((p) => p.id)).toEqual(["p1"]);
  });

  it("asks only the Herdr question for a pane that never connected", async () => {
    useStore.setState({
      terminals: [{ ...t1, panes: [{ id: "p1" }, { id: "p2", runtime: herdr }] }],
      paneSessions: { p1: 7 },
      agentStatus: { p2: "running" },
    });
    await s().requestClosePane("t1", "p2");
    expect(s().confirmState?.message).toBe("Forget this unconnected pane?");
  });
});

describe("requestCloseSession", () => {
  it("names the number of working agents and keeps every tab on Cancel", async () => {
    useStore.setState({
      terminals: [t1, { ...t1, id: "t2", panes: [{ id: "p3" }] }],
      agentStatus: { p1: "running", p2: "idle", p3: "awaiting" },
    });
    const done = s().requestCloseSession("/wt1");
    expect(s().confirmState).toMatchObject({
      message: 'Close all terminals in "feature"?',
      detail: "2 agents are still active here — closing ends their sessions. Your code isn't affected.",
      danger: true,
    });
    expect(s().confirmState?.dontAskKey).toBeUndefined();
    s().resolveConfirm(false);
    await done;
    expect(s().terminals).toHaveLength(2);
  });

  it("asks about working agents even after \"don't ask again\" for idle sessions", async () => {
    useStore.setState({ settings: { ...s().settings, confirmsDisabled: ["close-session"] }, agentStatus: { p1: "awaiting" } });
    void s().requestCloseSession("/wt1");
    expect(s().confirmState?.detail).toBe("1 agent is still active here — closing ends its session. Your code isn't affected.");
    s().resolveConfirm(false);
    useStore.setState({ agentStatus: { p1: "idle" } });
    await s().requestCloseSession("/wt1");
    expect(s().confirmState).toBeNull();
    expect(s().terminals).toHaveLength(0);
  });

  it("still asks when nothing is working, and closes when confirmed", async () => {
    const done = s().requestCloseSession("/wt1");
    expect(s().confirmState).toMatchObject({
      detail: "Ends the shell sessions in this worktree. Your code isn't affected.", danger: true, dontAskKey: "close-session",
    });
    s().resolveConfirm(true);
    await done;
    expect(s().terminals).toHaveLength(0);
    expect(invoke).toHaveBeenCalledWith("pty_close", { id: 7 });
  });

  it("detaches remote sessions without asking", async () => {
    useStore.setState({
      terminals: [{ ...t1, remote, panes: [{ id: "p1", runtime: { ...herdr, target: remote } }] }],
      agentStatus: { p1: "running" },
    });
    await s().requestCloseSession("/wt1");
    expect(s().confirmState).toBeNull();
    expect(s().terminals).toHaveLength(0);
    expect(invoke).toHaveBeenCalledWith("herdr_detach", { id: 7 });
  });
});
