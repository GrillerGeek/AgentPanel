import { useStore } from "../state/store";
import { tabStops } from "./tabStops";
import { keepFocusInDialog, swallowHeldKey } from "./useEscapeToClose";

/** The areas of the window that F6 visits, in order: the values of `data-region`. */
const REGIONS = ["sidebar", "tabs", "terminal", "panel", "toasts", "banners"];

/** How to focus each pane that has loaded. */
const paneFocus = new Map<string, () => boolean>();
/** Those that had the focus, the last one first. */
let recentPanes: string[] = [];
/** What last had the focus in each region. */
const lastFocused = new Map<string, HTMLElement>();

document.addEventListener("focusin", ({ target }) => {
  if (!(target instanceof HTMLElement)) return;
  // Don't keep what was removed in memory.
  for (const [name, el] of lastFocused) if (!el.isConnected) lastFocused.delete(name);
  const region = regionOf(target);
  // Not the region itself, which a click on its text focuses: F6 would show nothing there.
  if (region && !target.dataset.region) lastFocused.set(region, target);
  const pane = target.closest<HTMLElement>("[data-pane]")?.dataset.pane;
  if (pane) setLastPane(pane);
});

const setLastPane = (pane: string) => { recentPanes = [pane, ...recentPanes.filter((id) => id !== pane)]; };

const regionOf = (el: Element | null) => el?.closest<HTMLElement>("[data-region]")?.dataset.region;

/** `focus` says whether it could. The pane's element needs `data-pane`. Returns
 *  the function that undoes this. */
export function registerPaneFocus(paneId: string, focus: () => boolean): () => void {
  paneFocus.set(paneId, focus);
  return () => {
    if (paneFocus.get(paneId) !== focus) return;
    paneFocus.delete(paneId);
    recentPanes = recentPanes.filter((id) => id !== paneId);
  };
}

/** Call this before focusing the terminal of a pane. True if a dialog is open: the focus
 *  stays in that, and goes to this pane when it closes. */
export function waitForDialog(paneId?: string): boolean {
  if (!keepFocusInDialog()) return false;
  if (paneId) setLastPane(paneId);
  return true;
}

/** Focus the pane of the active tab that last had the focus, else its first, or if a
 *  dialog is open do so when it closes. False if there is none, or it can't take the
 *  focus, as before it has loaded. */
export function focusActiveTerminal(): boolean {
  if (waitForDialog()) return true;
  const { terminals, activeTabId } = useStore.getState();
  const panes = terminals.find((t) => t.id === activeTabId)?.panes.map((p) => p.id) ?? [];
  const focus = paneFocus.get(recentPanes.find((id) => panes.includes(id)) ?? panes[0]);
  swallowHeldKey();
  return focus?.() ?? false;
}

/** The tab that becomes active without taking the focus, until it is shown. */
let quietTab: string | null = null;

/** Call this when `tabId` is about to become active and the focus should stay where it is. */
export function keepFocusWhenShown(tabId: string) {
  quietTab = tabId;
}

/** When a tab has become active: focus its terminal, unless the focus should stay where it is. */
export function focusShownTab(): void {
  const stay = quietTab !== null && quietTab === useStore.getState().activeTabId
    && document.activeElement !== null && document.activeElement !== document.body;
  quietTab = null;
  if (!stay) focusActiveTerminal();
}

function focusRegion(name: string): boolean {
  const region = document.querySelector<HTMLElement>(`[data-region="${name}"]`);
  if (!region) return false;
  if (name === "terminal" && focusActiveTerminal()) return true;
  const last = lastFocused.get(name);
  // Not to a tab that had the focus: another one can be selected by now.
  const isBack = last && region.contains(last) && last.getAttribute("role") !== "tab";
  const selected = region.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  return [...(isBack ? [last] : []), ...(selected ? [selected] : []), ...tabStops(region)].some((el) => {
    el.focus();
    return document.activeElement === el;
  });
}

/** Move the focus to the next (1) or previous (-1) region that can take it. */
export function cycleRegion(direction: 1 | -1): void {
  const from = REGIONS.indexOf(regionOf(document.activeElement) ?? "terminal");
  for (let step = 1; step < REGIONS.length; step++) {
    if (focusRegion(REGIONS[(from + direction * step + REGIONS.length) % REGIONS.length])) return;
  }
}
