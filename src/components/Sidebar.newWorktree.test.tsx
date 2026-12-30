// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NewWorktreeForm } from "./Sidebar";
import { useStore } from "../state/store";
import type { RemoteTarget, Repository } from "../types";

const platform = vi.hoisted(() => ({ IS_MAC: false, IS_WINDOWS: false }));
vi.mock("../lib/platform", () => platform);
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const remote: RemoteTarget = { endpoint: { executable: "hc", session: "work" }, coreId: "c", machine: "linux", machineId: "m", session: "dev" };
const repo: Repository = { id: "r1", path: "/shop-api", name: "shop-api", isGit: true, defaultBranch: "main" };
const createWorktree = vi.fn();
const listBranches = vi.fn();

beforeEach(() => {
  platform.IS_WINDOWS = false;
  createWorktree.mockReset().mockResolvedValue(undefined);
  listBranches.mockReset().mockResolvedValue(["main"]);
  useStore.setState({ repositories: [repo], worktrees: {}, createWorktree, listBranches });
});
afterEach(cleanup);

const nameField = () => screen.getByRole("textbox", { name: "New branch name" });
const offer = () => screen.queryByRole("button", { name: "Open existing branch" });

async function openForm(target: Repository = repo) {
  render(<NewWorktreeForm repo={target} />);
  await userEvent.click(screen.getByRole("button", { name: "New worktree" }));
  await screen.findByRole("option", { name: "main" });
}

async function submitBranch(name: string, target?: Repository) {
  await openForm(target);
  await userEvent.type(nameField(), name);
  await userEvent.click(screen.getByRole("button", { name: "Create" }));
}

describe("cancelling", () => {
  it.each([
    ["Cancel", () => userEvent.click(screen.getByRole("button", { name: "Cancel" }))],
    ["Escape", () => userEvent.type(nameField(), "{Escape}")],
  ])("%s clears the form", async (_, cancel) => {
    listBranches.mockResolvedValue(["main", "dev"]);
    createWorktree.mockRejectedValueOnce("branch-exists");
    await submitBranch("abc");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Base branch" }), "dev");
    await cancel();
    await userEvent.click(screen.getByRole("button", { name: "New worktree" }));
    expect(nameField()).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Base branch" })).toHaveValue("main");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves the form ready to be asked for again", async () => {
    await openForm();
    await userEvent.type(nameField(), "abc");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    act(() => useStore.getState().requestNewWorktree(repo.id));
    expect(nameField()).toHaveFocus();
    expect(nameField()).toHaveValue("");
  });
});

it("puts Cancel before Create", async () => {
  await openForm();
  expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Cancel", "Create"]);
});

describe("branch names", () => {
  it("shows the converted name and its folder while typing, then creates it", async () => {
    await openForm();
    await userEvent.type(nameField(), "my");
    expect(screen.queryByText(/Will be created as/)).toBeNull();
    await userEvent.type(nameField(), " fix");
    expect(screen.getByText("Will be created as my-fix")).toBeInTheDocument();
    expect(screen.getByText(/shop-api-worktrees\/my-fix$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(createWorktree).toHaveBeenCalledWith("r1", "my-fix", "main");
  });

  it("shows a backslash in the folder on Windows", async () => {
    platform.IS_WINDOWS = true;
    await openForm();
    await userEvent.type(nameField(), "feat");
    expect(screen.getByText(/shop-api-worktrees\\feat$/)).toBeInTheDocument();
  });

  it.each([repo, { ...repo, remote }])("explains an empty or invalid name without running git", async (target) => {
    await openForm(target);
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a branch name.");
    await userEvent.type(nameField(), "a..b{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent('Branch names can\'t contain "..".');
    expect(createWorktree).not.toHaveBeenCalled();
  });
});

describe("existing branches", () => {
  it("offers the existing branch and says the base won't apply", async () => {
    createWorktree.mockRejectedValueOnce("branch-exists");
    await submitBranch("my fix");
    expect(screen.getByRole("alert")).toHaveTextContent('"my-fix" already exists. Opening it keeps its own history, so "based on" won\'t apply.');
    expect(screen.queryByText(/Will be created as/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open existing branch" }));
    expect(createWorktree).toHaveBeenLastCalledWith("r1", "my-fix", undefined, true);
    expect(screen.queryByRole("textbox", { name: "New branch name" })).toBeNull();
  });

  it("removes the offer when the name is edited", async () => {
    createWorktree.mockRejectedValueOnce("branch-exists");
    await submitBranch("feat");
    expect(offer()).toBeInTheDocument();
    await userEvent.type(nameField(), " 2");
    expect(screen.getByText("Will be created as feat-2")).toBeInTheDocument();
    expect(offer()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not bring the offer back when the form is reopened", async () => {
    createWorktree.mockRejectedValueOnce("branch-exists");
    await submitBranch("feat");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "New worktree" }));
    expect(offer()).toBeNull();
  });
});

describe("other failures", () => {
  it.each([
    { target: repo, message: "fatal: '/x' already exists", headline: "Git couldn't create this worktree.", open: false },
    // A remote worktree may exist despite the error, so don't say it doesn't.
    {
      target: { ...repo, remote },
      message: "Worktree creation completed, but refresh failed: offline. Refresh before retrying.",
      headline: "Couldn't finish creating this worktree.",
      open: true,
    },
  ])("says \"$headline\" and keeps the raw message under Details", async ({ target, message, headline, open }) => {
    createWorktree.mockRejectedValueOnce(message);
    await submitBranch("feat", target);
    expect(screen.getByRole("alert")).toHaveTextContent(headline);
    const details = screen.getByText("Details").closest("details");
    expect(details).toHaveTextContent(message);
    expect(details).toHaveProperty("open", open);
    expect(offer()).toBeNull();
  });

  it("does not blame worktree creation when the branch list fails to load", async () => {
    listBranches.mockRejectedValue("not a git repository");
    render(<NewWorktreeForm repo={repo} />);
    await userEvent.click(screen.getByRole("button", { name: "New worktree" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the list of branches.");
    expect(screen.getByText("Details").closest("details")).toHaveTextContent("not a git repository");
  });
});
