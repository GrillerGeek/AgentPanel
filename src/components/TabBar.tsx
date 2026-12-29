import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore, selectActiveWorktreeId, sessionName, worktreeLabels } from "../state/store";
import { agentStateLabel, sessionState, sessionStatusText } from "../state/activity";
import { focusActiveTerminal, keepFocusWhenShown } from "../lib/focusRegions";
import { IS_MAC } from "../lib/platform";
import { ariaShortcut, formatShortcut, settingsTitle, withShortcut } from "../lib/shortcuts";
import { displayLabels, tabElementId, tabPanelId } from "../lib/tabLabels";
import { swallowHeldKey, useEscapeToClose } from "../lib/useEscapeToClose";
import { focusFallback, moveFocus, useFocusAfterClose } from "../lib/useFocusTrap";
import { useRovingFocus } from "../lib/useRovingFocus";
import { useShortcuts } from "../lib/useShortcuts";
import type { TerminalTab } from "../types";
import { Icon } from "./Icon";
import { StatusIcon } from "./StatusIcon";

// Tab color swatches for the tab menu.
const TAB_COLORS = [
  { name: "Red", value: "#f7768e" },
  { name: "Yellow", value: "#e0af68" },
  { name: "Green", value: "#9ece6a" },
  { name: "Cyan", value: "#7dcfff" },
  { name: "Blue", value: "#7aa2f7" },
  { name: "Purple", value: "#bb9af7" },
];

const tabElement = (id: string | undefined) => (id === undefined ? null : document.getElementById(tabElementId(id)));

const isInside = (el: Element, strip: Element) => {
  const a = el.getBoundingClientRect();
  const b = strip.getBoundingClientRect();
  return a.left >= b.left - 1 && a.right <= b.right + 1;
};

/** A strip that scrolls sideways with its scrollbar hidden. Marks its cut-off
 *  edges so CSS can fade them (on the element, so scrolling does not re-render),
 *  and keeps `active` in view through layout changes, unless the user has
 *  scrolled it away. */
function useStrip(active: HTMLElement | null = null) {
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const activeInView = useRef(false);
  const last = useRef({ left: 0, clientWidth: 0, scrollWidth: 0 });

  const markEdges = useCallback(() => {
    if (!strip) return;
    // 1px of slack: scroll positions are fractional when the page is zoomed.
    strip.toggleAttribute("data-clip-start", strip.scrollLeft > 1);
    strip.toggleAttribute("data-clip-end", strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1);
  }, [strip]);

  const showActive = useCallback(() => {
    if (!strip || !active) return;
    active.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    activeInView.current = true;
    last.current.left = strip.scrollLeft; // our own scrolling, not the user's
    markEdges();
  }, [strip, active, markEdges]);

  /** After any scroll or layout change, in whichever order they are reported. */
  const sync = useCallback(() => {
    if (!strip) return;
    const { scrollLeft: left, clientWidth, scrollWidth } = strip;
    const prev = last.current;
    last.current = { left, clientWidth, scrollWidth };
    const inside = !!active && isInside(active, strip);
    // The browser also moves the position when a width changes and the old
    // position no longer exists. Only the user moves it while both stay.
    const resized = clientWidth !== prev.clientWidth || scrollWidth !== prev.scrollWidth;
    if (left !== prev.left && !resized) activeInView.current = inside;
    if (activeInView.current && !inside) showActive();
    else markEdges();
  }, [strip, active, showActive, markEdges]);

  // After every render: any tab's name or dot can move the others.
  useLayoutEffect(sync);

  useEffect(() => {
    if (!strip || !("ResizeObserver" in window)) return; // jsdom has none
    const observer = new ResizeObserver(sync);
    observer.observe(strip);
    if (active) observer.observe(active);
    return () => observer.disconnect();
  }, [strip, active, sync]);

  // A plain mouse wheel has no other way to scroll it. Not onWheel: React's
  // listener is passive, so it could not stop the default.
  useEffect(() => {
    if (!strip) return;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaX !== 0 || e.ctrlKey || e.shiftKey) return; // trackpad, zoom, Shift+wheel
      if (strip.scrollWidth - strip.clientWidth <= 1) return;
      e.preventDefault();
      strip.scrollLeft += e.deltaY;
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, [strip]);

  return { ref: setStrip, onScroll: sync, showActive };
}

