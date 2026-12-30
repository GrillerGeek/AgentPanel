import type { ConfirmRequest, DiffComment, TerminalTab, Worktree } from "../types";
import type { AgentState } from "../state/activity";
import { parseDraftKey } from "./diffDrafts";

/** Notes and review text that go when their worktrees do. */
interface ReviewCounts {
  notes: number;
  /** Saved review comments, and drafts of new ones. */
  comments: number;
}

interface RepoRemovalCounts extends ReviewCounts {
  localTerminals: number;
  attachedTerminals: number;
  /** Herdr terminals AgentPanel started but cannot currently reach to stop. */
  unconnectedTerminals?: number;
}

interface RepoState {
  worktrees: Record<string, Worktree[]>;
  terminals: TerminalTab[];
  paneSessions: Record<string, number>;
  agentStatus: Record<string, AgentState>;
  notes: Record<string, string>;
  diffComments: Record<string, DiffComment[]>;
  diffDrafts: Record<string, string>;
}

/** Every worktree id whose terminals, notes and comments go with the repository. */
export function repoWorktreeIds(state: Pick<RepoState, "worktrees" | "terminals">, repoId: string): Set<string> {
  const ids = new Set((state.worktrees[repoId] ?? []).map((w) => w.id));
  for (const tab of state.terminals) if (tab.repoId === repoId) ids.add(tab.worktreeId);
  return ids;
}

/** The notes and review comments that removing these worktrees would delete. */
export function reviewCounts(
  state: Pick<RepoState, "notes" | "diffComments" | "diffDrafts">,
  worktreeIds: string[],
): ReviewCounts {
  const counts = { notes: 0, comments: 0 };
  for (const id of worktreeIds) {
    if (state.notes[id]?.trim()) counts.notes++;
    counts.comments += state.diffComments[id]?.length ?? 0;
  }
  for (const key of Object.keys(state.diffDrafts)) {
    const draft = parseDraftKey(key);
    // An unfinished edit belongs to a saved comment, which is already counted.
    if (draft && draft.commentId === undefined && worktreeIds.includes(draft.worktreeId)) counts.comments++;
  }
  return counts;
}

/** What removing the repository would do, counting each pane as one terminal. */
export function repoRemovalCounts(state: RepoState, repoId: string): Required<RepoRemovalCounts> {
  const ids = [...repoWorktreeIds(state, repoId)];
  const counts = { localTerminals: 0, attachedTerminals: 0, unconnectedTerminals: 0, ...reviewCounts(state, ids) };
  for (const tab of state.terminals) {
    if (!ids.includes(tab.worktreeId)) continue;
    for (const pane of tab.panes) {
      // Attached and remote panes only ever detach. A Herdr pane can only be
      // stopped through a live connection.
      if (pane.runtime?.attachOnly || pane.runtime?.target) counts.attachedTerminals++;
      else if (pane.runtime && (state.paneSessions[pane.id] === undefined || state.agentStatus[pane.id] === "disconnected"))
        counts.unconnectedTerminals++;
      else counts.localTerminals++;
    }
  }
  return counts;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "deletes 1 note and 3 review comments", or "" when there is nothing to delete. */
export function deletedText({ notes, comments }: ReviewCounts): string {
  const deleted = [notes && plural(notes, "note"), comments && plural(comments, "review comment")].filter(Boolean);
  return deleted.length ? `deletes ${deleted.join(" and ")}` : "";
}

/** The same as a sentence to put after another one. */
export function alsoDeletesText(counts: ReviewCounts): string {
  const deleted = deletedText(counts);
  return deleted && ` Also ${deleted}.`;
}

/** What removing a local worktree does; `branch` is the one that is checked out, if any. */
export function localRemovalText(counts: ReviewCounts, branch: string | null | undefined): string {
  const kept = branch ? "The branch is kept." : "No branch is checked out here, but a branch or tag has all its commits.";
  return `Stops all terminals in this worktree and deletes its directory.${alsoDeletesText(counts)} ${kept}`;
}

export function repoRemovalRequest({
  name, localTerminals, attachedTerminals, unconnectedTerminals = 0, notes, comments,
}: RepoRemovalCounts & { name: string }): ConfirmRequest {
  const lost = [
    localTerminals && `stops ${plural(localTerminals, "terminal")}`,
    deletedText({ notes, comments }),
  ].filter(Boolean);
  const detail = [
    lost.length && `This ${lost.join(" and ")}.`,
    attachedTerminals && "Remote and imported programs keep running.",
    unconnectedTerminals && `${plural(unconnectedTerminals, "terminal")} that ${unconnectedTerminals === 1 ? "is" : "are"} not connected may keep running in Herdr.`,
    "Your folder, code and git history are not changed.",
  ].filter(Boolean).join(" ");
  return {
    message: `Remove "${name}" from AgentPanel?`,
    detail,
    confirmLabel: localTerminals ? "Stop terminals and remove" : "Remove",
    danger: true,
    // Something would be lost or left behind: ask even after "Don't ask again".
    ...(lost.length || unconnectedTerminals ? {} : { dontAskKey: "remove-repo" }),
  };
}
