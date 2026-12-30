import { expect, it } from "vitest";
import { parseInjectedEnv } from "./env";

it("reads KEY=VALUE lines, and skips comments and empty lines", () => {
  expect(parseInjectedEnv("A=1\r\n\n# note\n  B = x=y \nC=")).toEqual({ env: { A: "1", B: " x=y", C: "" }, invalid: [] });
  expect(parseInjectedEnv("")).toEqual({ env: {}, invalid: [] });
});

it("gives the numbers of the lines it ignores, counting every line from 1", () => {
  expect(parseInjectedEnv("A=1\n\nFOO\n# note\n=x\nB=2")).toEqual({ env: { A: "1", B: "2" }, invalid: [3, 5] });
});
