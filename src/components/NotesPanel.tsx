import { useStore, selectActiveWorktreeId, worktreeLabels } from "../state/store";

/**
 * Right-side notes pane (issue #13). Shows a single freeform textarea bound to
 * the active worktree's note. Holds no local state — it selects the active
 * worktree and its note from the store, so every session-switch path (tab
 * click, session click, keyboard nav, MRU) drives it for free. Renders nothing
 * when closed or when no worktree is active.
 */
export function NotesPanel() {
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  const notesOpen = useStore((s) => s.notesOpen);
  const note = useStore((s) => (activeWorktreeId ? s.notes[activeWorktreeId] ?? "" : ""));
  const setNote = useStore((s) => s.setNote);
  // Named as in the session list: an imported terminal by its title, a worktree
  // or folder by its label, a remote session without either by its tab title.
  const name = useStore((s) => {
    const tabs = s.terminals.filter((t) => t.worktreeId === activeWorktreeId);
    return tabs.find((t) => t.attachment)?.title
      ?? (activeWorktreeId ? worktreeLabels(s.repositories, s.worktrees)[activeWorktreeId]?.branch : undefined)
      ?? tabs.find((t) => t.remote)?.title
      ?? "terminal";
  });

  if (!notesOpen || !activeWorktreeId) return null;

  return (
    <aside className="notes-panel">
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
        onChange={(e) => setNote(activeWorktreeId, e.target.value)}
      />
    </aside>
  );
}
