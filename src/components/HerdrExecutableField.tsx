import { useEffect, useId, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Button } from "./Button";

const isDefaultName = (value: string) => value === "hc" || value === "herdr-core";
export function HerdrExecutableField({ value, onChange, onDone, error, label = "Herdr core executable" }: {
  value: string; onChange(value: string): void; label?: string;
  /** the value is complete: the field was left, or a file was found or chosen */
  onDone?(): void;
  /** why the value can't be used */
  error?: string | null;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const mounted = useRef(false); const generation = useRef(0); const edited = useRef(false);
  const current = useRef(value); current.current = value;
  const change = useRef(onChange); change.current = onChange;
  const done = useRef(onDone); done.current = onDone;
  const initial = useRef(value);
  const find = async () => {
    const token = ++generation.current; const requested = current.current;
    setBusy(true); setStatus("Looking for Herdr core…");
    try {
      const found = await invoke<string>("herdr_detect_executable", { executable: isDefaultName(requested) ? requested : "hc" });
      if (!mounted.current || token !== generation.current || current.current !== requested) return;
      current.current = found; change.current(found); done.current?.(); setStatus(`Found: ${found}`);
    } catch (error) {
      if (mounted.current && token === generation.current && current.current === requested) setStatus(String(error));
    } finally { if (mounted.current && token === generation.current) setBusy(false); }
  };
  useEffect(() => {
    mounted.current = true;
    // Only a still-untouched initial default may be replaced automatically.
    // No inventory refresh, session connection or process launch participates.
    if (!edited.current && isDefaultName(initial.current)) void find();
    return () => { mounted.current = false; generation.current++; };
  }, []);
  const edit = (next: string) => {
    edited.current = true; generation.current++; current.current = next;
    setBusy(false); setStatus(""); change.current(next);
  };
  const browse = async () => {
    edited.current = true; const token = ++generation.current;
    setBusy(true); setStatus("");
    try {
      const selected = await open({ title: "Choose the Herdr core executable", directory: false, multiple: false });
      if (mounted.current && token === generation.current && typeof selected === "string") {
        current.current = selected; change.current(selected); done.current?.(); setStatus(`Selected file: ${selected}`);
      }
    } catch (error) { if (mounted.current && token === generation.current) setStatus(`Could not browse for Herdr core: ${String(error)}`); }
    finally { if (mounted.current && token === generation.current) setBusy(false); }
  };
  return <div className="settings-field herdr-executable-field">
    <label htmlFor={id}>{label}</label>
    <input id={id} className="settings-input" value={value} onChange={(event) => edit(event.currentTarget.value)}
      onBlur={onDone} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) onDone?.(); }}
      aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} />
    {error && <div id={`${id}-error`} className="wt-error" role="alert">{error}</div>}
    <div className="herdr-executable-actions">
      <Button disabled={busy} onClick={() => { edited.current = true; void find(); }}>Find automatically</Button>
      <Button disabled={busy} onClick={() => void browse()}>Browse…</Button>
      <Button onClick={() => { void openUrl("https://herdr.dev/core/").catch((error) => {
        if (mounted.current) setStatus(`Could not open installation instructions: ${String(error)}`);
      }); }}>Install Herdr core ↗</Button>
    </div>
    <small>Enter a name or full path, without arguments.</small>
    <small role="status" aria-live="polite">{status}</small>
  </div>;
}
