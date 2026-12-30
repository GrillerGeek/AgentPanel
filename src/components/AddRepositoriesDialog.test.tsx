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
  useStore.setState({ repositories: [repo("/code/site")], worktrees: {}, expanded: {}, terminals: [], toasts: [], repositoryChoice: null });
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
