// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { loadExpanded, useStore } from "./store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

describe("sidebar width setting", () => {
  it("defaults to 260px", () => {
    expect(useStore.getState().settings.sidebarWidth).toBe(260);
  });

  it("updateSettings persists sidebarWidth to localStorage", () => {
    useStore.getState().updateSettings({ sidebarWidth: 320 });
    expect(useStore.getState().settings.sidebarWidth).toBe(320);
    const stored = JSON.parse(localStorage.getItem("agentpanel.settings") ?? "{}");
    expect(stored.sidebarWidth).toBe(320);
  });

  it("settings stored before this field existed fall back to the default", async () => {
    localStorage.setItem("agentpanel.settings", JSON.stringify({ fontSize: 16 }));
    vi.resetModules();
    const { useStore: freshStore } = await import("./store");
    expect(freshStore.getState().settings.sidebarWidth).toBe(260);
    expect(freshStore.getState().settings.fontSize).toBe(16);
  });
});

const EXPANDED = "agentpanel.expanded";
const save = (value: unknown) => localStorage.setItem(EXPANDED, JSON.stringify(value));
const saved = () => JSON.parse(localStorage.getItem(EXPANDED) ?? "null");

describe("loadExpanded", () => {
  beforeEach(() => localStorage.clear());

  it("remembers expanded repositories that still exist", () => {
    save({ r1: true, gone: true });
    expect(loadExpanded(["r1"])).toEqual({ r1: true });
  });

  it.each(["not json", "null", "7", '"r1"', "[true]", '{"r1":"yes","r2":1}'])("ignores %s", (raw) => {
    localStorage.setItem(EXPANDED, raw);
    expect(loadExpanded(["0", "r1", "r2"])).toEqual({});
  });
});

describe("expanded repositories across starts", () => {
  const repo = (id: string) => ({ id, path: `/${id}`, name: id, isGit: true, defaultBranch: null });

  async function start(list: () => Promise<unknown>) {
    vi.resetModules();
    const core = await import("@tauri-apps/api/core");
    vi.mocked(core.invoke).mockImplementation(async (cmd) => (cmd === "list_repositories" ? list() : []));
    return (await import("./store")).useStore;
  }
  const hide = () => window.dispatchEvent(new Event("beforeunload"));

  beforeEach(() => {
    localStorage.clear();
    vi.mocked(invoke).mockReset();
  });

  it("restores them with their worktrees, and saves changes at once on close", async () => {
    save({ r1: true, gone: true });
    const store = await start(async () => [repo("r1"), repo("r2")]);
    await store.getState().loadRepositories();
    expect(store.getState().expanded).toEqual({ r1: true });
    expect(store.getState().worktrees.r1).toEqual([]);
    await store.getState().toggleExpand("r2");
    hide();
    expect(saved()).toEqual({ r1: true, r2: true });
  });

  it("keeps what is saved when the repositories can't be loaded, until trying again works", async () => {
    save({ r1: true });
    localStorage.setItem("agentpanel.session", '{"tabs":[{"worktreeId":"/r1","cwd":"/r1","title":"a","paneIds":["p1"]}],"activeIndex":0}');
    let list = async (): Promise<unknown> => { throw "disk error"; };
    const store = await start(() => list());
    expect(store.getState().repositoriesLoad).toEqual({ state: "loading" });
    await store.getState().loadRepositories();
    expect(store.getState().repositoriesLoad).toEqual({ state: "failed", error: "disk error" });
    await store.getState().toggleExpand("r2");
    hide();
    expect(saved()).toEqual({ r1: true });
    expect(localStorage.getItem("agentpanel.session")).toContain('"p1"');

    list = async () => [repo("r1")];
    const again = store.getState().loadRepositories();
    expect(store.getState().repositoriesLoad).toEqual({ state: "loading", error: "disk error" });
    await again;
    expect(store.getState().repositoriesLoad).toEqual({ state: "loaded" });
    expect(store.getState().expanded).toMatchObject({ r1: true });
  });

  it("starts with everything collapsed when nothing is saved", async () => {
    const store = await start(async () => [repo("r1")]);
    await store.getState().loadRepositories();
    expect(store.getState().expanded).toEqual({});
  });
});
