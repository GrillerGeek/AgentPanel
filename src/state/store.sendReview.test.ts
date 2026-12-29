// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { reviewTargets, useStore } from "./store";
import { invoke } from "@tauri-apps/api/core";
import { registerPaneWriter, unregisterPaneWriter } from "../lib/paneWriters";
import { composeReviewPrompt } from "../lib/reviewPrompt";
import type { HerdrRuntime, TerminalTab } from "../types";
import {
  forgetPane, isAgentPane, markAgentPane, noteExit, noteStarted, noteHerdrState, noteOutput, noteProgramReport, noteRuntimeState,
} from "./agentRuntime";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const NOW = 1_000_000;
const PANES = ["p1", "p2", "p3"];
const writerSpy = vi.fn();
const s = () => useStore.getState();
const herdr: HerdrRuntime = { kind: "herdr", executable: "hc", session: "work", key: "k" };
const tab = (over: Partial<TerminalTab> = {}): TerminalTab =>
  ({ id: "t1", worktreeId: "/wt1", cwd: "/wt1", title: "b", panes: [{ id: "p1" }], ...over });
const addComment = (body = "fix this") => s().addDiffComment("/wt1", { file: "a.ts", line: 4, code: "x", body });
const send = (paneId = "p1") => s().sendReviewToAgent("/wt1", paneId);
/** Start an agent and let it get ready. */
const runAgent = (paneId: string, command: string) => { markAgentPane(paneId, command); noteStarted(paneId); };
const lastToast = () => s().toasts.at(-1);
/** What the system says about which program is in front in every terminal. */
const inFront = (busy: boolean | null) =>
  vi.mocked(invoke).mockImplementation(async (c) => (c === "pty_foreground_busy" ? busy : undefined));
const question = () => vi.waitFor(() => {
  const request = s().confirmState;
  if (!request) throw new Error("no question yet");
  return request;
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.mocked(invoke).mockReset();
  inFront(true);
  writerSpy.mockReset();
  registerPaneWriter("p1", writerSpy);
  useStore.setState({
    repositories: [],
    worktrees: {},
    diffComments: {},
    toasts: [],
    terminals: [tab()],
    activeTabId: "t1",
    diffOpen: true,
    confirmState: null,
    paneSessions: { p1: 7 },
  });
});
afterEach(() => {
  if (s().confirmState) s().resolveConfirm(false);
  for (const id of PANES) { forgetPane(id); unregisterPaneWriter(id); }
  vi.useRealTimers();
});

describe("reviewTargets", () => {
  const ids = (worktreeId = "/wt1") => reviewTargets(s(), worktreeId).map((t) => t.paneId);

  it("never offers a plain shell", () => {
    noteOutput("p1", "$ ");
    expect(ids()).toEqual([]);
    runAgent("p1", "claude");
    expect(ids()).toEqual(["p1"]);
  });

  it("offers agents in any tab or split of this worktree, and of no other", () => {
    useStore.setState({
      terminals: [
        tab({ panes: [{ id: "p1" }, { id: "p2" }] }),
        tab({ id: "t2", worktreeId: "/wt2", panes: [{ id: "p3" }] }),
      ],
    });
    runAgent("p2", "codex");
    runAgent("p3", "claude");
    expect(reviewTargets(s(), "/wt1")).toEqual([{ paneId: "p2", tabId: "t1", label: "b", agent: "codex", state: "idle", starting: false }]);
  });

  it("names tabs as the tab bar does, and tells two agents in one tab apart", () => {
    useStore.setState({
      repositories: [{ id: "r1", name: "repo", path: "/r", isGit: true, defaultBranch: null }],
      worktrees: { r1: [{ id: "/wt1", repoId: "r1", path: "/wt1", name: "b", branch: "b", isPrimary: false }] },
      terminals: [tab({ panes: [{ id: "p1" }, { id: "p2" }] }), tab({ id: "t2", title: "b · claude", panes: [{ id: "p3" }] })],
    });
    for (const id of PANES) runAgent(id, "claude");
    expect(reviewTargets(s(), "/wt1").map((t) => t.label)).toEqual(["Terminal, left", "Terminal, right", "claude"]);
  });

  it("offers a Herdr pane once its agent is known, and not while disconnected", () => {
    useStore.setState({ terminals: [tab({ panes: [{ id: "p1", runtime: herdr }] })] });
    noteRuntimeState("p1", "unknown");
    noteHerdrState("p1", null);
    expect(ids()).toEqual([]);
    noteHerdrState("p1", "working");
    expect(reviewTargets(s(), "/wt1")[0]).toMatchObject({ paneId: "p1", state: "running" });
    noteRuntimeState("p1", "disconnected");
    expect(ids()).toEqual([]);
  });

  it("drops a pane whose agent quit or whose shell exited", () => {
    noteProgramReport("p1", { state: "idle", app: "claude" });
    expect(ids()).toEqual(["p1"]);
    noteProgramReport("p1", { state: "clear" });
    expect(ids()).toEqual([]);
    runAgent("p1", "claude");
    noteExit("p1", 0);
    expect(ids()).toEqual([]);
  });
});

