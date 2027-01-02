// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useStore } from "../state/store";
import { AddRepositoriesDialog } from "./AddRepositoriesDialog";
import type { FoundRepo, Repository } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

const found = (name: string, added = false): FoundRepo => ({ path: `/code/${name}`, name, added });
const repo = (path: string): Repository => ({ id: path, path, name: path.split("/").pop()!, isGit: true, defaultBranch: null });

let search: () => Promise<FoundRepo[]>;
let failing: string[];
let running: number;
let overlapped: boolean;

beforeEach(() => {
  search = async () => [found("api"), found("site", true), found("web")];
  failing = [];
  running = 0;
  overlapped = false;
  vi.mocked(open).mockResolvedValue("/code");
  vi.mocked(invoke).mockReset().mockImplementation(async (cmd, args) => {
    if (cmd === "find_repositories") return search();
    if (cmd === "list_worktrees") return [];
    if (cmd === "add_repository") {
      const { path } = args as { path: string };
      overlapped ||= running > 0;
      running++;
      await Promise.resolve();
      running--;
      if (failing.includes(path)) throw `not a directory: ${path}`;
      return repo(path);
    }
  });
  useStore.setState({ repositories: [repo("/code/site")], worktrees: {}, expanded: {}, terminals: [], toasts: [], repositoryChoice: null, addStep: null });
});

afterEach(cleanup);

async function pick() {
  render(<AddRepositoriesDialog />);
  await act(() => useStore.getState().addRepository());
}
const box = (name: RegExp | string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const button = (name: RegExp | string) => screen.getByRole<HTMLButtonElement>("button", { name });
const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const added = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === "add_repository").map(([, a]) => (a as { path: string }).path);
const listed = () => useStore.getState().repositories.map((r) => r.id);

it("offers the repositories in the folder, unticked except those already in the list", async () => {
  await pick();
  screen.getByRole("dialog", { name: "Add repositories from code" });
  expect(box("api").checked).toBe(false);
  expect(box(/^site.*Already added$/).checked).toBe(true);
  expect(box(/^site/).disabled).toBe(true);
  expect(button("Add repositories").disabled).toBe(true);
  expect(document.activeElement).toBe(box("Select all"));
  expect(added()).toEqual([]);
});

