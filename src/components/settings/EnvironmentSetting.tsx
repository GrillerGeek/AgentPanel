import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { exportLines, parseInjectedEnv } from "../../lib/env";
import { useStore } from "../../state/store";
import { Button } from "../Button";
import { Field, useDraft } from "./fields";

const several = (lines: number[]) => `${lines.slice(0, -1).join(", ")} and ${lines.at(-1)}`;

function ignoredLines(lines: number[]): string {
  if (lines.length === 0) return "";
  if (lines.length === 1) return `Line ${lines[0]} isn't KEY=VALUE, so it's ignored.`;
  return `Lines ${several(lines)} aren't KEY=VALUE, so they're ignored.`;
}

function exportedLines(lines: number[]): string {
  if (lines.length === 0) return "";
  if (lines.length === 1) return `Leave out "export" in line ${lines[0]}, or terminals don't get that variable.`;
  return `Leave out "export" in lines ${several(lines)}, or terminals don't get those variables.`;
}

export function EnvironmentSetting() {
  const terminalEnv = useStore((s) => s.settings.terminalEnv);
  const updateSettings = useStore((s) => s.updateSettings);
  const label = "Environment variables";
  const { text, edit, finish, unsaved } = useDraft({ label, value: terminalEnv, onCommit: (v) => updateSettings({ terminalEnv: v }) });
  const [importing, setImporting] = useState(false);
  const [status, setStatus] = useState("");

  const importPath = async () => {
    setImporting(true);
    setStatus("");
    try {
      const path = (await invoke<string>("detect_login_path", { shell: useStore.getState().settings.shell || null })).trim();
      if (!path) throw new Error("empty");
      // As it is now: it can have changed while the shell answered.
      const lines = (unsaved() ?? useStore.getState().settings.terminalEnv)
        .split(/\r?\n/)
        .filter((line) => line.trim() && !/^\s*PATH\s*=/i.test(line));
      edit([...lines, `PATH=${path}`].join("\n"));
      finish();
      setStatus("Imported PATH from your login shell.");
    } catch {
      setStatus("Couldn't get PATH from your login shell. This works only on macOS.");
    } finally {
      setImporting(false);
    }
  };

  const note = [ignoredLines(parseInjectedEnv(terminalEnv).invalid), exportedLines(exportLines(terminalEnv))]
    .filter(Boolean).join(" ");

  return (
    <>
      <Field label={label} note={note}
        help="Each new local terminal gets these, one KEY=VALUE on each line.">
        {(props) => (
          <textarea
            {...props}
            className="settings-input"
            rows={5}
            value={text}
            onChange={(e) => edit(e.currentTarget.value)}
            onBlur={finish}
            placeholder={"PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin\nFNM_DIR=/Users/you/.fnm"}
          />
        )}
      </Field>
      <div className="settings-field settings-row">
        <Button disabled={importing} onClick={() => void importPath()}>Import PATH from login shell</Button>
        <small role="status">{status}</small>
      </div>
    </>
  );
}
