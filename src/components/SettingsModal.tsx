import { useEffect, useId, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { useStore } from "../state/store";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { focusFallback, useFocusTrap } from "../lib/useFocusTrap";
import { runUpdateCheck } from "../lib/updater";
import { IS_MAC } from "../lib/platform";
import { getTelemetryConsent, setTelemetryConsent } from "../lib/telemetry";
import { ZOOM_STEPS } from "../lib/uiZoom";
import { SCHEMES } from "../themes/schemes";
import type { ShellInfo } from "../types";
import { HerdrExecutableField } from "./HerdrExecutableField";
import { NumberField } from "./NumberField";

const CUSTOM = "__custom__";
/** Empty shell = let the backend pick the platform default (PowerShell on
 *  Windows, $SHELL on macOS/Linux). Stored as "" in settings. */
const SYSTEM_DEFAULT = "";

/** A saved shell matches a detected one by full path or by bare exe name (so a
 *  legacy "powershell.exe" still resolves to the detected "Windows PowerShell"). */
function shellMatches(detectedPath: string, saved: string): boolean {
  const norm = (s: string) => s.toLowerCase();
  if (norm(detectedPath) === norm(saved)) return true;
  const base = detectedPath.split(/[\\/]/).pop() ?? detectedPath;
  return norm(base) === norm(saved);
}

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const pushToast = useStore((s) => s.pushToast);

  const [shell, setShell] = useState(settings.shell);
  const [terminalRuntime, setTerminalRuntime] = useState(settings.terminalRuntime);
  const [herdrExecutable, setHerdrExecutable] = useState(settings.herdrExecutable);
  const [herdrSession, setHerdrSession] = useState(settings.herdrSession);
  const [terminalEnv, setTerminalEnv] = useState(settings.terminalEnv);
  const [syncLoginPath, setSyncLoginPath] = useState(settings.syncLoginPath);
  const [shells, setShells] = useState<ShellInfo[]>([]);
  const [customShell, setCustomShell] = useState(false);
  const [fonts, setFonts] = useState<string[]>([]);
  const [agents, setAgents] = useState(settings.agentCommands.join(", "));
  const [editor, setEditor] = useState(settings.editorCommand);
  const [pathImportHint, setPathImportHint] = useState("");
  const [appVersion, setAppVersion] = useState("");
  const [crashReports, setCrashReports] = useState(false);

  // Escape = close without saving (same as Cancel / clicking the backdrop).
  const backdropRef = useEscapeToClose<HTMLDivElement>(onClose);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, { fallback: focusFallback });
  const titleId = useId();
  const accessibilityId = useId();
  const mod = IS_MAC ? "Cmd" : "Ctrl";

  // Detect installed shells + fonts once when Settings opens.
  useEffect(() => {
    let alive = true;
    void invoke<ShellInfo[]>("list_shells")
      .then((list) => {
        if (!alive) return;
        setShells(list);
        // If the saved shell isn't one we detected, surface it as a custom entry.
        // (System default is its own option, not a custom path.)
        setCustomShell(
          settings.shell !== SYSTEM_DEFAULT &&
            !list.some((s) => shellMatches(s.path, settings.shell)),
        );
      })
      .catch(() => {});
    void invoke<string[]>("list_fonts")
      .then((list) => alive && setFonts(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [settings.shell]);

  // Fetch the running app version once for the "Check for updates" row.
  useEffect(() => {
    let alive = true;
    void getVersion()
      .then((v) => alive && setAppVersion(v))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Reflect the Rust-owned consent file (source of truth; not localStorage).
  useEffect(() => {
    let alive = true;
    void getTelemetryConsent()
      .then((info) => {
        if (alive) setCrashReports(info.consent === "granted");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const onCrashReportsChange = async (checked: boolean) => {
    const prev = crashReports;
    setCrashReports(checked);
    try {
      await setTelemetryConsent(checked ? "granted" : "denied");
    } catch (err) {
      // Write failure: surface as a toast, leave consent (and the checkbox)
      // as it was rather than showing a value that didn't actually persist.
      setCrashReports(prev);
      pushToast(`Couldn't update crash-report setting: ${err}`, "error");
    }
  };

  const onPickShell = (value: string) => {
    if (value === CUSTOM) {
      setCustomShell(true);
    } else {
      setCustomShell(false);
      setShell(value);
    }
  };

  const shellSelectValue = customShell
    ? CUSTOM
    : shell === SYSTEM_DEFAULT
      ? SYSTEM_DEFAULT
      : (shells.find((s) => shellMatches(s.path, shell))?.path ?? CUSTOM);

  const save = () => {
    if (terminalRuntime === "herdr" && (!herdrExecutable.trim() || !/^[a-zA-Z0-9_-]{1,32}$/.test(herdrSession))) {
      pushToast("Set a herdr-core executable and a session of 1–32 letters, numbers, hyphens, or underscores.");
      return;
    }
    updateSettings({
      terminalRuntime, herdrExecutable: herdrExecutable.trim(), herdrSession,
      // "" (system default) is a valid value — the backend resolves it per
      // platform. Also reached by leaving the custom path blank.
      shell: shell.trim(),
      terminalEnv,
      syncLoginPath,
      agentCommands: agents
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean),
      editorCommand: editor.trim() || "code",
    });
    onClose();
  };

  const importLoginPath = async () => {
    setPathImportHint("");
    try {
      const path = (await invoke<string>("detect_login_path", { shell: shell.trim() || null })).trim();
      if (!path) throw new Error("empty");
      const lines = terminalEnv
        .split(/\r?\n/)
        .filter((line) => !line.trim().toUpperCase().startsWith("PATH="));
      setTerminalEnv([...lines.filter((l) => l.trim()), `PATH=${path}`].join("\n"));
      setPathImportHint("Imported PATH from your login shell.");
    } catch {
      setPathImportHint("Couldn't import PATH. This helper currently works on macOS.");
    }
  };

  // Theme applies live on change (so the picker previews instantly).
  const setTheme = (slug: string) => updateSettings({ theme: slug });

  return (
    <div ref={backdropRef} className="palette-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId}>Settings</h2>

        <label className="settings-field">
          <span>Theme</span>
          <select
            className="settings-input"
            value={settings.theme}
            onChange={(e) => setTheme(e.currentTarget.value)}
          >
            <optgroup label="Dark">
              {SCHEMES.filter((s) => s.variant === "dark").map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Light">
              {SCHEMES.filter((s) => s.variant === "light").map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          </select>
          <small>Applies instantly to the whole app and all terminals.</small>
        </label>

        <div className="settings-field">
          <span>Updates</span>
          <div className="settings-update-row">
            <span className="settings-version">
              Current version: {appVersion || "—"}
            </span>
            <button
              type="button"
              className="settings-check-update"
              onClick={() => void runUpdateCheck({ manual: true })}
            >
              Check for updates
            </button>
          </div>
          <small>Checks automatically on launch; use this to check now.</small>
        </div>

        <label className="settings-field">
          <span>Runtime for new local terminals</span>
          <select className="settings-input" value={terminalRuntime}
            onChange={(e) => setTerminalRuntime(e.currentTarget.value as "local" | "herdr")}>
            <option value="local">Local PTY (default)</option>
            <option value="herdr">Herdr core (experimental)</option>
          </select>
          <small>Existing panes keep their runtime. Local Herdr terminals survive closing AgentPanel;
            closing a local pane created by AgentPanel stops its program. Remote and imported panes
            detach on close. Herdr mode is unavailable on Windows.</small>
        </label>
        {terminalRuntime === "herdr" && <>
          <HerdrExecutableField value={herdrExecutable} onChange={setHerdrExecutable} />
          <label className="settings-field">
            <span>Herdr core session</span>
            <input className="settings-input" value={herdrSession}
              onChange={(e) => setHerdrSession(e.currentTarget.value)} />
            <small>Use a dedicated session for AgentPanel. Saved panes remember this value.</small>
          </label>
        </>}

        <label className="settings-field">
          <span>Shell</span>
          <select
            className="settings-input"
            value={shellSelectValue}
            onChange={(e) => onPickShell(e.currentTarget.value)}
          >
            <option value={SYSTEM_DEFAULT}>System default</option>
            {shells.map((s) => (
              <option key={s.path} value={s.path}>
                {s.label}
              </option>
            ))}
            <option value={CUSTOM}>Custom…</option>
          </select>
          {customShell && (
            <input
              className="settings-input"
              style={{ marginTop: 6 }}
              value={shell}
              onChange={(e) => setShell(e.currentTarget.value)}
              placeholder="full path to a shell executable"
            />
          )}
          <small>
            System default uses PowerShell on Windows and your login shell on macOS/Linux. New
            terminals use this shell; existing terminals keep theirs.
          </small>
        </label>

        <label className="settings-field">
          <span>Terminal environment overrides</span>
          <textarea
            className="settings-input"
            rows={5}
            value={terminalEnv}
            onChange={(e) => setTerminalEnv(e.currentTarget.value)}
            placeholder={"PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin\nFNM_DIR=/Users/you/.fnm"}
          />
          <small>
            Optional newline-separated <code>KEY=VALUE</code> entries injected into each new terminal.
            Use this when GUI-launched shells cannot find tools like <code>starship</code> or{" "}
            <code>fnm</code>.
          </small>
          <div style={{ display: "flex", gap: 8, marginTop: 6, alignItems: "center" }}>
            <button className="icon-btn" onClick={() => void importLoginPath()}>
              Import PATH from login shell
            </button>
            {pathImportHint && <small>{pathImportHint}</small>}
          </div>
        </label>

        <div className="settings-field">
          <label className="settings-check">
            <input
              type="checkbox"
              checked={syncLoginPath}
              onChange={(e) => setSyncLoginPath(e.currentTarget.checked)}
            />
            <span>Auto-sync PATH from login shell (when PATH override is not set)</span>
          </label>
          <small>
            Recommended on macOS: when AgentPanel is started from Finder, this helps match PATH from
            Terminal.app automatically for new terminals.
          </small>
        </div>

        <label className="settings-field">
          <span>Terminal font</span>
          <input
            className="settings-input"
            value={settings.fontFamily}
            onChange={(e) => updateSettings({ fontFamily: e.currentTarget.value })}
            list="font-list"
            placeholder="Cascadia Code"
          />
          <datalist id="font-list">
            {fonts.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
          <small>
            Pick a Nerd Font (e.g. <code>FiraCode Nerd Font</code>, <code>CaskaydiaCove Nerd Font</code>)
            for powerline / icon glyphs. Applies instantly. Ligatures aren&apos;t supported by the
            terminal engine in a desktop webview.
          </small>
        </label>

        <NumberField
          label="Font size"
          value={settings.fontSize}
          min={8}
          max={32}
          hint="Terminal text size, 8–32 px. Applies instantly."
          onCommit={(fontSize) => updateSettings({ fontSize })}
        />

        <label className="settings-field">
          <span>Agent commands</span>
          <input
            className="settings-input"
            value={agents}
            onChange={(e) => setAgents(e.currentTarget.value)}
            placeholder="claude, codex"
          />
          <small>Comma-separated. Shown as quick-launch buttons on the tab bar.</small>
        </label>

        <label className="settings-field">
          <span>Editor command</span>
          <input
            className="settings-input"
            value={editor}
            onChange={(e) => setEditor(e.currentTarget.value)}
            placeholder="code"
          />
          <small>
            CLI command for "Open in editor" — e.g. code, cursor, code-insiders.
          </small>
        </label>

        <div className="settings-field">
          <label className="settings-check">
            <input
              type="checkbox"
              checked={settings.wrapDiff}
              onChange={(e) => updateSettings({ wrapDiff: e.currentTarget.checked })}
            />
            <span>Wrap long lines in Review</span>
          </label>
          <small>With this off, long lines scroll sideways. Applies instantly.</small>
        </div>

        <div className="settings-field">
          <label className="settings-check">
            <input
              type="checkbox"
              checked={settings.webgl}
              onChange={(e) => updateSettings({ webgl: e.currentTarget.checked })}
            />
            <span>GPU acceleration (WebGL)</span>
          </label>
          <small>On = fastest locally. Turn off for smoother remote desktop (RustDesk / RDP).</small>
        </div>

        <div className="settings-field">
          <label className="settings-check">
            <input
              type="checkbox"
              checked={settings.notifications}
              onChange={(e) => updateSettings({ notifications: e.currentTarget.checked })}
            />
            <span>Agent notifications</span>
          </label>
          <small>
            Show an alert here and from your system when an agent finishes, needs your input or
            exits, unless you are looking at its tab. Click the alert in AgentPanel to go to that
            terminal. With this off, Sessions still shows which agents finished.
          </small>
        </div>

        <div className="settings-field">
          <label className="settings-check">
            <input
              type="checkbox"
              checked={settings.autoTabTitles}
              onChange={(e) => updateSettings({ autoTabTitles: e.currentTarget.checked })}
            />
            <span>Auto-title agent tabs</span>
          </label>
          <small>
            Tabs launched with an agent button (claude / codex) take their name from the running
            session. Renaming a tab pins your name.
          </small>
        </div>

        <div className="settings-field">
          <label className="settings-check">
            <input
              type="checkbox"
              checked={settings.persistScrollback}
              onChange={(e) => updateSettings({ persistScrollback: e.currentTarget.checked })}
            />
            <span>Remember terminal scrollback between launches</span>
          </label>
          <small>
            Saved locally in plain text under AgentPanel's app-data folder, capped at 256 KB per
            terminal. Never transmitted. Turning this off deletes everything already saved. The
            button below only clears files from previous sessions — terminals open right now will
            save again when the window is hidden or closed, unless you turn this setting off.
          </small>
          <div style={{ display: "flex", gap: 8, marginTop: 6, alignItems: "center" }}>
            <button
              className="danger-btn"
              onClick={() => {
                void invoke("scrollback_clear").catch(() => {});
                pushToast("Saved scrollback cleared.", "info");
              }}
            >
              Clear scrollback from previous sessions
            </button>
          </div>
        </div>

        <div className="settings-field">
          <label className="settings-check">
            <input
              type="checkbox"
              checked={crashReports}
              onChange={(e) => void onCrashReportsChange(e.currentTarget.checked)}
            />
            <span>Send anonymous crash reports</span>
          </label>
          <small>Takes effect after restart.</small>
        </div>

        <section className="settings-group" aria-labelledby={accessibilityId}>
          <h3 id={accessibilityId}>Accessibility</h3>
          <label className="settings-field">
            <span>Interface size</span>
            <select
              className="settings-input"
              value={settings.uiZoom}
              onChange={(e) => updateSettings({ uiZoom: Number(e.currentTarget.value) })}
            >
              {ZOOM_STEPS.map((percent) => <option key={percent} value={percent}>{percent}%</option>)}
            </select>
            <small>
              Applies instantly to the whole app, with its terminals. <kbd>{mod}+=</kbd> larger,{" "}
              <kbd>{mod}+-</kbd> smaller, <kbd>{mod}+0</kbd> back to 100%.
            </small>
          </label>
          <div className="settings-field">
            <label className="settings-check">
              <input
                type="checkbox"
                checked={settings.screenReaderMode}
                onChange={(e) => updateSettings({ screenReaderMode: e.currentTarget.checked })}
              />
              <span>Screen reader mode</span>
            </label>
            <small>Lets screen readers read the terminal. Can slow down very busy terminals.</small>
          </div>
        </section>

        <div className="settings-field">
          <span>Keyboard shortcuts</span>
          <ul className="shortcut-list">
            <li><kbd>Ctrl+Shift+P</kbd> Command palette</li>
            <li><kbd>Ctrl+T</kbd> New terminal · <kbd>{IS_MAC ? "Cmd+W" : "Ctrl+W"}</kbd> Close terminal</li>
            <li><kbd>{IS_MAC ? "Cmd+Shift+T" : "Ctrl+Shift+T"}</kbd> Reopen closed terminal (starts a fresh shell)</li>
            <li><kbd>Ctrl+Tab</kbd> Next tab · <kbd>Ctrl+1–9</kbd> Select tab</li>
            <li><kbd>Ctrl+Shift+↓ / ↑</kbd> Switch session (worktree)</li>
            <li><kbd>{IS_MAC ? "Cmd+Shift+A" : "Ctrl+Shift+A"}</kbd> Next agent that needs you</li>
            <li><kbd>F6</kbd> Next area · <kbd>Shift+F6</kbd> Previous area</li>
            <li><kbd>Ctrl+F</kbd> Find in terminal</li>
            <li><kbd>{mod}+=</kbd> Zoom in · <kbd>{mod}+-</kbd> Zoom out · <kbd>{mod}+0</kbd> Reset zoom</li>
          </ul>
        </div>

        <div className="settings-actions">
          <button className="icon-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="add-btn" onClick={save}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