it("says how many will be added and adds them one at a time in name order", async () => {
  await pick();
  await click(box("web"));
  button("Add 1 repository");
  await click(box("api"));
  await click(button("Add 2 repositories"));

  expect(added()).toEqual(["/code/api", "/code/web"]);
  expect(overlapped).toBe(false);
  expect(listed()).toEqual(["/code/site", "/code/api", "/code/web"]);
  expect(useStore.getState().expanded).toMatchObject({ "/code/api": true, "/code/web": true });
  expect(vi.mocked(invoke)).toHaveBeenCalledWith("list_worktrees", { repoId: "/code/api" });
  expect(vi.mocked(invoke)).toHaveBeenCalledWith("list_worktrees", { repoId: "/code/web" });
  expect(useStore.getState().toasts).toEqual([]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("selects all that can be added and clears them again", async () => {
  await pick();
  await click(box("web"));
  expect(box("Select all").indeterminate).toBe(true);
  await click(box("Select all"));
  button("Add 2 repositories");
  await click(box("Select all"));
  expect(button("Add repositories").disabled).toBe(true);
});

it("adds the others when one fails, and says which failed and why", async () => {
  failing = ["/code/api"];
  await pick();
  await click(box("Select all"));
  await click(button("Add 2 repositories"));

  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("Couldn't add 1 repository");
  expect(alert.textContent).toContain("api: not a directory: /code/api");
  expect(document.activeElement).toBe(alert);
  expect(listed()).toEqual(["/code/site", "/code/web"]);
  expect(box(/^web/).disabled).toBe(true);
  button("Add 1 repository");
  button("Close");
});

it("adds the folder itself when asked to", async () => {
  await pick();
  await click(button("Add this folder as it is"));
  expect(added()).toEqual(["/code"]);
  expect(listed()).toEqual(["/code/site", "/code"]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("adds nothing on Cancel", async () => {
  await pick();
  await click(button("Cancel"));
  expect(added()).toEqual([]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("adds a folder with no repositories in it straight away", async () => {
  search = async () => [];
  await pick();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(listed()).toEqual(["/code/site", "/code"]);
});

it("says when the search fails and still offers the folder", async () => {
  search = async () => { throw "can't read /code: denied"; };
  await pick();
  expect(screen.getByRole("alert").textContent).toContain("can't read /code: denied");
  expect(screen.queryByRole("checkbox")).toBeNull();
  await click(button("Add this folder as it is"));
  expect(added()).toEqual(["/code"]);
});

it("shows the first 200 and says so", async () => {
  search = async () => Array.from({ length: 201 }, (_, i) => found(`r${String(i).padStart(3, "0")}`));
  await pick();
  screen.getByText(/Only the first 200/);
  expect(screen.queryByRole("checkbox", { name: "r200" })).toBeNull();
  await click(box("Select all"));
  button("Add 200 repositories");
});

it("reads the worktrees of a few at a time, and then the statuses", async () => {
  const names = Array.from({ length: 30 }, (_, i) => `r${i}`);
  search = async () => names.map((name) => found(name));
  const answer = vi.mocked(invoke).getMockImplementation()!;
  let loading = 0;
  let most = 0;
  let loaded = 0;
  const statusAfter: number[] = [];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "worktree_status") statusAfter.push(loaded);
    if (cmd !== "list_worktrees") return answer(cmd, args);
    most = Math.max(most, ++loading);
    await new Promise((r) => setTimeout(r));
    loading--;
    loaded++;
    const { repoId } = args as { repoId: string };
    return [{ id: repoId, repoId, path: repoId, name: "main", branch: "main", isPrimary: true }];
  });
  await pick();
  await click(box("Select all"));
  await click(button("Add 30 repositories"));
  await vi.waitFor(() => expect(statusAfter).toHaveLength(30));
  expect(statusAfter).toEqual(names.map(() => 30));
  expect(most).toBeGreaterThan(1);
  expect(most).toBeLessThanOrEqual(4);
});

it("searches one folder at a time, and a second Add does nothing meanwhile", async () => {
  let finish!: (found: FoundRepo[]) => void;
  search = () => new Promise((resolve) => { finish = resolve; });
  vi.mocked(open).mockClear();
  render(<AddRepositoriesDialog />);
  const { addRepository } = useStore.getState();
  const first = addRepository();
  expect(useStore.getState().addStep).toBe("choose");
  await addRepository();
  await vi.waitFor(() => expect(useStore.getState().addStep).toBe("search"));
  await addRepository();
  expect(open).toHaveBeenCalledTimes(1);
  await act(async () => { finish([found("api")]); await first; });
  expect(useStore.getState().addStep).toBeNull();
  await addRepository(); // nor while the person chooses among them
  expect(open).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("dialog")).toBeTruthy();
});

it("can add again after choosing no folder, or after the search failed", async () => {
  vi.mocked(open).mockResolvedValueOnce(null);
  await useStore.getState().addRepository();
  expect(useStore.getState().addStep).toBeNull();
  search = async () => { throw "denied"; };
  await useStore.getState().addRepository();
  expect(useStore.getState().addStep).toBeNull();
});

it("announces that they are being added", async () => {
  await pick();
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("");
  let finish!: () => void;
  const answer = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "add_repository") await new Promise<void>((resolve) => { finish = resolve; });
    return answer(cmd, args);
  });
  await click(box("web"));
  await click(button("Add 1 repository"));
  expect(status.textContent).toBe("Adding 1 repository…");
  await act(async () => finish());
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps the focus in the dialog while it adds, and adds only once", async () => {
  await pick();
  let finish!: () => void;
  const answer = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "add_repository") await new Promise<void>((resolve) => { finish = resolve; });
    return answer(cmd, args);
  });
  await click(box("web"));
  // As WebKit, which doesn't focus a button on a click, and leaves it on the checkbox.
  box("web").focus();
  await click(button("Add 1 repository"));
  const adding = button("Adding…");
  expect(document.activeElement).toBe(adding);
  expect(adding.getAttribute("aria-disabled")).toBe("true");
  fireEvent.keyDown(adding, { key: "Tab" });
  expect(document.activeElement).toBe(adding);
  await click(adding);
  failing = ["/code/web"];
  await act(async () => finish());
  expect(document.activeElement).toBe(screen.getByRole("alert"));
  expect(added()).toEqual(["/code/web"]);
});
