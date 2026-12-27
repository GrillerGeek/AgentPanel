# UX Fixes 5: Keyboard and accessibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every action reachable, announced and visible without a mouse or perfect vision.

**Architecture:** The shared `Dialog` gains focus handling once, for every dialog. A focus module knows the main regions and returns focus to the terminal. The shortcut table from plan 1 becomes editable.

**Tech Stack:** Tauri 2 (Rust), React 19, Zustand 5, xterm.js, TypeScript 5.8, Vite 7, Vitest 4 with Testing Library.

**Spec:** [report.md](../../dev/ux-research/2026-12-27/report.md), items 8, 17, 19, 20, 21, 22, 32

## Global Constraints

All rules in [the index](2026-12-27-ux-fixes-index.md#global-constraints) apply to every task.

## Review Focus

1. A dialog opened from the palette: closing it returns focus to the terminal, not to the vanished palette (Tasks 1 and 2).
2. The element that opened a dialog is deleted by it, such as a removed repository row: focus goes to a sensible neighbour (Task 1).
3. Rebinding an action to a key already in use, or to a plain letter: refused with the reason (Task 6).
4. A busy agent printing thousands of lines with screen reader mode on: typing stays responsive (Task 5).
5. 150% interface zoom at 1000x700: no control is cut off (Task 5).

---

### Task 1: Dialogs take, hold and return focus

Fixes: 19

**Files:**
- Create: `src/lib/useFocusTrap.ts`
- Modify: `src/components/Dialog.tsx`, `src/components/ConfirmDialog.tsx`, `src/components/CommandPalette.tsx`, `src/components/SettingsModal.tsx`, `src/components/PrDashboard.tsx`, `src/components/MachineBrowser.tsx`
- Test: `src/components/Dialog.test.tsx`

**Interfaces:**
- Consumes: `Dialog` from plan 2
- Produces: `useFocusTrap(ref: RefObject<HTMLElement | null>, opts: { initial?: RefObject<HTMLElement | null>; fallback: () => void }): void`

- [ ] **Step 1: Write the failing test**

```ts
it("starts on Cancel for destructive questions and keeps Tab inside", async () => {
  openConfirm({ message: "Remove?", confirmLabel: "Remove", danger: true });
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  await userEvent.tab(); await userEvent.tab();
  expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
});
it("returns focus, or uses the fallback when the opener is gone", () => {
  const { opener, close } = openFrom("Remove shop-api");
  opener.remove(); close();
  expect(fallback).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/components/Dialog.test.tsx`
Expected: FAIL, Remove has focus

- [ ] **Step 3: Implement**

Follow the behaviour already in `MachineBrowser`, then have it use the hook. Set `aria-modal`. Only the top dialog reacts to Escape and Tab when a question opens over Settings.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/components && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: focus handling for every dialog"
```

### Task 2: Return to the terminal, and move between areas

Fixes: 8

**Files:**
- Create: `src/lib/focusRegions.ts`
- Modify: `src/Terminal.tsx`, `src/App.tsx`, `src/components/TabBar.tsx`, `src/components/CommandPalette.tsx`, `src/lib/shortcuts.ts`
- Test: `src/lib/focusRegions.test.ts`

**Interfaces:**
- Produces: `registerPaneFocus(paneId: string, focus: () => void): () => void`, `focusActiveTerminal(): boolean`
- Produces: `cycleRegion(direction: 1 | -1): void` over sidebar, tabs, terminal and side panel
- Produces: `ActionId` `"nextRegion"` (F6) and `"prevRegion"` (Shift+F6)

- [ ] **Step 1: Write the failing test**

```ts
it("skips areas that are closed", () => {
  mountRegions(["sidebar", "tabs", "terminal"]); focusIn("terminal");
  cycleRegion(1); expect(activeRegion()).toBe("sidebar");
});
it("returns to the terminal after a rename or the palette", async () => {
  await openPaletteAndPress("{Escape}"); expect(paneFocus).toHaveBeenCalledTimes(1);
  await renameTab("API{Enter}"); expect(paneFocus).toHaveBeenCalledTimes(2);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/lib/focusRegions.test.ts`
Expected: FAIL, module not found

- [ ] **Step 3: Implement**

Mark regions with `data-region`. Each remembers its last focused element. Use `focusActiveTerminal` as the dialog fallback. A palette command that opens another dialog must not steal focus back.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/lib src/components && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: predictable focus and region shortcuts"
```

### Task 3: Names and structure

Fixes: 20

**Files:**
- Modify: `src/components/TabBar.tsx`, `src/components/Sidebar.tsx`, `src/components/ActiveSessions.tsx`, `src/components/PrDashboard.tsx`, `src/components/CommandPalette.tsx`, `src/components/Toasts.tsx`
- Test: `src/components/a11y.test.tsx`

**Interfaces:**
- Produces: `useRovingFocus(count: number, orientation: "horizontal" | "vertical"): { tabIndex(i: number): 0 | -1; onKeyDown(e: KeyboardEvent): void }` in `src/lib/useRovingFocus.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("gives every button a name in words", () => {
  renderWholeApp();
  for (const b of screen.getAllByRole("button")) expect(computeAccessibleName(b)).toMatch(/[a-z]{2,}/i);
});
it("moves between tabs with arrow keys", async () => {
  screen.getByRole("tab", { selected: true }).focus();
  await userEvent.keyboard("{ArrowRight}{Enter}");
  expect(screen.getByRole("tab", { name: /Terminal 2/ })).toHaveAttribute("aria-selected", "true");
});
it("opens a pull request row from the keyboard", async () => {
  screen.getByRole("link", { name: /#41/ }).focus(); await userEvent.keyboard("{Enter}");
  expect(openUrl).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/components/a11y.test.tsx`
Expected: FAIL, buttons named "✕"

- [ ] **Step 3: Implement**

Tabs use `tablist`, `tab` and `tabpanel`, with the close button outside the `tab` element. The repository list is a plain nested list with `aria-expanded`, not a tree. The palette uses `combobox` and `listbox`. Toasts announce politely, errors as alerts. Tab names include status: "claude, needs your input". `computeAccessibleName` comes from `dom-accessibility-api`, added in plan 1.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/components && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: name controls and structure lists"
```

### Task 4: Comment on lines by keyboard

Fixes: 21

**Files:**
- Modify: `src/components/DiffView.tsx`
- Test: `src/components/DiffView.test.tsx`

**Interfaces:**
- Consumes: `useRovingFocus` from Task 3

- [ ] **Step 1: Write the failing test**

```ts
it("comments on a line without a mouse", async () => {
  screen.getByRole("button", { name: "Comment on line 18" }).focus();
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await userEvent.type(screen.getByRole("textbox", { name: "Comment on line 19" }), "Rename this{Meta>}{Enter}{/Meta}");
  expect(useStore.getState().diffComments["/wt1"][0]).toMatchObject({ line: 19, body: "Rename this" });
  expect(screen.getByRole("button", { name: "Comment on line 19" })).toHaveFocus();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/components/DiffView.test.tsx`
Expected: FAIL, no such button

- [ ] **Step 3: Implement**

Put a real button in the line-number cell. The row click stays for mouse users, but selecting text no longer opens the editor. Ctrl+Enter and Cmd+Enter save, Escape closes and keeps the draft.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/components/DiffView.test.tsx && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: keyboard line comments"
```

### Task 5: Screen reader mode, zoom, and more than colour

Fixes: 17, 22

**Files:**
- Modify: `src/lib/terminalRenderer/types.ts`, `src/lib/terminalRenderer/xtermRenderer.ts`, `src/Terminal.tsx`, `src/types.ts`, `src/components/SettingsModal.tsx`, `src/components/DiffView.tsx`, `src/App.tsx`, `src/App.css`
- Test: `src/lib/terminalRenderer/xtermRenderer.test.ts`, `src/lib/uiZoom.test.ts`

**Interfaces:**
- Changes: `Settings` gains `screenReaderMode: boolean` (false) and `uiZoom: number` (100; steps 90, 100, 110, 125, 150)
- Changes: `RendererOptions` gains `screenReaderMode?: boolean`
- Produces: `applyUiZoom(percent: number): void` and `nextZoom(current: number, direction: 1 | -1): number` in `src/lib/uiZoom.ts`; `ActionId` `"zoomIn"`, `"zoomOut"`, `"zoomReset"`

- [ ] **Step 1: Write the failing test**

```ts
it("passes screen reader mode to xterm and can change it live", async () => {
  const r = await createXtermRenderer(el, { screenReaderMode: true });
  expect(lastTerminal.options.screenReaderMode).toBe(true);
});
it("limits zoom to the offered steps", () => {
  expect(nextZoom(150, 1)).toBe(150); expect(nextZoom(100, 1)).toBe(110);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/lib`
Expected: FAIL, option is undefined

- [ ] **Step 3: Implement**

Zoom uses Tauri's webview `setZoom`, and needs its permission added in `src-tauri/capabilities`. Terminals must refit afterwards. Status dots get shapes: filled for working, ring for idle, exclamation for waiting, tick for finished. Diff rows show + and − signs. Offer screen reader mode in Settings under Accessibility, noting that it can slow very busy terminals.

- [ ] **Step 4: Test with real tools**

With VoiceOver on macOS and Narrator or NVDA on Windows: open an agent, hear its permission question, answer it, then complete a review comment. Record results in the pull request. Do not mark item 17 fixed on automated tests alone.

- [ ] **Step 5: Run it and see it pass**

Run: `npx vitest run src/lib && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 6: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: screen reader mode and interface zoom"
```

### Task 6: macOS shortcuts and rebinding

Fixes: 32

**Files:**
- Create: `src/components/ShortcutSettings.tsx`
- Modify: `src/lib/shortcuts.ts`, `src/App.tsx`, `src/types.ts`, `src/components/SettingsModal.tsx`, `src/components/CommandPalette.tsx`, `docs/user-guide.md`, `README.md`
- Test: `src/lib/shortcuts.test.ts`, `src/components/ShortcutSettings.test.tsx`

**Interfaces:**
- Changes: `Settings` gains `shortcuts: Partial<Record<ActionId, string>>`
- Produces: `resolveShortcuts(isMac: boolean, overrides: Partial<Record<ActionId, string>>): Record<ActionId, string>`, `checkBinding(binding: string, action: ActionId, current: Record<ActionId, string>): string | null`, `formatShortcut(binding: string, isMac: boolean): string`

- [ ] **Step 1: Write the failing test**

```ts
it("uses Cmd on macOS and leaves Ctrl+P to the shell", () => {
  expect(defaultShortcuts(true).quickOpen).toBe("Meta+P");
  expect(matchAction(key("p", { ctrlKey: true }), defaultShortcuts(true))).toBeNull();
});
it("explains refused bindings", () => {
  const cur = defaultShortcuts(false);
  expect(checkBinding("Ctrl+T", "palette", cur)).toBe("Already used by New terminal.");
  expect(checkBinding("A", "palette", cur)).toBe("Include Ctrl, Alt or Cmd, or use a function key.");
  expect(checkBinding("Ctrl+C", "palette", cur)).toBe("Terminals need this shortcut.");
});
it("prints shortcuts the way each system does", () => expect(formatShortcut("Meta+Shift+P", true)).toBe("⇧⌘P"));
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/lib/shortcuts.test.ts`
Expected: FAIL, quickOpen is Ctrl+P

- [ ] **Step 3: Implement**

On macOS move new terminal, tabs 1–9, palette, quick open and find to Cmd; keep Ctrl+Tab. Show the shortcut in every tooltip and palette row through `formatShortcut`. Settings lists every action, including quick open, with Change and Reset. Mention the macOS change in the release notes, because it alters existing habits.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/lib src/components && npx tsc --noEmit`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add -A src src-tauri docs README.md && git commit -m "feat: native macOS shortcuts and rebinding"
```

