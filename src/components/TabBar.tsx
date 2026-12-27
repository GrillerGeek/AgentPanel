import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore, selectActiveWorktreeId, worktreeLabels } from "../state/store";
import { aggregateAgentState, agentStateLabel, type AgentState } from "../state/activity";
import { displayLabels } from "../lib/tabLabels";
import { Icon } from "./Icon";

// Tab color swatches for the right-click menu.
const TAB_COLORS = ["#f7768e", "#e0af68", "#9ece6a", "#7dcfff", "#7aa2f7", "#bb9af7"];

/** Marks the edges where a sideways scroller cuts its content off, so CSS can
 *  fade them. Set on the element directly, so scrolling does not re-render. */
function useClippedEdges(ref: RefObject<HTMLElement | null>) {
  const update = () => {
    const el = ref.current;
    if (!el) return;
    // 1px of slack: scroll positions are fractional when the page is zoomed.
    el.toggleAttribute("data-clip-start", el.scrollLeft > 1);
    el.toggleAttribute("data-clip-end", el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
  };
  // After every render: tabs, names and buttons all change the content width.
  useLayoutEffect(() => {
    update();
    const el = ref.current;
    if (!el || !("ResizeObserver" in window)) return; // jsdom has none
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  });
  return update;
}

export function TabBar({
  onOpenSettings,
  onToggleNotes,
  notesOpen = false,
  onToggleDiff,
  diffOpen = false,
}: {
  onOpenSettings: () => void;
  onToggleNotes?: () => void;
  notesOpen?: boolean;
  onToggleDiff?: () => void;
  diffOpen?: boolean;
}) {
  const allTerminals = useStore((s) => s.terminals);
  const activeTabId = useStore((s) => s.activeTabId);
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  const repositories = useStore((s) => s.repositories);
  const worktrees = useStore((s) => s.worktrees);
  const labels = useMemo(() => worktreeLabels(repositories, worktrees), [repositories, worktrees]);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const requestCloseTab = useStore((s) => s.requestCloseTab);
  const duplicateActiveTerminal = useStore((s) => s.duplicateActiveTerminal);
  const splitActiveTab = useStore((s) => s.splitActiveTab);
  const reorderTab = useStore((s) => s.reorderTab);
  const runAgentInActive = useStore((s) => s.runAgentInActive);
  const agentCommands = useStore((s) => s.settings.agentCommands);
  const agentStatus = useStore((s) => s.agentStatus);
  const renameTab = useStore((s) => s.renameTab);
  const setTabColor = useStore((s) => s.setTabColor);
  const editorCommand = useStore((s) => s.settings.editorCommand);
  const pushToast = useStore((s) => s.pushToast);

  // Right-click context menu (rename + color), positioned at the cursor.
  const [menu, setMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
    original: string;
  } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const openMenu = (e: ReactMouseEvent, tabId: string, label: string) => {
    e.preventDefault();
    setRenameValue(label);
    setMenu({ tabId, x: e.clientX, y: e.clientY, original: label });
  };
  // Commit a pending rename and close. Only renames if the text actually changed
  // from the prefill, so clicking a color on an un-renamed tab doesn't pin its
  // auto-generated label (e.g. "Terminal 2") as a custom name.
  const commitRename = () => {
    if (menu) {
      const name = renameValue.trim();
      if (name && name !== menu.original) renameTab(menu.tabId, name);
    }
    setMenu(null);
  };
  // Applying a color also commits whatever the user typed (the reported bug:
  // typing a name then clicking a swatch used to drop the name).
  const applyColor = (color: string | undefined) => {
    if (menu) setTabColor(menu.tabId, color);
    commitRename();
  };

  // Only the active worktree's tabs are shown — so the bar reflects the repo/
  // branch you're working in instead of mixing every repo's terminals together.
  const terminals = allTerminals.filter((t) => t.worktreeId === activeWorktreeId);
  const context = activeWorktreeId ? labels[activeWorktreeId] : undefined;
  const tabLabels = displayLabels(
    terminals.map((t) => t.title),
    context?.branch,
  );

  // Pointer-based reorder (works locally AND over remote desktop, unlike the
  // native HTML5 drag-and-drop which doesn't survive a remote session).
  const drag = useRef<{ id: string; startX: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);

  const onPointerDown = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { id, startX: e.clientX, active: false };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.active) {
      if (Math.abs(e.clientX - d.startX) < 5) return; // movement threshold
      d.active = true;
    }
    const overId = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>("[data-tabid]")?.dataset.tabid;
    if (overId && overId !== d.id) reorderTab(d.id, overId);
  };
  const onPointerUp = () => {
    if (drag.current?.active) suppressClick.current = true;
    drag.current = null;
  };
  const onClickTab = (id: string) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return; // this "click" was the end of a drag
    }
    setActiveTab(id);
  };

  const tabStrip = useRef<HTMLDivElement>(null);
  const agentStrip = useRef<HTMLDivElement>(null);
  const onTabsScroll = useClippedEdges(tabStrip);
  const onAgentsScroll = useClippedEdges(agentStrip);

  // Show the active tab when it changes or a tab opens. Not when another tab
  // closes: that would undo the user's own scrolling.
  const activeTabEl = useRef<HTMLDivElement>(null);
  const shown = useRef<{ id: string | null; count: number }>({ id: null, count: 0 });
  useEffect(() => {
    const prev = shown.current;
    shown.current = { id: activeTabId, count: terminals.length };
    if (prev.id === activeTabId && terminals.length <= prev.count) return;
    activeTabEl.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTabId, terminals.length]);

  const activeTab = terminals.find((t) => t.id === activeTabId);
  const canSplit = !!activeTab && !activeTab.attachment && activeTab.panes.length < 2;
  const activeWorktree = Object.values(worktrees)
    .flat()
    .find((w) => w.id === activeWorktreeId);

  return (
    <>
      <div className="tabbar">
        {!context && activeTab?.remote && (
          <span className="tabbar-context" title={activeTab.cwd}>
            <span className="ctx-branch">
              {activeTab.remote.machine} · {activeTab.remote.session ?? "default"}
            </span>
          </span>
        )}
        {activeTab?.attachment && (
          <span className="tabbar-context" title={activeTab.cwd}>
            <span className="ctx-branch">
              {activeTab.attachment.machine} · {activeTab.attachment.session}
            </span>
          </span>
        )}
        {context && (
          <span className="tabbar-context" title={`${context.repo} / ${context.branch}`}>
            <span className="ctx-repo">{context.repo}</span>
            <span className="ctx-sep">/</span>
            <span className="ctx-branch">{context.branch}</span>
          </span>
        )}
        {activeWorktree && !activeWorktree.remote && !activeTab?.remote && (
          <button
            className="editor-btn"
            aria-label="Open in editor"
            title={`Open in "${editorCommand}"`}
            onClick={() => {
              invoke("open_in_editor", { command: editorCommand, path: activeWorktree.path }).catch((err) => {
                console.error("open_in_editor failed", err);
                pushToast(`Couldn't run "${editorCommand}" — is it on your PATH?`, "error");
              });
            }}
          >
            <Icon name="code" />
          </button>
        )}
        <div className="tabs-scroll" ref={tabStrip} onScroll={onTabsScroll}>
          {terminals.map((t, i) => {
            const tabState = aggregateAgentState(
              t.panes.map((p) => agentStatus[p.id]).filter(Boolean) as AgentState[],
            );
            const label = tabLabels[i];
            const detaches = !!(t.attachment || t.remote);
            return (
              <div
                key={t.id}
                ref={t.id === activeTabId ? activeTabEl : undefined}
                data-tabid={t.id}
                className={`tab ${t.id === activeTabId ? "active" : ""}`}
                style={t.color ? { boxShadow: `inset 3px 0 0 0 ${t.color}` } : undefined}
                title={t.cwd + (tabState ? ` — ${agentStateLabel(tabState)}` : "") + "  ·  right-click to rename / color"}
                onClick={() => onClickTab(t.id)}
                onContextMenu={(e) => openMenu(e, t.id, label)}
                onPointerDown={(e) => onPointerDown(e, t.id)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
              >
                {tabState && <span className={`agent-dot agent-${tabState}`} aria-hidden />}
                <span className="tab-title">{label}</span>
                <button
                  className="tab-close"
                  aria-label={`${detaches ? "Detach" : "Close"} ${label}`}
                  title={detaches ? "Detach terminal (leave program running)" : "Close terminal"}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void requestCloseTab(t.id);
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
            );
          })}
        </div>
        {terminals.length > 0 && !activeTab?.attachment && (
          <button
            className="tab-new"
            aria-label="New terminal"
            title="New terminal in this worktree"
            onClick={() => duplicateActiveTerminal()}
          >
            <Icon name="plus" />
          </button>
        )}
        {canSplit && (
          <button
            className="tab-new"
            aria-label="Split terminal"
            title="Split: second terminal beside this one"
            onClick={() => splitActiveTab()}
          >
            <Icon name="split" />
          </button>
        )}
        {activeTabId && !activeTab?.attachment && agentCommands.length > 0 && (
          <div className="agent-launchers" ref={agentStrip} onScroll={onAgentsScroll}>
            {agentCommands.map((cmd) => (
              <button
                key={cmd}
                className="agent-btn"
                title={`Run "${cmd}" in a new terminal in the active worktree`}
                onClick={() => runAgentInActive(cmd)}
              >
                <Icon name="play" />
                {cmd}
              </button>
            ))}
          </div>
        )}
        <div className="toolbar-end">
          <button
            className={`gear ${diffOpen ? "active" : ""}`}
            title="Review this agent's changes and comment on them"
            aria-pressed={diffOpen}
            disabled={!!activeTab?.attachment}
            onClick={() => onToggleDiff?.()}
          >
            <Icon name="review" />
            <span className="gear-label">Review</span>
          </button>
          <button
            className={`gear ${notesOpen ? "active" : ""}`}
            title="Notes for this session"
            aria-pressed={notesOpen}
            onClick={() => onToggleNotes?.()}
          >
            <Icon name="notes" />
            <span className="gear-label">Notes</span>
          </button>
          <button
            className="gear"
            aria-label="Settings"
            title="Settings — command palette: Ctrl+Shift+P"
            onClick={onOpenSettings}
          >
            <Icon name="settings" />
          </button>
        </div>
      </div>

      {/* Beside the bar, not in it: the bar is a size container, and some WebKit
          versions position fixed elements against that instead of the window. */}
      {menu && (
        <>
          <div
            className="ctx-menu-backdrop"
            onClick={() => commitRename()}
            onContextMenu={(e) => {
              e.preventDefault();
              commitRename();
            }}
          />
          <div className="tab-menu" style={{ left: menu.x, top: menu.y }}>
            <input
              autoFocus
              className="tab-menu-input"
              value={renameValue}
              placeholder="Tab name"
              onChange={(e) => setRenameValue(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename();
                if (e.key === "Escape") setMenu(null); // Esc cancels (no rename)
              }}
            />
            <div className="tab-menu-colors">
              {TAB_COLORS.map((c) => (
                <button
                  key={c}
                  className="tab-swatch"
                  style={{ background: c }}
                  title="Set tab color"
                  onClick={() => applyColor(c)}
                />
              ))}
              <button
                className="tab-swatch tab-swatch-none"
                title="No color"
                onClick={() => applyColor(undefined)}
              >
                <Icon name="close" />
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
