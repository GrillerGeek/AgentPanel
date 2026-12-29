import { getCurrentWebview } from "@tauri-apps/api/webview";

/** The sizes of the interface that can be chosen, in percent. */
export const ZOOM_STEPS = [90, 100, 110, 125, 150];

/** The step closest to a saved value, which an older or newer version can have written. */
export function nearestZoom(percent: unknown): number {
  if (typeof percent !== "number" || Number.isNaN(percent)) return 100;
  return ZOOM_STEPS.reduce((best, step) => (Math.abs(step - percent) < Math.abs(best - percent) ? step : best));
}

/** One step larger (1) or smaller (-1), or the same at the end. */
export function nextZoom(current: number, direction: 1 | -1): number {
  const at = ZOOM_STEPS.indexOf(nearestZoom(current));
  return ZOOM_STEPS[at + direction] ?? ZOOM_STEPS[at];
}

/** Zooms the whole page. It then has fewer or more CSS pixels, so terminals fit
 *  themselves again as they do when the window is resized. */
export function applyUiZoom(percent: number): void {
  // Outside Tauri there is no webview to get.
  void (async () => getCurrentWebview().setZoom(percent / 100))()
    .catch((err) => console.error("Couldn't set the interface size", err));
}
