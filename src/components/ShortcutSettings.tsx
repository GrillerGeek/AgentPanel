import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import { recordKeys } from "../lib/keyRecorder";
import { IS_MAC } from "../lib/platform";
import {
  ACTION_LABELS, ACTIONS, bindingOf, checkBinding, defaultShortcuts, formatShortcut, spokenShortcut, tabKeys, type ActionId,
} from "../lib/shortcuts";
import { useShortcuts } from "../lib/useShortcuts";
import { useStore } from "../state/store";
import { Button } from "./Button";

/** What a screen reader says for a row, whose visible text is hidden from it. */
const describe = (label: string, binding: string) => `${label}, ${spokenShortcut(binding, IS_MAC) || "no shortcut"}`;

/** Takes the next key press that can be a shortcut. No other shortcut works until it is gone. */
function ShortcutField({ label, describedBy, check, onSave, onRefuse, onCancel, onLeave }: {
  label: string;
  describedBy: string;
  /** why a shortcut can't be used, or null */
  check: (binding: string) => string | null;
  onSave: (binding: string) => void;
  onRefuse: (reason: string) => void;
  onCancel: () => void;
  /** the focus went elsewhere */
  onLeave: () => void;
}) {
  const [pressed, setPressed] = useState("");
  // Again after each render, for the current callbacks.
  useLayoutEffect(() => recordKeys((e) => {
    if (!e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.key === "Tab") return true; // moves the focus, which ends this
      if (e.key === "Escape") return onCancel();
    }
    const binding = bindingOf(e);
    if (!binding) return; // a modifier alone, or a key that can't be used
    setPressed(binding);
    const reason = check(binding);
    if (reason) onRefuse(reason);
    else onSave(binding);
  }));
  return (
    <input
      autoFocus
      readOnly
      className="settings-input shortcut-field"
      aria-label={`New shortcut for ${label}`}
      aria-describedby={describedBy}
      placeholder="Press the new shortcut"
      value={formatShortcut(pressed, IS_MAC)}
      onBlur={(e) => {
        // When the whole window loses the focus, this gets it back later.
        if (document.activeElement !== e.currentTarget) onLeave();
      }}
    />
  );
}

function ShortcutRow({ action, hintId, onChanged }: { action: ActionId; hintId: string; onChanged: (text: string) => void }) {
  const updateSettings = useStore((s) => s.updateSettings);
  const shortcuts = useShortcuts();
  const [recording, setRecording] = useState(false);
  /** Why the last shortcut was refused. `count` makes each a new alert, so it is read out again. */
  const [error, setError] = useState<{ reason: string; count: number } | null>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const focusChange = useRef(false);
  const errorId = useId();
  const label = ACTION_LABELS[action];
  const binding = shortcuts[action];
  const standard = defaultShortcuts(IS_MAC)[action];

  useLayoutEffect(() => {
    if (recording || !focusChange.current) return;
    focusChange.current = false;
    changeRef.current?.focus();
  }, [recording]);

  const stop = () => {
    setRecording(false);
    setError(null);
  };
  const stopAndFocus = () => {
    focusChange.current = true;
    stop();
  };
  const save = (next: string) => {
    const changed = { ...useStore.getState().settings.shortcuts };
    if (next === standard) delete changed[action];
    else changed[action] = next;
    updateSettings({ shortcuts: changed });
    setError(null);
    onChanged(describe(label, next));
  };
  const check = (next: string) => checkBinding(next, action, shortcuts);
  const refuse = (reason: string) => setError((last) => ({ reason, count: (last?.count ?? 0) + 1 }));

  return (
    <li>
      <div className="shortcut-row" role="group" aria-label={describe(label, binding)}>
        <span className="shortcut-name" aria-hidden="true">{label}</span>
        {recording ? (
          <ShortcutField
            label={label}
            describedBy={`${hintId} ${errorId}`}
            check={check}
            onSave={(next) => {
              save(next);
              stopAndFocus();
            }}
            onRefuse={refuse}
            onCancel={stopAndFocus}
            onLeave={stop}
          />
        ) : (
          <>
            {binding
              ? <kbd aria-hidden="true">{formatShortcut(binding, IS_MAC)}</kbd>
              : <span className="shortcut-none" aria-hidden="true">None</span>}
            <Button
              ref={changeRef}
              variant="quiet"
              aria-label={`Change ${label}`}
              onClick={() => {
                setError(null);
                setRecording(true);
              }}
            >
              Change
            </Button>
            {binding && (
              <Button
                variant="quiet"
                aria-label={`Remove ${label}`}
                onClick={() => {
                  changeRef.current?.focus(); // this button goes
                  save("");
                }}
              >
                Remove
              </Button>
            )}
            {binding !== standard && (
              <Button
                variant="quiet"
                aria-label={`Reset ${label}`}
                onClick={() => {
                  const reason = check(standard);
                  if (reason) return refuse(reason);
                  changeRef.current?.focus(); // this button goes
                  save(standard);
                }}
              >
                Reset
              </Button>
            )}
          </>
        )}
      </div>
      <div id={errorId}>{error && <div key={error.count} className="wt-error" role="alert">{error.reason}</div>}</div>
    </li>
  );
}

/** The part of Settings that lists every shortcut and lets people change them. Changes apply at once. */
export function ShortcutSettings() {
  const updateSettings = useStore((s) => s.updateSettings);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const [status, setStatus] = useState("");
  const titleId = useId();
  const hintId = useId();

  const resetAll = async () => {
    const ok = await requestConfirm({
      message: "Reset all shortcuts?",
      detail: "Every shortcut goes back to its default. Your changes are lost.",
      confirmLabel: "Reset all",
      danger: true,
    });
    if (!ok) return;
    updateSettings({ shortcuts: {} });
    setStatus("All shortcuts are back to their defaults");
  };

  return (
    <section className="settings-group" aria-labelledby={titleId}>
      <h3 id={titleId}>Keyboard shortcuts</h3>
      <p className="shortcut-hint" id={hintId}>
        Choose Change, then press the new shortcut. Escape cancels. Changes apply at once.
      </p>
      <ul className="row-list" role="list">
        {ACTIONS.map((action) => (
          <Fragment key={action}>
            <ShortcutRow action={action} hintId={hintId} onChanged={setStatus} />
            {action === "prevTab" && (
              <li>
                <div className="shortcut-row" role="group" aria-label={describe("Select tab", tabKeys(IS_MAC))}>
                  <span className="shortcut-name" aria-hidden="true">Select tab</span>
                  <kbd aria-hidden="true">{formatShortcut(tabKeys(IS_MAC), IS_MAC)}</kbd>
                  <span className="shortcut-none">Can&apos;t be changed</span>
                </div>
              </li>
            )}
          </Fragment>
        ))}
      </ul>
      <Button className="shortcut-reset-all" onClick={() => void resetAll()}>Reset all</Button>
      <div role="status" className="visually-hidden">{status}</div>
    </section>
  );
}
