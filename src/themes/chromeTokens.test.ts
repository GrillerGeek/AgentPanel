// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { SCHEMES } from "./schemes";
import { applyTheme, chromeTokens } from "./apply";
import { contrast, mix } from "./color";

const TEXT = ["--fg-dim", "--fg-muted", "--fg", "--fg-strong", "--selection-fg", "--accent", "--accent2", "--green", "--yellow", "--red"];
const SURFACES = ["--bg", "--bg-alt", "--bg-hover", "--bg-elevated", "--selection"];

describe.each(SCHEMES.map((s) => [s.slug, s] as const))("%s", (_slug, s) => {
  const t = chromeTokens(s);
  it.each(TEXT.flatMap((f) => SURFACES.map((b) => [f, b])))("%s on %s is at least 4.5:1", (f, b) =>
    expect(contrast(t[f], t[b])).toBeGreaterThanOrEqual(4.5));

  it("button text is readable, also on hover", () => {
    for (const [fg, fill] of [["--accent-fg", "--accent"], ["--danger-fg", "--red"]]) {
      expect(contrast(t[fg], t[fill])).toBeGreaterThanOrEqual(4.5);
      // .add-btn:hover and .danger-btn:hover in App.css
      expect(contrast(t[fg], mix(t[fill], t["--fg-strong"], 0.15))).toBeGreaterThanOrEqual(4.5);
    }
  });

  // .diff-row-add and .diff-row-del: a 14% tint over the diff panel (--bg-alt).
  it.each(["--green", "--red"])("diff text on a %s tinted row is readable", (tint) => {
    const row = mix(t["--bg-alt"], t[tint], 0.14);
    // On tinted rows line text uses --fg and line numbers --fg-muted.
    expect(contrast(t["--fg"], row)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t["--fg-muted"], row)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("applyTheme", () => {
  it("sets every derived variable on the root element", () => {
    for (const s of SCHEMES) {
      applyTheme(s);
      const style = document.documentElement.style;
      for (const [name, value] of Object.entries(chromeTokens(s))) expect(style.getPropertyValue(name)).toBe(value);
      expect(style.colorScheme).toBe(s.variant);
    }
  });
});
