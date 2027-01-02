import { useEffect, useId, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore, selectActiveWorktreeId, worktreeLabels, worktreesUnread } from "../state/store";
import { compareRanks, fuzzyScore, rankCommand } from "../lib/fuzzy";
import { openInEditor } from "../lib/openInEditor";
import { panesNeedAttention, sortActiveSessions } from "../state/activity";
import type { ActionId } from "../lib/shortcuts";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { focusFallback, useFocusTrap } from "../lib/useFocusTrap";
import { useShortcuts } from "../lib/useShortcuts";
import { SCHEMES } from "../themes/schemes";
import { Shortcut } from "./Shortcut";

/** In the order they are shown. */
const GROUPS = ["Sessions", "Actions", "Worktrees", "Themes"] as const;

interface Command {
  id: string;
  group: (typeof GROUPS)[number];
  title: string;
  subtitle?: string;
  /** the branch or terminal that the title names */
  name?: string;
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
  const repositoryErrors = useStore((s) => s.repositoryErrors);
  const terminals = useStore((s) => s.terminals);
  const activeTabId = useStore((s) => s.activeTabId);
  const attached = useStore((s) => !!s.terminals.find((t) => t.id === s.activeTabId)?.attachment);
  const remoteActive = useStore((s) => !!s.terminals.find((t) => t.id === s.activeTabId)?.remote);
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  const agentCommands = useStore((s) => s.settings.agentCommands);
  const sidePaneCommand = useStore((s) => s.settings.sidePaneCommand);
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
  // Read once, on opening: a row that moved as an agent changed could be chosen by mistake.
  const [waiting] = useState(() => {
    const { terminals, agentStatus, unseenFinished } = useStore.getState();
    return new Set(terminals
      .filter((t) => panesNeedAttention(t.panes.map((p) => p.id), agentStatus, unseenFinished))
      .map((t) => t.worktreeId));
  });

