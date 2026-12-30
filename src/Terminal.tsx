import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./components/Button";
import { Icon } from "./components/Icon";
import { StoppedBar } from "./components/StoppedBar";
import { createXtermRenderer } from "./lib/terminalRenderer/xtermRenderer";
import type { Disposable, TerminalRenderer } from "./lib/terminalRenderer/types";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  makeCopyPasteKeyHandler,
  makeContextMenuHandler,
  makeRightButtonGuard,
  type ClipboardDeps,
} from "./lib/terminalClipboard";
import { useStore } from "./state/store";
import { noteOutput, noteExit, noteInput, forgetPane, markAgentPane, noteCommandRun, noteProgramReport, noteShellConnected, noteStartupCommand, noteReconnect, noteRuntimeState, noteHerdrState } from "./state/agentRuntime";
import { parseProgramReport, PROGRAM_STATUS_QUERY, PROGRAM_STATUS_SUPPORT } from "./lib/programStatus";
import { focusShownTab, registerPaneFocus, waitForDialog } from "./lib/focusRegions";
import { swallowHeldKey } from "./lib/useEscapeToClose";
import { registerPane, unregisterPane } from "./lib/scrollbackRegistry";
import { registerPaneShell, registerPaneWriter, unregisterPaneShell, unregisterPaneWriter } from "./lib/paneWriters";
import { IS_MAC } from "./lib/platform";
import { ariaShortcut, matchAction, withShortcut } from "./lib/shortcuts";
import { currentShortcuts } from "./lib/useShortcuts";
import { parseInjectedEnv } from "./lib/env";
import { resolveSpawnEnv } from "./lib/spawnEnv";
import type { HerdrRuntime } from "./types";
import { openTerminal, startInitialCommand, type TerminalConnection } from "./lib/terminalRuntime";
import { schemeBySlug, xtermThemeFor } from "./themes/apply";
import "@xterm/xterm/css/xterm.css";

// Reused decoder for the activity tail (lossy is fine — it only feeds ASCII
// prompt matching; the terminal itself still renders the raw bytes).
const tailDecoder = new TextDecoder();

/** Decode a base64 chunk from the Rust PTY into raw bytes for xterm. */
function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function shouldShowMacPathOnboardingHint(
  terminalEnv: string,
  syncLoginPath: boolean,
  pathSyncHintShown: boolean,
): boolean {
  return IS_MAC && !pathSyncHintShown && !syncLoginPath && !("PATH" in parseInjectedEnv(terminalEnv).env);
}

// Nerd Fonts that carry the powerline / icon glyphs (private-use area) used by
// modern prompts. Appended after the user's chosen font so missing icon glyphs
// fall through to whichever of these is installed — that's what makes powerline
// icons appear without forcing a Nerd Font as the primary face.
const NERD_FALLBACK = [
  "Symbols Nerd Font",
  "CaskaydiaCove Nerd Font",
  "Caskaydia Cove Nerd Font",
  "FiraCode Nerd Font",
  "JetBrainsMono Nerd Font",
  "MesloLGS Nerd Font",
]
  .map((f) => `'${f}'`)
  .join(", ");

/** Compose the effective xterm font-family: user's primary, then the Nerd Font
 *  icon fallback, then plain monospace as the last resort. */
function composeFont(primary: string): string {
  const p = (primary || "").trim() || "Cascadia Code";
  return `${p}, ${NERD_FALLBACK}, Consolas, monospace`;
}

/**
 * A single terminal pane bound to one Rust PTY session.
 *
 * `cwd` is the working directory the shell starts in — in Phase 1 this becomes
 * the selected worktree path. For the Phase 0 spike it defaults to the user's
 * home (whatever the shell opens to).
 */
