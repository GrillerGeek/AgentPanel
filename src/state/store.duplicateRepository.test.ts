// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useStore } from "./store";
import type { RemoteTarget, Repository } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

const remote: RemoteTarget = { endpoint: { executable: "hc", session: "work" }, coreId: "c", machine: "linux", machineId: "m", session: "dev" };
const local: Repository = { id: "/code/web", path: "/code/web", name: "web", isGit: true, defaultBranch: "main" };
const hosted: Repository = { id: "remote:api", path: "/srv/api", name: "api", isGit: true, defaultBranch: null, remote };

beforeEach(() => {
  vi.mocked(open).mockResolvedValue(local.path);
  vi.mocked(invoke).mockReset().mockImplementation(async (cmd) => {
    if (cmd === "add_repository") return { ...local, defaultBranch: null };
    if (cmd === "add_remote_repository") return hosted;
    if (cmd === "list_worktrees" || cmd === "find_repositories") return [];
    return undefined;
  });
  useStore.setState({ repositories: [], worktrees: {}, expanded: {}, terminals: [], toasts: [] });
});

it.each([
  ["local", local, () => useStore.getState().addRepository()],
  ["remote", hosted, () => useStore.getState().addRemoteRepository(remote, hosted.path)],
])("adds a new %s repository without a message", async (_kind, repo, add) => {
  await add();
  expect(useStore.getState().repositories.map((r) => r.id)).toEqual([repo.id]);
  expect(useStore.getState().expanded[repo.id]).toBe(true);
  expect(useStore.getState().toasts).toEqual([]);
});

it.each([
  ["local", local, () => useStore.getState().addRepository()],
  ["remote", hosted, () => useStore.getState().addRemoteRepository(remote, hosted.path)],
])("expands a %s repository that is already listed and says so", async (_kind, repo, add) => {
  useStore.setState({ repositories: [repo], expanded: { [repo.id]: false } });
  await add();
  expect(useStore.getState().repositories).toEqual([repo]);
  expect(useStore.getState().expanded[repo.id]).toBe(true);
  expect(useStore.getState().toasts).toMatchObject([{ message: `${repo.name} is already in your list.`, kind: "info" }]);
});