  const commands = useMemo<Command[]>(() => {
    const cmds: Command[] = [];
    const action = (cmd: Omit<Command, "group">) => cmds.push({ group: "Actions", ...cmd });
    // What is likely wanted comes first: the current worktree, then the rest.
    if (activeTabId && !attached) {
      for (const cmd of agentCommands) {
        action({ id: `agent:${cmd}`, title: `Start ${cmd}`, subtitle: "in a new terminal, or in this one if it can be reused", run: () => runAgentInActive(cmd) });
      }
      action({ id: "new-term", title: "New terminal (current worktree)", action: "newTerminal", run: duplicateActiveTerminal });
      action({ id: "split", title: "Split: second terminal beside this one", run: () => splitActiveTab() });
      if (sidePaneCommand && !remoteActive && terminals.find((t) => t.id === activeTabId)?.panes.length === 1) {
        action({ id: "split-run", title: `Split and run ${sidePaneCommand}`, run: () => splitActiveTab(sidePaneCommand) });
      }
    }
    // The same rule as the tab bar's button: local worktrees only.
    if (activeWorktree && !activeWorktree.remote && !remoteActive) {
      action({ id: "editor", title: "Open in editor", run: () => openInEditor(editorCommand, activeWorktree.path) });
    }
    for (const repo of repositories.filter((r) => r.isGit && !worktreesUnread({ worktrees, repositoryErrors }, r.id))) {
      const name = repo.remote ? `${repo.name} · ${repo.remote.machine}` : repo.name;
      action({ id: `new-wt:${repo.id}`, title: `New worktree in ${name}…`, run: () => useStore.getState().requestNewWorktree(repo.id) });
    }
    action({ id: "reopen-term", title: "Reopen closed terminal", action: "reopenTerminal", run: () => useStore.getState().reopenLastTab() });
    if (activeTabId) {
      action({ id: "rename-term", title: "Rename terminal…", run: () => useStore.getState().requestTabMenu(activeTabId) });
      action({ id: "close-term", title: attached ? "Detach active terminal (leave program running)" : "Close active terminal", action: "closeTerminal", run: () => void requestCloseTab(activeTabId) });
      if (activeWorktreeId) {
        action({
          id: "close-session",
          title: attached ? "Detach current terminal session" : "Close current session (all its terminals)",
          run: () => void requestCloseSession(activeWorktreeId),
        });
      }
    }
    action({ id: "toggle-notes", title: "Toggle notes panel", run: () => useStore.getState().toggleNotes() });
    if (!attached) action({ id: "toggle-diff", title: "Toggle Review panel (diff)", run: () => useStore.getState().toggleDiff() });
    action({ id: "add-repo", title: "Add repository…", run: addRepository });
    action({ id: "pr-dash", title: "Pull requests across all repos…", run: onOpenPrDashboard });
    action({ id: "settings", title: "Open settings…", run: onOpenSettings });
    action({ id: "zoom-in", title: "Zoom in", action: "zoomIn", run: () => useStore.getState().zoom(1) });
    action({ id: "zoom-out", title: "Zoom out", action: "zoomOut", run: () => useStore.getState().zoom(-1) });
    action({ id: "zoom-reset", title: "Reset zoom", action: "zoomReset", run: () => useStore.getState().zoom(0) });
    // Jump to an active session (worktree with terminals), those that need you first.
    const labels = worktreeLabels(repositories, worktrees);
    const sessions = sortActiveSessions(terminals.map((t) => t.worktreeId))
      .sort((a, b) => Number(waiting.has(b)) - Number(waiting.has(a)));
    for (const wtId of sessions) {
      const l = labels[wtId];
      const attachment = terminals.find((t) => t.worktreeId === wtId && t.attachment);
      cmds.push({
        group: "Sessions",
        id: `session:${wtId}`,
        title: `Go to ${attachment?.title ?? l?.branch ?? "session"}`,
        name: attachment?.title ?? l?.branch,
        subtitle: attachment ? `${attachment.attachment!.machine} · ${attachment.cwd}` : l?.repo ? `session · ${l.repo}` : "session",
        run: () => setActiveWorktree(wtId),
      });
    }
    // Open any worktree (creates/focuses a terminal).
    for (const repo of repositories) {
      for (const wt of worktrees[repo.id] ?? []) {
        cmds.push({ group: "Worktrees", id: `wt:${wt.id}`, title: `Open ${wt.name}`, name: wt.name, subtitle: repo.name, run: () => openWorktreeTerminal(wt) });
      }
    }
    // Switch theme.
    for (const sc of SCHEMES) {
      cmds.push({ group: "Themes", id: `theme:${sc.slug}`, title: `Theme: ${sc.name}`, subtitle: sc.variant, run: () => updateSettings({ theme: sc.slug }) });
    }
    return cmds;
  }, [
    repositories,
    worktrees,
    repositoryErrors,
    terminals,
    activeTabId,
    attached,
    activeWorktreeId,
    agentCommands,
    sidePaneCommand,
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
    activeWorktree,
    remoteActive,
    editorCommand,
    waiting,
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

  // With a query, the group with the best command comes first (see `rankCommand`).
  // Without one, or between equals, the groups keep their order.
  const groups = useMemo(() => {
    const ranked = commands
      .flatMap((c) => {
        const rank = rankCommand(query, c.title, c.subtitle, c.name);
        return rank ? [{ c, rank }] : [];
      })
      .sort((a, b) => compareRanks(a.rank, b.rank));
    return GROUPS
      .map((name) => {
        const found = ranked.filter((x) => x.c.group === name);
        return { name, items: found.map((x) => x.c), best: found[0]?.rank };
      })
      .filter((g) => g.items.length > 0)
      .sort((a, b) => compareRanks(a.best, b.best));
  }, [commands, query]);
  const filtered = groups.flatMap((g) => g.items);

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

  const row = (i: number) => {
    const { key, title, subtitle, shortcut } = options[i];
    return (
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
    );
  };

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
            {mode === "files" ? options.map((_, i) => row(i)) : groups.map(({ name, items }) => (
              <div key={name} role="group" aria-labelledby={`${listId}-${name}`} className="palette-group">
                <div role="presentation" id={`${listId}-${name}`} className="palette-heading">{name}</div>
                {items.map((cmd) => row(filtered.indexOf(cmd)))}
              </div>
            ))}
          </div>
          <div role="status" className={options.length === 0 || truncated > 0 ? "palette-empty" : "visually-hidden"}>{status}</div>
        </div>
      </div>
    </div>
  );
}
