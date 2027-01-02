import { expect, it } from "vitest";
import { exportLines, parseInjectedEnv } from "./env";

it("reads KEY=VALUE lines, and skips comments and empty lines", () => {
  expect(parseInjectedEnv("A=1\r\n\n# note\n  B = x=y \nC=")).toEqual({ env: { A: "1", B: " x=y", C: "" }, invalid: [] });
  expect(parseInjectedEnv("")).toEqual({ env: {}, invalid: [] });
});

it("gives the numbers of the lines it ignores, counting every line from 1", () => {
  expect(parseInjectedEnv("A=1\n\nFOO\n# note\n=x\nB=2")).toEqual({ env: { A: "1", B: "2" }, invalid: [3, 5] });
});

it("finds the lines that start with export, and still reads them as before", () => {
  const raw = "A=1\nexport B=2\n  export\tC=3\nexported=4\nexport=5\n# export D=6\nexport E";
  expect(exportLines(raw)).toEqual([2, 3]);
  expect(parseInjectedEnv(raw)).toEqual({
    env: { A: "1", "export B": "2", "export\tC": "3", exported: "4", export: "5" }, invalid: [7],
  });
});
