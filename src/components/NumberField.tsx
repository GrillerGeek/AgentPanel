import { useEffect, useId, useRef, useState } from "react";

/** A settings field for a whole number between `min` and `max`. Text in range
 *  applies as it is typed; anything else waits for blur or Enter, so a value can
 *  be typed through out-of-range digits (the "2" on the way to "20"). */
export function NumberField({ label, value, min, max, hint, onCommit, onDiscard }: {
  label: string; value: number; min: number; max: number; hint?: string; onCommit: (n: number) => void;
  /** Escape dropped text that is not a number in range */
  onDiscard?: () => void;
}) {
  const id = useId();
  const hintId = useId();
  const input = useRef<HTMLInputElement>(null);
  /** what has been typed and not yet finished; null shows `value` */
  const [draft, setDraft] = useState<string | null>(null);

  // The spinner arrows don't focus the input in every webview, so no blur would
  // ever release their draft.
  useEffect(() => {
    if (document.activeElement !== input.current) setDraft(null);
  }, [value]);

  const parse = (text: string) => {
    const n = text.trim() === "" ? NaN : Number(text);
    return Number.isFinite(n) ? n : null;
  };
  const commit = (n: number) => {
    if (n !== value) onCommit(n);
  };
  const edit = (text: string) => {
    setDraft(text);
    const n = parse(text);
    if (n !== null && n >= min && n <= max) commit(Math.round(n));
  };
  const finish = () => {
    if (draft === null) return;
    const n = parse(draft);
    if (n !== null) commit(Math.min(max, Math.max(min, Math.round(n))));
    setDraft(null);
  };

  return (
    <div className="settings-field">
      <span><label htmlFor={id}>{label}</label></span>
      <input
        ref={input}
        id={id}
        className="settings-input"
        type="number"
        min={min}
        max={max}
        value={draft ?? String(value)}
        aria-describedby={hint ? hintId : undefined}
        onChange={(e) => edit(e.currentTarget.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish();
          // Not intercepted: Escape still closes the surrounding modal.
          else if (e.key === "Escape") {
            const n = draft === null ? value : parse(draft);
            if (n === null || n < min || n > max) onDiscard?.();
            setDraft(null);
          }
        }}
      />
      {hint && <small id={hintId}>{hint}</small>}
    </div>
  );
}
