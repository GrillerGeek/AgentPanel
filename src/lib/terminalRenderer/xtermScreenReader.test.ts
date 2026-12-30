// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createXtermRenderer } from "./xtermRenderer";
import type { TerminalRenderer } from "./types";

// Runs the real xterm, which builds the text for screen readers.
let renderer: TerminalRenderer;
const rows = () => [...document.querySelectorAll(".xterm-accessibility [role=listitem]")].map((el) => el.textContent);
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  renderer = createXtermRenderer(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  renderer.dispose();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("gives screen readers the text of an open terminal while the mode is on", async () => {
  renderer.write("Do you want to proceed?");
  await renderer.whenIdle();
  expect(rows()).toEqual([]);
  renderer.setAppearance({ screenReaderMode: true });
  expect(rows()[0]).toBe("Do you want to proceed?");
  expect(document.querySelector(".live-region")).toHaveAttribute("aria-live", "assertive");
  renderer.setAppearance({ screenReaderMode: false });
  expect(rows()).toEqual([]);
});
