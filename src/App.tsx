import { Fragment, lazy, Suspense, useEffect, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { Icon } from "./components/Icon";
import { Toasts } from "./components/Toasts";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { PaneErrorBoundary } from "./components/PaneErrorBoundary";
import { NotesPanel } from "./components/NotesPanel";
import { UpdateBanner } from "./components/UpdateBanner";
import { TelemetryBanner } from "./components/TelemetryBanner";
import { useStore, worktreeLabels } from "./state/store";
import { snapshotStates } from "./state/agentRuntime";
import type { AgentState } from "./state/activity";
import { applyTheme, schemeBySlug } from "./themes/apply";
import { runBenchmark } from "./lib/bench";
import { notify } from "./lib/notify";
import { runUpdateCheck } from "./lib/updater";
import { initTelemetry } from "./lib/telemetry";
import { applyVersionWindowTitle } from "./lib/appInfo";
import { IS_MAC } from "./lib/platform";
import { defaultShortcuts, matchAction } from "./lib/shortcuts";
import "./App.css";

/** Shallow-equal two paneId->state maps, to skip no-op ticker updates. */
function sameAgentStatus(a: Record<string, AgentState>, b: Record<string, AgentState>): boolean {
  const ak = Object.keys(a);
  if (ak.length !== Object.keys(b).length) return false;
  return ak.every((k) => a[k] === b[k]);
}

// Lazy-loaded so the heavy xterm engine and on-demand modals are split out of
// the initial bundle (they only matter once a terminal opens / a modal opens).
const TerminalPane = lazy(() => import("./Terminal").then((m) => ({ default: m.TerminalPane })));
const CommandPalette = lazy(() =>
  import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal })),
);
const MachineBrowser = lazy(() => import("./components/MachineBrowser").then((m) => ({ default: m.MachineBrowser })));
const PrDashboard = lazy(() =>
  import("./components/PrDashboard").then((m) => ({ default: m.PrDashboard })),
);
const DiffPanel = lazy(() =>
  import("./components/DiffPanel").then((m) => ({ default: m.DiffPanel })),
);

/** Draggable divider between the two panes of a split tab. */
function PaneDivider({ onResize }: { onResize: (ratio: number) => void }) {
  const onPointerDown = (e: ReactPointerEvent) => {
    e.preventDefault();
    const host = e.currentTarget.parentElement as HTMLElement;
    const rect = host.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const r = (ev.clientX - rect.left) / rect.width;
      onResize(Math.min(0.85, Math.max(0.15, r)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return <div className="pane-divider" onPointerDown={onPointerDown} title="Drag to resize" />;
}

const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 500;

/** Draggable divider between the sidebar and the content area. Live-resizes via
 *  the --sidebar-width CSS variable (no re-render per move); the final width is
 *  committed to settings on release. Double-click fits the sidebar to its
 *  widest row (repo/worktree names use nowrap+ellipsis, so a max-content
 *  measurement yields the full untruncated width). */
function SidebarDivider({ onCommit }: { onCommit: (px: number) => void }) {
  const onPointerDown = (e: ReactPointerEvent) => {
    e.preventDefault();
    const host = e.currentTarget.parentElement as HTMLElement;
    const rect = host.getBoundingClientRect();
    let px = 0;
    const move = (ev: PointerEvent) => {
      px = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, ev.clientX - rect.left));
      host.style.setProperty("--sidebar-width", `${px}px`);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (px) onCommit(px);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div
      className="sidebar-divider"
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        const host = e.currentTarget.parentElement as HTMLElement;
        const sidebar = host.querySelector<HTMLElement>(".sidebar");
        if (!sidebar) return;
        // Measure and restore synchronously — no paint happens in between.
        const prev = sidebar.style.flexBasis;
        sidebar.style.flexBasis = "max-content";
        const fit = Math.ceil(sidebar.getBoundingClientRect().width);
        sidebar.style.flexBasis = prev;
        onCommit(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, fit)));
      }}
      title="Drag to resize sidebar — double-click to fit content"
    />
  );
}

const SHORTCUTS = defaultShortcuts(IS_MAC);

/** Which palette a keystroke opens, or null if it isn't a palette hotkey.
 *
 *  Ctrl+P / Ctrl+Shift+P follow VS Code, which is where this app's users live.
 *  Alt is excluded so we never shadow an OS or terminal binding. */
