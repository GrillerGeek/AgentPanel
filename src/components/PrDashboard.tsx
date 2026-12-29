import { useMemo } from "react";
import { useStore, worktreeLabels } from "../state/store";
import { prStateLabel } from "../lib/prState";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { PrLink } from "./PrLink";
import { CheckIcon } from "./StatusIcon";

// Sort order: failing CI first (that's what needs you), then pending, none, passing.
const CHECK_RANK: Record<string, number> = { failing: 0, pending: 1, none: 2, passing: 3 };

/** A cross-repo roll-up of every open PR + its CI state — one triage list instead
 *  of scanning the sidebar row by row (the OSS-maintainer ask). */
export function PrDashboard({ onClose }: { onClose: () => void }) {
  const prs = useStore((s) => s.prs);
  const repositories = useStore((s) => s.repositories);
  const worktrees = useStore((s) => s.worktrees);
  const labels = useMemo(() => worktreeLabels(repositories, worktrees), [repositories, worktrees]);

  const rows = Object.entries(prs)
    .flatMap(([wtId, pr]) => (pr ? [{ wtId, pr, label: labels[wtId] }] : []))
    .sort((a, b) => (CHECK_RANK[a.pr.checks] ?? 9) - (CHECK_RANK[b.pr.checks] ?? 9));

  return (
    <Dialog
      title="Pull requests across all repos"
      onClose={onClose}
      width={720}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {repositories.some((r) => r.remote) && <p className="muted">Remote repository PR status is unavailable; this dashboard queries local repositories only.</p>}
      {rows.length === 0 && (
        <div className="palette-empty">No open PRs detected (needs the GitHub CLI `gh`).</div>
      )}
      {rows.length > 0 && (
        <ul className="row-list" role="list" aria-label="Pull requests">
          {rows.map(({ wtId, pr, label }) => (
            <li key={wtId}>
              <PrLink
                pr={pr}
                className="pr-row"
                title={`${pr.title}\nchecks: ${pr.checks}`}
                description={[label?.branch ?? wtId, label?.repo, prStateLabel(pr.state)].filter(Boolean).join(", ")}
              >
                <CheckIcon checks={pr.checks} />
                <span className="pr-num">#{pr.number}</span>
                <span className="pr-branch">{label?.branch ?? wtId}</span>
                <span className="pr-repo">{label?.repo ?? ""}</span>
                <span className="pr-state">{prStateLabel(pr.state)}</span>
                <span className="pr-title">{pr.title}</span>
              </PrLink>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
