import type { ConfirmRequest, DiffComment, TerminalTab, Worktree } from "../types";
import type { AgentState } from "../state/activity";
import { parseDraftKey } from "./diffDrafts";

interface RepoRemovalCounts {
  localTerminals: number;
  attachedTerminals: number;
  /** Herdr terminals AgentPanel started but cannot currently reach to stop. */
  unconnectedTerminals?: number;
  notes: number;
  /** Saved review comments, and drafts of new ones. */
  comments: number;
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

/** What removing the repository would do, counting each pane as one terminal. */
export function repoRemovalCounts(state: RepoState, repoId: string): Required<RepoRemovalCounts> {
  const ids = [...repoWorktreeIds(state, repoId)];
  const counts = { localTerminals: 0, attachedTerminals: 0, unconnectedTerminals: 0, notes: 0, comments: 0 };
  for (const id of ids) {
    if (state.notes[id]?.trim()) counts.notes++;
    counts.comments += state.diffComments[id]?.length ?? 0;
  }
  for (const key of Object.keys(state.diffDrafts)) {
    const draft = parseDraftKey(key);
    // An unfinished edit belongs to a saved comment, which is already counted.
    if (draft && draft.commentId === undefined && ids.includes(draft.worktreeId)) counts.comments++;
  }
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

export function repoRemovalRequest({
  name, localTerminals, attachedTerminals, unconnectedTerminals = 0, notes, comments,
}: RepoRemovalCounts & { name: string }): ConfirmRequest {
  const deleted = [notes && plural(notes, "note"), comments && plural(comments, "review comment")].filter(Boolean);
  const lost = [
    localTerminals && `stops ${plural(localTerminals, "terminal")}`,
    deleted.length && `deletes ${deleted.join(" and ")}`,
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