export function paletteModeForKey(e: KeyboardEvent): "files" | "commands" | null {
  const action = matchAction(e, SHORTCUTS);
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
  const sidebarWidth = useStore((s) => s.settings.sidebarWidth);
  const updateSettings = useStore((s) => s.updateSettings);
  const notesOpen = useStore((s) => s.notesOpen);
  const toggleNotes = useStore((s) => s.toggleNotes);
  const diffOpen = useStore((s) => s.diffOpen);
  const toggleDiff = useStore((s) => s.toggleDiff);
  const [paletteMode, setPaletteMode] = useState<"files" | "commands" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [machinesOpen, setMachinesOpen] = useState(false);
  const [prDashOpen, setPrDashOpen] = useState(false);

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
      if (e.ctrlKey && e.shiftKey && (e.key === "B" || e.key === "b")) {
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

  // Recompute live agent states (running/idle/awaiting/exited) once a second and
  // push to the store only when something changed. Runs even while hidden, so a
  // background agent finishing/needing input is still detected (for notifications).
  useEffect(() => {
    const t = setInterval(() => {
      const next = snapshotStates(Date.now());
      const st = useStore.getState();
      const prev = st.agentStatus;
      if (sameAgentStatus(prev, next)) return;

      // Notify (OS + clickable in-app toast) when a NON-active agent newly needs
      // input or finishes — that's the keystone from the UX study.
      if (st.settings.notifications) {
        const activePanes = new Set(
          (st.terminals.find((tt) => tt.id === st.activeTabId)?.panes ?? []).map((p) => p.id),
        );
        for (const paneId of Object.keys(next)) {
          const state = next[paneId];
          if (
            (state === "awaiting" || state === "exited") &&
            prev[paneId] !== state &&
            !activePanes.has(paneId)
          ) {
            const tab = st.terminals.find((tt) => tt.panes.some((p) => p.id === paneId));
            if (!tab) continue;
            const lbl = worktreeLabels(st.repositories, st.worktrees)[tab.worktreeId];
            const where = lbl ? `${lbl.repo} / ${lbl.branch}` : tab.title;
            const msg = state === "awaiting" ? `Agent needs input — ${where}` : `Agent finished — ${where}`;
            st.pushToast(msg, "info", tab.id);
            void notify("AgentPanel", msg);
          }
        }
      }
      st.setAgentStatus(next);
    }, 1000);
    return () => clearInterval(t);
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
  // and only while visible.
  useEffect(() => {
    void refreshPrs();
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

  // Global command-palette hotkeys (Ctrl+P files, Ctrl+Shift+P commands).
  // Capture phase so it fires before xterm.js consumes the keystroke when a
  // terminal is focused.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mode = paletteModeForKey(e);
      if (!mode) return;
      e.preventDefault();
      e.stopPropagation();
      // A question is always on top, so the palette would open behind it.
      if (useStore.getState().confirmState) return;
      setPaletteMode((cur) => (cur === mode ? null : mode));
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  // Terminal tab shortcuts (capture phase so they beat xterm). State is read
  // fresh from the store so the listener can register once.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = matchAction(e, SHORTCUTS);
      const digit = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.key >= "1" && e.key <= "9";
      if (!action && !digit) return;
      // Holding the close key closes one tab. Repeats are still taken, even with
      // a question open or no tab left, so they never reach the shell or window.
      if (action === "closeTerminal" && e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (document.querySelector(".palette-backdrop")) return; // a modal is open
      const st = useStore.getState();
      const { terminals, activeTabId } = st;
      // Tab navigation is scoped to the active worktree (the tabs actually shown).
      const activeWt = terminals.find((t) => t.id === activeTabId)?.worktreeId ?? null;
      const wtTabs = terminals.filter((t) => t.worktreeId === activeWt);
      const idx = wtTabs.findIndex((t) => t.id === activeTabId);

      const take = () => {
        e.preventDefault();
        e.stopPropagation();
      };

      // Jump across worktrees (sessions), not just tabs.
      if (action === "nextSession" || action === "prevSession") {
        const order = [...new Set(terminals.map((tt) => tt.worktreeId))];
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

      if (action === "newTerminal" && activeTabId) {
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
      } else if (digit) {
        const n = Number(e.key) - 1;
        if (n < wtTabs.length) {
          take();
          st.setActiveTab(wtTabs[n].id);
        }
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  return (
    <div className="app">
      {machinesOpen && <Suspense fallback={null}><MachineBrowser onClose={() => setMachinesOpen(false)} /></Suspense>}
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal onClose={() => setSettingsOpen(false)} />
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
      <ConfirmDialog />
      <div className="body" style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}>
        <Sidebar onBrowseMachines={() => setMachinesOpen(true)} />
        <SidebarDivider onCommit={(px) => updateSettings({ sidebarWidth: px })} />
        <main className="content">
          {terminals.length === 0 ? (
            <div className="placeholder">
              <span>Select a worktree to open a terminal.</span>
              {/* The tab bar (and its Settings button) isn't rendered without terminals, so
                  settings needs a home on the empty screen too. */}
              <button
                className="placeholder-settings"
                title="Settings — command palette: Ctrl+Shift+P"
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
                notesOpen={notesOpen}
                onToggleDiff={toggleDiff}
                diffOpen={diffOpen}
              />
              <div className="content-row">
                <div className="terminal-stack">
                  {/* All tabs (and their panes) stay mounted so PTYs keep running
                      in parallel; only the active tab is visible. The xterm chunk
                      loads on first terminal (Suspense). */}
                  <Suspense fallback={null}>
                  {terminals.map((t) => (
                    <div
                      key={t.id}
                      className="terminal-host"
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
                              <PaneDivider onResize={(r) => setSplitRatio(t.id, r)} />
                            )}
                            <div
                              className="pane-wrap"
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
                                  active={t.id === activeTabId}
                                  autoFocus={t.id === activeTabId && paneIndex === 0}
                                />
                              </PaneErrorBoundary>
                            </div>
                          </Fragment>
                        );
                      })}
                    </div>
                  ))}
                  </Suspense>
                </div>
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
      <UpdateBanner />
      <TelemetryBanner />
    </div>
  );
}

export default App;
