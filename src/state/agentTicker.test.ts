// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notify } from "../lib/notify";
import type { TerminalTab } from "../types";
import {
  forgetPane, markAgentPane, noteExit, noteHerdrState, noteInput, noteOutput, noteProgramReport, noteRuntimeState, noteStartupCommand,
} from "./agentRuntime";
import { panesNeedAttention } from "./activity";
import { tickAgents } from "./agentTicker";
import { useStore } from "./store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../lib/notify", () => ({ notify: vi.fn().mockResolvedValue(undefined) }));

const START = 100_000;
const PANES = ["p1", "p2", "p3"];
const s = () => useStore.getState();
const tab = (n: number): TerminalTab =>
  ({ id: `t${n}`, worktreeId: "/wt1", cwd: "/wt1", title: `tab ${n}`, panes: [{ id: `p${n}` }] });
const alerts = () => s().toasts.map((t) => t.message);
const unseen = () => Object.keys(s().unseenFinished);
const type = (paneId: string, data: string) => noteInput(paneId, data, ["claude"], Date.now());

/** Let `seconds` pass, a tick at the end of each. `during` runs every 100 ms. */
const pass = (seconds: number, { focused = true, during = () => {} } = {}) => {
  for (let i = 0; i < seconds * 10; i++) {
    during();
    vi.setSystemTime(Date.now() + 100);
    if (i % 10 === 9) tickAgents(Date.now(), focused);
  }
};
const prints = (paneId: string) => ({ during: () => noteOutput(paneId, "x") });
/** A turn of an agent that doesn't report its status, up to the finish. */
const turn = (paneId: string, focused = true) => {
  type(paneId, "\r");
  pass(3, { focused, ...prints(paneId) });
  pass(6, { focused });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  vi.mocked(notify).mockClear();
  useStore.setState({
    repositories: [{ id: "r", name: "shop-api", path: "/wt1", isGit: true, defaultBranch: null }],
    worktrees: { r: [{ id: "/wt1", repoId: "r", path: "/wt1", name: "main", branch: "main", isPrimary: true }] },
    terminals: [tab(1), tab(2), tab(3)],
    activeTabId: "t3", agentStatus: {}, unseenFinished: {}, toasts: [],
    settings: { ...s().settings, notifications: true },
  });
});
afterEach(() => {
  vi.useRealTimers();
  PANES.forEach(forgetPane);
  tickAgents(0, true); // drops what was followed about them
});

