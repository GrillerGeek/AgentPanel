import { useEffect, useId, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ZOOM_STEPS } from "../../lib/uiZoom";
import { useStore } from "../../state/store";
import { SCHEMES } from "../../themes/schemes";
import { NumberField } from "../NumberField";
import { CheckSetting, Field, Group, SelectSetting } from "./fields";

const schemes = (variant: "dark" | "light") =>
  SCHEMES.filter((s) => s.variant === variant).map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>);

const FONT_SIZE = { min: 8, max: 32 };

export function Appearance() {
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const pushToast = useStore((s) => s.pushToast);
  const [fonts, setFonts] = useState<string[]>([]);
  const fontsId = useId();

  useEffect(() => {
    let alive = true;
    void invoke<string[]>("list_fonts")
      .then((list) => alive && setFonts(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <>
      <SelectSetting label="Theme" value={settings.theme} onChange={(theme) => updateSettings({ theme })}
        help="Colors the whole app and its terminals.">
        <optgroup label="Dark">{schemes("dark")}</optgroup>
        <optgroup label="Light">{schemes("light")}</optgroup>
      </SelectSetting>
      <Field label="Terminal font" help="A Nerd Font, such as FiraCode Nerd Font, also has the icons that some prompts use.">
        {(props) => (
          <input
            {...props}
            className="settings-input"
            value={settings.fontFamily}
            onChange={(e) => updateSettings({ fontFamily: e.currentTarget.value })}
            list={fontsId}
            placeholder="Cascadia Code"
          />
        )}
      </Field>
      <datalist id={fontsId}>{fonts.map((f) => <option key={f} value={f} />)}</datalist>
      <NumberField
        label="Font size"
        value={settings.fontSize}
        {...FONT_SIZE}
        hint="Size of the text in terminals, 8 to 32 px."
        onCommit={(fontSize) => updateSettings({ fontSize })}
        onDiscard={() => pushToast(`Font size stays at ${settings.fontSize}. Enter ${FONT_SIZE.min} to ${FONT_SIZE.max}.`)}
      />
      <CheckSetting label="Wrap long lines in Review" checked={settings.wrapDiff}
        onChange={(wrapDiff) => updateSettings({ wrapDiff })} help="With this off, long lines scroll sideways." />
      <Group title="Accessibility">
        <SelectSetting label="Interface size" value={settings.uiZoom} onChange={(v) => updateSettings({ uiZoom: Number(v) })}
          help="Applies to the whole app, with its terminals.">
          {ZOOM_STEPS.map((percent) => <option key={percent} value={percent}>{percent}%</option>)}
        </SelectSetting>
        <CheckSetting label="Screen reader mode" checked={settings.screenReaderMode}
          onChange={(screenReaderMode) => updateSettings({ screenReaderMode })}
          help="Lets screen readers read the terminal, which can slow down very busy ones." />
      </Group>
    </>
  );
}
