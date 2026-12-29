import { useStore } from "../state/store";
import { tabStops } from "./tabStops";

/** The areas of the window that F6 visits, in order: the values of `data-region`. */
const REGIONS = ["sidebar", "tabs", "terminal", "panel"];

/** How to focus the terminal of each pane that has loaded. */
const paneFocus = new Map<string, () => void>();
/** Those that had the focus, the last one first. */
let recentPanes: string[] = [];
/** What last had the focus in each region. */
const lastFocused = new Map<string, HTMLElement>();

document.addEventListener("focusin", ({ target }) => {
  if (!(target instanceof HTMLElement)) return;
  const region = regionOf(target);
  if (region) lastFocused.set(region, target);
  const pane = target.closest<HTMLElement>("[data-pane]")?.dataset.pane;
  if (pane) recentPanes = [pane, ...recentPanes.filter((id) => id !== pane)];
});

const regionOf = (el: Element | null) => el?.closest<HTMLElement>("[data-region]")?.dataset.region;

/** The pane's element needs `data-pane`. Returns the function that undoes this. */
export function registerPaneFocus(paneId: string, focus: () => void): () => void {
  paneFocus.set(paneId, focus);
  return () => {
    if (paneFocus.get(paneId) !== focus) return;
    paneFocus.delete(paneId);
    recentPanes = recentPanes.filter((id) => id !== paneId);
  };
}

/** Focus the pane of the active tab that last had the focus, else its first.
 *  False if there is none, or it has not loaded yet. */
export function focusActiveTerminal(): boolean {
  const { terminals, activeTabId } = useStore.getState();
  const panes = terminals.find((t) => t.id === activeTabId)?.panes.map((p) => p.id) ?? [];
  const focus = paneFocus.get(recentPanes.find((id) => panes.includes(id)) ?? panes[0]);
  focus?.();
  return !!focus;
}

function focusRegion(name: string): boolean {
  const region = document.querySelector<HTMLElement>(`[data-region="${name}"]`);
  if (!region) return false;
  if (name === "terminal" && focusActiveTerminal()) return true;
  const last = lastFocused.get(name);
  return [...(last && region.contains(last) ? [last] : []), ...tabStops(region)].some((el) => {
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