describe("an agent that reports its status", () => {
  it("is not finished while a tool runs silently for 10 seconds", () => {
    noteProgramReport("p1", { state: "working", app: "claude" });
    type("p1", "fix it\r");
    pass(3, prints("p1"));
    pass(10);
    expect(alerts()).toEqual([]);
    noteOutput("p1", "done");
    noteProgramReport("p1", { state: "done", app: "claude" });
    pass(1);
    expect(alerts()).toEqual(["claude finished in shop-api / main"]);
    expect(s().toasts[0].focusTabId).toBe("t1");
    expect(notify).toHaveBeenCalledExactlyOnceWith("AgentPanel", "claude finished in shop-api / main");
  });

  it("is never finished by timing, also when its report goes stale", () => {
    noteProgramReport("p1", { state: "working", app: "claude" });
    turn("p1");
    pass(65);
    expect(s().agentStatus.p1).toBe("idle");
    turn("p1");
    expect(alerts()).toEqual([]);
    expect(unseen()).toEqual([]);
  });

  it("does not bring up a finish that was in view", () => {
    useStore.setState({ activeTabId: "t1" });
    noteProgramReport("p1", { state: "done" });
    pass(1);
    s().setActiveTab("t2");
    pass(3);
    expect(unseen()).toEqual([]);
    expect(alerts()).toEqual([]);
  });

  it("says nothing when the user saw it report done and left within the second", () => {
    useStore.setState({ activeTabId: "t1" });
    pass(1);
    noteProgramReport("p1", { state: "done" });
    s().setActiveTab("t2");
    pass(3);
    expect(alerts()).toEqual([]);
    expect(unseen()).toEqual([]);
    noteProgramReport("p1", { state: "working" });
    noteProgramReport("p1", { state: "done" });
    pass(1);
    expect(unseen()).toEqual(["p1"]);
  });

  it("is still finished, by name, when it quits right after", () => {
    noteProgramReport("p1", { state: "done", app: "demo" });
    noteProgramReport("p1", { state: "clear" });
    noteProgramReport("p2", { state: "done", app: "demo" });
    noteProgramReport("p2", { state: "clear" });
    noteExit("p2", 0); // its shell too
    pass(2);
    expect(alerts()).toEqual(Array(2).fill("demo finished in shop-api / main"));
  });

  it("alerts once for a redrawn question after its report went stale", () => {
    noteOutput("p1", "x");
    noteProgramReport("p1", { state: "working", app: "claude" });
    pass(62);
    for (let i = 0; i < 3; i++) {
      noteOutput("p1", "Do you want to proceed?");
      tickAgents(Date.now(), true);
      pass(1);
    }
    expect(alerts()).toEqual(["claude needs your input in shop-api / main"]);
  });

  it("asks again each time it reports a new question", () => {
    for (const state of ["blocked", "working", "blocked"] as const) {
      noteProgramReport("p1", { state, app: "claude" });
      pass(10);
    }
    expect(alerts()).toEqual(Array(2).fill("claude needs your input in shop-api / main"));
  });

  it("alerts about waiting at most once in 10 seconds, however often its reports change", () => {
    let blocked = false;
    for (let i = 0; i < 30; i++) {
      blocked = !blocked;
      noteProgramReport("p1", { state: blocked ? "blocked" : "working", app: "claude" });
      pass(1);
    }
    expect(alerts()).toEqual(Array(3).fill("claude needs your input in shop-api / main"));
  });

  it("alerts later for a question that comes too soon, unless it was dealt with or seen", () => {
    const report = (state: "blocked" | "working") => noteProgramReport("p1", { state, app: "claude" });
    const askTwice = () => { report("blocked"); pass(2); report("working"); pass(2); report("blocked"); pass(4); };
    askTwice();
    expect(alerts()).toHaveLength(1);
    pass(4);
    expect(alerts()).toHaveLength(2);
    report("working");
    pass(12);
    askTwice();
    report("working");
    pass(12);
    expect(alerts()).toHaveLength(3);
    askTwice();
    s().setActiveTab("t1");
    pass(1);
    s().setActiveTab("t3");
    pass(12);
    expect(alerts()).toHaveLength(4);
  });

  it("alerts once when it reports an error, until it fails again", () => {
    const failed = "claude reported an error in shop-api / main";
    noteProgramReport("p1", { state: "error", app: "claude" });
    pass(5);
    expect(alerts()).toEqual([failed]);
    noteProgramReport("p1", { state: "working" });
    pass(2);
    noteProgramReport("p1", { state: "error" });
    pass(2);
    expect(alerts()).toEqual([failed, failed]);
    s().setActiveTab("t1");
    noteProgramReport("p1", { state: "working" });
    pass(2);
    noteProgramReport("p1", { state: "error" });
    pass(2);
    expect(alerts()).toHaveLength(2);
  });
});

