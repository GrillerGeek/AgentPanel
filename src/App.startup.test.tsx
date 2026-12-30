// @vitest-environment jsdom
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { HerdrInventory, Repository, Worktree } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setZoom: vi.fn().mockResolvedValue(undefined) }) }));
vi.mock("./lib/appInfo", () => ({ applyVersionWindowTitle: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./lib/telemetry", () => ({
  initTelemetry: vi.fn().mockResolvedValue(undefined),
  getTelemetryConsent: vi.fn().mockResolvedValue({ consent: "denied" }),
}));
vi.mock("./components/TelemetryBanner", () => ({ TelemetryBanner: () => null }));
const panes = vi.hoisted(() => ({ log: [] as string[], commands: [] as string[] }));
vi.mock("./Terminal", () => ({
  TerminalPane: ({ paneId, startupCommand }: { paneId: string; startupCommand?: string }) => {
    useEffect(() => {
      if (startupCommand) panes.commands.push(`${paneId} ${startupCommand}`);
      panes.log.push(`opened ${paneId}`);
      return () => void panes.log.push(`closed ${paneId}`);
    }, []);
    return <div>terminal {paneId}</div>;
  },
}));

const SESSION = "agentpanel.session";
const repo = (id: string): Repository => ({ id, path: `/${id}`, name: id, isGit: true, defaultBranch: null });
const wt = (id: string, repoId: string): Worktree =>
  ({ id: `/${id}`, repoId, path: `/${id}`, name: id, branch: id, isPrimary: true });
const save = (...tabs: object[]) => localStorage.setItem(SESSION, JSON.stringify({ tabs, activeIndex: 0 }));
const tab = (id: string, ...paneIds: string[]) => ({ worktreeId: `/${id}`, cwd: `/${id}`, title: id, paneIds });

let slow: (list: Worktree[]) => void;
let calls: [string, unknown][];

/** Start the app, with the repository "quick" listed and "slow" not answering until `slow` is called. */
async function start() {
  vi.resetModules();
  const { invoke } = await import("@tauri-apps/api/core");
  vi.mocked(invoke).mockImplementation(((cmd: string, args: { repoId?: string }) => {
    calls.push([cmd, args]);
    if (cmd === "list_repositories") return Promise.resolve([repo("quick"), repo("slow")]);
    if (cmd !== "list_worktrees") return Promise.resolve(undefined);
    return args.repoId === "quick" ? Promise.resolve([wt("quick", "quick")])
      : new Promise<Worktree[]>((resolve) => { slow = resolve; });
  }) as typeof invoke);
  const { useStore } = await import("./state/store");
  const { default: App } = await import("./App");
  const s = () => useStore.getState();
  render(<App />);
  await waitFor(() => expect(s().worktrees.quick).toHaveLength(1));
  return s;
}
const paneIds = (s: Awaited<ReturnType<typeof start>>) => s().terminals.map((t) => t.panes.map((p) => p.id).join("+"));

beforeEach(() => {
  localStorage.clear();
  panes.log = [];
  panes.commands = [];
  calls = [];
});
afterEach(() => {
  cleanup();
  // This start saves what it still has to now, not during the next test.
  window.dispatchEvent(new Event("beforeunload"));
});

it("keeps a terminal opened before the saved tabs are back, with text of its own", async () => {
  save(tab("slow", "p1"), tab("quick", "p2", "p3"));
  const s = await start();
  act(() => s().openWorktreeTerminal(wt("quick", "quick")));
  await screen.findByText("terminal p4");
  const early = s().terminals[0];

  await act(async () => slow([wt("slow", "slow")]));
  expect(paneIds(s)).toEqual(["p1", "p2+p3", "p4"]); // also the saved tab of the same worktree
  expect(new Set(s().terminals.map((t) => t.id)).size).toBe(3);
  expect(s().terminals[2]).toBe(early);
  expect(s().activeTabId).toBe(early.id);
  await screen.findByText("terminal p1");
  expect(panes.log.filter((line) => line.endsWith("p4"))).toEqual(["opened p4"]);
  expect(panes.log.join()).not.toContain("closed");

  // Saved without a further change, and nobody's text is deleted.
  await waitFor(() => expect(calls.some(([cmd]) => cmd === "scrollback_prune")).toBe(true));
  expect(calls.filter(([cmd]) => cmd === "scrollback_prune").map(([, args]) => args))
    .toEqual([{ keep: ["p1", "p2", "p3", "p4"] }]);
  const saved = JSON.parse(localStorage.getItem(SESSION)!);
  expect(saved.tabs.map((t: { paneIds: string[] }) => t.paneIds)).toEqual([["p1"], ["p2", "p3"], ["p4"]]);
  expect(saved.activeIndex).toBe(2);
});

