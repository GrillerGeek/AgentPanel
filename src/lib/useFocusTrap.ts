import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { setTrap, topTrap } from "./useEscapeToClose";

const CONTROLS = "a[href], button, input, select, textarea, summary, [tabindex]";

function isShown(el: HTMLElement): boolean {
  if (getComputedStyle(el).visibility !== "visible") return false;
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    if (getComputedStyle(node).display === "none") return false;
  }
  return true;
}

/** What Tab visits inside `root`, in order. A radio group is one stop. */
function tabStops(root: HTMLElement): HTMLElement[] {
  const controls = [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (el) => el.tabIndex >= 0 && !el.matches(":disabled, [type='hidden']") && isShown(el),
  );
  const radios = controls.filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === "radio");
  return controls.filter((el) => {
    if (!(el instanceof HTMLInputElement) || el.type !== "radio" || !el.name) return true;
    const group = radios.filter((r) => r.name === el.name && r.form === el.form);
    return el === (group.find((r) => r === document.activeElement) ?? group.find((r) => r.checked) ?? group[0]);
  });
}

/** Where the focus goes when what should get it back is gone: the first control in the sidebar. */
export function focusFallback() {
  const sidebar = document.querySelector<HTMLElement>(".sidebar");
  if (sidebar) tabStops(sidebar)[0]?.focus();
}

/** Every step is taken here, not only the one that would leave the dialog: on
 *  macOS the browser's own Tab skips buttons unless a system setting is on. */
function moveFocus(e: KeyboardEvent, dialog: HTMLElement) {
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
  e.preventDefault();
  const from = document.activeElement ?? document.body;
  const stops = tabStops(dialog);
  const beyond = (position: number) => stops.filter((stop) => from.compareDocumentPosition(stop) & position);
  const next = (e.shiftKey
    ? beyond(Node.DOCUMENT_POSITION_PRECEDING).at(-1) ?? stops.at(-1)
    : beyond(Node.DOCUMENT_POSITION_FOLLOWING)[0] ?? stops[0]) ?? dialog;
  if (next === from) return;
  next.focus();
  if (next instanceof HTMLInputElement) next.select(); // as the browser does
}

let stopWatching = () => {};

/** Call `then` if `el` is removed while it has the focus. */
function whenRemoved(el: Element, then: () => void) {
  stopWatching();
  const observer = new MutationObserver(() => {
    if (el.isConnected) return;
    stopWatching();
    if (document.activeElement === document.body) then();
  });
  // Only the lists of children that `el` depends on, so terminal output costs nothing.
  for (let node = el.parentNode; node; node = node.parentNode) observer.observe(node, { childList: true });
  const onFocusIn = (e: FocusEvent) => { if (e.target !== el) stopWatching(); };
  document.addEventListener("focusin", onFocusIn);
  stopWatching = () => {
    observer.disconnect();
    document.removeEventListener("focusin", onFocusIn);
    stopWatching = () => {};
  };
}

/** Focus the first of `targets` that can take it, but never one behind an open dialog. */
function returnFocus(targets: HTMLElement[], fallback: () => void) {
  const top = topTrap()?.dialog;
  if (top?.contains(document.activeElement)) return;
  const before = document.activeElement;
  const inReach = top ? [...targets.filter((el) => top.contains(el)), top] : targets;
  const focused = inReach.some((el) => {
    el.focus();
    return document.activeElement === el;
  });
  if (!focused) fallback();
  // A question often closes before the thing it is about is removed, and with that its button.
  const el = document.activeElement;
  if (el && el !== document.body && (focused || el !== before)) whenRemoved(el, () => returnFocus(targets, fallback));
}

/** What had the focus, and after it what the dialog on top would return it to:
 *  that dialog may close now, as the palette does when it opens Settings. */
function currentTargets(): HTMLElement[] {
  const active = document.activeElement;
  return [
    ...(active instanceof HTMLElement && active !== document.body ? [active] : []),
    ...(topTrap()?.returnTo ?? []),
  ];
}

/**
 * Move the focus into a dialog, keep Tab inside while it is the top one, and
 * give the focus back when it closes. The focus starts on `initial`, else on a
 * field with autoFocus, else on the dialog, which needs tabIndex={-1}. It goes
 * back to what had it, or if that is gone or can't take it, `fallback` is called.
 * Call it after useEscapeToClose, which knows the dialog on top.
 */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  { initial, fallback }: { initial?: RefObject<HTMLElement | null>; fallback: () => void },
): void {
  // Read while rendering: by the time effects run, autoFocus has moved the focus.
  const [returnTo] = useState(currentTargets);
  // Kept for when StrictMode runs the effect again, after the focus was given back.
  const first = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const active = document.activeElement;
    first.current ??= initial?.current
      ?? (active instanceof HTMLElement && dialog.contains(active) ? active : dialog);
    setTrap({ dialog, returnTo, onTab: (e) => moveFocus(e, dialog) });
    if (topTrap()?.dialog === dialog) first.current.focus();
    else returnFocus(returnTo, fallback); // it loaded late, under another one
    return () => returnFocus(returnTo, fallback);
  }, []);
}