describe("an agent that does not report", () => {
  beforeEach(() => PANES.forEach((id) => markAgentPane(id, "claude --resume")));

  it("finishes once per Enter, with no repeats on later ticks", () => {
    turn("p1");
    expect(alerts()).toEqual(["claude finished in shop-api / main"]);
    pass(30);
    expect(alerts()).toHaveLength(1);
    turn("p1");
    expect(alerts()).toHaveLength(2);
  });

  it("finishes once more when it works again after a silent step", () => {
    const finished = "claude finished in shop-api / main";
    type("p1", "\r");
    pass(3, prints("p1"));
    pass(10);
    expect(alerts()).toEqual([finished]);
    expect(unseen()).toEqual(["p1"]);
    pass(4, prints("p1"));
    expect(unseen()).toEqual([]);
    pass(1, prints("p1"));
    pass(6);
    expect(alerts()).toEqual([finished, finished]);
    expect(unseen()).toEqual(["p1"]);
  });

  it("stays finished while it only repaints, gets focus or echoes typing", () => {
    turn("p1");
    for (const input of [undefined, "\x1b[I", "x"]) {
      if (input) type("p1", input);
      noteOutput("p1", "x");
      pass(8);
      expect(unseen()).toEqual(["p1"]);
    }
    pass(5, { during: () => { type("p1", "x"); noteOutput("p1", "x"); } });
    pass(8);
    expect(unseen()).toEqual(["p1"]);
    expect(alerts()).toHaveLength(1);
  });

  it("is not finished by a long prompt that was not sent", () => {
    const typing = { during: () => { type("p1", "x"); noteOutput("p1", "x"); } };
    pass(20, typing);
    pass(10);
    // Also not after an Enter that led to nothing, such as a slash command.
    type("p1", "\r");
    noteOutput("p1", "ok");
    pass(8);
    pass(20, typing);
    pass(10);
    expect(alerts()).toEqual([]);
    expect(unseen()).toEqual([]);
  });

  it("finishes after a menu was answered with a digit", () => {
    type("p1", "go\r");
    pass(3, prints("p1"));
    noteOutput("p1", "Do you want to proceed?");
    pass(5);
    expect(alerts()).toEqual(["claude needs your input in shop-api / main"]);
    type("p1", "1");
    pass(4, prints("p1"));
    pass(6);
    expect(alerts()).toEqual(["claude needs your input in shop-api / main", "claude finished in shop-api / main"]);
  });

  it.each([["a digit", ["1"]], ["y and Enter", ["y", "\r"]], ["a word", ["y", "e", "s", "\r"]]])(
    "does not take a question answered with %s for a new one when the work pauses", (_, keys) => {
      turn("p1"); // this finish uses up the Enter
      noteOutput("p1", "Do you want to proceed? (y/n)");
      pass(2);
      keys.forEach((key) => type("p1", key));
      noteOutput("p1", "ok");
      pass(3);
      expect(s().agentStatus.p1).toBe("idle");
      pass(3, prints("p1"));
      pass(6);
      expect(alerts()).toEqual(["claude finished", "claude needs your input", "claude finished"].map((a) => `${a} in shop-api / main`));
    });

  it("does not finish after a menu that came before the first prompt", () => {
    for (const keys of [["1"], ["1", "\r"], ["\r"], ["y", "\r"], ["p"], ["y", "e", "s", "\r"], ["yes\r"], ["always\r"], ["\x1b"]]) {
      noteOutput("p1", "Do you want to trust this folder?\r\n❯ 1. Yes");
      pass(2);
      keys.forEach((key) => type("p1", key));
      pass(4, prints("p1"));
      pass(6);
    }
    expect(alerts()).not.toContain("claude finished in shop-api / main");
    turn("p1");
    expect(alerts()).toContain("claude finished in shop-api / main");
  });

  it.each(["1", "p"])("follows a second question, answered with %s, after Escape on the first", (key) => {
    type("p1", "\r");
    noteOutput("p1", "Do you want to proceed?");
    pass(2);
    type("p1", "\x1b");
    pass(10, prints("p1"));
    noteOutput("p1", "Do you want to proceed?");
    pass(2);
    expect(alerts()).toEqual(Array(2).fill("claude needs your input in shop-api / main"));
    type("p1", key);
    noteOutput("p1", "ok");
    pass(3, prints("p1"));
    pass(10);
    expect(alerts().slice(2)).toEqual(["claude finished in shop-api / main"]);
  });

  it("finishes a short answer while the mouse moves over it", () => {
    useStore.setState({ activeTabId: "t1" });
    type("p1", "\r");
    pass(1, { during: () => { type("p1", "\x1b[<35;12;7M"); noteOutput("p1", "x"); } });
    s().setActiveTab("t2");
    pass(1, prints("p1"));
    pass(8);
    expect(alerts()).toEqual(["claude finished in shop-api / main"]);
  });

  it("finishes the first prompt after a menu that a digit answered", () => {
    noteOutput("p1", "❯ 1. Yes");
    pass(2);
    ["1", "g", "o", "\r"].forEach((key) => type("p1", key));
    pass(3, prints("p1"));
    pass(6);
    expect(alerts()).toContain("claude finished in shop-api / main");
  });

  it("is not finished by Escape at a question, nor by a prompt typed after it", () => {
    turn("p1");
    noteOutput("p1", "Do you want to proceed?");
    pass(2);
    type("p1", "\x1b");
    pass(4, prints("p1"));
    type("p1", "1");
    pass(4, prints("p1"));
    pass(6);
    expect(alerts().filter((a) => a.includes("finished"))).toHaveLength(1);
  });

  it.each([
    ["tab", true, () => s().setActiveTab("t2")], ["window", false, () => tickAgents(Date.now(), false)],
  ] as const)("says nothing after the user watched it stop and left the %s", (_, focused, leave) => {
    useStore.setState({ activeTabId: "t1" });
    type("p1", "\r");
    pass(3, prints("p1"));
    leave();
    type("p1", "\x1b[O"); // the agent hears of it, and repaints
    noteOutput("p1", "x");
    pass(8, { focused });
    expect(alerts()).toEqual([]);
    expect(unseen()).toEqual([]);
  });

  it("alerts when the user left while it was still printing", () => {
    useStore.setState({ activeTabId: "t1" });
    type("p1", "\r");
    pass(3, prints("p1"));
    s().setActiveTab("t2");
    pass(1, prints("p1"));
    pass(6);
    expect(alerts()).toEqual(["claude finished in shop-api / main"]);
  });

  it("alerts once for a question that keeps being redrawn, and again after an answer", () => {
    const redraw = () => { noteOutput("p1", "Do you want to proceed?"); pass(1); };
    for (let i = 0; i < 3; i++) { redraw(); noteOutput("p1", ""); tickAgents(Date.now(), true); }
    expect(alerts()).toHaveLength(1);
    type("p1", "1");
    noteOutput("p1", "");
    tickAgents(Date.now(), true);
    pass(10);
    redraw();
    expect(alerts()).toHaveLength(2);
  });

  it("alerts once for a question that is still there when ticks come late, as after sleep", () => {
    noteOutput("p1", "Do you want to proceed?");
    pass(1);
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(Date.now() + 60_000);
      tickAgents(Date.now(), false);
    }
    expect(alerts()).toEqual(["claude needs your input in shop-api / main"]);
  });

  it("alerts for a new question once output has pushed the last one away", () => {
    noteOutput("p1", "Do you want to proceed?");
    pass(2);
    pass(12, { during: () => noteOutput("p1", "line\r\n") });
    expect(alerts()).toHaveLength(1);
    noteOutput("p1", "Do you want to proceed?\r\n❯ 1. Yes");
    pass(2);
    expect(alerts()).toEqual(Array(2).fill("claude needs your input in shop-api / main"));
  });

  it("alerts for each of several that finish in the same second", () => {
    useStore.setState({ activeTabId: null });
    PANES.forEach((id) => type(id, "\r"));
    pass(3, { during: () => PANES.forEach((id) => noteOutput(id, "x")) });
    pass(20);
    expect(s().toasts.map((t) => t.focusTabId)).toEqual(["t1", "t2", "t3"]);
    expect(unseen()).toEqual(PANES);
  });
});

