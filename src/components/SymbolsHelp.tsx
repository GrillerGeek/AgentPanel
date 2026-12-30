import type { ReactNode } from "react";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { CheckIcon, StatusIcon } from "./StatusIcon";

type Row = [symbol: ReactNode, name: string, meaning: string];

const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "Agents, in sessions and tabs",
    rows: [
      [<StatusIcon state="awaiting" />, "Needs your input", "the agent waits for an answer"],
      [<StatusIcon state="running" />, "Working", "the agent is busy"],
      [<StatusIcon state="finished" />, "Finished", "and you have not looked at it yet"],
      [<StatusIcon state="failed" />, "Failed", "the agent reported an error"],
      [<StatusIcon state="idle" />, "Idle", "nothing new is happening"],
      [<StatusIcon state="unknown" />, "Exited, disconnected or no status", "the words in the session or the tab's tooltip say which"],
    ],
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
      ["↑", "Ahead", "commits that upstream does not have"],
      ["↓", "Behind", "upstream commits that are not here"],
      ["●", "Changed files", "not committed yet"],
      ["", "primary", "the repository's own folder"],
      ["", "Unavailable", "Git's status could not be read"],
    ],
  },
];

/** Each symbol in the sidebar and the tabs with its meaning. */
export function SymbolsHelp({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="What the symbols mean" onClose={onClose} width={440} footer={<Button onClick={onClose}>Close</Button>}>
      {GROUPS.map(({ title, rows }) => (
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
        </section>
      ))}
    </Dialog>
  );
}
