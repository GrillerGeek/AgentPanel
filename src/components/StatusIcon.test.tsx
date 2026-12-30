// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { CheckIcon, StatusIcon } from "./StatusIcon";
import type { SessionState } from "../state/activity";

afterEach(cleanup);

/** What is drawn, colours left out. */
const shape = (icon: React.ReactElement) => {
  const svg = render(icon).container.querySelector("svg")!;
  return `${svg.getAttribute("fill")} ${svg.querySelector("path")!.getAttribute("d")}`;
};
const state = (s: SessionState | null) => shape(<StatusIcon state={s} />);

it("tells agent states apart by shape", () => {
  const states = ["running", "idle", "awaiting", "finished", "failed", "disconnected"] as const;
  expect(new Set(states.map(state)).size).toBe(states.length);
  for (const same of ["exited", "unknown", null] as const) expect(state(same)).toBe(state("disconnected"));
});

it("tells check results apart by shape, with the tick and cross that agents have", () => {
  const check = (checks: string) => shape(<CheckIcon checks={checks} />);
  expect(new Set(["passing", "failing", "pending", "none"].map(check)).size).toBe(4);
  expect(check("passing")).toBe(state("finished"));
  expect(check("failing")).toBe(state("failed"));
});

it("is left out for screen readers, which get the words beside it", () => {
  for (const icon of [<StatusIcon state="failed" />, <CheckIcon checks="failing" />]) {
    expect(render(icon).container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  }
});