describe("the window in the background", () => {
  it("alerts for the active tab, until the window has focus again", () => {
    noteProgramReport("p3", { state: "working", app: "claude" });
    pass(1, { focused: false });
    noteProgramReport("p3", { state: "blocked", app: "claude" });
    pass(2, { focused: false });
    expect(alerts()).toEqual(["claude needs your input in shop-api / main"]);
    noteProgramReport("p3", { state: "done", app: "claude" });
    pass(2, { focused: false });
    expect(alerts()).toHaveLength(2);
    expect(unseen()).toEqual(["p3"]);
    tickAgents(Date.now(), true);
    expect(unseen()).toEqual([]);
  });
});

describe("Herdr", () => {
  it("finishes once per change to done, and not on idle", () => {
    for (const state of ["working", "idle", "working"]) { noteHerdrState("p1", state); pass(6, prints("p1")); }
    pass(6);
    expect(alerts()).toEqual([]);
    noteHerdrState("p1", "done");
    noteHerdrState("p1", "idle");
    pass(3);
    expect(alerts()).toEqual(["An agent finished in shop-api / main"]);
    noteHerdrState("p1", "working");
    noteHerdrState("p1", "done");
    pass(1);
    noteHerdrState("p1", "done");
    pass(3);
    expect(alerts()).toHaveLength(2);
  });

  it("alerts once for an error", () => {
    noteHerdrState("p1", "working");
    pass(1);
    noteHerdrState("p1", "error");
    pass(5);
    expect(alerts()).toEqual(["An agent reported an error in shop-api / main"]);
  });
});

