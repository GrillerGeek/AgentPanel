import { IS_MAC } from "../lib/platform";
import { formatShortcut, spokenShortcut } from "../lib/shortcuts";

/** A shortcut as this system writes it. Screen readers get words, since they skip or misread symbols. */
export function Shortcut({ binding }: { binding: string }) {
  return (
    <>
      <kbd aria-hidden="true">{formatShortcut(binding, IS_MAC)}</kbd>
      <span className="visually-hidden">{spokenShortcut(binding, IS_MAC)}</span>
    </>
  );
}