/** Behind the tab menu. A press on it calls `onPress`; Escape anywhere calls `onEscape`. */
function MenuBackdrop({ onPress, onEscape }: { onPress: () => void; onEscape: () => void }) {
  const ref = useEscapeToClose<HTMLDivElement>(onEscape);
  return (
    <div
      ref={ref}
      className="ctx-menu-backdrop"
      onClick={onPress}
      onContextMenu={(e) => {
        e.preventDefault();
        onPress();
      }}
    />
  );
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
  const unseenFinished = useStore((s) => s.unseenFinished);
  const renameTab = useStore((s) => s.renameTab);
  const setTabColor = useStore((s) => s.setTabColor);
  const editorCommand = useStore((s) => s.settings.editorCommand);
  const pushToast = useStore((s) => s.pushToast);

  // Menu to rename and color a tab, at the cursor or, opened by keyboard, at the tab.
  const [menu, setMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
    original: string;
    /** goes back to the tab when it closes, not to the terminal */
    toTab: boolean;
  } | null>(null);
  // The menu key can also cause a right-click event, once the key is up.
  const menuKeyUsed = useRef(false);
  const [renameValue, setRenameValue] = useState("");
  const openMenu = (tabId: string, label: string, x: number, y: number, toTab = false) => {
    setRenameValue(label);
    setMenu({ tabId, x, y, original: label, toTab });
  };
  const openMenuAtTab = (tabId: string, label: string, toTab: boolean) => {
    const at = tabElement(tabId)?.getBoundingClientRect();
    if (at) openMenu(tabId, label, at.left, at.bottom, toTab);
  };
  const closeMenu = () => {
    const tab = menu?.toTab ? tabElement(menu.tabId) : null;
    setMenu(null);
    swallowHeldKey();
    if (tab) tab.focus();
    else focusFallback();
  };
  // Commit a pending rename and close. Only renames if the text actually changed
  // from the prefill, so clicking a color on an un-renamed tab doesn't pin its
  // auto-generated label (e.g. "Terminal 2") as a custom name.
  const commitRename = () => {
    if (menu) {
      const name = renameValue.trim();
      if (name && name !== menu.original) renameTab(menu.tabId, name);
    }
    closeMenu();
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

  // The palette asks for the menu.
  const menuRequest = useStore((s) => s.tabMenuRequest);
  useEffect(() => {
    if (!menuRequest) return;
    useStore.getState().requestTabMenu(null);
    const index = terminals.findIndex((t) => t.id === menuRequest);
    if (index < 0) return;
    showActive();
    openMenuAtTab(menuRequest, tabLabels[index], false);
  }, [menuRequest]);

  // Pointer-based reorder (works locally AND over remote desktop, unlike the
  // native HTML5 drag-and-drop which doesn't survive a remote session).
  const drag = useRef<{ id: string; startX: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);

  const onPointerDown = (e: ReactPointerEvent, id: string) => {
    menuKeyUsed.current = false;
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
    if (id === activeTabId) focusActiveTerminal();
    else setActiveTab(id); // which focuses its terminal
  };

  const [activeTabEl, setActiveTabEl] = useState<HTMLElement | null>(null);
  const tabStrip = useStrip(activeTabEl);
  const showActive = tabStrip.showActive;
  const agentStrip = useStrip();

  // Show the active tab when it changes or a tab opens. Not when another tab
  // closes: that would undo the user's own scrolling.
  const shown = useRef<{ el: HTMLElement | null; count: number }>({ el: null, count: 0 });
  useLayoutEffect(() => {
    const prev = shown.current;
    shown.current = { el: activeTabEl, count: terminals.length };
    if (prev.el !== activeTabEl || terminals.length > prev.count) showActive();
  }, [activeTabEl, terminals.length, showActive]);

  const roving = useRovingFocus(terminals.length, "horizontal", (i) => tabElement(terminals[i]?.id));
  const activeIndex = terminals.findIndex((t) => t.id === activeTabId);
  // Tab enters the strip at the selected tab.
  useLayoutEffect(() => {
    if (!document.activeElement?.closest("[role=tablist]")) roving.stopAt(activeIndex);
  });

  // With the last terminal the bar goes too, and the focus to the sidebar.
  const barRef = useRef<HTMLDivElement>(null);
  useFocusAfterClose(barRef);

  /** The tabs being closed by keyboard. Stopping a program in Herdr can take a while. */
  const closing = useRef(new Set<string>());
  const closeByKeyboard = async (id: string) => {
    if (closing.current.has(id)) return;
    closing.current.add(id);
    if (!(await requestCloseTab(id))) closing.current.delete(id);
  };
  // Where the focus is before this render removes a tab, and with it perhaps the focus.
  const focused = closing.current.size > 0 ? document.activeElement : null;
  const before = useRef({ activeTabId, terminals });
  useLayoutEffect(() => {
    const { activeTabId: wasActive, terminals: tabs } = before.current;
    before.current = { activeTabId, terminals };
    for (const id of closing.current) {
      if (allTerminals.some((t) => t.id === id)) continue;
      closing.current.delete(id);
      if (id === wasActive && activeTabId) keepFocusWhenShown(activeTabId);
      // Its neighbour gets the focus, unless that has gone elsewhere in the meantime.
      if (focused && focused !== document.body && focused.id !== tabElementId(id)) continue;
      // Without a neighbour another session is shown, and its terminal takes the focus.
      const index = tabs.findIndex((t) => t.id === id);
      const next = terminals[Math.min(index, terminals.length - 1)];
      if (next && next.worktreeId === tabs[index]?.worktreeId) tabElement(next.id)?.focus();
    }
  });

  const onTabKeyDown = (e: ReactKeyboardEvent, tab: TerminalTab, index: number) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const opensMenu = e.shiftKey ? e.key === "F10" : e.key === "F2" || e.key === "ContextMenu";
    const selects = !e.shiftKey && (e.key === "Enter" || e.key === " ");
    const closes = !e.shiftKey && e.key === "Delete";
    if (!opensMenu && !selects && !closes) return;
    e.preventDefault();
    if (e.repeat) return;
    if (opensMenu) {
      menuKeyUsed.current = true;
      openMenuAtTab(tab.id, tabLabels[index], true);
    } else if (closes) {
      void closeByKeyboard(tab.id);
    } else if (tab.id !== activeTabId) {
      keepFocusWhenShown(tab.id);
      setActiveTab(tab.id);
    }
  };

  const shortcuts = useShortcuts();
  const activeTab = terminals.find((t) => t.id === activeTabId);
  const menuTab = terminals.find((t) => t.id === menu?.tabId);
  const canSplit = !!activeTab && !activeTab.attachment && activeTab.panes.length < 2;
  const activeWorktree = Object.values(worktrees)
    .flat()
    .find((w) => w.id === activeWorktreeId);

  return (
    <>
      <div ref={barRef} className="tabbar" data-region="tabs" role="region" aria-label="Tabs">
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
        <div
          className="tabs-scroll"
          role="tablist"
          aria-label={activeWorktreeId ? sessionName(activeWorktreeId, allTerminals, labels) : undefined}
          ref={tabStrip.ref}
          onScroll={tabStrip.onScroll}
          onKeyDown={roving.onKeyDown}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) roving.stopAt(activeIndex);
          }}
        >
          {terminals.map((t, i) => {
            const tabState = sessionState(t.panes.map((p) => p.id), agentStatus, unseenFinished);
            const label = tabLabels[i];
            const detaches = !!(t.attachment || t.remote);
            // The shortcut closes the active tab.
            const closeShortcut = t.id === activeTabId ? shortcuts.closeTerminal : "";
            return (
              <div
                key={t.id}
                ref={t.id === activeTabId ? setActiveTabEl : undefined}
                data-tabid={t.id}
                className={`tab ${t.id === activeTabId ? "active" : ""}`}
                style={t.color ? { boxShadow: `inset 3px 0 0 0 ${t.color}` } : undefined}
                title={t.cwd + (tabState ? ` — ${agentStateLabel(tabState)}` : "") + `  ·  right-click or press ${formatShortcut("F2", IS_MAC)} to rename / color`}
                onMouseDown={(e) => e.preventDefault()} // a click leads to the terminal, not to the tab
                onClick={() => onClickTab(t.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!menuKeyUsed.current) openMenu(t.id, label, e.clientX, e.clientY);
                }}
                onPointerDown={(e) => onPointerDown(e, t.id)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
              >
                <div
                  id={tabElementId(t.id)}
                  className="tab-label"
                  role="tab"
                  aria-label={tabState ? `${label}, ${sessionStatusText(tabState).toLowerCase()}` : label}
                  aria-selected={t.id === activeTabId}
                  aria-controls={tabPanelId(t.id)}
                  tabIndex={roving.tabIndex(i)}
                  onFocus={(e) => {
                    roving.stopAt(i);
                    e.currentTarget.parentElement?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
                  }}
                  onKeyDown={(e) => onTabKeyDown(e, t, i)}
                >
                  {tabState && <StatusIcon state={tabState} />}
                  <span className="tab-title">{label}</span>
                </div>
                <button
                  className="tab-close"
                  tabIndex={-1} // Delete closes the tab
                  aria-label={`${detaches ? "Detach" : "Close"} ${label}`}
                  aria-keyshortcuts={ariaShortcut(closeShortcut)}
                  title={withShortcut(detaches ? "Detach terminal, leave program running" : "Close terminal", closeShortcut, IS_MAC)}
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
            aria-keyshortcuts={ariaShortcut(shortcuts.newTerminal)}
            title={withShortcut("New terminal in this worktree", shortcuts.newTerminal, IS_MAC)}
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
          <div className="agent-launchers" ref={agentStrip.ref} onScroll={agentStrip.onScroll}>
            {agentCommands.map((cmd) => (
              <button
                key={cmd}
                className="agent-btn"
                title={`Run "${cmd}" in a new terminal, or in this one if it can be reused`}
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
            title={settingsTitle(shortcuts.palette, IS_MAC)}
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
          <MenuBackdrop onPress={commitRename} onEscape={closeMenu /* no rename */} />
          <div className="tab-menu-place" style={{ "--x": `${menu.x}px`, "--y": `${menu.y}px` } as CSSProperties}>
            <div
              className="tab-menu"
              role="dialog"
              aria-label={`Name and color of ${menu.original}`}
              onPointerDown={() => { menuKeyUsed.current = false; }}
              onContextMenu={(e) => {
                if (menuKeyUsed.current) e.preventDefault();
              }}
              onKeyDown={(e) => {
                if (e.key === "Tab") moveFocus(e.nativeEvent, e.currentTarget);
              }}
            >
              <input
                autoFocus
                className="tab-menu-input"
                aria-label="Tab name"
                value={renameValue}
                placeholder="Tab name"
                onChange={(e) => setRenameValue(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault(); // or the terminal, focused now, gets the Enter
                  commitRename();
                }}
              />
              <div className="tab-menu-colors" role="group" aria-label="Tab color">
                {TAB_COLORS.map(({ name, value }) => (
                  <button
                    key={value}
                    className="tab-swatch"
                    style={{ background: value }}
                    aria-label={name}
                    aria-pressed={menuTab?.color === value}
                    title="Set tab color"
                    onClick={() => applyColor(value)}
                  />
                ))}
                <button
                  className="tab-swatch tab-swatch-none"
                  aria-label="No color"
                  aria-pressed={!menuTab?.color}
                  title="No color"
                  onClick={() => applyColor(undefined)}
                >
                  <Icon name="close" />
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
