import type { ReactNode } from "react";
import { sessionStatusText, type SessionState } from "../state/activity";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { CheckIcon, StatusIcon } from "./StatusIcon";

type Row = [symbol: ReactNode, name: string, meaning: string];

// A Record, so that a new state doesn't compile until it has a row. The rows are in this order.
const AGENT_MEANINGS: Record<SessionState, string> = {
  awaiting: "the agent waits for an answer",
  running: "the agent is busy",
  finished: "the agent is done and you have not looked at it yet",
  failed: "the agent reported an error",
  idle: "nothing new is happening",
  disconnected: "the connection to the terminal is lost",
  exited: "the terminal's program has ended",
  unknown: "nothing is known yet, or the program does not report it",
};

const GROUPS: { title: string; rows: Row[]; note?: string }[] = [
  {
    title: "Agents, in sessions and tabs",
    rows: (Object.keys(AGENT_MEANINGS) as SessionState[]).map(
      (state): Row => [<StatusIcon state={state} />, sessionStatusText(state), AGENT_MEANINGS[state]],
    ),
    note: `${sessionStatusText("disconnected")}, ${sessionStatusText("exited")} and ${sessionStatusText("unknown")} have the same symbol. The words in the session or in the tab's tooltip say which it is.`,
  },
  {
    title: "Pull requests",
    rows: [
      [<CheckIcon checks="passing" />, "Checks passed", ""],
      [<CheckIcon checks="failing" />, "Checks failed", ""],
      [<CheckIcon checks="pending" />, "Checks running", ""],
      [<CheckIcon checks="none" />, "No checks", "in the list of pull requests; the sidebar shows only the number"],
    ],
  },
  {
    title: "Worktrees",
    rows: [
      ["↑", "Commits to push", "the upstream branch does not have them yet"],
      ["↓", "Commits to pull", "the upstream branch has them and this worktree does not"],
      ["●", "Uncommitted files", "changed files that are not committed yet"],
      ["", "primary", "the repository's own folder"],
      ["", "Unavailable", "Git's status could not be read"],
    ],
  },
];

/** Each symbol in the sidebar and the tabs with its meaning. */
export function SymbolsHelp({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="What the symbols mean" onClose={onClose} width={800} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="symbol-groups">
        {GROUPS.map(({ title, rows, note }) => (
          <section key={title} className="symbols">
            <h3>{title}</h3>
            <ul className="row-list" role="list">
              {rows.map(([symbol, name, meaning]) => (
                <li key={name}>
                  <span className="symbol" aria-hidden="true">{symbol}</span>
                  <span><strong>{name}</strong>{meaning && `: ${meaning}`}</span>
                </li>
              ))}
            </ul>
            {note && <p>{note}</p>}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
