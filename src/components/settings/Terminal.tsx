import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { parseInjectedEnv } from "../../lib/env";
import { useStore } from "../../state/store";
import type { ShellInfo } from "../../types";
import { Button } from "../Button";
import { EnvironmentSetting } from "./EnvironmentSetting";
import { HerdrSettings } from "./HerdrSettings";
import { CheckSetting, dropDraft, Group, SelectSetting, TextSetting } from "./fields";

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

const PATH_LABEL = "Path to the shell";

/** Why a new terminal couldn't start this shell, or null. The app only looks for it, and doesn't run it. */
function checkShell(text: string): Promise<string | null> | null {
  const shell = text.trim();
  const { env } = parseInjectedEnv(useStore.getState().settings.terminalEnv);
  return shell === SYSTEM_DEFAULT ? null : invoke<string | null>("check_shell", { shell, env });
}

function ShellSetting() {
  const shell = useStore((s) => s.settings.shell);
  const updateSettings = useStore((s) => s.updateSettings);
  /** null until they are known */
  const [shells, setShells] = useState<ShellInfo[] | null>(null);
  const [choseCustom, setChoseCustom] = useState(false);

  useEffect(() => {
    let alive = true;
    void invoke<ShellInfo[]>("list_shells")
      .then((list) => alive && setShells(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const detected = shells?.find((s) => shellMatches(s.path, shell));
  const custom = choseCustom || (!!shells && shell !== SYSTEM_DEFAULT && !detected);
  return (
    <>
      <SelectSetting
        label="Shell"
        value={custom ? CUSTOM : shell === SYSTEM_DEFAULT ? SYSTEM_DEFAULT : detected?.path ?? CUSTOM}
        onChange={(value) => {
          setChoseCustom(value === CUSTOM);
          if (value === CUSTOM) return;
          dropDraft(PATH_LABEL);
          updateSettings({ shell: value });
        }}
        help="Only new terminals use it."
      >
        <option value={SYSTEM_DEFAULT}>System default</option>
        {shells?.map((s) => <option key={s.path} value={s.path}>{s.label}</option>)}
        <option value={CUSTOM}>Custom…</option>
      </SelectSetting>
      {custom && (
        <TextSetting label={PATH_LABEL} value={shell} placeholder="full path to a shell executable" check={checkShell}
          onCommit={(v) => {
            // Also for a shell in the list: the field stays while it is open, and keeps the focus.
            setChoseCustom(true);
            updateSettings({ shell: v.trim() });
          }}
          help="Leave this empty to use the system default." />
      )}
    </>
  );
}

const checkOneLine = (text: string) =>
  /[\r\n]/.test(text.trim()) ? "The command has to be on one line, without line breaks." : null;

export function Terminal() {
  const { syncLoginPath, sidePaneCommand, persistScrollback, webgl } = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const pushToast = useStore((s) => s.pushToast);
  const requestConfirm = useStore((s) => s.requestConfirm);

  const clearScrollback = async () => {
    const ok = await requestConfirm({
      message: "Clear saved scrollback?",
      detail: "This deletes the terminal text saved on this computer. Open terminals keep their text, and save it again when you hide or close the window.",
      confirmLabel: "Clear",
      danger: true,
    });
    if (!ok) return;
    try {
      await invoke("scrollback_clear");
      pushToast("Saved scrollback cleared.", "info");
    } catch (err) {
      pushToast(`Couldn't clear saved scrollback: ${err}`);
    }
  };

  return (
    <>
      <ShellSetting />
      <EnvironmentSetting />
      <CheckSetting label="Use PATH from your login shell" checked={syncLoginPath}
        onChange={(on) => updateSettings({ syncLoginPath: on })}
        help="On macOS, new terminals then find the same commands as Terminal.app, unless you set PATH above." />
      <TextSetting label="Command for a side pane" value={sidePaneCommand} validate={checkOneLine}
        onCommit={(v) => updateSettings({ sidePaneCommand: v.trim() })}
        help="The first terminal you open in a local worktree gets a second pane on the right that runs this command, and runs it again when AgentPanel restarts." />
      <CheckSetting label="Remember terminal text between launches" checked={persistScrollback}
        onChange={(on) => updateSettings({ persistScrollback: on })}
        help="Saves it as plain text on this computer only; turning this off deletes it." />
      <div className="settings-field settings-row">
        <Button onClick={() => void clearScrollback()}>Clear saved scrollback</Button>
      </div>
      <CheckSetting label="GPU acceleration" checked={webgl} onChange={(on) => updateSettings({ webgl: on })}
        help="Turn this off if AgentPanel is slow over remote desktop." />
      <Group title="Advanced">
        <HerdrSettings />
      </Group>
    </>
  );
}
