import { useEffect, useRef } from "react";
import { Field, useDraft } from "./settings/fields";

/** A settings field for a whole number between `min` and `max`. Text in range applies as it is
 *  typed. Text that ends up out of range changes nothing: the value from before stays, and
 *  the field, or a message once it has gone, says why. */
export function NumberField({ label, value, min, max, hint, onCommit }: {
  label: string; value: number; min: number; max: number; hint?: string; onCommit: (n: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  /** the value before this edit */
  const before = useRef(value);

  const parse = (text: string) => {
    const n = text.trim() === "" ? NaN : Number(text);
    return n >= min && n <= max ? Math.round(n) : null;
  };
  const commit = (n: number) => {
    if (n !== value) onCommit(n);
  };
  const { text, error, edit, finish, unsaved } = useDraft({
    label,
    value: String(value),
    validate: (v) => (parse(v) === null ? `Enter a number from ${min} to ${max}.` : null),
    onCommit: (v) => commit(parse(v) ?? value),
  });

  // The spinner arrows don't focus the input in every webview, so no blur would
  // ever release their draft.
  useEffect(() => {
    if (document.activeElement !== input.current) finish();
  }, [value]);

  return (
    <Field label={label} help={hint} error={error}>
      {(props) => (
        <input
          {...props}
          ref={input}
          className="settings-input"
          type="number"
          min={min}
          max={max}
          value={text}
          onChange={(e) => {
            const typed = e.currentTarget.value;
            if (unsaved() === null) before.current = value;
            edit(typed);
            commit(parse(typed) ?? before.current); // "100" passes through 10
          }}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === "Enter") finish();
          }}
        />
      )}
    </Field>
  );
}
