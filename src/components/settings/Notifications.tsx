import { useStore } from "../../state/store";
import { CheckSetting } from "./fields";

export function Notifications() {
  const notifications = useStore((s) => s.settings.notifications);
  const updateSettings = useStore((s) => s.updateSettings);
  return (
    <CheckSetting label="Agent notifications" checked={notifications} onChange={(on) => updateSettings({ notifications: on })}
      help="Shows an alert when an agent finishes, needs your input or exits while you aren't looking at its tab." />
  );
}
