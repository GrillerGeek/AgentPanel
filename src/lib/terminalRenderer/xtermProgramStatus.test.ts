// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createXtermRenderer } from "./xtermRenderer";
import type { TerminalRenderer } from "./types";

// Runs the real xterm: its parser decides what is handed over, and in what order.
let renderer: TerminalRenderer;
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  renderer = createXtermRenderer(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  renderer.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("hands over the support query before xterm answers the device attributes query", async () => {
  const seen: string[] = [];
  renderer.onProgramStatus((data) => seen.push(`status ${data}`));
  renderer.onData((data) => seen.push(`xterm ${data}`));
  renderer.write("\x1b]7501;?\x07\x1b[c");
  await renderer.whenIdle();
  expect(seen).toEqual(["status ?", "xterm \x1b[?1;2c"]);
});

it("hands over reports with either ending, also in pieces, and prints none of them", async () => {
  const status = vi.fn();
  renderer.onProgramStatus(status);
  for (const chunk of ["a\x1b]7501;state=wor", "king\x07b", "\x1b]7501;state=done\x1b\\c", "\x1b]7502;state=idle\x07"]) renderer.write(chunk);
  await renderer.whenIdle();
  expect(status.mock.calls).toEqual([["state=working"], ["state=done"]]);
  expect(renderer.extractText()).toEqual({ status: "supported", value: expect.stringMatching(/^abc\s*$/) });
});

it("stops when disposed", async () => {
  const status = vi.fn();
  renderer.onProgramStatus(status).dispose();
  renderer.write("\x1b]7501;state=done\x07");
  await renderer.whenIdle();
  expect(status).not.toHaveBeenCalled();
});
