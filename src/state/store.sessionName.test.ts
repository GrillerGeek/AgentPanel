import { expect, it, vi } from "vitest";
import { sessionName } from "./store";
import type { TerminalTab } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

const tab = (title: string, extra: Partial<TerminalTab> = {}): TerminalTab =>
  ({ id: title, worktreeId: "wt", cwd: "/x", title, panes: [{ id: title }], ...extra });
const attachment = { machine: "devbox", session: "work" };
const remote = { machine: "devbox" } as TerminalTab["remote"];
const labels = { wt: { repo: "shop-api", branch: "feat/x" } };

it("uses an imported terminal's title first", () => {
  expect(sessionName("wt", [tab("shell"), tab("build box", { attachment })], labels)).toBe("build box");
});

it("uses the worktree's label before a remote tab's title", () => {
  expect(sessionName("wt", [tab("claude", { remote })], labels)).toBe("feat/x");
});

it("uses a remote tab's title when the worktree isn't listed", () => {
  expect(sessionName("wt", [tab("shell"), tab("claude", { remote })], {})).toBe("claude");
});

it("says terminal when nothing names the session, and ignores other sessions", () => {
  const others = [tab("other", { worktreeId: "wt2", attachment }), tab("far", { worktreeId: "wt2", remote })];
  expect(sessionName("wt", [...others, tab("shell")], {})).toBe("terminal");
});
