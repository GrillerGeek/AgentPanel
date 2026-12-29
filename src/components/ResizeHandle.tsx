import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

const STEP = 16;

/** The width a panel is drawn at, or 0 when that is unknown. */
const widthOf = (panel: Element | null) => Math.round(panel?.getBoundingClientRect().width || 0);

/**
 * Divider that sets the width of the panel on its `side`: the sidebar on the left
 * (--sidebar-width), Review or Notes on the right (--review-width). Dragging resizes
 * through that CSS variable, so the app doesn't render again per move, and the width is
 * committed on release. Arrow keys move the divider, Home and End go to the limits.
 *
 * A narrow window can draw the panel narrower than `value`. The handle then works from
 * the drawn width, and keeps `value` when a change would not show.
 */
export function ResizeHandle({
  side,
  value,
  min,
  max,
  label,
  onCommit,
  fitOnDoubleClick,
}: {
  side: "left" | "right";
  value: number;
  min: number;
  max: number;
  label: string;
  onCommit: (px: number) => void;
  /** Fits the panel to its widest row (names use nowrap+ellipsis, so a max-content
   *  measurement yields the full untruncated width). */
  fitOnDoubleClick?: boolean;
}) {
  const variable = side === "left" ? "--sidebar-width" : "--review-width";
  const clamp = (px: number) => Math.min(max, Math.max(min, px));
  const panelBeside = (handle: Element) =>
    (side === "left" ? handle.previousElementSibling : handle.nextElementSibling) as HTMLElement | null;

  const handleRef = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(0);
  useLayoutEffect(() => {
    const handle = handleRef.current as HTMLDivElement;
    const measure = () => setDrawn(widthOf(panelBeside(handle)));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(measure);
    // The lazy Review panel arrives after the handle, and Notes can take its place.
    const observe = () => {
      sizes.disconnect();
      const panel = panelBeside(handle);
      if (panel) sizes.observe(panel);
      measure();
    };
    const panels = new MutationObserver(observe);
    panels.observe(handle.parentElement as HTMLElement, { childList: true });
    observe();
    return () => {
      sizes.disconnect();
      panels.disconnect();
    };
  });
  const now = drawn || value;

  const onPointerDown = (e: ReactPointerEvent) => {
    e.preventDefault();
    const host = e.currentTarget.parentElement as HTMLElement;
    const panel = panelBeside(e.currentTarget);
    if (!panel) return;
    // The panel's far edge stays where it is while the divider moves.
    const rect = panel.getBoundingClientRect();
    const startWidth = widthOf(panel);
    let px = 0;
    const move = (ev: PointerEvent) => {
      px = clamp(side === "left" ? ev.clientX - rect.left : rect.right - ev.clientX);
      host.style.setProperty(variable, `${px}px`);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!px) return;
      // Where nothing moved on screen, the saved width stays.
      if (startWidth && widthOf(panel) === startWidth) host.style.setProperty(variable, `${value}px`);
      else onCommit(px);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const grow = side === "left" ? "ArrowRight" : "ArrowLeft";
    const shrink = side === "left" ? "ArrowLeft" : "ArrowRight";
    const measured = widthOf(panelBeside(e.currentTarget));
    const squeezed = measured > 0 && measured < value;
    const from = squeezed ? measured : value;
    const next = e.key === grow ? from + STEP
      : e.key === shrink ? from - STEP
      : e.key === "Home" ? min
      : e.key === "End" ? max
      : null;
    if (next === null) return;
    e.preventDefault();
    // A squeezed panel can only be seen to get narrower.
    if (squeezed && clamp(next) >= measured) return;
    onCommit(clamp(next));
  };

  return (
    <div
      ref={handleRef}
      className="resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={now}
      aria-valuemin={Math.min(min, now)}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={fitOnDoubleClick ? (e) => {
        const panel = panelBeside(e.currentTarget);
        if (!panel) return;
        // Measure and restore synchronously — no paint happens in between.
        const { flexBasis, maxWidth } = panel.style;
        panel.style.flexBasis = "max-content";
        panel.style.maxWidth = "none"; // a narrow window has one
        const fit = Math.ceil(panel.getBoundingClientRect().width);
        Object.assign(panel.style, { flexBasis, maxWidth });
        onCommit(clamp(fit));
      } : undefined}
      title={fitOnDoubleClick ? "Drag to resize — double-click to fit content" : "Drag to resize"}
    />
  );
}
