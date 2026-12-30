import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "../../state/store";

/**
 * Text that is saved when its field is left, on blur or as Settings or its section closes.
 * Text that `validate` gives a reason against is not saved: it stays in the field with that
 * reason in `error`, or, if the field has gone, a message names the field.
 */
export function useDraft({ label, value, validate, onCommit }: {
  label: string;
  value: string;
  /** why the text can't be saved, or null */
  validate?: (v: string) => string | null;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The latest text, for callers that change and save it before the next render.
  const latest = useRef<string | null>(null);

  const edit = (text: string) => {
    latest.current = text;
    setDraft(text);
    if (error) setError(validate?.(text) ?? null);
  };
  /** Save the text, or return why not. */
  const save = (): string | null => {
    const text = latest.current;
    if (text === null) return null;
    const reason = validate?.(text) ?? null;
    if (reason) return reason;
    latest.current = null;
    if (text !== value) onCommit(text);
    return null;
  };
  const finish = () => {
    const reason = save();
    setError(reason);
    if (!reason) setDraft(null);
  };

  const leave = useRef(() => {});
  leave.current = () => {
    const reason = save();
    latest.current = null;
    if (reason) useStore.getState().pushToast(`${label} wasn't changed. ${reason}`);
  };
  // React reports no blur for a field that it removes.
  useLayoutEffect(() => () => leave.current(), []);

  /** What is typed and not saved yet, or null. */
  const unsaved = () => latest.current;
  return { text: draft ?? value, error, edit, finish, unsaved };
}

/** A label, the control that `children` returns, and what a screen reader reads after it. */
export function Field({ label, help, error, note, children }: {
  label: string;
  help?: string;
  error?: string | null;
  /** a remark that comes and goes; "" for none now */
  note?: string;
  children: (props: { id: string; "aria-describedby": string | undefined; "aria-invalid": true | undefined }) => ReactNode;
}) {
  const id = useId();
  const [errorId, noteId, helpId] = [`${id}-error`, `${id}-note`, `${id}-help`];
  const describedBy = [error && errorId, note && noteId, help && helpId].filter(Boolean).join(" ");
  return (
    <div className="settings-field">
      <span><label htmlFor={id}>{label}</label></span>
      {children({ id, "aria-describedby": describedBy || undefined, "aria-invalid": error ? true : undefined })}
      {error && <div id={errorId} className="wt-error" role="alert">{error}</div>}
      {note !== undefined && <div id={noteId} className="settings-note" role="status">{note}</div>}
      {help && <small id={helpId}>{help}</small>}
    </div>
  );
}

/** One line of text, saved on blur, on Enter and when Settings closes. */
export function TextSetting({ help, placeholder, ...draftOf }: {
  label: string;
  value: string;
  validate?: (v: string) => string | null;
  onCommit: (v: string) => void;
  help?: string;
  placeholder?: string;
}) {
  const { text, error, edit, finish } = useDraft(draftOf);
  return (
    <Field label={draftOf.label} help={help} error={error}>
      {(props) => (
        <input
          {...props}
          className="settings-input"
          value={text}
          placeholder={placeholder}
          onChange={(e) => edit(e.currentTarget.value)}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) finish();
          }}
        />
      )}
    </Field>
  );
}

/** A choice from a list, saved at once. `children` are its options. */
export function SelectSetting({ label, value, onChange, help, children }: {
  label: string; value: string | number; onChange: (v: string) => void; help?: string; children: ReactNode;
}) {
  return (
    <Field label={label} help={help}>
      {(props) => (
        <select {...props} className="settings-input" value={value} onChange={(e) => onChange(e.currentTarget.value)}>
          {children}
        </select>
      )}
    </Field>
  );
}

/** Something that is on or off, saved at once. */
export function CheckSetting({ label, checked, onChange, help }: {
  label: string; checked: boolean; onChange: (checked: boolean) => void; help?: string;
}) {
  const helpId = useId();
  return (
    <div className="settings-field">
      <label className="settings-check">
        <input
          type="checkbox"
          checked={checked}
          aria-describedby={help ? helpId : undefined}
          onChange={(e) => onChange(e.currentTarget.checked)}
        />
        <span>{label}</span>
      </label>
      {help && <small id={helpId}>{help}</small>}
    </div>
  );
}

/** Settings of a section that belong together, under a heading. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className="settings-group" aria-labelledby={titleId}>
      <h3 id={titleId}>{title}</h3>
      {children}
    </section>
  );
}
