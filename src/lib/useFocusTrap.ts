import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { focusActiveTerminal } from "./focusRegions";
import { tabStops } from "./tabStops";
import { setTrap, swallowHeldKey, topTrap } from "./useEscapeToClose";

/** Where the focus goes when what should get it back is gone: the terminal, or
 *  without one the first control in the sidebar. */
export function focusFallback() {
  if (focusActiveTerminal()) return;
  const sidebar = document.querySelector<HTMLElement>(".sidebar");
  if (sidebar) tabStops(sidebar)[0]?.focus();
}

/** Every step is taken here, not only the one that would leave the dialog: on
 *  macOS the browser's own Tab skips buttons unless a system setting is on. */
export function moveFocus(e: KeyboardEvent, dialog: HTMLElement) {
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
  // Checkboxes, radios and others throw if select() is called; text fields do not.
  if (next instanceof HTMLInputElement && next.selectionStart != null) next.select();
}

let stopWatching = () => {};
let watching: Element | null = null;

function inTopDialog(node: EventTarget | Node | null): boolean {
  const dialog = topTrap()?.dialog;
  return !!(dialog && node instanceof Node && dialog.contains(node));
}

/** Call `then` if `el` is removed while it has the focus, or after a dialog that
 *  took the focus from it closes and `el` then goes. A later watch of the same
 *  node is ignored so a nested dialog does not replace the original restore. */
function whenRemoved(el: Element, then: () => void) {
  if (watching === el) return;
  stopWatching();
  watching = el;
  const observer = new MutationObserver(() => {
    if (el.isConnected) return;
    stopWatching();
    if (document.activeElement === document.body) then();
  });
  // Only the lists of children that `el` depends on, so terminal output costs nothing.
  for (let node = el.parentNode; node; node = node.parentNode) observer.observe(node, { childList: true });
  const stillHere = (active: Element | null) => active === el || inTopDialog(active);
  const onFocusIn = (e: FocusEvent) => { if (!stillHere(e.target as Element | null)) stopWatching(); };
  // Also stop once `el` has lost the focus to the page. Some browsers report that
  // just before they remove `el` too, so look again when the removal is done.
  const onFocusOut = () => queueMicrotask(() => {
    if (stopWatching === stop && el.isConnected && !stillHere(document.activeElement)) stop();
  });
  document.addEventListener("focusin", onFocusIn);
  el.addEventListener("focusout", onFocusOut);
  const stop = () => {
    observer.disconnect();
    document.removeEventListener("focusin", onFocusIn);
    el.removeEventListener("focusout", onFocusOut);
    watching = null;
    stopWatching = () => {};
  };
  stopWatching = stop;
}

/** Focus the first of `targets` that can take it, but never one behind an open
 *  dialog. Not if the focus has already left `closing`: a command from the
 *  palette can put it somewhere before the palette closes. */
function returnFocus(targets: HTMLElement[], fallback: () => void, closing: HTMLElement) {
  const top = topTrap()?.dialog;
  const before = document.activeElement;
  if (top ? top.contains(before) : before && before !== document.body && !closing.contains(before)) return;
  swallowHeldKey();
  const inReach = top ? [...targets.filter((el) => top.contains(el)), top] : targets;
  const focused = inReach.some((el) => {
    el.focus();
    return document.activeElement === el;
  });
  if (!focused) fallback();
  // A question often closes before the thing it is about is removed, and with that its button.
  const el = document.activeElement;
  if (el && el !== document.body && (focused || el !== before)) whenRemoved(el, () => returnFocus(targets, fallback, closing));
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
    const trap = { dialog, returnTo, onTab: (e: KeyboardEvent) => moveFocus(e, dialog) };
    setTrap(trap);
    if (topTrap()?.dialog === dialog) first.current.focus();
    else returnFocus(returnTo, fallback, dialog); // it loaded late, under another one
    return () => returnFocus(trap.returnTo, fallback, dialog);
  }, []);
}

/** Call this when `button` is pressed and may remove itself. If it goes with the focus on it,
 *  that moves to what `find` returns once the page has changed, or without that to focusFallback. */
export function focusWhenGone(button: HTMLElement, find: () => HTMLElement | null | undefined): void {
  if (document.activeElement !== button) return;
  whenRemoved(button, () => {
    swallowHeldKey();
    const next = find();
    if (next) next.focus();
    else focusFallback();
  });
}

/** For a pane, or a panel beside the terminal: when it goes with the focus in it, or with
 *  the focus nowhere, as after a click on a button in WebKit, use focusFallback. */
export function useFocusAfterClose(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const panel = ref.current;
    if (panel) return () => returnFocus([], focusFallback, panel);
  }, []);
}
