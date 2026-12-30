/** Gets every key press while a shortcut is recorded. Returns true to let the press through. */
type Recorder = (e: KeyboardEvent) => boolean | void;

let recorder: Recorder | null = null;
/** The last press went to a recorder, so its repeats do too, even once that has stopped: a new
 *  shortcut that is still held must not act. */
let recorded = false;

// On the window, before anything else sees the key. App.tsx imports this file, so it listens
// before the shortcuts there do, although Settings is loaded later.
window.addEventListener("keydown", (e) => {
  if (!e.repeat) recorded = recorder !== null;
  if (!recorder && !recorded) return;
  if (!e.repeat && recorder?.(e)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, { capture: true });

/** Send every key press to `next`, and to no shortcut, until the returned function is called. */
export function recordKeys(next: Recorder): () => void {
  recorder = next;
  return () => {
    if (recorder === next) recorder = null;
  };
}
