import { useStore } from "../../state/store";
import { CheckSetting, TextSetting } from "./fields";

export function Agents() {
  const { agentCommands, editorCommand, autoTabTitles } = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  return (
    <>
      <TextSetting label="Agent commands" value={agentCommands.join(", ")} placeholder="claude, codex"
        onCommit={(v) => updateSettings({ agentCommands: v.split(",").map((a) => a.trim()).filter(Boolean) })}
        help="Each one, separated by commas, gets a button in the tab bar." />
      <TextSetting label="Editor command" value={editorCommand} placeholder="code"
        onCommit={(v) => updateSettings({ editorCommand: v.trim() || "code" })}
        help="Open in editor runs this, for example code, cursor or code-insiders." />
      <CheckSetting label="Name agent tabs automatically" checked={autoTabTitles}
        onChange={(on) => updateSettings({ autoTabTitles: on })}
        help="Tabs take the name of the agent's session, unless you rename them." />
    </>
  );
}
