import { useEffect, useId, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore, selectActiveWorktreeId, worktreeLabels } from "../state/store";
import { fuzzyScore } from "../lib/fuzzy";
import type { ActionId } from "../lib/shortcuts";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { focusFallback, useFocusTrap } from "../lib/useFocusTrap";
import { useShortcuts } from "../lib/useShortcuts";
import { SCHEMES } from "../themes/schemes";
import { Shortcut } from "./Shortcut";

interface Command {
  id: string;
  title: string;
  subtitle?: string;
  /** what its shortcut is for */
  action?: ActionId;
  run: () => void | Promise<void>;
}

export function CommandPalette({
  mode,
  onClose,
  onOpenSettings,
  onOpenPrDashboard,
}: {
  mode: "commands" | "files";
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenPrDashboard: () => void;
}) {
  const backdropRef = useEscapeToClose<HTMLDivElement>(onClose);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, { fallback: focusFallback });
  const repositories = useStore((s) => s.repositories);
  const worktrees = useStore((s) => s.worktrees);
  const terminals = useStore((s) => s.terminals);
  const activeTabId = useStore((s) => s.activeTabId);
  const attached = useStore((s) => !!s.terminals.find((t) => t.id === s.activeTabId)?.attachment);
  const remoteActive = useStore((s) => !!s.terminals.find((t) => t.id === s.activeTabId)?.remote);
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  const agentCommands = useStore((s) => s.settings.agentCommands);
  const addRepository = useStore((s) => s.addRepository);
  const openWorktreeTerminal = useStore((s) => s.openWorktreeTerminal);
  const duplicateActiveTerminal = useStore((s) => s.duplicateActiveTerminal);
  const splitActiveTab = useStore((s) => s.splitActiveTab);
  const runAgentInActive = useStore((s) => s.runAgentInActive);
  const setActiveWorktree = useStore((s) => s.setActiveWorktree);
  const requestCloseSession = useStore((s) => s.requestCloseSession);
  const updateSettings = useStore((s) => s.updateSettings);
  const requestCloseTab = useStore((s) => s.requestCloseTab);

  const shortcuts = useShortcuts();

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  /** null until they have been read */
  const [files, setFiles] = useState<string[] | null>(null);
  const editorCommand = useStore((s) => s.settings.editorCommand);
  const activeWorktree = useStore((s) =>
    Object.values(s.worktrees).flat().find((w) => w.id === selectActiveWorktreeId(s)) ?? null,
  );

  const commands = useMemo<Command[]>(() => {
    const cmds: Command[] = [
      { id: "add-repo", title: "Add repository…", run: addRepository },
      { id: "pr-dash", title: "Pull requests across all repos…", run: onOpenPrDashboard },
      { id: "settings", title: "Open settings…", run: onOpenSettings },
      { id: "reopen-term", title: "Reopen closed terminal", action: "reopenTerminal", run: () => useStore.getState().reopenLastTab() },
      { id: "zoom-in", title: "Zoom in", action: "zoomIn", run: () => useStore.getState().zoom(1) },
      { id: "zoom-out", title: "Zoom out", action: "zoomOut", run: () => useStore.getState().zoom(-1) },
      { id: "zoom-reset", title: "Reset zoom", action: "zoomReset", run: () => useStore.getState().zoom(0) },
      { id: "toggle-notes", title: "Toggle notes panel", run: () => useStore.getState().toggleNotes() },
      ...(!attached ? [{ id: "toggle-diff", title: "Toggle Review panel (diff)", run: () => useStore.getState().toggleDiff() }] : []),
    ];
    if (activeTabId) {
      if (!attached) {
      cmds.push({ id: "new-term", title: "New terminal (current worktree)", action: "newTerminal", run: duplicateActiveTerminal });
      cmds.push({ id: "split", title: "Split: second terminal beside this one", run: splitActiveTab });
      for (const cmd of agentCommands) {
        cmds.push({ id: `agent:${cmd}`, title: `Run ${cmd}`, subtitle: "in a new terminal, or in this one if it can be reused", run: () => runAgentInActive(cmd) });
      }
      }
      cmds.push({ id: "rename-term", title: "Rename terminal…", run: () => useStore.getState().requestTabMenu(activeTabId) });
      cmds.push({ id: "close-term", title: attached ? "Detach active terminal (leave program running)" : "Close active terminal", action: "closeTerminal", run: () => void requestCloseTab(activeTabId) });
      if (activeWorktreeId) {
        cmds.push({
          id: "close-session",
          title: attached ? "Detach current terminal session" : "Close current session (all its terminals)",
          run: () => void requestCloseSession(activeWorktreeId),
        });
      }
    }
    // Jump to an active session (worktree with terminals).
    const labels = worktreeLabels(repositories, worktrees);
    for (const wtId of [...new Set(terminals.map((t) => t.worktreeId))]) {
      const l = labels[wtId];
      const attachment = terminals.find((t) => t.worktreeId === wtId && t.attachment);
      cmds.push({
        id: `session:${wtId}`,
        title: `Go to ${attachment?.title ?? l?.branch ?? "session"}`,
        subtitle: attachment ? `${attachment.attachment!.machine} · ${attachment.cwd}` : l?.repo ? `session · ${l.repo}` : "session",
        run: () => setActiveWorktree(wtId),
      });
    }
    // Switch theme.
    for (const sc of SCHEMES) {
      cmds.push({ id: `theme:${sc.slug}`, title: `Theme: ${sc.name}`, subtitle: sc.variant, run: () => updateSettings({ theme: sc.slug }) });
    }
    // Open any worktree (creates/focuses a terminal).
    for (const repo of repositories) {
      for (const wt of worktrees[repo.id] ?? []) {
        cmds.push({ id: `wt:${wt.id}`, title: `Open ${wt.name}`, subtitle: repo.name, run: () => openWorktreeTerminal(wt) });
      }
    }
    return cmds;
  }, [
    repositories,
    worktrees,
    terminals,
    activeTabId,
    attached,
    activeWorktreeId,
    agentCommands,
    addRepository,
    onOpenSettings,
    onOpenPrDashboard,
    duplicateActiveTerminal,
    splitActiveTab,
    runAgentInActive,
    setActiveWorktree,
    requestCloseSession,
    updateSettings,
    requestCloseTab,
    openWorktreeTerminal,
  ]);

  // Fetched on open and discarded on close — no cache. A palette open is a
  // deliberate, infrequent action, and caching would need invalidating against
  // the file-watcher event that fires constantly while an agent writes.
  useEffect(() => {
    setFiles(null);
    if (mode !== "files" || !activeWorktree || activeWorktree.remote || remoteActive) return;
    let cancelled = false;
    void invoke<string[]>("worktree_files", { path: activeWorktree.path })
      .then((f) => {
        if (!cancelled) setFiles(f);
      })
      .catch(() => {
        if (!cancelled) setFiles([]); // spec R5 — never toast
      });
    return () => {
      cancelled = true;
    };
  }, [mode, activeWorktree, remoteActive]);

  const filtered = useMemo(() => {
    const scored = commands
      .map((c) => ({ c, score: fuzzyScore(query, `${c.title} ${c.subtitle ?? ""}`) }))
      .filter((x): x is { c: Command; score: number } => x.score !== null);
    if (query) scored.sort((a, b) => b.score - a.score);
    return scored.map((x) => x.c);
  }, [commands, query]);

  const MAX_ROWS = 200;

  const filteredFiles = useMemo(() => {
    const scored = (files ?? [])
      .map((f) => ({ f, score: fuzzyScore(query, f) }))
      .filter((x): x is { f: string; score: number } => x.score !== null);
    if (query) scored.sort((a, b) => b.score - a.score);
    return scored.map((x) => x.f);
  }, [files, query]);

  const shownFiles = filteredFiles.slice(0, MAX_ROWS);
  const truncated = filteredFiles.length - shownFiles.length;

  // Reset selection when the result set changes.
  useEffect(() => setSelected(0), [query]);

  // Keep the selected row in view.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const runSelected = () => {
    if (mode === "files") {
      const file = shownFiles[selected];
      if (file && activeWorktree && !activeWorktree.remote && !remoteActive) {
        // Reuses the shipped open_in_editor command and editorCommand setting.
        void invoke("open_in_editor", {
          command: editorCommand,
          path: `${activeWorktree.path}/${file}`,
        }).catch(() => {
          /* the editor command is user-configured; a bad one is their setting to fix */
        });
      }
      onClose();
      return;
    }
    const cmd = filtered[selected];
    if (cmd) void cmd.run();
    onClose();
  };

  const options = mode === "files"
    ? shownFiles.map((file) => ({ key: file, title: file, subtitle: undefined, shortcut: "" }))
    : filtered.map((cmd) => ({ key: cmd.id, title: cmd.title, subtitle: cmd.subtitle, shortcut: cmd.action ? shortcuts[cmd.action] : "" }));
  // Shown when it says more than the list does. Always there, for screen readers,
  // which read it out whenever it changes.
  const status = mode === "files" && (activeWorktree?.remote || remoteActive)
    ? "Remote file opening is unavailable. Use Review or the remote terminal."
    : mode === "files" && activeWorktree && files === null ? "Reading files…"
    : options.length === 0 ? "No matches"
    : truncated > 0 ? `Showing ${shownFiles.length} of ${filteredFiles.length} — keep typing to narrow`
    : `${options.length} ${options.length === 1 ? "match" : "matches"}`;

  return (
    <div ref={backdropRef} className="palette-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={mode === "files" ? "Quick open" : "Command palette"}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          className="palette-input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-activedescendant={options[selected] && `${listId}-${selected}`}
          placeholder={mode === "files" ? "Find a file in this worktree…" : "Jump to a worktree or run a command…"}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelected((i) => Math.max(0, Math.min(i + 1, options.length - 1)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelected((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              runSelected();
            }
          }}
        />
        <div className="palette-list" ref={listRef}>
          <div role="listbox" id={listId} aria-label={mode === "files" ? "Files" : "Commands"}>
            {options.map(({ key, title, subtitle, shortcut }, i) => (
              <div
                key={key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === selected}
                data-idx={i}
                className={`palette-item ${i === selected ? "active" : ""}`}
                onMouseEnter={() => setSelected(i)}
                onClick={runSelected}
              >
                <span className="palette-title">{title}</span>{" "}
                {subtitle && <span className="palette-subtitle">{subtitle}</span>}
                {shortcut && <span className="palette-subtitle"><Shortcut binding={shortcut} /></span>}
              </div>
            ))}
          </div>
          <div role="status" className={options.length === 0 || truncated > 0 ? "palette-empty" : "visually-hidden"}>{status}</div>
        </div>
      </div>
    </div>
  );
}
