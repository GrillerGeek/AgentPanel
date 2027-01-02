import { it, expect } from "vitest";
// Vitest empties CSS imports, `?raw` included, so read the files from disk.
// The app has no Node types. Not @ts-expect-error, which would fail once they are added.
// @ts-ignore
import { readFileSync } from "node:fs";

// Git on Windows may check them out with CRLF; the patterns below expect \n.
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const css = read("../App.css");
const tokens = read("./tokens.css");
const base = read("./base.css");

it("reads the stylesheets, so the checks below are not vacuous", () => {
  expect(css).toContain(".palette-input");
});

it("uses only size tokens", () => {
  expect(css.match(/font-size:\s*\d+px/g) ?? []).toEqual([]);
  // Every value of a radius, so "2px 2px 0 0" is caught too.
  const radii = [...css.matchAll(/border(?:-[a-z]+){0,2}-radius:([^;}]*)/g)].flatMap((m) => m[1].trim().split(/[\s/]+/));
  expect(radii.filter((v) => !/^(0|50%|999px|var\(--r-(sm|md|lg)\))$/.test(v))).toEqual([]);
});

it("never removes the focus ring without a replacement", () => {
  expect(css.match(/outline(-style|-width)?:\s*(none|0)\b/g) ?? []).toEqual([]);
});

it("shows row actions on hover, on keyboard focus and where nothing can hover", () => {
  const rowAction = css.match(/\n\.row-action \{[^}]*\}/)?.[0];
  expect(rowAction).toMatch(/opacity:\s*0;/);
  const reveal = css.match(/\n([^\n{}]*) > \.row-action \{\s*opacity:\s*1;/)?.[1];
  for (const part of [".session-row", ".worktree-row", ".repo-header", ":hover", ":focus-within"]) expect(reveal).toContain(part);
  expect(css).toMatch(/@media \(hover: none\) \{\s*\.row-action \{\s*opacity:\s*1;/);
});

it("keeps the banners in the page flow, so they cover nothing", () => {
  expect(css).toMatch(/\n\.banner \{/);
  expect(css).not.toMatch(/\n\.banner \{[^}]*position:/);
});

it("aligns pull request rows with column widths that do not depend on the row, so without subgrid", () => {
  // README promises macOS 11, whose WebKit may lack subgrid.
  expect(css).not.toContain("subgrid");
  const columns = css.match(/\n\.pr-row \{[^}]*grid-template-columns:([^;]*);/)?.[1].trim().split(/\s+(?![^(]*\))/);
  expect(columns).toHaveLength(6);
  for (const width of columns!) expect(width).toMatch(/^(\d+px|minmax\(0, \dfr\))$/);
});

it("gives the sidebar's search box a row of its own, above the filter buttons", () => {
  expect(css).toMatch(/\n\.sidebar-filter \{[^}]*flex-wrap: wrap;/);
  expect(css).toMatch(/\n\.sidebar-search \{[^}]*flex: 1 1 100%;/);
});

it("draws Review and Notes at least 280px wide, before the terminal's 360px", () => {
  for (const panel of ["diff-panel", "notes-panel"]) {
    expect(css).toMatch(new RegExp(`\\n\\.${panel} \\{[^}]*min-width: 280px;`));
  }
  // The panel, its 5px handle and the terminal's 8px of padding come out of its minimum.
  expect(css).toMatch(/\n\.terminal-stack \{[^}]*min-width: min\(360px, 100% - 293px\);/);
});

it("leaves room for Review and the toolbar beside a wide sidebar, in a window of any width", () => {
  // The first rule is outside the @media rules. 5px of the 327px are the handle.
  expect(css.match(/\n\.sidebar \{[^}]*\}/)?.[0]).toMatch(/max-width: max\(180px, 100% - 327px\);/);
  expect(css.match(/max-width: max\(180px/g)).toHaveLength(1);
});

it("covers the terminal from the width that App.tsx watches", () => {
  const app = readFileSync("src/App.tsx", "utf8");
  expect(css).toContain(`@media ${app.match(/const NARROW = "([^"]*)"/)?.[1]} {`);
});

it("keeps the tab menu in the window without knowing its size", () => {
  const place = css.match(/\n\.tab-menu-place \{[^}]*\}/)?.[0];
  expect(place).toMatch(/grid-template: minmax\(0, var\(--y\)\) max-content \/ minmax\(0, var\(--x\)\) max-content;/);
});

it("draws no focus ring round a whole dialog or panel", () => {
  expect(css).toMatch(/\n:is\(\[role="dialog"\], \[data-region="panel"\]\):focus-visible \{\s*outline-color: transparent;/);
});

it("wraps the sidebar's headings above their buttons rather than cutting them", () => {
  const header = css.match(/\n\.sidebar-header \{[^}]*\}/)?.[0];
  expect(header).toMatch(/flex-wrap: wrap;/);
  expect(css).not.toMatch(/\n\.sidebar-header > :first-child \{[^}]*overflow: hidden/);
});

it("keeps 12 characters of the branch in the toolbar", () => {
  expect(css).toMatch(/\n\.ctx-branch \{[^}]*flex:[^;]*, 12ch\);/);
});

it("sets container widths in rem, which WebKit compares rightly when the interface is zoomed", () => {
  // WebKit compares px there with the width before zoom, so at 150% the toolbar would keep its labels.
  const conditions = [...css.matchAll(/@container \(([^)]*)\)/g)].map((m) => m[1]);
  expect(conditions.length).toBeGreaterThan(0);
  for (const condition of conditions) expect(condition).toMatch(/^max-width: [\d.]+rem$/);
});

