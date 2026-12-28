// Small colour helpers for "#rrggbb" strings, used to derive readable UI colours.

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Mix `a` toward `b` by `t` (0..1), like CSS color-mix in srgb. */
export function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

/** WCAG relative luminance. */
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex)
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Move `color` toward white (dark themes) or black (light themes), only as far
 *  as needed to reach `min` contrast on every background. */
export function readable(color: string, backgrounds: string[], min: number, variant: "dark" | "light"): string {
  const end = variant === "dark" ? "#ffffff" : "#000000";
  for (let t = 0; t <= 1; t += 0.04) {
    const c = mix(color, end, t);
    if (backgrounds.every((b) => contrast(c, b) >= min)) return c;
  }
  return end;
}