describe("exits", () => {
  it("alerts for a pane that ran an agent, by name", () => {
    markAgentPane("p1", "claude");
    noteOutput("p2", "$ ");
    pass(2);
    noteExit("p1", 0);
    noteExit("p2", 0);
    pass(3);
    expect(alerts()).toEqual(["claude exited in shop-api / main"]);
    expect(unseen()).toEqual(["p1"]);
  });

  it("marks an agent's exit as unseen once, until the tab is shown", () => {
    markAgentPane("p1", "claude");
    pass(1);
    noteExit("p1", 0);
    pass(1);
    expect(unseen()).toEqual(["p1"]);
    s().setActiveTab("t1");
    s().setActiveTab("t3");
    pass(3);
    expect(unseen()).toEqual([]);
  });

  it("does not mark or alert about an exit the user saw before leaving within the second", () => {
    markAgentPane("p1", "claude");
    s().setActiveTab("t1");
    pass(1);
    noteExit("p1", 0);
    s().setActiveTab("t3");
    pass(3);
    expect(unseen()).toEqual([]);
    expect(alerts()).toEqual([]);
  });
});

describe("unseenFinished", () => {
  const finish = (paneId: string) => { noteProgramReport(paneId, { state: "working" }); noteProgramReport(paneId, { state: "done" }); pass(1); };

  it("is kept with notifications off, which only stops the alerts", () => {
    s().updateSettings({ notifications: false });
    finish("p1");
    expect(unseen()).toEqual(["p1"]);
    expect(alerts()).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("ends when the agent works or asks again", () => {
    noteOutput("p1", "x");
    for (const state of ["working", "blocked"] as const) {
      finish("p1");
      noteProgramReport("p1", { state });
      pass(1);
      expect(unseen()).toEqual([]);
    }
  });

  it("ends when the tab is shown, by any route", () => {
    for (const show of [() => s().setActiveTab("t1"), () => s().setActiveWorktree("/wt2")]) {
      useStore.setState({ activeTabId: "t3", terminals: [{ ...tab(1), worktreeId: "/wt2" }, tab(2), tab(3)] });
      finish("p1");
      finish("p2");
      show();
      expect(unseen()).toEqual(["p2"]);
    }
  });

  it("leaves nothing behind for a closed pane, tab or session", async () => {
    useStore.setState({ terminals: [{ ...tab(1), panes: [{ id: "p1" }, { id: "p2" }] }, tab(3)] });
    finish("p1");
    finish("p2");
    s().closePane("t1", "p1");
    expect(unseen()).toEqual(["p2"]);
    pass(2);
    expect(unseen()).toEqual(["p2"]);
    await s().closeWorktreeTerminals("/wt1");
    expect(unseen()).toEqual([]);
  });
});

it("names the tab when there is no repository and branch", () => {
  useStore.setState({ worktrees: {} });
  noteRuntimeState("p1", "awaiting");
  pass(1);
  expect(alerts()).toEqual(["An agent needs your input in tab 1"]);
});

describe("the agent command saved with the session", () => {
  const KEY = "agentpanel.session";
  const pane = (n = 0) => s().terminals[n].panes[0];
  /** Close the app and open it again: only what was saved is left. */
  const reopenApp = () => {
    window.dispatchEvent(new Event("beforeunload"));
    PANES.forEach(forgetPane);
    useStore.setState({ terminals: [], activeTabId: null, agentStatus: {}, unseenFinished: {} });
    s().restoreSession();
  };
  beforeEach(() => {
    localStorage.clear();
    s().restoreSession(); // from here on the session is saved
  });

  it("is the configured one, not the name a program gave itself", () => {
    markAgentPane("p1", "claude --verbose");
    noteProgramReport("p1", { state: "working", app: "rm -rf" });
    noteProgramReport("p2", { state: "working", app: "rm -rf" });
    pass(1);
    expect(pane(0).lastAgentCommand).toBe("claude --verbose");
    expect(pane(1).lastAgentCommand).toBeUndefined();
  });

  it("goes when the agent quits or the shell exits", () => {
    markAgentPane("p1", "claude");
    markAgentPane("p2", "codex");
    pass(1);
    expect([pane(0).lastAgentCommand, pane(1).lastAgentCommand]).toEqual(["claude", "codex"]);
    noteProgramReport("p1", { state: "clear" });
    noteExit("p2", 0);
    pass(1);
    expect([pane(0).lastAgentCommand, pane(1).lastAgentCommand]).toEqual([undefined, undefined]);
    reopenApp();
    expect([pane(0).stopped, pane(1).stopped]).toEqual([undefined, undefined]);
  });

  it.each([
    ["the app closes", () => { window.dispatchEvent(new Event("beforeunload")); }],
    ["the window is hidden", () => {
      const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      visibility.mockRestore();
    }],
  ])("includes an agent started just before %s", (_, leave) => {
    markAgentPane("p1", "claude"); // no tick after this
    leave();
    expect(localStorage.getItem(KEY)).toContain('"p1":"claude"');
  });

  it("is not lost when the shells end first as the app closes", () => {
    markAgentPane("p1", "claude");
    pass(1);
    noteExit("p1", 0);
    reopenApp();
    expect(pane()).toMatchObject({ stopped: true, lastAgentCommand: "claude" });
  });

  it("changes nothing on a tick without news", () => {
    markAgentPane("p1", "claude");
    pass(1);
    const { terminals } = s();
    pass(5, prints("p1"));
    expect(s().terminals).toBe(terminals);
  });

  it("is not kept for a Herdr pane, whose program keeps running", () => {
    const runtime = { kind: "herdr" as const, executable: "hc", session: "work", key: "k" };
    useStore.setState({ terminals: [{ ...tab(1), panes: [{ id: "p1", runtime }] }], activeTabId: "t1" });
    markAgentPane("p1", "claude");
    pass(1);
    expect(pane().lastAgentCommand).toBeUndefined();
    reopenApp();
    expect(pane().stopped).toBeUndefined();
  });

  it("is offered after a restart, and again after the next if nobody dealt with it", () => {
    markAgentPane("p1", "claude --verbose");
    pass(1);
    for (let i = 0; i < 2; i++) {
      reopenApp();
      noteOutput("p1", "$ ");
      pass(3);
      expect(pane()).toMatchObject({ stopped: true, lastAgentCommand: "claude --verbose" });
    }
    s().dismissStopped("p1");
    reopenApp();
    expect(pane().stopped).toBeUndefined();
    expect(localStorage.getItem(KEY)).not.toContain("claude");
  });

  it("raises no alert and needs nobody in a restored tab", () => {
    markAgentPane("p1", "claude");
    pass(1);
    reopenApp();
    pass(5, { focused: false, ...prints("p1") });
    pass(10, { focused: false });
    expect(alerts()).toEqual([]);
    expect(unseen()).toEqual([]);
    expect(s().agentStatus.p1).toBe("idle");
  });

  it("follows an agent that was started another way, which ends the offer", () => {
    markAgentPane("p1", "claude");
    markAgentPane("p2", "claude");
    pass(1);
    reopenApp();
    type("p1", "claude\r");
    noteProgramReport("p2", { state: "idle", app: "claude" });
    pass(1);
    expect(pane(0)).toMatchObject({ lastAgentCommand: "claude", stopped: undefined });
    expect(pane(1)).toMatchObject({ lastAgentCommand: undefined, stopped: undefined });
  });
});

it("says nothing about a startup command that redraws, asks, reports and ends out of view", () => {
  useStore.setState({ terminals: [{ ...tab(1), panes: [{ id: "p1" }, { id: "p2", startupCommand: "quest-watch" }] }, tab(3)] });
  noteStartupCommand("p2");
  const quiet = () => {
    expect(s().agentStatus.p2).toBe("idle");
    expect(panesNeedAttention(["p1", "p2"], s().agentStatus, s().unseenFinished)).toBe(false);
    expect(s().terminals[0].panes[1].lastAgentCommand).toBeUndefined();
  };
  pass(5, { during: () => noteOutput("p2", "\x1b[H\x1b[2Jquest 3/7. Continue? (y/n)") });
  quiet();
  pass(6);
  quiet();
  for (const state of ["working", "blocked", "done"] as const) {
    noteProgramReport("p2", { state, app: "quest-watch" });
    pass(2);
    quiet();
  }
  noteExit("p2", 0);
  pass(2);
  expect(alerts()).toEqual([]);
  expect(unseen()).toEqual([]);
});