export function TerminalPane({
  cwd,
  paneId,
  initialCommand,
  startupCommand,
  autoFocus,
  active = true,
  runtime,
  locationLabel,
}: {
  cwd?: string;
  runtime?: HerdrRuntime;
  locationLabel?: string;
  paneId?: string;
  initialCommand?: string;
  startupCommand?: string;
  autoFocus?: boolean;
  /** True when this pane's tab is the visible one. Background panes keep their
   *  PTY + scrollback but detach the GPU renderer to avoid WebGL-context churn. */
  active?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<TerminalRenderer | null>(null);
  const sessionRef = useRef<TerminalConnection | null>(null);
  /** Retry or Reconnect, there while the terminal is not usable. */
  const retryRef = useRef<HTMLButtonElement>(null);
  /** The focus went from that button to the terminal, which hasn't connected since. */
  const retried = useRef(false);
  const [connectionError, setConnectionError] = useState("");
  const [reconnect, setReconnect] = useState(0);
  /** A local shell is there to run a command (see `runInPane`). */
  const [shellConnected, setShellConnected] = useState(false);
  const [historyRestored, setHistoryRestored] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const setPaneSession = useStore((s) => s.setPaneSession);
  const inheritTabTitle = useStore((s) => s.inheritTabTitle);
  const shell = useStore((s) => s.settings.shell);
  const terminalEnv = useStore((s) => s.settings.terminalEnv);
  const syncLoginPath = useStore((s) => s.settings.syncLoginPath);
  const themeSlug = useStore((s) => s.settings.theme);
  const webglEnabled = useStore((s) => s.settings.webgl);
  const fontFamily = useStore((s) => s.settings.fontFamily);
  const fontSize = useStore((s) => s.settings.fontSize);
  // In hidden tabs too, it would cost time and save up output to read when they are shown.
  const screenReaderMode = useStore((s) => s.settings.screenReaderMode) && active;
  const pushToast = useStore((s) => s.pushToast);
  const updateSettings = useStore((s) => s.updateSettings);
  // WebGL is attached only when the pane is both enabled and visible.
  const webglWanted = webglEnabled && active;

  /** Focus the terminal, or if it failed the button that tries again. */
  const focusTerminal = () => {
    if (waitForDialog(paneId)) return true;
    swallowHeldKey();
    const target = retryRef.current ?? termRef.current;
    target?.focus();
    return !!target;
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Read now, since the other pane of a tab can have shown it just before.
    if (shouldShowMacPathOnboardingHint(terminalEnv, syncLoginPath, useStore.getState().settings.pathSyncHintShown)) {
      pushToast(
        'If commands are missing, open Settings, go to Terminal and turn on "Use PATH from your login shell".',
        "info",
      );
      updateSettings({ pathSyncHintShown: true });
    }

    const term = createXtermRenderer(container, {
      fontFamily: composeFont(fontFamily),
      fontSize,
      cursorBlink: true,
      screenReaderMode,
      webgl: webglWanted,
      theme: xtermThemeFor(schemeBySlug(themeSlug)),
    });
    termRef.current = term;
    // Copy/paste (issue #31): one paste pipeline only. Pasted text goes
    // through term.paste() -> onData -> pty_write, so bracketed paste is
    // honored and the WebView's native paste (suppressed in the handler)
    // can never produce a second write.
    const clipboardDeps: ClipboardDeps = {
      // The copy/paste modifier follows platform convention: Cmd on macOS, Ctrl
      // elsewhere. This keeps Ctrl+C as the interrupt key on macOS (where Cmd+C
      // copies) while giving Windows/Linux the Ctrl+C/Ctrl+V they expect.
      isMac: IS_MAC,
      readClipboard: readText,
      writeClipboard: writeText,
      pasteToTerminal: (text) => term.paste(text),
      getSelection: () => {
        const result = term.getSelection();
        if (result.status !== "supported") throw new Error(result.reason);
        return result.value;
      },
      hasSelection: () => term.hasSelection(),
      clearSelection: () => term.clearSelection(),
      isFind: (e) => matchAction(e, currentShortcuts()) === "find",
      openSearch: () => setSearchOpen(true),
    };
    term.setKeyHandler(makeCopyPasteKeyHandler(clipboardDeps));
    const onContextMenu = makeContextMenuHandler(clipboardDeps);
    container.addEventListener("contextmenu", onContextMenu);
    // Keep right-clicks from also reaching a mouse-tracking app (e.g. Claude
    // Code), which would paste a second time.
    const onRightButton = makeRightButtonGuard(() => term.isMouseTracking());
    container.addEventListener("mousedown", onRightButton, true);
    container.addEventListener("mouseup", onRightButton, true);

    term.fit();

    let connection: TerminalConnection | null = null;
    let ready = false;
    let lost = false;
    retried.current = retryRef.current === document.activeElement;
    if (retried.current) {
      swallowHeldKey();
      term.focus(); // the button goes now
    }
    setConnectionError("");
    setHistoryRestored(false);
    const shellGone = () => {
      if (paneId) unregisterPaneShell(paneId);
      setShellConnected(false);
    };
    shellGone();
    if (runtime && paneId) noteRuntimeState(paneId, "unknown");
    let disposed = false;
    let rendererFailed = false;
    let canPersistHistory = false;
    let restoredText = false;

    // Stream PTY output -> xterm, and feed the activity tracker (drives the
    // agent running/idle/awaiting status dots and the question before closing).
    const output = (chunk: string, consumed: () => void) => {
      if (disposed || rendererFailed) return;
      const bytes = decodeBase64(chunk);
      // First, because xterm may parse at once and find a status report.
      if (paneId) noteOutput(paneId, tailDecoder.decode(bytes));
      term.write(bytes, consumed);
    };
    const disconnected = (message: string) => {
      if (disposed) return;
      ready = false;
      lost = true;
      shellGone();
      setConnectionError(message);
      if (paneId) noteRuntimeState(paneId, "disconnected");
    };
    // Renderer failure is terminal for this attachment. openTerminal can emit
    // output before resolving; the post-open check below handles that race.
    const errorSub = term.onError((error) => {
      rendererFailed = true;
      disconnected(`Terminal renderer failed: ${error.message}`);
      if (!runtime) pushToast(`Terminal renderer failed: ${error.message}`);
      if (connection) {
        const failed = connection; connection = null; sessionRef.current = null;
        void failed.dispose(false).catch((err) => pushToast(`Could not detach failed terminal: ${err}`));
      }
    });
    const failedInput = (error: unknown) => {
      if (runtime) disconnected(String(error));
      else pushToast(`Terminal input failed: ${error}`);
    };
    const terminateOnUnmount = () => !paneId || !useStore.getState().terminals.some((t) => t.panes.some((p) => p.id === paneId));

    // The child exiting on its own (not via pty_close) -> mark the agent done.
    let unlistenExit: (() => void) | undefined;
    void listen<{ sessionId: number; code: number | null }>("pty-exit", (e) => {
      if (paneId && !runtime && e.payload.sessionId === sessionRef.current?.id) {
        noteExit(paneId, e.payload.code ?? undefined);
        shellGone();
      }
    }).then((u) => {
      if (disposed) u();
      else unlistenExit = u;
    });

    // What a local program says it is doing. Herdr reads this itself for its panes.
    let statusSub: Disposable | undefined;
    const programStatus = (data: string) => {
      if (data === PROGRAM_STATUS_QUERY) {
        // Written directly, so it goes out ahead of xterm's next reply and is not
        // taken for typing.
        if (connection && ready) void connection.write(PROGRAM_STATUS_SUPPORT).catch(failedInput);
        return;
      }
      const report = parseProgramReport(data);
      if (report && paneId) noteProgramReport(paneId, report);
    };

    // Restore the saved buffer BEFORE the shell spawns, so the new prompt lands
    // after the restored text rather than racing it.
    //
    // The setting is read from the store here rather than taken as a hook
    // dependency on purpose: adding it to this effect's dep array would remount
    // every terminal — killing its PTY — whenever the toggle changes.
    const restoreThenSpawn = async () => {
      if (!runtime && paneId && useStore.getState().settings.persistScrollback) {
        let saved = "";
        try { saved = await invoke<string>("scrollback_load", { paneId }); }
        catch { /* No readable saved buffer: preserve the existing clean-start behavior. */ }
        if (!disposed && saved) {
          try {
            const restored = await term.restoreStyledHistory(saved);
            if (restored.status !== "supported") throw new Error(restored.reason);
            if (disposed || rendererFailed) return;
            // Saved text can leave bracketed paste on, which no program asked for yet.
            term.write("\x1b[?2004l\r\n\x1b[2m── restored from your last session ──\x1b[0m\r\n");
            restoredText = true;
            setHistoryRestored(true);
          } catch (error) {
            if (!disposed) {
              setConnectionError(`History restore failed: ${String(error)}. The saved archive was preserved.`);
              if (paneId) noteRuntimeState(paneId, "disconnected");
            }
            // Do not spawn, register a serializer, or save partial replay on cleanup.
            return;
          }
        }
      }
      if (disposed || rendererFailed) return;
      // Write completion is the restore boundary, before capture or spawn.
      await term.whenIdle();
      if (disposed || rendererFailed) return;
      canPersistHistory = true;
      // Only now, so saved text can't report anything.
      if (!runtime) statusSub = term.onProgramStatus(programStatus);
      if (paneId && !runtime && term.capabilities.styledHistory === "supported") registerPane(paneId, () => {
        const result = term.serializeStyledHistory();
        if (result.status !== "supported") throw new Error(result.reason);
        return result.value;
      });
      if (paneId) registerPaneWriter(paneId, (text) => {
        // Anything typed or pasted now is dropped (see onData below).
        if (!connection || !ready || useStore.getState().confirmState) throw new Error("not taking input");
        term.paste(text);
      }, { focus: focusTerminal, bracketedPaste: () => term.isBracketedPaste() });

      const env = runtime?.attachOnly || runtime?.target ? null : await resolveSpawnEnv(shell, terminalEnv, syncLoginPath);
      // Persist retry semantics before sending a possibly creating request.
      // This first render still holds the original fresh intent; every later
      // reconnect/restart may only recover it, never start another program.
      if (runtime?.target && paneId) useStore.getState().markRemoteAttempt(paneId);
      const opened = await openTerminal({
        runtime, cwd: cwd ?? "", rows: term.rows, cols: term.cols, shell, env, output,
        status: (state) => { if (!disposed && paneId) noteHerdrState(paneId, state); },
        closed: (code) => { ready = false; lost = true; if (!disposed && paneId) noteExit(paneId, code ?? undefined); },
        disconnected,
        binding: (binding) => { if (paneId) useStore.getState().setPaneBinding(paneId, binding); },
      });
      if (disposed || rendererFailed) {
        await opened.dispose(rendererFailed ? false : terminateOnUnmount());
        return;
      }
      connection = opened;
      ready = !lost;
      sessionRef.current = opened;
      if (ready) retried.current = false;
      if (paneId) setPaneSession(paneId, opened.id);
      if (paneId && !runtime && ready) {
        noteShellConnected(paneId, restoredText || !!initialCommand || !!startupCommand);
        registerPaneShell(paneId, (command) => {
          noteCommandRun(paneId);
          void opened.write(command + "\r").catch(failedInput);
          focusTerminal();
        });
        setShellConnected(true);
      }
      // A pane has at most one of the two commands.
      if (ready && opened.created && startupCommand && paneId) noteStartupCommand(paneId);
      // Only a newly created terminal receives quick launch; reconnect never
      // replays a command into an existing shell/agent/approval dialog.
      const started = ready && await startInitialCommand(opened, startupCommand ?? initialCommand);
      // `initialCommand` always comes from an agent button. After unmount the pane is
      // already forgotten, so don't add it back.
      if (started && !startupCommand && !disposed && paneId && initialCommand) markAgentPane(paneId, initialCommand);
    };
    void restoreThenSpawn().catch((err) => {
      if (!disposed) { term.write(`\r\n[terminal connection error] ${err}\r\n`); if (runtime) disconnected(String(err)); }
    });

    const dataSub = term.onData((data) => {
      const { confirmState, settings } = useStore.getState();
      if (!connection || !ready || confirmState) return;
      if (paneId && noteInput(paneId, data, settings.agentCommands, Date.now())) useStore.getState().dismissStopped(paneId);
      void connection.write(data).catch(failedInput);
    });

    // Agent CLIs (claude, codex) report session context via OSC title sequences;
    // agent tabs adopt it as the tab title (gating lives in inheritTabTitle).
    const titleSub = term.onTitleChange((title) => {
      if (paneId) inheritTabTitle(paneId, title);
    });

    // Keep the PTY sized to the viewport. ResizeObserver can fire many times per
    // frame during a window drag-resize; coalesce to one fit per frame (rAF) and
    // only round-trip pty_resize when the cell grid actually changes — otherwise
    // a continuous resize floods the Rust IPC channel and stutters the drag.
    // Skip while hidden (a hidden tab has a 0x0 container; fitting corrupts it).
    let rafId = 0;
    let lastRows = term.rows;
    let lastCols = term.cols;
    const resize = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (container.clientWidth === 0 || container.clientHeight === 0) return;
        term.fit();
        if (connection && (term.rows !== lastRows || term.cols !== lastCols)) {
          lastRows = term.rows;
          lastCols = term.cols;
          void connection.resize(term.rows, term.cols).catch(failedInput);
        }
      });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      observer.disconnect();
      container.removeEventListener("contextmenu", onContextMenu);
      container.removeEventListener("mousedown", onRightButton, true);
      container.removeEventListener("mouseup", onRightButton, true);
      dataSub.dispose();
      titleSub.dispose();
      statusSub?.dispose();
      errorSub.dispose();
      unlistenExit?.();
      // A Herdr program outlives its connection, so an agent in it is still there
      // after a reconnect. A local pane gets a new shell.
      if (paneId) {
        if (runtime && !terminateOnUnmount()) noteReconnect(paneId);
        else forgetPane(paneId);
      }
      if (connection) void connection.dispose(terminateOnUnmount()).catch((err) => pushToast(`Could not close terminal: ${err}`));
      if (paneId) {
        if (!runtime && canPersistHistory && useStore.getState().settings.persistScrollback) {
          try {
            // An empty buffer means we never got a real capture (e.g. unmounted
            // before the restore load resolved) — writing it would overwrite this
            // pane's real history on disk with a blank "restored" banner.
            const capture = term.serializeStyledHistory();
            const data = capture.status === "supported" ? capture.value : undefined;
            if (data) void invoke("scrollback_save", { paneId, data }).catch(() => {});
          } catch {
            // Serialization can throw if the buffer is already torn down.
          }
        }
        unregisterPane(paneId);
        unregisterPaneWriter(paneId);
        unregisterPaneShell(paneId);
      }
      term.dispose(); // also disposes loaded addons (incl. WebGL, search)
      termRef.current = null;
      sessionRef.current = null;
    };
  }, [cwd, reconnect]);

  // Live-apply font changes (no remount, so scrollback survives). Font metrics
  // change the cell grid even though the container size doesn't, so the
  // ResizeObserver won't fire — re-fit and resize the PTY explicitly here.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.setAppearance({ fontFamily: composeFont(fontFamily), fontSize });
    const id = requestAnimationFrame(() => {
      const c = containerRef.current;
      if (!c || c.clientWidth === 0 || c.clientHeight === 0) return;
      term.fit();
      if (sessionRef.current !== null) {
        void sessionRef.current.resize(term.rows, term.cols).catch((err) => pushToast(`Terminal resize failed: ${err}`));
      }
    });
    return () => cancelAnimationFrame(id);
  }, [fontFamily, fontSize]);

  // Attach/detach the WebGL renderer when the setting changes OR this pane's tab
  // shows/hides (no remount, so sessions/scrollback survive). Detaching hidden
  // panes keeps the live WebGL-context count to the visible tab, which the GPU
  // compositor can present smoothly during window move/resize.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.setVisibility(active, webglEnabled);
    if (active) {
      const id = requestAnimationFrame(() => term.fit());
      return () => cancelAnimationFrame(id);
    }
  }, [active, webglEnabled]);

  // Live-update the terminal colors when the theme changes (no remount).
  useEffect(() => {
    termRef.current?.setAppearance({ theme: xtermThemeFor(schemeBySlug(themeSlug)) });
  }, [themeSlug]);

  useEffect(() => {
    termRef.current?.setAppearance({ screenReaderMode });
  }, [screenReaderMode]);

  // Focus the tab when it becomes active, on the pane that last had the focus, so
  // keystrokes go straight to it without a click. Not if it became active because of a key
  // in the tab bar, which selected it or closed the one before: the focus stays there.
  // (A short rAF lets the host become visible first.)
  useEffect(() => {
    if (!autoFocus) return;
    const id = requestAnimationFrame(focusShownTab);
    return () => cancelAnimationFrame(id);
  }, [autoFocus]);

  // It failed again: back to the button, unless the focus has left the terminal.
  useLayoutEffect(() => {
    if (!connectionError || !retried.current) return;
    retried.current = false;
    if (containerRef.current?.contains(document.activeElement)) focusTerminal();
  }, [connectionError]);

  // After the effect that makes the terminal, and kept through a reconnect.
  useEffect(() => {
    if (paneId) return registerPaneFocus(paneId, focusTerminal);
  }, [paneId]);

  const runSearch = (q: string, prev = false) => {
    if (!q) return;
    termRef.current?.search(q, prev);
  };
  const closeSearch = () => {
    setSearchOpen(false);
    termRef.current?.clearSearch();
    focusTerminal();
  };

  return (
    <div className="terminal-pane-wrap" data-pane={paneId}>
      {!runtime && connectionError && <div className="runtime-status" role="alert">
        {connectionError} <Button ref={retryRef} onClick={() => setReconnect((n) => n + 1)}>Retry</Button>
      </div>}
      {runtime && <div className="runtime-status" role="status">
        Herdr core · {runtime.session}
        {(runtime.attachOnly || runtime.target) && <> · {locationLabel} · closing detaches</>}
        {connectionError && <> — {connectionError} <Button ref={retryRef} onClick={() => setReconnect((n) => n + 1)}>Reconnect</Button></>}
      </div>}
      {searchOpen && (
        <div className="term-search" onPointerDown={(e) => e.stopPropagation()}>
          <input
            autoFocus
            className="term-search-input"
            placeholder="Find in terminal"
            value={query}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setQuery(v);
              runSearch(v);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") runSearch(query, e.shiftKey);
              if (e.key === "Escape") closeSearch();
            }}
          />
          <button className="term-search-btn" aria-label="Previous match" aria-keyshortcuts={ariaShortcut("Shift+Enter")} title={withShortcut("Previous match", "Shift+Enter", IS_MAC)} onClick={() => runSearch(query, true)}>
            <Icon name="up" />
          </button>
          <button className="term-search-btn" aria-label="Next match" aria-keyshortcuts={ariaShortcut("Enter")} title={withShortcut("Next match", "Enter", IS_MAC)} onClick={() => runSearch(query)}>
            <Icon name="down" />
          </button>
          <button className="term-search-btn" aria-label="Close find" aria-keyshortcuts={ariaShortcut("Escape")} title={withShortcut("Close find", "Escape", IS_MAC)} onClick={closeSearch}>
            <Icon name="close" />
          </button>
        </div>
      )}
      <div ref={containerRef} className="terminal-pane" />
      {paneId && !runtime && (
        <StoppedBar
          paneId={paneId}
          connected={shellConnected}
          historyRestored={historyRestored}
          onDismiss={focusTerminal}
        />
      )}
    </div>
  );
}