it("keeps the layouts for a zoomed window away from the smallest window at 100%", () => {
  // tauri.conf.json: minWidth 760, minHeight 480
  expect([...css.matchAll(/@media \(max-(width|height): ([^)]*)\)/g)].map((m) => m[0])).toEqual([
    "@media (max-width: 759.98px)", "@media (max-height: 479.98px)",
  ]);
});

it("draws status symbols larger than the 8px they take up, so that rows stay as they are", () => {
  expect(css).toMatch(/\n:is\(\.agent-dot, \.pr-dot\) \{[^}]*width: 8px;\s*height: 8px;/);
  expect(css).toMatch(/\n:is\(\.agent-dot, \.pr-dot\) > \.icon \{[^}]*width: 12px;\s*height: 12px;\s*margin: -2px;/);
});

it("hides the scrollbars in the tab bar, also where WebKit ignores scrollbar-width", () => {
  // README promises macOS 11, whose WebKit ignores it.
  expect(css).toMatch(/\n\.tabs-scroll::-webkit-scrollbar,\n\.agent-launchers::-webkit-scrollbar \{\s*display:\s*none;/);
});

it("sets hunk headings in the interface font, inside a view set in the code font", () => {
  const ui = css.match(/\n([^{}]*)\{\s*font-family: var\(--ui\);\s*line-height: 1\.45;/)?.[1];
  expect(ui).toContain(".diff-hunk-header");
});

it("scrolls the files that a removal deletes with the dialog, so that showing all of them makes the list longer", () => {
  const rule = css.match(/\n\.removal-files \{[^}]*\}/)?.[0];
  expect(rule).toBeDefined();
  expect(rule).not.toMatch(/max-height|overflow/);
});

it("takes every font from a token", () => {
  const families = [...css.matchAll(/font-family:([^;}]*)/g)].map((m) => m[1].trim());
  expect(families.filter((v) => !/^var\(--(ui|mono)\)$/.test(v))).toEqual([]);
});

it("colours the whole file row, in colours that all text is checked against", () => {
  // chromeTokens.test.ts checks these against every text colour.
  expect(css).toMatch(/\n\.diff-file-row:hover \{\s*background: var\(--bg-hover\);\s*\}/);
  expect(css).toMatch(/\n\.diff-file-row\.selected \{\s*background: var\(--selection\);\s*\}/);
  expect(css).not.toMatch(/\n\.diff-file(:hover|\.selected)/);
});

it("defines the tokens", () => {
  for (const name of ["--ui", "--mono", "--shadow-pop"]) expect(tokens).toMatch(new RegExp(`${name}:\\s*\\S`));
  const sizes = { "t-xs": 11, "t-sm": 12, "t-md": 13, "t-lg": 15, "r-sm": 4, "r-md": 6, "r-lg": 10, ctl: 28, "ctl-row": 24 };
  for (const [name, px] of Object.entries(sizes)) expect(tokens).toContain(`--${name}: ${px}px;`);
});

it("has one focus ring, respects reduced motion and supports high contrast", () => {
  expect(base).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/);
  expect(base).toMatch(/prefers-reduced-motion:\s*reduce[^@]*animation:\s*none/);
  const forced = base.split("forced-colors: active")[1] ?? "";
  expect(forced).toMatch(/:focus-visible\s*\{[^}]*Highlight/);
  for (const row of [".palette-item.active", ".session-row.active", ".worktree-row.selected", ".tab.active", ".diff-file-row.selected", ".filter-chip.active", ".gear.active"]) {
    expect(forced).toContain(row);
  }
});
