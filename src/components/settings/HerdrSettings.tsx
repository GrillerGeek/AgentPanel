import { IS_WINDOWS } from "../../lib/platform";
import { useStore } from "../../state/store";
import { HerdrExecutableField } from "../HerdrExecutableField";
import { SelectSetting, TextSetting, useDraft } from "./fields";

const checkSession = (v: string) =>
  /^[a-zA-Z0-9_-]{1,32}$/.test(v.trim()) ? null : "Use 1 to 32 letters, numbers, hyphens or underscores.";

function ExecutableSetting() {
  const herdrExecutable = useStore((s) => s.settings.herdrExecutable);
  const updateSettings = useStore((s) => s.updateSettings);
  const label = "Herdr core executable";
  const { text, error, edit, finish } = useDraft({
    label,
    value: herdrExecutable,
    validate: (v) => (v.trim() ? null : "Enter a name or a full path."),
    onCommit: (v) => updateSettings({ herdrExecutable: v.trim() }),
  });
  return <HerdrExecutableField label={label} value={text} onChange={edit} onDone={finish} error={error} />;
}

export function HerdrSettings() {
  const { terminalRuntime, herdrExecutable, herdrSession } = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);

  const setRuntime = (runtime: string) => {
    if (runtime !== "herdr") return updateSettings({ terminalRuntime: "local" });
    // Older versions could save these empty or invalid while Herdr was off.
    updateSettings({
      terminalRuntime: "herdr",
      herdrExecutable: herdrExecutable.trim() || "herdr-core",
      herdrSession: checkSession(herdrSession) ? "agentpanel" : herdrSession.trim(),
    });
  };

  return (
    <>
      <SelectSetting label="Runtime for new local terminals" value={terminalRuntime} onChange={setRuntime}
        help={`Terminals that are already open keep theirs.${IS_WINDOWS ? " Herdr core isn't available on Windows." : ""}`}>
        <option value="local">Local PTY (default)</option>
        <option value="herdr">Herdr core (experimental)</option>
      </SelectSetting>
      {terminalRuntime === "herdr" && (
        <>
          <ExecutableSetting />
          <TextSetting label="Herdr core session" value={herdrSession} validate={checkSession}
            onCommit={(v) => updateSettings({ herdrSession: v.trim() })} help="Use a session that only AgentPanel uses." />
        </>
      )}
    </>
  );
}
