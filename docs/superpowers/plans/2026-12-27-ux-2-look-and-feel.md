# UX Fixes 2: Look and feel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give AgentPanel one consistent, readable visual language.

**Architecture:** A pure function turns each palette into interface colours with guaranteed contrast. `App.css` then uses a small set of size tokens. Shared `Icon`, `Button` and `Dialog` components replace one-off markup, and the toolbar and sidebar are rebuilt on them.

**Tech Stack:** Tauri 2 (Rust), React 19, Zustand 5, xterm.js, TypeScript 5.8, Vite 7, Vitest 4 with Testing Library.

**Spec:** [visual-review.md](../../dev/ux-research/2026-12-27/visual-review.md) and [report.md](../../dev/ux-research/2026-12-27/report.md), items 7, 18, 24, 26 (placement). Copy values from [visual-prototype.patch](../../dev/ux-research/2026-12-27/visual-prototype.patch), but do not apply it as is.

## Global Constraints

All rules in [the index](2026-12-27-ux-fixes-index.md#global-constraints) apply to every task.

## Review Focus

1. A user-visible theme added later with poor contrast: the all-themes test must catch it (Task 1).
2. Many tabs open at 1000x700: Review, Notes and Settings stay visible and the active tab scrolls into view (Task 3).
3. A long branch name with a pull request badge at 260px: the name keeps at least 12 characters and has a tooltip (Task 4).
4. Keyboard users tabbing to a hidden row action: it becomes visible on focus (Task 4).
5. Windows high-contrast mode: focus and selection remain visible (Task 2).

---

### Task 1: Colours with guaranteed contrast

Fixes: 18, V2, V3

**Files:**
- Create: `src/themes/color.ts`
- Modify: `src/themes/apply.ts`, `src/themes/schemes.ts`
- Test: `src/themes/chromeTokens.test.ts`

**Interfaces:**
- Produces: `mix(a: string, b: string, t: number): string`, `contrast(a: string, b: string): number`, `readable(color: string, backgrounds: string[], min: number, variant: "dark" | "light"): string`
- Produces: `chromeTokens(s: Scheme): Record<string, string>`, used by `applyTheme`
- Changes: `Scheme` gains `semantic?: { success: string; warning: string; danger: string }`

- [ ] **Step 1: Write the failing test**

```ts
const TEXT = ["--fg-dim", "--fg-muted", "--fg", "--fg-strong", "--accent", "--green", "--yellow", "--red"];
const SURFACES = ["--bg", "--bg-alt", "--bg-hover", "--bg-elevated", "--selection"];
describe.each(SCHEMES.map((s) => [s.slug, s] as const))("%s", (_slug, s) => {
  const t = chromeTokens(s);
  it.each(TEXT.flatMap((f) => SURFACES.map((b) => [f, b])))("%s on %s is at least 4.5:1", (f, b) =>
    expect(contrast(t[f], t[b])).toBeGreaterThanOrEqual(4.5));
  it("button text is readable", () => {
    expect(contrast(t["--accent-fg"], t["--accent"])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t["--danger-fg"], t["--red"])).toBeGreaterThanOrEqual(4.5);
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/themes/chromeTokens.test.ts`
Expected: FAIL, `chromeTokens` is not exported

- [ ] **Step 3: Implement the colour functions and `chromeTokens`**

Start from the prototype and add `--bg-elevated` to the surfaces it checks, which the prototype did not. Set semantic colours: github-light `#1a7f37 / #9a6700 / #cf222e`; github-dark `#3fb950 / #d29922 / #f85149`; rose-pine `#8fbf9f / #f6c177 / #eb6f92` (its own palette has no green). `xtermThemeFor` does not change.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/themes && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: derive readable interface colours for every theme"
```

### Task 2: Type, size, focus and motion rules

Fixes: V1, V7, V15

**Files:**
- Create: `src/styles/tokens.css`, `src/styles/base.css`
- Modify: `src/main.tsx`, `src/App.css`
- Test: `src/styles/tokens.test.ts`

**Interfaces:**
- Produces CSS variables: `--ui`, `--mono`, `--t-xs: 11px`, `--t-sm: 12px`, `--t-md: 13px`, `--t-lg: 15px`, `--r-sm: 4px`, `--r-md: 6px`, `--r-lg: 10px`, `--ctl: 28px`, `--ctl-row: 24px`, `--shadow-pop`

- [ ] **Step 1: Write the failing test**

```ts
import css from "../App.css?raw";
it("uses only size tokens", () => {
  expect(css.match(/font-size:\s*\d+px/g) ?? []).toEqual([]);
  expect(css.match(/border-radius:\s*(?!50%|0|999px)\d+px/g) ?? []).toEqual([]);
});
it("never removes the focus ring without a replacement", () => {
  expect(css.match(/outline:\s*none/g) ?? []).toEqual([]);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/styles/tokens.test.ts`
Expected: FAIL, lists the current raw sizes

- [ ] **Step 3: Write `tokens.css` and `base.css`**

`base.css` sets `font: inherit` on button, input, select and textarea; one `:focus-visible` ring (2px accent); `prefers-reduced-motion` turns animation off; `forced-colors: active` gives selected rows and the ring system colours.

- [ ] **Step 4: Move `App.css` to the tokens**

Map 9–11px to `--t-xs`, 12px to `--t-sm`, 13–14px to `--t-md`, 15–16px to `--t-lg`; radii 3–5 to `--r-sm`, 6–8 to `--r-md`, 10–12 to `--r-lg`. The palette input and the terminal, which show focus by cursor, use `outline-color: transparent`.

- [ ] **Step 5: Run it and see it pass**

Run: `npx vitest run src/styles/tokens.test.ts && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 6: Check on both systems**

Run: `npm run tauri dev` on macOS and Windows. Expected: headings, buttons and inputs share one font.

- [ ] **Step 7: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "style: add type, size and focus tokens"
```

### Task 3: Icons and the toolbar

Fixes: 7, V6

**Files:**
- Create: `src/components/Icon.tsx`
- Modify: `src/components/TabBar.tsx:145-300`, `src/App.css`
- Test: `src/components/TabBar.test.tsx`

**Interfaces:**
- Produces: `Icon(props: { name: IconName })`, decorative (`aria-hidden`), 16px grid, 1.4 stroke, `currentColor`
- Produces: `.tabs-scroll` (scrolls) and `.toolbar-end` (fixed) inside `.tabbar`

- [ ] **Step 1: Write the failing test**

```ts
it("keeps Review, Notes and Settings outside the scrolling area", () => {
  renderTabBar({ tabs: 12 });
  for (const name of ["Review", "Notes", "Settings"])
    expect(screen.getByRole("button", { name }).closest(".tabs-scroll")).toBeNull();
});
it("scrolls the active tab into view when it changes", () => {
  const spy = vi.fn(); Element.prototype.scrollIntoView = spy;
  renderTabBar({ tabs: 12 });
  act(() => useStore.getState().setActiveTab("t12"));
  expect(spy).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/components/TabBar.test.tsx`
Expected: FAIL, no button named Review

- [ ] **Step 3: Add `Icon` and rebuild the bar**

Take the paths from the prototype. Below 860px of content width, Review and Notes hide their text but keep their names for screen readers. Fade the clipped edge of the tab strip so it is clear there is more. Use a ref, not `document.querySelector`, for scrolling, and call it with `?.` because jsdom lacks it.

- [ ] **Step 4: Update tests that look for old symbols**

`TabBar.test.tsx` and `RemoteProjects.test.tsx` find buttons by glyph. Switch them to `getByRole("button", { name })`.

- [ ] **Step 5: Run it and see it pass**

Run: `npx vitest run src/components && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 6: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: rebuild the toolbar with labelled, pinned actions"
```

### Task 4: Sidebar and session rows

Fixes: V4, V5, V9, V16, 26 (placement)

**Files:**
- Modify: `src/components/Sidebar.tsx`, `src/components/ActiveSessions.tsx`, `src/state/activity.ts`, `src/App.css`
- Test: `src/components/ActiveSessions.test.tsx`, `src/components/Sidebar.baseBranch.test.tsx`

**Interfaces:**
- Consumes: `Icon` from Task 3
- Produces: `sessionStatusText(state: AgentState | null): string` in `activity.ts`

- [ ] **Step 1: Write the failing test**

```ts
it.each([["awaiting", "Needs your input"], ["running", "Working"], ["idle", "Idle"], ["exited", "Exited"],
         ["failed", "Failed"], ["disconnected", "Disconnected"], ["unknown", "No status"]] as const)(
  "%s reads as %s", (s, text) => expect(sessionStatusText(s)).toBe(text));
it("shows the status in the row and names the close button", () => {
  renderSessions({ branch: "main", repo: "shop-api", state: "awaiting" });
  expect(screen.getByText("Needs your input")).toBeVisible();
  expect(screen.getByRole("button", { name: "Close main in shop-api" })).toBeInTheDocument();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/components/ActiveSessions.test.tsx`
Expected: FAIL, `sessionStatusText` is not exported

- [ ] **Step 3: Rebuild the rows**

Follow the prototype: two-line sessions, neutral names, branch icons, "primary" badge, "New worktree", "Filter repositories", Machines & terminals in the footer. Row actions use `opacity`, not `display: none`, and appear on `:hover` and `:focus-within`. Give branch names `min-width: 12ch` and let the ahead count hide first when space is short.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/components && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: quieter sidebar with written agent status"
```

### Task 5: Buttons, dialogs and the crash-report banner

Fixes: 24, V8, V10

**Files:**
- Create: `src/components/Button.tsx`, `src/components/Dialog.tsx`
- Modify: `ConfirmDialog.tsx`, `PrDashboard.tsx`, `MachineBrowser.tsx`, `TelemetryBanner.tsx`, `UpdateBanner.tsx`, `DiffView.tsx` (all in `src/components/`), `src/App.css`
- Test: `src/components/Dialog.test.tsx`, `src/components/TelemetryBanner.test.tsx`

**Interfaces:**
- Produces: `Button(props: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "standard" | "quiet" | "danger" })`
- Produces: `Dialog(props: { title: string; onClose: () => void; footer?: ReactNode; width?: number; children: ReactNode })`. Plan 5 adds focus handling inside it.

- [ ] **Step 1: Write the failing test**

```ts
it("labels the dialog and puts Cancel before the action", () => {
  useStore.setState({ confirmState: { message: "Remove \"a\"?", confirmLabel: "Remove", danger: true } });
  render(<ConfirmDialog />);
  const dlg = screen.getByRole("dialog", { name: 'Remove "a"?' });
  expect(within(dlg).getAllByRole("button").map((b) => b.textContent)).toEqual(["Cancel", "Remove"]);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/components/Dialog.test.tsx`
Expected: FAIL, no element with role dialog

- [ ] **Step 3: Implement both components and move callers over**

Keep the `.palette-backdrop` class on the backdrop, because the shortcut handler uses it to detect an open dialog. Style the banner as a bar at the bottom. Keep its wording, with "Yes" as a standard button and "No" as a quiet one. Align pull request rows in a grid and write "Open", "Merged" and "Closed" instead of capitals.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/components && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: shared buttons and dialogs"
```

### Task 6: Review and Notes finish

Fixes: V14

**Files:**
- Modify: `src/components/DiffView.tsx`, `src/components/DiffPanel.tsx`, `src/components/NotesPanel.tsx`, `src/lib/diffParse.ts`
- Test: `src/lib/diffParse.test.ts`, `src/components/DiffPanel.test.tsx`

**Interfaces:**
- Produces: `hunkTitle(header: string): string`

- [ ] **Step 1: Write the failing test**

```ts
it("describes hunks in words", () => {
  expect(hunkTitle("@@ -15,3 +15,8 @@ export async function load(id) {")).toBe("Lines 15 to 22 · export async function load(id) {");
  expect(hunkTitle("@@ -0,0 +1 @@")).toBe("Line 1");
  expect(hunkTitle("@@ -4,2 +3,0 @@")).toBe("Removed after line 3");
});
it("hides zero counts", () => {
  renderPanel([{ path: "a.ts", status: "added", added: 5, removed: 0, binary: false }]);
  expect(screen.queryByText("-0")).toBeNull();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/lib/diffParse.test.ts src/components/DiffPanel.test.tsx`
Expected: FAIL, `hunkTitle` is not exported

- [ ] **Step 3: Implement**

Title the Notes panel "Notes" with the branch name beside it, matching the Review header. "Comment on this file" uses the interface font.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/lib/diffParse.test.ts src/components && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "style: plain-language review details"
```

