import type { ITheme } from "@xterm/xterm";
import { contrast, mix, readable } from "./color";
import { SCHEMES, type Scheme } from "./schemes";

export const DEFAULT_THEME = "tokyo-night";

export function schemeBySlug(slug: string): Scheme {
  return SCHEMES.find((s) => s.slug === slug) ?? SCHEMES[0];
}

/** Map a palette to an xterm ITheme (base16 ANSI mapping; brights reuse the
 *  accents, with base03/base07 for bright black/white). */
export function xtermThemeFor(s: Scheme): ITheme {
  const b = s.base;
  return {
    background: b[0],
    foreground: b[5],
    cursor: b[5],
    cursorAccent: b[0],
    selectionBackground: b[2],
    black: b[1],
    red: b[8],
    green: b[11],
    yellow: b[10],
    blue: b[13],
    magenta: b[14],
    cyan: b[12],
    white: b[5],
    brightBlack: b[3],
    brightRed: b[8],
    brightGreen: b[11],
    brightYellow: b[10],
    brightBlue: b[13],
    brightMagenta: b[14],
    brightCyan: b[12],
    brightWhite: b[7],
  };
}

/** Derive the app chrome's CSS variables from a palette, adjusting colours so
 *  that text is at least 4.5:1 on every surface it can sit on. */
export function chromeTokens(s: Scheme): Record<string, string> {
  const b = s.base;
  const v = s.variant;
  const bg = b[0];
  const side = b[1];
  const hover = mix(side, b[5], 0.07);
  const elevated = mix(side, b[5], 0.1);
  const selection = mix(side, b[13], v === "dark" ? 0.16 : 0.12);
  const surfaces = [bg, side, hover, elevated, selection];
  const text = (color: string, min = 4.5) => readable(color, surfaces, min, v);
  // Text on a filled button: white or near-black, whichever reads better.
  const on = (fill: string) => (contrast("#ffffff", fill) >= contrast("#0b0c14", fill) ? "#ffffff" : "#0b0c14");

  const semantic = s.semantic ?? { success: b[11], warning: b[10], danger: b[8] };
  const accent = text(b[13]);
  const danger = text(semantic.danger);
  // The higher minimums keep dim, muted, normal and strong text apart.
  const strong = text(b[6], 9);

  return {
    "--bg": bg,
    "--bg-alt": side,
    "--bg-sidebar": side,
    "--bg-tab": side,
    "--bg-hover": hover,
    "--bg-elevated": elevated,
    "--border": mix(side, b[5], 0.16),
    "--border-soft": elevated,
    "--fg-dim": text(b[3]),
    "--fg-muted": text(b[4], 5.5),
    "--fg": text(b[5], 7),
    "--fg-strong": strong,
    "--white": b[6],
    "--accent": accent,
    "--accent-fg": on(accent),
    // A second, distinct accent (base0E — purple/magenta) for repo names, so they
    // read as a different hue from the branch's blue accent.
    "--accent2": text(b[14]),
    "--selection": selection,
    "--selection-fg": strong,
    "--green": text(semantic.success),
    "--yellow": text(semantic.warning),
    "--red": danger,
    "--danger-fg": on(danger),
  };
}

/** Apply a palette to the app chrome by setting CSS variables on :root. */
export function applyTheme(s: Scheme): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(chromeTokens(s))) root.style.setProperty(name, value);
  root.style.colorScheme = s.variant;
}