describe("sendReviewToAgent", () => {
  it("pastes the composed prompt, unmodified, and never writes to the terminal directly", async () => {
    runAgent("p1", "claude");
    addComment();
    await send();
    expect(writerSpy).toHaveBeenCalledExactlyOnceWith(composeReviewPrompt(s().diffComments["/wt1"]));
    expect(writerSpy.mock.calls[0][0]).toContain("fix this");
    expect(vi.mocked(invoke).mock.calls).toEqual([["pty_foreground_busy", { id: 7 }]]);
  });

  it("does not submit, says to press Enter, and keeps the comments and the panel", async () => {
    runAgent("p1", "claude");
    addComment();
    addComment("and this");
    await send();
    expect(writerSpy.mock.calls[0][0]).not.toMatch(/[\r\n]$/);
    expect(lastToast()).toMatchObject({ kind: "info", message: "Inserted 2 comments. Press Enter in the terminal to send them." });
    expect(s().diffComments["/wt1"]).toHaveLength(2);
    expect(s().diffOpen).toBe(true);
  });

  it("goes to the chosen pane, shows its tab and focuses it", async () => {
    const [write, focus] = [vi.fn(), vi.fn()];
    registerPaneWriter("p3", write, { focus });
    useStore.setState({ terminals: [tab(), tab({ id: "t2", panes: [{ id: "p2" }, { id: "p3" }] })], paneSessions: { p1: 7, p3: 9 } });
    runAgent("p1", "claude");
    runAgent("p3", "codex");
    addComment();
    await send("p3");
    expect(write).toHaveBeenCalledOnce();
    expect(writerSpy).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("pty_foreground_busy", { id: 9 });
    expect(s().activeTabId).toBe("t2");
    await vi.waitFor(() => expect(focus).toHaveBeenCalled());
  });

  describe("keeping track of what was sent", () => {
    const comments = () => s().diffComments["/wt1"];
    beforeEach(() => runAgent("p1", "claude"));

    it("sends each comment once", async () => {
      addComment("one"); await send(); addComment("two"); await send();
      expect(writerSpy.mock.calls[1][0]).toContain("two");
      expect(writerSpy.mock.calls[1][0]).not.toContain("one");
      expect(comments().map((c) => c.sentAt)).toEqual([NOW, NOW]);
      await send();
      expect(writerSpy).toHaveBeenCalledTimes(2);
      expect(lastToast()?.message).toBe("No review comments to send.");
    });

    it("leaves out resolved comments", async () => {
      addComment("one"); addComment("two");
      s().setResolved("/wt1", comments()[0].id, true);
      await send();
      expect(writerSpy.mock.calls[0][0]).not.toContain("one");
      expect(comments()[0].sentAt).toBeUndefined();
    });

    it("sends one comment again, and no other", async () => {
      addComment("one"); await send(); addComment("two");
      vi.setSystemTime(NOW + 5);
      await s().sendReviewToAgent("/wt1", "p1", comments()[0].id);
      expect(writerSpy.mock.calls[1][0]).toContain("one");
      expect(writerSpy.mock.calls[1][0]).not.toContain("two");
      expect(comments().map((c) => c.sentAt)).toEqual([NOW + 5, undefined]);
    });

    it("sends an edited comment again", async () => {
      addComment("one"); await send();
      s().updateDiffComment("/wt1", comments()[0].id, "uno");
      await send();
      expect(writerSpy.mock.calls[1][0]).toContain("uno");
    });

    it.each([
      ["the terminal can't take the text", () => unregisterPaneWriter("p1")],
      ["the agent is gone", () => noteExit("p1", 0)],
    ])("does not count as sent when %s", async (_, breakIt) => {
      addComment("one");
      breakIt();
      await send();
      expect(comments()[0].sentAt).toBeUndefined();
    });
  });

  it("writes nothing and says so when there are no comments", async () => {
    runAgent("p1", "claude");
    await send();
    expect(writerSpy).not.toHaveBeenCalled();
    expect(lastToast()?.message).toBe("No review comments to send.");
  });

  it("refuses when only the shell is left in that pane, and stops counting it as an agent's", async () => {
    runAgent("p1", "codex");
    addComment();
    inFront(false);
    vi.setSystemTime(NOW + 60_000);
    await send();
    expect(writerSpy).not.toHaveBeenCalled();
    expect(lastToast()?.message).toBe("That agent is no longer running. Your comments are still here.");
    expect(s().diffComments["/wt1"]).toHaveLength(1);
    expect(isAgentPane("p1")).toBe(false);
  });

  it("asks to wait when the shell has only just been told to start the agent", async () => {
    markAgentPane("p1", "claude");
    addComment();
    inFront(false);
    vi.setSystemTime(NOW + 1000);
    await send();
    expect(writerSpy).not.toHaveBeenCalled();
    expect(lastToast()?.message).toBe("claude is still starting. Try again in a moment.");
    expect(isAgentPane("p1")).toBe(true);
  });

  describe("while the agent starts", () => {
    const STARTING = "claude is still starting. Try again in a moment.";
    let bracketed: boolean | undefined;
    beforeEach(() => {
      bracketed = undefined;
      registerPaneWriter("p1", writerSpy, { bracketedPaste: () => bracketed });
      markAgentPane("p1", "claude");
      addComment();
      vi.setSystemTime(NOW + 1000);
    });
    const isStarting = () => reviewTargets(s(), "/wt1")[0].starting;

    it.each([
      ["a program in front, bracketed paste off", true, false],
      ["a program in front, bracketed paste unknown", true, undefined],
      ["the system can't say", null, true],
    ])("does not take this for a ready agent: %s", async (_, busy, mode) => {
      inFront(busy);
      bracketed = mode;
      await send();
      expect(writerSpy).not.toHaveBeenCalled();
      expect(s().confirmState).toBeNull();
      expect(lastToast()?.message).toBe(STARTING);
      expect(isStarting()).toBe(true);
    });

    it("is ready once a program in front has bracketed paste on", async () => {
      bracketed = true;
      await send();
      expect(writerSpy).toHaveBeenCalledOnce();
      expect(isStarting()).toBe(false);
    });

    it("is ready once the agent reports its status", async () => {
      noteProgramReport("p1", { state: "idle", app: "claude" });
      expect(isStarting()).toBe(false);
      await send();
      expect(writerSpy).toHaveBeenCalledOnce();
    });

    it("goes by the usual rules when the period is over", async () => {
      vi.setSystemTime(NOW + 10_000);
      expect(isStarting()).toBe(false);
      await send();
      expect(writerSpy).toHaveBeenCalledOnce();
    });
  });

  describe("bracketed paste", () => {
    const paste = (mode: boolean | undefined) => registerPaneWriter("p1", writerSpy, { bracketedPaste: () => mode });
    beforeEach(() => { runAgent("p1", "claude"); addComment(); });

    it("never pastes while it is off, also when the agent reports its status", async () => {
      noteProgramReport("p1", { state: "blocked", app: "claude" });
      paste(false);
      await send();
      expect(writerSpy).not.toHaveBeenCalled();
      expect(s().confirmState).toBeNull();
      expect(lastToast()?.message).toBe("claude isn't ready for comments yet. Your comments are still here.");
      expect(s().diffComments["/wt1"]).toHaveLength(1);
    });

    it.each([true, undefined])("pastes when it is %s", async (mode) => {
      paste(mode);
      await send();
      expect(writerSpy).toHaveBeenCalledOnce();
    });

    it("does not matter where the system can't say what runs", async () => {
      inFront(null);
      noteProgramReport("p1", { state: "idle" });
      paste(false);
      await send();
      expect(writerSpy).toHaveBeenCalledOnce();
    });
  });

  it("ignores a second send while the first is pending, in that worktree only", async () => {
    inFront(null);
    runAgent("p1", "claude");
    addComment();
    const sending = send();
    await question();
    await send();
    expect(s().confirmState).not.toBeNull();
    await s().sendReviewToAgent("/wt2", "p9");
    expect(lastToast()?.message).toBe("No review comments to send.");
    s().resolveConfirm(true);
    await sending;
    expect(writerSpy).toHaveBeenCalledOnce();
    inFront(true);
    addComment();
    await send();
    expect(writerSpy).toHaveBeenCalledTimes(2);
  });

  it("refuses a pane that stopped being an agent", async () => {
    runAgent("p1", "claude");
    addComment();
    noteExit("p1", 0);
    await send();
    expect(writerSpy).not.toHaveBeenCalled();
    expect(lastToast()?.message).toBe("That agent is no longer running. Your comments are still here.");
  });

  it("refuses a pane of another worktree", async () => {
    useStore.setState({ terminals: [tab({ worktreeId: "/wt2" })] });
    runAgent("p1", "claude");
    addComment();
    await send();
    expect(writerSpy).not.toHaveBeenCalled();
    expect(lastToast()?.kind).toBe("error");
  });

  it("says so when the terminal can't take the text", async () => {
    unregisterPaneWriter("p1");
    runAgent("p1", "claude");
    addComment();
    await send();
    expect(vi.mocked(invoke).mock.calls.some(([c]) => c === "pty_write")).toBe(false);
    expect(lastToast()).toMatchObject({ kind: "error", message: "Couldn't reach that terminal. Your comments are still here." });
  });

  describe("when the system can't say what runs", () => {
    beforeEach(() => { inFront(null); addComment(); });

    it("asks, and sends nothing when declined", async () => {
      runAgent("p1", "claude");
      const sending = send();
      expect((await question()).message).toBe("Is claude still running in this terminal?");
      s().resolveConfirm(false);
      await sending;
      expect(writerSpy).not.toHaveBeenCalled();
      expect(s().diffComments["/wt1"]).toHaveLength(1);
    });

    it("sends when confirmed, without asking twice", async () => {
      runAgent("p1", "claude");
      const sending = send();
      await question();
      s().resolveConfirm(true);
      await sending;
      expect(writerSpy).toHaveBeenCalledOnce();
    });

    it("asks too when the system's answer fails", async () => {
      vi.mocked(invoke).mockRejectedValue("no such command");
      runAgent("p1", "claude");
      void send();
      expect((await question()).message).toBe("Is claude still running in this terminal?");
    });

    it("does not ask about an agent that reports its status", async () => {
      noteProgramReport("p1", { state: "idle", app: "claude" });
      await send();
      expect(s().confirmState).toBeNull();
      expect(writerSpy).toHaveBeenCalledOnce();
    });

    it("never asks the system about a Herdr terminal, and only the user when Herdr doesn't say", async () => {
      useStore.setState({ terminals: [tab({ panes: [{ id: "p1", runtime: herdr }] })] });
      noteHerdrState("p1", "idle");
      await send();
      expect(writerSpy).toHaveBeenCalledOnce();
      runAgent("p1", "claude");
      noteHerdrState("p1", null);
      addComment();
      void send();
      expect((await question()).message).toBe("Is claude still running in this terminal?");
      expect(invoke).not.toHaveBeenCalled();
    });

    it("checks again after the answer: the agent may have quit meanwhile", async () => {
      runAgent("p1", "claude");
      const sending = send();
      await question();
      noteExit("p1", 0);
      s().resolveConfirm(true);
      await sending;
      expect(writerSpy).not.toHaveBeenCalled();
      expect(lastToast()?.message).toBe("That agent is no longer running. Your comments are still here.");
    });

    it("puts both questions in one when the agent also waits", async () => {
      runAgent("p1", "claude");
      noteOutput("p1", "Do you want to proceed?");
      vi.setSystemTime(NOW + 5000);
      const sending = send();
      const request = await question();
      expect(request).toMatchObject({ message: "claude is waiting for an answer.", confirmLabel: "Paste anyway" });
      expect(request.detail).toContain("can't tell whether claude is still running");
      s().resolveConfirm(true);
      await sending;
      expect(writerSpy).toHaveBeenCalledOnce();
    });
  });

  describe("when the agent waits for an answer", () => {
    beforeEach(() => {
      noteProgramReport("p1", { state: "blocked", app: "claude" });
      addComment();
    });

    it("asks first, and pastes only when told to", async () => {
      const sending = send();
      expect(await question()).toMatchObject({ message: "claude is waiting for an answer.", confirmLabel: "Paste anyway" });
      expect(writerSpy).not.toHaveBeenCalled();
      s().resolveConfirm(true);
      await sending;
      expect(writerSpy).toHaveBeenCalledOnce();
    });

    it("refuses if the agent quit while the question was open", async () => {
      const sending = send();
      await question();
      inFront(false);
      vi.setSystemTime(NOW + 60_000);
      s().resolveConfirm(true);
      await sending;
      expect(writerSpy).not.toHaveBeenCalled();
    });
  });

  describe("finding the code again", () => {
    const FILES = ["a.ts", "b.ts"];
    let patches: Record<string, string>;
    /** Answers as the backend does; a file without a patch can't be read. */
    const backend = (files: string[] | null = FILES) =>
      vi.mocked(invoke).mockImplementation(async (c, args) => {
        if (c === "pty_foreground_busy") return true;
        if (c.endsWith("worktree_diff")) {
          if (!files) throw "index file corrupt";
          return files.map((path) => ({ path, status: "modified", added: 1, removed: 0, binary: false }));
        }
        const patch = patches[(args as { file: string }).file];
        if (patch === undefined) throw "too large";
        return patch;
      });
    const comment = (file: string, line: number | null, code: string) =>
      s().addDiffComment("/wt1", { file, line, code, body: "fix " + (code || file) });
    const sent = () => writerSpy.mock.calls.at(-1)![0] as string;
    const NOTE = "(the code has changed since this comment)";

    beforeEach(() => {
      patches = { "a.ts": "@@ -8,1 +8,2 @@\n one()\n+two()\n" };
      backend();
      useStore.setState({ worktrees: { r1: [{ id: "/wt1", repoId: "r1", path: "/real/wt1", name: "b", branch: "b", isPrimary: false }] } });
      runAgent("p1", "claude");
    });

    it("sends the line the code is on now, and marks code that changed", async () => {
      comment("a.ts", 4, "two()");
      comment("a.ts", 8, "gone()");
      const lines = () => s().diffComments["/wt1"].map((c) => c.line);
      await send();
      expect(sent()).toContain("  line 9: two()\n");
      expect(sent()).toContain(`  line 8 ${NOTE}: gone()\n`);
      expect(invoke).toHaveBeenCalledWith("worktree_file_patch", { path: "/real/wt1", file: "a.ts" });
      expect(lines()).toEqual([4, 8]);
    });

    it("marks comments on a file that left the diff, but not one on a whole file that is in it", async () => {
      comment("gone.ts", 4, "two()");
      comment("gone.ts", null, "");
      comment("a.ts", null, "");
      await send();
      expect(sent()).toContain(`  line 4 ${NOTE}: two()\n`);
      expect(sent()).toContain(`  (whole file) ${NOTE}\n    -> fix gone.ts`);
      expect(sent()).toContain("  (whole file)\n    -> fix a.ts");
    });

    it("sends a comment as it was saved, unmarked, when its patch can't be read", async () => {
      comment("b.ts", 4, "x()");
      comment("a.ts", 4, "two()");
      await send();
      expect(sent()).toContain("  line 4: x()\n");
      expect(sent()).toContain("  line 9: two()\n");
      expect(sent()).not.toContain(NOTE);
    });

    it("still reads each patch when the list of files can't be read", async () => {
      backend(null);
      patches["left.ts"] = "";
      comment("a.ts", 4, "two()");
      comment("b.ts", 5, "x()");
      comment("left.ts", null, "");
      await send();
      expect(sent()).toContain("  line 9: two()\n");
      expect(sent()).toContain("  line 5: x()\n");
      expect(sent()).toContain(`  (whole file) ${NOTE}\n    -> fix left.ts`);
    });

    it("asks the remote computer about a remote worktree", async () => {
      const remote = { endpoint: { executable: "hc", session: "work" }, coreId: "c", machine: "devbox", machineId: "m", session: null };
      useStore.setState({ worktrees: { r1: [{ ...s().worktrees.r1[0], remote }] } });
      comment("a.ts", 4, "two()");
      await send();
      expect(invoke).toHaveBeenCalledWith("remote_worktree_file_patch", { repoId: "r1", path: "/real/wt1", file: "a.ts" });
      expect(sent()).toContain("  line 9: two()\n");
    });

    it("looks again after a question, since the agent may have edited meanwhile", async () => {
      noteProgramReport("p1", { state: "blocked", app: "claude" });
      comment("a.ts", 4, "two()");
      const sending = send();
      await question();
      patches["a.ts"] = "@@ -20,1 +20,1 @@\n+two()\n";
      s().resolveConfirm(true);
      await sending;
      expect(sent()).toContain("  line 20: two()\n");
    });
  });

  it("asks about a question that came up while the first one was open", async () => {
    inFront(null);
    runAgent("p1", "claude");
    addComment();
    const sending = send();
    await question();
    noteProgramReport("p1", { state: "blocked" });
    s().resolveConfirm(true);
    expect((await question()).message).toBe("claude is waiting for an answer.");
    s().resolveConfirm(false);
    await sending;
    expect(writerSpy).not.toHaveBeenCalled();
  });
});