it("never gives it the pane id of a saved tab whose worktree is gone", async () => {
  save(tab("gone", "p1"));
  const s = await start();
  act(() => s().openWorktreeTerminal(wt("quick", "quick")));
  await act(async () => slow([]));
  expect(paneIds(s)).toEqual(["p2"]);
});

it("shows the saved tab again when the early terminal was closed before", async () => {
  save(tab("slow", "p1"));
  const s = await start();
  act(() => s().openWorktreeTerminal(wt("quick", "quick")));
  act(() => s().closeTab(s().activeTabId!));
  await act(async () => slow([wt("slow", "slow")]));
  expect(paneIds(s)).toEqual(["p1"]);
  expect(s().activeTabId).toBe(s().terminals[0].id);
});

it("leaves the saved tabs and texts alone when the app is closed during startup", async () => {
  save(tab("slow", "p1"));
  const before = localStorage.getItem(SESSION);
  const s = await start();
  const { registerPane, unregisterPane } = await import("./lib/scrollbackRegistry");
  act(() => s().openWorktreeTerminal(wt("quick", "quick")));
  registerPane("p2", () => "early text");
  window.dispatchEvent(new Event("beforeunload"));
  await new Promise((r) => setTimeout(r, 350)); // longer than the delay before it saves
  expect(localStorage.getItem(SESSION)).toBe(before);
  // The next start could give this id, which no saved tab has, to another terminal.
  expect(calls.filter(([cmd]) => cmd.startsWith("scrollback_"))).toEqual([]);
  unregisterPane("p2");
});

it("restores the saved tabs once, also when the repositories are loaded again", async () => {
  save({ worktreeId: "/slow", cwd: "/slow", title: "slow", panes: 1 }); // as v0.6 saved it
  const s = await start();
  await act(async () => slow([wt("slow", "slow")]));
  expect(s().terminals).toHaveLength(1);
  await act(async () => {
    const again = s().loadRepositories();
    await vi.waitFor(() => expect(calls.filter(([cmd]) => cmd === "list_worktrees")).toHaveLength(4));
    slow([wt("slow", "slow")]);
    await again;
  });
  expect(s().terminals).toHaveLength(1);
});

