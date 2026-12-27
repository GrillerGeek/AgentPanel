import { describe, it, expect } from "vitest";
import { deletedText, repoRemovalCounts, repoRemovalRequest, repoWorktreeIds } from "./repoRemoval";
import { draftKey } from "./diffDrafts";
import type { TerminalTab, Worktree } from "../types";

const FOLDER = "Your folder, code and git history are not changed.";
const none = { name: "shop-api", localTerminals: 0, attachedTerminals: 0, notes: 0, comments: 0 };

describe("repoRemovalRequest", () => {
  it("names everything that will be lost, and always asks", () => {
    const r = repoRemovalRequest({ ...none, localTerminals: 2, notes: 1, comments: 3 });
    expect(r.message).toBe('Remove "shop-api" from AgentPanel?');
    expect(r.detail).toBe(`This stops 2 terminals and deletes 1 note and 3 review comments. ${FOLDER}`);
    expect(r.confirmLabel).toBe("Stop terminals and remove");
    expect(r.danger).toBe(true);
    expect(r.dontAskKey).toBeUndefined();
  });

  it("stays light when nothing is lost", () => {
    const r = repoRemovalRequest(none);
    expect(r.detail).toBe(FOLDER);
    expect(r.confirmLabel).toBe("Remove");
    expect(r.dontAskKey).toBe("remove-repo");
  });

  it.each([
    ["only notes", { notes: 2 }, "This deletes 2 notes.", "Remove", undefined],
    ["only comments", { comments: 1 }, "This deletes 1 review comment.", "Remove", undefined],
    ["one of each", { localTerminals: 1, notes: 1, comments: 1 },
      "This stops 1 terminal and deletes 1 note and 1 review comment.", "Stop terminals and remove", undefined],
    ["attached only", { attachedTerminals: 2 }, "Remote and imported programs keep running.", "Remove", "remove-repo"],
    ["local with attached", { localTerminals: 1, attachedTerminals: 1 },
      "This stops 1 terminal. Remote and imported programs keep running.", "Stop terminals and remove", undefined],
    ["unconnected only", { unconnectedTerminals: 1 },
      "1 terminal that is not connected may keep running in Herdr.", "Remove", undefined],
    ["unconnected with local", { localTerminals: 1, unconnectedTerminals: 2 },
      "This stops 1 terminal. 2 terminals that are not connected may keep running in Herdr.", "Stop terminals and remove", undefined],
  ])("%s", (_, counts, lead, label, key) => {
    const r = repoRemovalRequest({ ...none, ...counts });
    expect(r.detail).toBe(`${lead} ${FOLDER}`);
    expect(r.confirmLabel).toBe(label);
    expect(r.dontAskKey).toBe(key);
  });
});

describe("deletedText", () => {
  it.each([
    [{ notes: 1, comments: 3 }, "deletes 1 note and 3 review comments"],
    [{ notes: 2, comments: 0 }, "deletes 2 notes"],
    [{ notes: 0, comments: 1 }, "deletes 1 review comment"],
    [{ notes: 0, comments: 0 }, ""],
  ])("%o", (counts, text) => {
    expect(deletedText(counts)).toBe(text);
  });
});

const herdr = { kind: "herdr" as const, executable: "herdr-core", session: "agentpanel", key: "k" };
const tab = (id: string, worktreeId: string, panes: TerminalTab["panes"], repoId?: string): TerminalTab =>
  ({ id, worktreeId, repoId, cwd: "/x", title: id, panes });
const comment = { id: "c", file: "a", line: 1, code: "", body: "t" };

describe("repoRemovalCounts", () => {
  const state = {
    worktrees: { r1: [{ id: "w1" } as Worktree], r2: [{ id: "w2" } as Worktree] },
    terminals: [
      tab("a", "w1", [
        { id: "shell" },
        { id: "managed", runtime: herdr },
      ]),
      tab("b", "w1", [
        { id: "imported", runtime: { ...herdr, attachOnly: true } },
        { id: "far", runtime: { ...herdr, target: {} as never } },
      ]),
      tab("c", "gone", [{ id: "opening", runtime: herdr }, { id: "lost", runtime: herdr }], "r1"),
      tab("d", "w2", [{ id: "other" }]),
    ],
    paneSessions: { managed: 1, imported: 2, far: 3, lost: 4 },
    agentStatus: { lost: "disconnected" as const },
    notes: { w1: "todo", gone: "  \n", w2: "keep" },
    diffComments: { w1: [comment], gone: [comment], w2: [comment] },
    diffDrafts: {},
  };

  it("finds worktrees from the list and from tabs carrying the repository id", () => {
    expect([...repoWorktreeIds(state, "r1")]).toEqual(["w1", "gone"]);
  });

  it("counts only this repository, by what happens to each pane", () => {
    expect(repoRemovalCounts(state, "r1")).toEqual({
      localTerminals: 2, attachedTerminals: 2, unconnectedTerminals: 2, notes: 1, comments: 2,
    });
  });

  it("counts drafts of new comments, but not unfinished edits of saved ones", () => {
    const diffDrafts = {
      [draftKey("w1", "a", 1)]: "new",
      [draftKey("gone", "a", null)]: "new, whole file",
      [draftKey("w1", "a", 1, "c")]: "edit",
      [draftKey("w2", "a", 1)]: "another repository",
    };
    expect(repoRemovalCounts({ ...state, diffDrafts }, "r1").comments).toBe(4);
  });
});
