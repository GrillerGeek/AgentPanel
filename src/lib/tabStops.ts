const CONTROLS = "a[href], button, input, select, textarea, summary, [tabindex]";

function isShown(el: HTMLElement): boolean {
  if (getComputedStyle(el).visibility !== "visible") return false;
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    if (getComputedStyle(node).display === "none") return false;
  }
  return true;
}

/** What Tab visits inside `root`, in order. A radio group is one stop. */
export function tabStops(root: HTMLElement): HTMLElement[] {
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
