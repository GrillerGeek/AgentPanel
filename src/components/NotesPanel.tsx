import { useMemo } from "react";
import { useStore, selectActiveWorktreeId, sessionName, worktreeLabels } from "../state/store";
import { SidePanel } from "./SidePanel";

/**
 * Right-side notes pane (issue #13). Shows a single freeform textarea bound to
 * the active worktree's note. Holds no local state — it selects the active
 * worktree and its note from the store, so every session-switch path (tab
 * click, session click, keyboard nav) drives it for free. Renders nothing
 * when closed or when no worktree is active.
 */
export function NotesPanel() {
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  const notesOpen = useStore((s) => s.notesOpen);
  if (!notesOpen || !activeWorktreeId) return null;
  return <OpenNotes worktreeId={activeWorktreeId} />;
}

/** The open pane. Apart, so that nothing here is worked out while it is closed. */
function OpenNotes({ worktreeId }: { worktreeId: string }) {
  const note = useStore((s) => s.notes[worktreeId] ?? "");
  const setNote = useStore((s) => s.setNote);
  const terminals = useStore((s) => s.terminals);
  const repositories = useStore((s) => s.repositories);
  const worktrees = useStore((s) => s.worktrees);
  const labels = useMemo(() => worktreeLabels(repositories, worktrees), [repositories, worktrees]);
  const name = sessionName(worktreeId, terminals, labels);

  return (
    <SidePanel name="Notes" className="notes-panel">
      <header className="panel-head">
        <span className="panel-title">Notes</span>
        <span className="panel-context" title={name}>{name}</span>
      </header>
      <textarea
        className="notes-textarea"
        aria-label="Session notes"
        value={note}
        placeholder="Notes & tasks for this session…"
        spellCheck={false}
        onChange={(e) => setNote(worktreeId, e.target.value)}
      />
    </SidePanel>
  );
}
