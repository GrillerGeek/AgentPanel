# UX Fixes 3: Agent status Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make agent status accurate, and tell people when an agent finishes.

**Architecture:** `agentRuntime.ts` learns which panes run agents and when a person last pressed Enter. A small pure tracker turns "was working, now quiet" into one finished event. The 1-second ticker in `App.tsx` moves to a testable function that decides on alerts.

**Tech Stack:** Tauri 2 (Rust), React 19, Zustand 5, xterm.js, TypeScript 5.8, Vite 7, Vitest 4 with Testing Library.

**Spec:** [report.md](../../dev/ux-research/2026-12-27/report.md), items 2, 11, 15, 29, 30, 31, plus the background-window alert

## Global Constraints

All rules in [the index](2026-12-27-ux-fixes-index.md#global-constraints) apply to every task.

## Review Focus

1. An agent that pauses for 10 seconds mid-task while a tool runs: no false "finished" (Task 2).
2. Someone typing a long prompt without sending it: never "finished" (Task 2).
3. AgentPanel in the background with the waiting agent in the active tab: an alert appears (Task 2).
4. Several agents finishing in the same second: one alert each, not duplicates every tick (Task 2).
5. A restored tab whose old text contains a permission question: shown as stopped, not waiting (Task 4).

---

### Task 1: Know which panes are agents

Fixes: 31

**Files:**
- Modify: `src/state/agentRuntime.ts`, `src/state/activity.ts:60-85`, `src/Terminal.tsx`, `src/state/store.ts`
- Test: `src/state/agentRuntime.test.ts`

**Interfaces:**
- Produces: `markAgentPane(paneId: string): void`, `isAgentPane(paneId: string): boolean`, `noteInput(paneId: string, data: string, agentCommands: string[], now: number): void`
- Produces: `isPaneBusy(paneId: string, now: number): boolean` (any recent output or a waiting prompt, agent or not)
- Changes: `PaneRuntime` gains `agent: boolean` and `submittedAt?: number`

- [ ] **Step 1: Write the failing test**

```ts
it("shows a plain shell as idle while it prints", () => {
  noteOutput("p1", "hello"); expect(snapshotStates(Date.now()).p1).toBe("idle");
  expect(isPaneBusy("p1", Date.now())).toBe(true);
});
it("recognises an agent started by typing its name", () => {
  for (const ch of ["cl", "aude --resume", "\r"]) noteInput("p1", ch, ["claude", "codex"], 1000);
  expect(isAgentPane("p1")).toBe(true);
});
it("does not match part of another word", () => {
  noteInput("p2", "claudette\r", ["claude"], 1000); expect(isAgentPane("p2")).toBe(false);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/state/agentRuntime.test.ts`
Expected: FAIL, functions are not exported

- [ ] **Step 3: Implement**

Panes with an `initialCommand` from an agent button are marked at launch. Panes with a Herdr `externalState` keep reporting it. `noteInput` keeps the current typed line (200 characters at most, cleared on Enter or Ctrl+C). `noteExit` clears the mark. Known limit to document in the code: after someone quits an agent back to its shell, the pane stays marked. Plan 4, task 1 adds a stronger check before anything is pasted.

- [ ] **Step 4: Keep the close question accurate**

Switch the guards from plan 1 to `isPaneBusy`, so a busy build still asks.

- [ ] **Step 5: Run it and see it pass**

Run: `npx vitest run src/state && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 6: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "fix: show running only for agents"
```

### Task 2: Finished alerts that arrive once, including in the background

Fixes: 2, background-window alert

**Files:**
- Create: `src/state/finishTracker.ts`, `src/state/agentAlerts.ts`
- Modify: `src/App.tsx:195-235`, `src/state/activity.ts`, `src/state/store.ts`, `src/components/SettingsModal.tsx`
- Test: `src/state/finishTracker.test.ts`, `src/state/agentAlerts.test.ts`

**Interfaces:**
- Consumes: `submittedAt`, `isAgentPane` from Task 1
- Produces: `trackFinish(t: FinishTrack | undefined, input: { state: AgentState; submittedAt?: number; now: number }): { track: FinishTrack; finished: boolean }`
- Produces: `alertsFor(input: { prev: Record<string, AgentState>; next: Record<string, AgentState>; finished: string[]; activePanes: Set<string>; windowFocused: boolean }): { paneId: string; kind: "awaiting" | "finished" | "exited" }[]`
- Produces store: `unseenFinished: Record<string, true>` keyed by pane, `markSeen(tabId: string): void`; `sessionStatusText` returns "Finished" for unseen

- [ ] **Step 1: Measure real agents first**

Record output timing from real `claude` and `codex` sessions: a short answer, an edit with a permission question, and a tool call that runs silently for over 10 seconds. Save the longest silent gap during work and the shortest gap after finishing in `docs/dev/agent-finish-timing.md`. If the gaps overlap, stop and discuss using each agent's own completion hook or terminal bell instead of timing.

- [ ] **Step 2: Write the failing tests**

```ts
// constants: MIN_WORK_MS = 3000; FINISH_QUIET_MS = 4000, adjusted to the measurements
const play = (steps: [number, AgentState][], submittedAt?: number) => {
  let track; const out: number[] = [];
  for (const [now, state] of steps) { const r = trackFinish(track, { state, submittedAt, now }); track = r.track; if (r.finished) out.push(now); }
  return out;
};
it("fires once after work goes quiet", () =>
  expect(play([[1000, "running"], [5000, "running"], [6000, "idle"], [10000, "idle"], [11000, "idle"]], 900)).toEqual([10000]));
it("ignores typing without Enter", () => expect(play([[1000, "running"], [6000, "idle"], [12000, "idle"]])).toEqual([]));
it("treats a question as waiting, not finished", () =>
  expect(play([[1000, "running"], [5000, "awaiting"], [12000, "idle"]], 900)).toEqual([]));
// agentAlerts.test.ts
it("alerts for the active tab only when the window is in the background", () => {
  const base = { prev: { p1: "running" }, next: { p1: "awaiting" }, finished: [], activePanes: new Set(["p1"]) } as const;
  expect(alertsFor({ ...base, windowFocused: true })).toEqual([]);
  expect(alertsFor({ ...base, windowFocused: false })).toEqual([{ paneId: "p1", kind: "awaiting" }]);
});
```

- [ ] **Step 3: Run it and see it fail**

Run: `npx vitest run src/state/finishTracker.test.ts src/state/agentAlerts.test.ts`
Expected: FAIL, modules not found

- [ ] **Step 4: Implement and connect**

The ticker calls `trackFinish` for each agent pane, then `alertsFor`. Use `document.hasFocus()` for focus. A Herdr "done" status counts as finished directly. Toasts read "claude finished in shop-api / main" and "claude needs your input in shop-api / main". A pane is seen when its tab is active and the window has focus.

- [ ] **Step 5: Run it and see it pass**

Run: `npx vitest run src/state && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 6: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: alert once when an agent finishes"
```

### Task 3: Stable lists and a precise attention filter

Fixes: 15, 30

**Files:**
- Modify: `src/state/activity.ts:128-230`, `src/components/ActiveSessions.tsx`, `src/components/Sidebar.tsx`, `src/lib/shortcuts.ts`, `src/App.tsx`
- Test: `src/state/activity.test.ts`, `src/components/Sidebar.filter.test.tsx`

**Interfaces:**
- Changes: `sortActiveSessions(order: string[]): string[]` keeps opening order; `sortWorktrees(worktrees: Worktree[]): Worktree[]` is primary first, then name
- Produces: `needsAttention(input: { state: AgentState | null; unseenFinished: boolean; checks?: string }): boolean`
- Produces: `ActionId` `"nextWaiting"` (Ctrl+Shift+A, or Cmd+Shift+A on macOS)

- [ ] **Step 1: Write the failing test**

```ts
it("never moves rows for state or edits", () => {
  const wts = [wt("b"), wt("a"), wt("main", { isPrimary: true })];
  expect(sortWorktrees(wts).map((w) => w.name)).toEqual(["main", "a", "b"]);
  expect(sortActiveSessions(["x", "y"])).toEqual(["x", "y"]);
});
it.each([
  [{ state: "awaiting", unseenFinished: false }, true], [{ state: "idle", unseenFinished: true }, true],
  [{ state: "failed", unseenFinished: false }, true], [{ state: null, unseenFinished: false, checks: "failing" }, true],
  [{ state: "running", unseenFinished: false }, false], [{ state: null, unseenFinished: false }, false],
] as const)("%o needs attention: %s", (i, want) => expect(needsAttention(i)).toBe(want));
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/state/activity.test.ts`
Expected: FAIL, order still depends on state

- [ ] **Step 3: Implement**

Remove the old ranking functions and their tests. The session heading shows "2 need you" and jumps to the first one when clicked. Add a second filter, "Uncommitted". An empty filter result says "Nothing needs you right now."

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/state src/components && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "fix: keep lists still and narrow the attention filter"
```

### Task 4: Show stopped sessions after a restart

Fixes: 11

**Files:**
- Create: `src/components/StoppedBar.tsx`
- Modify: `src/state/store.ts` (session snapshot and `restoreSession`), `src/types.ts`, `src/Terminal.tsx:255-275`, `src/App.tsx`
- Test: `src/state/store.titles.test.ts`, `src/components/StoppedBar.test.tsx`

**Interfaces:**
- Changes: `Pane` gains `lastAgentCommand?: string` and `stopped?: boolean`; both are saved with the session
- Produces: `restartAgent(paneId: string): void`, `dismissStopped(paneId: string): void`

- [ ] **Step 1: Write the failing test**

```ts
it("offers to restart an agent that was open when the app closed", async () => {
  restoreWith({ paneIds: ["p1"], agentCommands: { p1: "claude" } });
  render(<StoppedBar paneId="p1" />);
  expect(screen.getByText("claude stopped when AgentPanel closed. The text above is history.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Start claude again" }));
  expect(pasted).toEqual(["claude"]);
  expect(screen.queryByText(/stopped when/)).toBeNull();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/components/StoppedBar.test.tsx`
Expected: FAIL, module not found

- [ ] **Step 3: Implement**

The bar sits above the terminal, not inside its text. Dim restored history until the first new output. Starting again types the command and presses Enter once the shell is ready. Typing in the pane dismisses the bar. Herdr panes are excluded, since their programs keep running. Restored tabs still do not get `agent: true` until the agent starts; the existing test for that must keep passing.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/state src/components && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: mark stopped agents after a restart"
```

### Task 5: Start an agent in the empty terminal

Fixes: 29

**Files:**
- Modify: `src/state/store.ts` (`runAgentInActive`), `src/state/agentRuntime.ts`
- Test: `src/state/store.runAgent.test.ts`

**Interfaces:**
- Produces: `isUntouched(paneId: string): boolean`, true until the first `noteInput`

- [ ] **Step 1: Write the failing test**

```ts
it("uses an untouched terminal instead of adding a tab", () => {
  useStore.getState().runAgentInActive("claude");
  expect(useStore.getState().terminals).toHaveLength(1);
  expect(pasted).toEqual(["claude"]);
});
it("adds a tab once the terminal has been used", () => {
  noteInput("p1", "ls\r", [], 1);
  useStore.getState().runAgentInActive("claude");
  expect(useStore.getState().terminals).toHaveLength(2);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/state/store.runAgent.test.ts`
Expected: FAIL, two terminals in the first case

- [ ] **Step 3: Implement**

Applies to single-pane local tabs that have a connected shell and no restored history. Mark the tab `agent: true` so it takes the agent's title. A pane that is still starting falls back to a new tab.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/state && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: launch agents in an unused terminal"
```

