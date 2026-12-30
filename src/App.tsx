import { Fragment, lazy, Suspense, useEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { Icon } from "./components/Icon";
import { Toasts } from "./components/Toasts";
import { ResizeHandle } from "./components/ResizeHandle";
import { StoreEmptyState } from "./components/EmptyState";
import { AddRepositoriesDialog } from "./components/AddRepositoriesDialog";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { RemoveWorktreeDialog } from "./components/RemoveWorktreeDialog";
import { PaneErrorBoundary } from "./components/PaneErrorBoundary";
import { NotesPanel } from "./components/NotesPanel";
import { UpdateBanner } from "./components/UpdateBanner";
import { TelemetryBanner } from "./components/TelemetryBanner";
import { useStore, selectActiveWorktreeId, SPLIT_MAX, SPLIT_MIN } from "./state/store";
import { sortActiveSessions } from "./state/activity";
import { tickAgents } from "./state/agentTicker";
import { applyTheme, schemeBySlug } from "./themes/apply";
import { runBenchmark } from "./lib/bench";
import { runUpdateCheck } from "./lib/updater";
import { initTelemetry } from "./lib/telemetry";
import { applyVersionWindowTitle } from "./lib/appInfo";
import { IS_MAC } from "./lib/platform";
import { cycleRegion } from "./lib/focusRegions";
import { tabElementId, tabPanelId } from "./lib/tabLabels";
import "./lib/keyRecorder"; // listens before the shortcuts below
import { isBenchmarkKey, matchAction, matchTab, settingsTitle } from "./lib/shortcuts";
import { currentShortcuts, useShortcuts } from "./lib/useShortcuts";
import { applyUiZoom } from "./lib/uiZoom";
import { isModalOpen } from "./lib/useEscapeToClose";
import { useFocusAfterClose } from "./lib/useFocusTrap";
import "./App.css";

// Lazy-loaded so the heavy xterm engine and on-demand modals are split out of
// the initial bundle (they only matter once a terminal opens / a modal opens).
const TerminalPane = lazy(() => import("./Terminal").then((m) => ({ default: m.TerminalPane })));
const CommandPalette = lazy(() =>
  import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const SettingsDialog = lazy(() =>
  import("./components/settings/SettingsDialog").then((m) => ({ default: m.SettingsDialog })),
);
const MachineBrowser = lazy(() => import("./components/MachineBrowser").then((m) => ({ default: m.MachineBrowser })));
const SymbolsHelp = lazy(() => import("./components/SymbolsHelp").then((m) => ({ default: m.SymbolsHelp })));
const PrDashboard = lazy(() =>
  import("./components/PrDashboard").then((m) => ({ default: m.PrDashboard })),
);
const DiffPanel = lazy(() =>
  import("./components/DiffPanel").then((m) => ({ default: m.DiffPanel })),
);


/** Divider between the two panes of a split tab, to drag or to move with the arrow
 *  keys, Home and End. The terminals fit themselves to their new width. */
function PaneDivider({ ratio, onResize }: { ratio: number; onResize: (ratio: number) => void }) {
  const percent = Math.round(ratio * 100);
  const resize = (to: number) => onResize(Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, to)));
  const onPointerDown = (e: ReactPointerEvent) => {
    e.preventDefault();
    const host = e.currentTarget.parentElement as HTMLElement;
    const rect = host.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      resize((ev.clientX - rect.left) / rect.width);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const next = e.key === "ArrowLeft" ? (percent - 5) / 100
      : e.key === "ArrowRight" ? (percent + 5) / 100
      : e.key === "Home" ? SPLIT_MIN
      : e.key === "End" ? SPLIT_MAX
      : null;
    if (next === null) return;
    e.preventDefault();
    resize(next);
  };
  return (
    <div
      className="pane-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize panes"
      aria-valuenow={percent}
      aria-valuemin={SPLIT_MIN * 100}
      aria-valuemax={SPLIT_MAX * 100}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      title="Drag to resize"
    />
  );
}