describe("an imported terminal", () => {
  const endpoint = { executable: "/hc", session: "test" };
  const inventory: HerdrInventory = { coreId: "core", coreName: "mac", machines: [], terminals: [] };
  const live = { address: "t1", cwd: "/there", title: "codex", state: "live", status: null };
  const binding = { coreId: "core", address: "t1" };
  const worktreeId = `herdr:${JSON.stringify(["/hc", "test", binding])}`;
  const imported = (paneId: string, more: object = {}) => ({
    worktreeId, cwd: "/there", title: "codex", paneIds: [paneId],
    attachment: { machine: "This computer", session: "test" },
    runtimeByPane: { [paneId]: { kind: "herdr", ...endpoint, key: `key-${paneId}`, binding, attachOnly: true } },
    ...more,
  });
  const savedPanes = () => JSON.parse(localStorage.getItem(SESSION)!).tabs.map((t: { paneIds: string[] }) => t.paneIds.join("+"));
  const kept = () => calls.filter(([cmd]) => cmd === "scrollback_prune").map(([, args]) => (args as { keep: string[] }).keep);

  it("attached before the saved tabs are back takes the place of its saved tab", async () => {
    save(tab("quick", "p1"), imported("p2", { title: "Deploy", titlePinned: true, color: "#ff0000" }), tab("slow", "p3"));
    const s = await start();
    act(() => s().attachHerdrTerminal(endpoint, inventory, live));
    await screen.findByText("terminal p4");
    const early = s().terminals[0];

    await act(async () => slow([wt("slow", "slow")]));
    expect(paneIds(s)).toEqual(["p1", "p4", "p3"]);
    expect(s().terminals[1]).toEqual({ ...early, title: "Deploy", titlePinned: true, color: "#ff0000" });
    expect(s().terminals[1].panes).toBe(early.panes);
    expect(s().activeTabId).toBe(early.id);
    await screen.findByText("terminal p3");
    expect(panes.log).not.toContain("opened p2");
    expect(panes.log.filter((line) => line.endsWith("p4"))).toEqual(["opened p4"]);

    await waitFor(() => expect(kept()).toEqual([["p1", "p4", "p3"]]));
    expect(savedPanes()).toEqual(["p1", "p4", "p3"]);
    // The id of the tab that was left out isn't given to another terminal.
    act(() => s().openWorktreeTerminal(wt("quick", "quick")));
    act(() => s().duplicateActiveTerminal());
    expect(paneIds(s)).toEqual(["p1", "p4", "p3", "p5"]);
  });

  it("keeps the name and colour it was given meanwhile, and its own name over one nobody chose", async () => {
    save(imported("p1", { title: "old title", color: "#ff0000" }));
    const s = await start();
    act(() => s().attachHerdrTerminal(endpoint, inventory, live));
    act(() => s().setTabColor(s().activeTabId!, "#00ff00"));
    await act(async () => slow([]));
    expect(s().terminals).toHaveLength(1);
    expect(s().terminals[0]).toMatchObject({ title: "codex", color: "#00ff00" });
    expect(s().terminals[0].titlePinned).toBeFalsy();
  });

  it("saved twice comes back as one tab, in front if either was", async () => {
    save(imported("p1"), tab("quick", "p2"), imported("p3", { title: "Deploy", titlePinned: true, color: "#ff0000" }));
    localStorage.setItem(SESSION, JSON.stringify({ ...JSON.parse(localStorage.getItem(SESSION)!), activeIndex: 2 }));
    const s = await start();
    await act(async () => slow([]));
    expect(paneIds(s)).toEqual(["p1", "p2"]);
    expect(s().terminals[0]).toMatchObject({ title: "Deploy", titlePinned: true, color: "#ff0000" });
    expect(s().activeTabId).toBe(s().terminals[0].id);
    await waitFor(() => expect(kept()).toEqual([["p1", "p2"]]));
    expect(savedPanes()).toEqual(["p1", "p2"]);
  });

  it("saved twice and attached before they are back is still one tab", async () => {
    save(imported("p1"), imported("p2"));
    const s = await start();
    act(() => s().attachHerdrTerminal(endpoint, inventory, live));
    await act(async () => slow([]));
    expect(paneIds(s)).toEqual(["p3"]);
  });
});

it("keeps several tabs of one local or remote worktree", async () => {
  const target = { coreId: "core", machine: "box", machineId: "m1" };
  const remote = (paneId: string) => ({ worktreeId: "remote:/r", cwd: "/r", title: "r", paneIds: [paneId], remote: target,
    runtimeByPane: { [paneId]: { kind: "herdr", executable: "/hc", session: "test", key: paneId, target } } });
  save(tab("quick", "p1"), tab("quick", "p2"), remote("p3"), remote("p4"));
  const s = await start();
  await act(async () => slow([]));
  expect(paneIds(s)).toEqual(["p1", "p2", "p3", "p4"]);
});

it("runs the side pane's command when a worktree is opened, and again after a restart", async () => {
  localStorage.setItem("agentpanel.settings", JSON.stringify({ sidePaneCommand: "quest-watch" }));
  let s = await start();
  await act(async () => slow([]));
  act(() => s().openWorktreeTerminal(wt("quick", "quick")));
  await screen.findByText("terminal p2");
  expect(panes.commands).toEqual(["p2 quest-watch"]);
  act(() => s().setSplitRatio(s().terminals[0].id, 0.7));

  cleanup();
  window.dispatchEvent(new Event("beforeunload"));
  s = await start();
  await act(async () => slow([]));
  await screen.findByText("terminal p2");
  expect(paneIds(s)).toEqual(["p1+p2"]);
  expect(panes.commands).toEqual(["p2 quest-watch", "p2 quest-watch"]);
  expect(s().terminals[0].splitRatio).toBe(0.7);
});

it("adds no side pane during startup to a worktree whose saved tabs are still to come", async () => {
  localStorage.setItem("agentpanel.settings", JSON.stringify({ sidePaneCommand: "quest-watch" }));
  save({ ...tab("quick", "p1", "p2"), startupCommands: { p2: "quest-watch" } });
  const s = await start();
  act(() => s().openWorktreeTerminal(wt("quick", "quick")));
  await act(async () => slow([]));
  expect(paneIds(s)).toEqual(["p1+p2", "p3"]);
});
