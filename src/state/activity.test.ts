import { describe, it, expect } from "vitest";
import {
  sortWorktrees,
  sortActiveSessions,
  detectAgentState,
  aggregateAgentState,
  needsAttention,
  panesNeedAttention,
  sessionState,
  type AgentState,
  type PaneRuntime,
} from "./activity";
import type { Worktree } from "../types";

function wt(id: string, opts: Partial<Worktree> = {}): Worktree {
  return {
    id,
    repoId: "r",
    path: `/repo/${id}`,
    name: id,
    branch: id,
    isPrimary: false,
    ...opts,
  };
}

describe("list order", () => {
  it("never moves rows for state or edits", () => {
    const wts = [wt("b"), wt("a"), wt("main", { isPrimary: true })];
    expect(sortWorktrees(wts).map((w) => w.name)).toEqual(["main", "a", "b"]);
    expect(sortActiveSessions(["x", "y"])).toEqual(["x", "y"]);
  });

  it("lists a session once, where its first tab is", () => {
    expect(sortActiveSessions(["b", "a", "b", "c", "a"])).toEqual(["b", "a", "c"]);
  });
});

describe("needsAttention", () => {
  it.each([
    [{ state: "awaiting", unseenFinished: false }, true], [{ state: "idle", unseenFinished: true }, true],
    [{ state: "failed", unseenFinished: false }, true], [{ state: null, unseenFinished: false, checks: "failing" }, true],
    [{ state: "running", unseenFinished: false }, false], [{ state: null, unseenFinished: false }, false],
    [{ state: "exited", unseenFinished: true }, true], [{ state: "exited", unseenFinished: false }, false],
    [{ state: "disconnected", unseenFinished: false }, false], [{ state: "unknown", unseenFinished: false }, false],
    [{ state: "idle", unseenFinished: false, checks: "pending" }, false],
  ] as const)("%o needs attention: %s", (i, want) => expect(needsAttention(i)).toBe(want));

  it("looks at every pane, so one can't hide another", () => {
    expect(panesNeedAttention(["a", "b"], { a: "disconnected", b: "awaiting" }, {})).toBe(true);
    expect(panesNeedAttention(["a", "b"], { a: "running", b: "idle" }, { b: true })).toBe(true);
    expect(panesNeedAttention(["a"], { a: "running", b: "awaiting" }, {})).toBe(false);
  });
});

describe("detectAgentState", () => {
  const NOW = 100_000;
  const rt = (o: Partial<PaneRuntime>): PaneRuntime => ({
    lastOutputAt: NOW,
    tail: "",
    exited: false,
    agent: true,
    ...o,
  });

  it("reports exited regardless of timing", () => {
    expect(detectAgentState(rt({ exited: true, lastOutputAt: NOW }), NOW)).toBe("exited");
  });

  it("reports running while output is recent", () => {
    expect(detectAgentState(rt({ lastOutputAt: NOW - 500 }), NOW)).toBe("running");
  });

  it("reports idle once output goes quiet at a normal prompt", () => {
    expect(detectAgentState(rt({ lastOutputAt: NOW - 5000, tail: "PS C:\\repo> " }), NOW)).toBe(
      "idle",
    );
  });

  it("detects a (y/n) confirmation prompt as awaiting", () => {
    const r = rt({ lastOutputAt: NOW - 5000, tail: "Apply this change? (y/n) " });
    expect(detectAgentState(r, NOW)).toBe("awaiting");
  });

  it("detects awaiting through surrounding ANSI color codes", () => {
    const r = rt({ lastOutputAt: NOW - 5000, tail: "[33mDo you want to proceed?[0m " });
    expect(detectAgentState(r, NOW)).toBe("awaiting");
  });

  it("does not treat a literal [y/n] as an ANSI sequence", () => {
    const r = rt({ lastOutputAt: NOW - 5000, tail: "Continue [y/n]" });
    expect(detectAgentState(r, NOW)).toBe("awaiting");
  });

  it("detects a Claude Code permission prompt (question above a numbered menu)", () => {
    const tail = [
      "Do you want to make this edit to App.tsx?",
      "",
      "❯ 1. Yes",
      "  2. Yes, allow all edits this session",
      "  3. No, and tell Claude what to do differently",
      "",
    ].join("\n");
    expect(detectAgentState(rt({ lastOutputAt: NOW - 5000, tail }), NOW)).toBe("awaiting");
  });

  it("does NOT flag a bare starship prompt as awaiting", () => {
    const r = rt({ lastOutputAt: NOW - 5000, tail: "user@host ~/repo on  main\n❯ " });
    expect(detectAgentState(r, NOW)).toBe("idle");
  });

  it("stays running while output is still streaming", () => {
    const tail = "Do you want to proceed?\n❯ 1. Yes\n";
    expect(detectAgentState(rt({ lastOutputAt: NOW - 200, tail }), NOW)).toBe("running");
  });
});

describe("aggregateAgentState", () => {
  it("returns the most attention-worthy state", () => {
    expect(aggregateAgentState(["idle", "running", "awaiting"])).toBe("awaiting");
    expect(aggregateAgentState(["idle", "exited", "running"])).toBe("exited");
    expect(aggregateAgentState(["disconnected", "awaiting"])).toBe("awaiting");
    expect(aggregateAgentState(["exited", "disconnected", "failed"])).toBe("failed");
    expect(aggregateAgentState(["idle", "running"])).toBe("running");
    expect(aggregateAgentState([])).toBeNull();
  });
});

describe("sessionState", () => {
  const state = (states: AgentState[], unseen: number[] = [0]) =>
    sessionState(states.map((_, i) => `p${i}`), Object.fromEntries(states.map((s, i) => [`p${i}`, s])),
      Object.fromEntries(unseen.map((i) => [`p${i}`, true as const])));

  it("shows an unseen finish over idle and exited panes", () => {
    for (const s of ["idle", "unknown"] as const) {
      expect(state([s])).toBe("finished");
      expect(state([s, "exited"])).toBe("finished");
    }
  });

  it("shows an unseen exit as an exit", () => {
    expect(state(["exited"])).toBe("exited");
    expect(state(["exited", "idle"])).toBe("exited");
    expect(state(["exited", "idle"], [0, 1])).toBe("finished");
  });

  it("shows what needs you, and work, over an unseen finish", () => {
    for (const s of ["awaiting", "running", "failed", "disconnected"] as const) {
      expect(state([s])).toBe(s);
      expect(state(["idle", "exited", s])).toBe(s);
    }
  });

  it("is the usual state without one", () => {
    expect(state(["idle", "exited", "running"], [])).toBe("exited");
    expect(state([], [])).toBeNull();
  });
});