/** A pane with its close button. When it closes with the focus in it, that goes to the terminal left. */
function PaneWrap({ style, children }: { style?: CSSProperties; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusAfterClose(ref);
  return <div ref={ref} className="pane-wrap" style={style}>{children}</div>;
}

const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 500;
/** Where Review and Notes cover the terminal; App.css has the same. */
const NARROW = "(max-width: 759.98px)";
// Review and Notes share one width.
const REVIEW_MIN = 320;
const REVIEW_MAX = 900;

/** Which palette a keystroke opens, or null if it isn't a palette hotkey.
 *
 *  The defaults follow VS Code, which is where this app's users live. */
export function paletteModeForKey(e: KeyboardEvent): "files" | "commands" | null {
  const action = matchAction(e, currentShortcuts());
  if (action === "palette") return "commands";
  return action === "quickOpen" ? "files" : null;
}

function App() {
  const loadRepositories = useStore((s) => s.loadRepositories);
  const refreshStatuses = useStore((s) => s.refreshStatuses);
  const refreshPrs = useStore((s) => s.refreshPrs);
  const terminals = useStore((s) => s.terminals);
  const activeTabId = useStore((s) => s.activeTabId);
  const requestClosePane = useStore((s) => s.requestClosePane);
  const setSplitRatio = useStore((s) => s.setSplitRatio);
  const pushToast = useStore((s) => s.pushToast);
  const theme = useStore((s) => s.settings.theme);
  const panelBehind = useStore((s) => s.panelBehind);
  const uiZoom = useStore((s) => s.settings.uiZoom);
  const sidebarWidth = useStore((s) => s.settings.sidebarWidth);
  const reviewWidth = useStore((s) => s.settings.reviewWidth);
  const activeWorktreeId = useStore(selectActiveWorktreeId);
  const updateSettings = useStore((s) => s.updateSettings);
  const notesOpen = useStore((s) => s.notesOpen);
  const toggleNotes = useStore((s) => s.toggleNotes);
  const diffOpen = useStore((s) => s.diffOpen);
  const toggleDiff = useStore((s) => s.toggleDiff);
  const shortcuts = useShortcuts();
  const [paletteMode, setPaletteMode] = useState<"files" | "commands" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [machinesOpen, setMachinesOpen] = useState(false);
  const [symbolsOpen, setSymbolsOpen] = useState(false);
  const [prDashOpen, setPrDashOpen] = useState(false);

  // Before the effect that loads the repositories and with them the terminals, so that
  // they start at the right size.
  useEffect(() => applyUiZoom(uiZoom), [uiZoom]);

  // In a narrow window the terminal, or the panel over it, is in front: whichever had the focus
  // last, so that nobody types into what they can't see. A click on a button changes nothing.
  useEffect(() => {
    const narrow = window.matchMedia?.(NARROW);
    if (!narrow) return; // jsdom
    let inTerminal = false;
    const update = () => useStore.setState({ panelBehind: narrow.matches && inTerminal });
    const onFocusIn = ({ target }: FocusEvent) => {
      const region = (target as Element).closest<HTMLElement>("[data-region]")?.dataset.region;
      if (region !== "terminal" && region !== "panel") return;
      inTerminal = region === "terminal";
      update();
    };
    document.addEventListener("focusin", onFocusIn);
    narrow.addEventListener("change", update);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      narrow.removeEventListener("change", update);
    };
  }, []);

  // Apply the selected theme to the app chrome (CSS variables on :root).
  useEffect(() => {
    applyTheme(schemeBySlug(theme));
  }, [theme]);

  // Perf benchmark: auto-run when launched with AGENTPANEL_BENCH=1, or on
  // Ctrl+Shift+B. Reports input-latency p95 + 25-terminal spawn responsiveness.
  useEffect(() => {
    const run = async () => {
      pushToast("Running perf benchmark…", "info");
      const r = (await runBenchmark()) as {
        latency: { p50: number; p95: number };
        spawn: { totalMs: number; maxFrameGapMs: number };
      };
      pushToast(
        `Latency p50 ${r.latency.p50}ms / p95 ${r.latency.p95}ms · 25 terms ${r.spawn.totalMs}ms, max frame gap ${r.spawn.maxFrameGapMs}ms`,
        "info",
      );
    };
    void invoke<boolean>("bench_requested").then((req) => {
      if (req) void run();
    });
    const onKey = (e: KeyboardEvent) => {
      if (isBenchmarkKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        void run();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [pushToast]);

  useEffect(() => {
    void loadRepositories();
  }, [loadRepositories]);

  // Crash reporting: only starts sending if the Rust SDK actually initialized
  // this session (active_this_session) -- gated on startup consent, not the
  // live file. No-op (never throws) when telemetry is off.
  useEffect(() => {
    void initTelemetry();
  }, []);

  // Version in the window title (issue #32) -- always visible without
  // opening Settings.
  useEffect(() => {
    void applyVersionWindowTitle();
  }, []);

  // Follow the agents once a second. Runs even while hidden, so a background agent
  // finishing or needing input is still noticed. Also when the window gains or
  // loses focus, since that decides what the user can see.
  useEffect(() => {
    const tick = () => tickAgents(Date.now(), document.hasFocus());
    tick();
    const t = setInterval(tick, 1000);
    const onFocus = () => tickAgents(Date.now(), true);
    const onBlur = () => tickAgents(Date.now(), false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // Status poll as a safety net — only while the window is visible (no git
  // subprocess churn when backgrounded). Relaxed to 10s since the file watcher
  // drives instant updates while active.
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) void refreshStatuses();
    }, 10000);
    return () => clearInterval(t);
  }, [refreshStatuses]);

  // Instant status refresh on file changes, debounced; skip while hidden.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;
    void listen("worktrees-changed", () => {
      if (timer) clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!document.hidden) void refreshStatuses();
      }, 200);
    }).then((un) => {
      unlisten = un;
    });
    return () => {
      unlisten?.();
      if (timer) clearTimeout(timer);
    };
  }, [refreshStatuses]);

  // Poll PR/CI status less often (slower-changing, hits the network via gh),
  // and only while visible. loadRepositories looks it up first.
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) void refreshPrs();
    }, 30000);
    return () => clearInterval(t);
  }, [refreshPrs]);

  // Auto-update: check shortly after launch, then every 6h. No-op outside a
  // bundled Tauri app. The banner (rendered below) prompts a restart when ready.
  useEffect(() => {
    const t = window.setTimeout(() => void runUpdateCheck(), 5000);
    const iv = window.setInterval(() => void runUpdateCheck(), 6 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(iv);
    };
  }, []);

  // Catch up when the window becomes visible / regains focus. Debounced: moving
  // or resizing the window makes WebView2 fire a burst of focus/visibility events
  // during the modal drag loop, and we don't want each one kicking off a git/gh
  // refresh. One refresh ~300ms after the activity settles is plenty.
  useEffect(() => {
    let timer: number | undefined;
    const onActive = () => {
      if (timer) clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!document.hidden) {
          void refreshStatuses();
          void refreshPrs();
        }
      }, 300);
    };
    document.addEventListener("visibilitychange", onActive);
    window.addEventListener("focus", onActive);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onActive);
      window.removeEventListener("focus", onActive);
    };
  }, [refreshStatuses, refreshPrs]);

  // Global hotkeys of the command palette and quick open.
  // Capture phase so it fires before xterm.js consumes the keystroke when a
  // terminal is focused.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mode = paletteModeForKey(e);
      if (!mode) return;
      e.preventDefault();
      e.stopPropagation();
      // These are always on top, so the palette would open behind them.
      const { confirmState, removal, repositoryChoice } = useStore.getState();
      if (confirmState || removal || repositoryChoice) return;
      setPaletteMode((cur) => (cur === mode ? null : mode));
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  // Terminal tab shortcuts (capture phase so they beat xterm). State is read
  // fresh from the store so the listener can register once.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = matchAction(e, currentShortcuts());
      const tabNumber = matchTab(e, IS_MAC);
      if (!action && !tabNumber) return;
      const isRegion = action === "nextRegion" || action === "prevRegion";
      const zoom = action === "zoomIn" ? 1 : action === "zoomOut" ? -1 : action === "zoomReset" ? 0 : null;
      // Holding the key closes one tab, or moves on or zooms once. Repeats are still taken, even
      // with a question open or no tab left, so they never reach the shell or window.
      if ((action === "closeTerminal" || action === "nextWaiting" || isRegion || zoom !== null) && e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const st = useStore.getState();
      if (zoom !== null) {
        e.preventDefault();
        e.stopPropagation();
        st.zoom(zoom);
        return;
      }

      const take = () => {
        e.preventDefault();
        e.stopPropagation();
      };

      if (isRegion) {
        take();
        if (!isModalOpen()) cycleRegion(action === "nextRegion" ? 1 : -1);
        return;
      }
      if (isModalOpen()) return;
      const { terminals, activeTabId } = st;
      // Tab navigation is scoped to the active worktree (the tabs actually shown).
      const activeWt = terminals.find((t) => t.id === activeTabId)?.worktreeId ?? null;
      const wtTabs = terminals.filter((t) => t.worktreeId === activeWt);
      const idx = wtTabs.findIndex((t) => t.id === activeTabId);

      // Jump across worktrees (sessions), not just tabs.
      if (action === "nextSession" || action === "prevSession") {
        const order = sortActiveSessions(terminals.map((tt) => tt.worktreeId));
        if (order.length > 1) {
          take();
          const cur = terminals.find((tt) => tt.id === activeTabId)?.worktreeId ?? "";
          const ci = order.indexOf(cur);
          const ni =
            action === "nextSession"
              ? (ci + 1) % order.length
              : (ci - 1 + order.length) % order.length;
          st.setActiveWorktree(order[ni]);
        }
        return;
      }

      if (action === "nextWaiting") {
        // Taken even when nothing needs you, so it never reaches the shell.
        take();
        st.goToNextWaiting();
      } else if (action === "newTerminal" && activeTabId) {
        take();
        st.duplicateActiveTerminal();
      } else if (action === "closeTerminal" && activeTabId) {
        take();
        void st.requestCloseTab(activeTabId);
      } else if (action === "reopenTerminal") {
        // Taken even with nothing to reopen, so it never reaches the shell.
        take();
        st.reopenLastTab();
      } else if ((action === "nextTab" || action === "prevTab") && wtTabs.length > 1) {
        take();
        const next = action === "prevTab"
          ? (idx - 1 + wtTabs.length) % wtTabs.length
          : (idx + 1) % wtTabs.length;
        st.setActiveTab(wtTabs[next].id);
      } else if (tabNumber && tabNumber <= wtTabs.length) {
        take();
        st.setActiveTab(wtTabs[tabNumber - 1].id);
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  return (
    <div className="app">
      {machinesOpen && <Suspense fallback={null}><MachineBrowser onClose={() => setMachinesOpen(false)} /></Suspense>}
      {symbolsOpen && <Suspense fallback={null}><SymbolsHelp onClose={() => setSymbolsOpen(false)} /></Suspense>}
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog onClose={() => setSettingsOpen(false)} />
        </Suspense>
      )}
      {prDashOpen && (
        <Suspense fallback={null}>
          <PrDashboard onClose={() => setPrDashOpen(false)} />
        </Suspense>
      )}
      {/* The palette and then a question can open over the dialogs above. */}
      {paletteMode && (
        <Suspense fallback={null}>
          <CommandPalette
            mode={paletteMode}
            onClose={() => setPaletteMode(null)}
            onOpenSettings={() => {
              setPaletteMode(null);
              // It would be painted over Settings.
              setPrDashOpen(false);
              setSettingsOpen(true);
            }}
            onOpenPrDashboard={() => {
              setPaletteMode(null);
              setPrDashOpen(true);
            }}
          />
        </Suspense>
      )}
      <AddRepositoriesDialog />
      <RemoveWorktreeDialog />
      <ConfirmDialog />
      <div className="body" style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}>
        <Sidebar onBrowseMachines={() => setMachinesOpen(true)} onShowSymbols={() => setSymbolsOpen(true)} />
        <ResizeHandle
          side="left"
          value={sidebarWidth}
          min={SIDEBAR_MIN}
          max={SIDEBAR_MAX}
          label="Resize sidebar"
          onCommit={(px) => updateSettings({ sidebarWidth: px })}
          fitOnDoubleClick
        />
        <main className="content">
          {terminals.length === 0 ? (
            <div className="placeholder" data-region="terminal" role="region" aria-label="Terminal">
              <StoreEmptyState />
              {/* The tab bar (and its Settings button) isn't rendered without terminals, so
                  settings needs a home on the empty screen too. */}
              <button
                className="placeholder-settings"
                title={settingsTitle(shortcuts.palette, IS_MAC)}
                onClick={() => setSettingsOpen(true)}
              >
                <Icon name="settings" />
                Settings
              </button>
            </div>
          ) : (
            <>
              <TabBar
                onOpenSettings={() => setSettingsOpen(true)}
                onToggleNotes={toggleNotes}
                notesOpen={notesOpen && !panelBehind}
                onToggleDiff={toggleDiff}
                diffOpen={diffOpen && !panelBehind}
              />
              <div className="content-row" data-panel-behind={panelBehind || undefined} style={{ "--review-width": `${reviewWidth}px` } as CSSProperties}>
                <div className="terminal-stack" data-region="terminal" role="region" aria-label="Terminal">
                  {/* All tabs (and their panes) stay mounted so PTYs keep running
                      in parallel; only the active tab is visible. The xterm chunk
                      loads on first terminal (Suspense). */}
                  <Suspense fallback={null}>
                  {terminals.map((t) => (
                    <div
                      key={t.id}
                      id={tabPanelId(t.id)}
                      className="terminal-host"
                      role="tabpanel"
                      aria-labelledby={tabElementId(t.id)}
                      style={{ display: t.id === activeTabId ? "flex" : "none" }}
                    >
                      {t.panes.map((pane, paneIndex) => {
                        const ratio = t.splitRatio ?? 0.5;
                        const split = t.panes.length === 2;
                        const detaches = !!(t.attachment || t.remote);
                        const closeLabel = `${detaches ? "Detach" : "Close"} ${paneIndex === 0 ? "left" : "right"} pane`;
                        return (
                          <Fragment key={pane.id}>
                            {paneIndex === 1 && (
                              <PaneDivider ratio={ratio} onResize={(r) => setSplitRatio(t.id, r)} />
                            )}
                            <PaneWrap
                              style={split ? { flexGrow: paneIndex === 0 ? ratio : 1 - ratio } : undefined}
                            >
                              {t.panes.length > 1 && (
                                <button
                                  className="pane-close"
                                  aria-label={closeLabel}
                                  title={closeLabel + (detaches ? " (leave program running)" : "")}
                                  onClick={() => void requestClosePane(t.id, pane.id)}
                                >
                                  <Icon name="close" />
                                </button>
                              )}
                              <PaneErrorBoundary>
                                <TerminalPane
                                  cwd={t.cwd}
                                  paneId={pane.id}
                                  runtime={pane.runtime}
                                  locationLabel={t.attachment ? `${t.attachment.machine} · session ${t.attachment.session} · ${t.cwd}`
                                    : t.remote ? `${t.remote.machine} · session ${t.remote.session ?? "default"} · ${t.cwd}` : undefined}
                                  initialCommand={pane.initialCommand}
                                  startupCommand={pane.startupCommand}
                                  active={t.id === activeTabId}
                                  autoFocus={t.id === activeTabId && paneIndex === 0}
                                />
                              </PaneErrorBoundary>
                            </PaneWrap>
                          </Fragment>
                        );
                      })}
                    </div>
                  ))}
                  </Suspense>
                </div>
                {/* One of the two can be open. */}
                {(notesOpen || diffOpen) && activeWorktreeId && (
                  <ResizeHandle
                    side="right"
                    value={reviewWidth}
                    min={REVIEW_MIN}
                    max={REVIEW_MAX}
                    label={notesOpen ? "Resize Notes" : "Resize Review"}
                    onCommit={(px) => updateSettings({ reviewWidth: px })}
                  />
                )}
                <NotesPanel />
                <Suspense fallback={null}>
                  <DiffPanel />
                </Suspense>
              </div>
            </>
          )}
        </main>
        <Toasts />
      </div>
      {/* In the page flow: the terminals above give up the height. */}
      <div data-region="banners" role="group" aria-label="Notices">
        <UpdateBanner />
        <TelemetryBanner />
      </div>
    </div>
  );
}

export default App;
