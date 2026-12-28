import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

const STEP = 16;

/**
 * Divider that sets the width of the panel on its `side`: the sidebar on the left
 * (--sidebar-width), Review or Notes on the right (--review-width). Dragging resizes
 * through that CSS variable, so nothing renders again per move, and the width is
 * committed on release. Arrow keys move the divider, Home and End go to the limits.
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

  const onPointerDown = (e: ReactPointerEvent) => {
    e.preventDefault();
    const host = e.currentTarget.parentElement as HTMLElement;
    const panel = panelBeside(e.currentTarget);
    if (!panel) return;
    // The panel's far edge stays where it is while the divider moves.
    const rect = panel.getBoundingClientRect();
    let px = 0;
    const move = (ev: PointerEvent) => {
      px = clamp(side === "left" ? ev.clientX - rect.left : rect.right - ev.clientX);
      host.style.setProperty(variable, `${px}px`);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (px) onCommit(px);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const grow = side === "left" ? "ArrowRight" : "ArrowLeft";
    const shrink = side === "left" ? "ArrowLeft" : "ArrowRight";
    const next = e.key === grow ? value + STEP
      : e.key === shrink ? value - STEP
      : e.key === "Home" ? min
      : e.key === "End" ? max
      : null;
    if (next === null) return;
    e.preventDefault();
    onCommit(clamp(next));
  };

  return (
    <div
      className="resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={fitOnDoubleClick ? (e) => {
        const panel = panelBeside(e.currentTarget);
        if (!panel) return;
        // Measure and restore synchronously — no paint happens in between.
        const prev = panel.style.flexBasis;
        panel.style.flexBasis = "max-content";
        const fit = Math.ceil(panel.getBoundingClientRect().width);
        panel.style.flexBasis = prev;
        onCommit(clamp(fit));
      } : undefined}
      title={fitOnDoubleClick ? "Drag to resize — double-click to fit content" : "Drag to resize"}
    />
  );
}
