import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "../../state/store";

const CHECK_MS = 10_000;

/** The last edit of each field, by label. It outlives the field, whose check can end after it has gone. */
const lastEdit = new Map<string, symbol>();

/** Call this when the value of a field was chosen elsewhere: what was typed there before is dropped. */
export function dropDraft(label: string) {
  lastEdit.set(label, Symbol());
}

/** `checking`, or a reason if it fails or takes too long. */
async function answerOf(checking: Promise<string | null>): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(`no answer after ${CHECK_MS / 1000} seconds`), CHECK_MS);
  });
  try {
    return await Promise.race([checking, late]);
  } catch (err) {
    return `It couldn't be checked: ${err}`;
  } finally {
    clearTimeout(timer);
  }
}

interface Draft {
  label: string;
  value: string;
  /** why the text can't be saved, or null */
  validate?: (v: string) => string | null;
  /** The same for what takes time to find out. Null at once if there is nothing to find out. */
  check?: (v: string) => Promise<string | null> | null;
  onCommit: (v: string) => void;
}

/**
 * Text that is saved when its field is left, on blur or as Settings or its section closes.
 * Text that `validate` or `check` gives a reason against is not saved: it stays in the field
 * with that reason in `error`, or, if the field has gone, a message names the field. A check
 * goes on without the field, but its answer counts only if nothing newer was typed or chosen.
 */
export function useDraft({ label, value, validate, check, onCommit }: Draft) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The latest text, for callers that change and save it before the next render.
  const latest = useRef<string | null>(null);
  const lastEditHere = useRef<symbol>(undefined);
  const checking = useRef<symbol>(undefined);
  const mounted = useRef(false);

  const edit = (text: string) => {
    latest.current = text;
    lastEditHere.current = Symbol();
    lastEdit.set(label, lastEditHere.current);
    setDraft(text);
    if (error) setError(validate?.(text) ?? null);
  };
  const refuse = (reason: string) => {
    if (mounted.current) setError(reason);
    else useStore.getState().pushToast(`${label} wasn't changed. ${reason}`);
  };
  const save = (text: string) => {
    latest.current = null;
    onCommit(text);
    setDraft(null);
    setError(null);
  };
  const finish = () => {
    const text = latest.current;
    const current = lastEditHere.current;
    const isLast = () => lastEdit.get(label) === current;
    if (text === null) return setError(null); // a paste was refused, and what is there is saved
    if (!isLast() || checking.current === current) return;
    const reason = validate?.(text);
    if (reason) return refuse(reason);
    const answer = text === value ? null : check?.(text);
    if (!answer) return save(text);
    checking.current = current;
    void answerOf(answer).then((reason) => {
      if (checking.current === current) checking.current = undefined;
      if (!isLast()) return;
      if (reason) refuse(reason);
      else save(text);
    });
  };

  const finishRef = useRef(finish);
  finishRef.current = finish;
  // React reports no blur for a field that it removes. Cleaning up doesn't always mean that:
  // StrictMode does it once more after the field has appeared, when something can be typed
  // already, and mounts again at once. So see first whether the field is still gone.
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) finishRef.current();
      });
    };
  }, []);

  /** What is typed and not saved yet, or null. */
  const unsaved = () => latest.current;
  return { text: draft ?? value, error, edit, refuse, finish, unsaved };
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
export function TextSetting({ help, placeholder, ...draftOf }: Draft & { help?: string; placeholder?: string }) {
  const { text, error, edit, refuse, finish } = useDraft(draftOf);
  return (
    <Field label={draftOf.label} help={help} error={error}>
      {(props) => (
        <input
          {...props}
          className="settings-input"
          value={text}
          placeholder={placeholder}
          onChange={(e) => edit(e.currentTarget.value)}
          onPaste={(e) => {
            // The field would join the lines without a word, before `validate` sees them.
            const pasted = e.clipboardData.getData("text").trim();
            const reason = /[\r\n]/.test(pasted) ? draftOf.validate?.(pasted) : null;
            if (!reason) return;
            e.preventDefault();
            refuse(reason);
          }}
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
