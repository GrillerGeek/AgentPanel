import { useId, useRef, useState, type ComponentType } from "react";
import { useRovingFocus } from "../../lib/useRovingFocus";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { About } from "./About";
import { Agents } from "./Agents";
import { Appearance } from "./Appearance";
import { Notifications } from "./Notifications";
import { Privacy } from "./Privacy";
import { Shortcuts } from "./Shortcuts";
import { Terminal } from "./Terminal";

const SECTIONS: { name: string; Content: ComponentType }[] = [
  { name: "Appearance", Content: Appearance },
  { name: "Agents", Content: Agents },
  { name: "Terminal", Content: Terminal },
  { name: "Notifications", Content: Notifications },
  { name: "Shortcuts", Content: Shortcuts },
  { name: "Privacy", Content: Privacy },
  { name: "About", Content: About },
];

/** Everything saves as you go, so Done and Escape do the same. */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const roving = useRovingFocus(SECTIONS.length, "vertical", (i) => tabs.current[i]);
  const id = useId();
  const { name, Content } = SECTIONS[current];
  const show = (i: number) => {
    roving.stopAt(i);
    setCurrent(i);
  };

  return (
    <div className="settings">
      <Dialog title="Settings" onClose={onClose} width={700} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        <div className="settings-tabs" role="tablist" aria-label="Sections" aria-orientation="vertical" onKeyDown={roving.onKeyDown}>
          {SECTIONS.map((section, i) => (
            <button
              key={section.name}
              ref={(el) => { tabs.current[i] = el; }}
              type="button"
              role="tab"
              id={`${id}-${i}`}
              className={`settings-tab ${i === current ? "active" : ""}`}
              aria-selected={i === current}
              aria-controls={i === current ? `${id}-panel` : undefined}
              tabIndex={roving.tabIndex(i)}
              // The arrow keys only move the focus. A click doesn't in WebKit.
              onFocus={() => show(i)}
              onClick={() => show(i)}
            >
              {section.name}
            </button>
          ))}
        </div>
        {/* The key starts each section at its top. */}
        <div key={name} className="settings-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${current}`}>
          <Content />
        </div>
      </Dialog>
    </div>
  );
}
