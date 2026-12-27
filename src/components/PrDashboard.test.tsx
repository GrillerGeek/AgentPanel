// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PrDashboard } from "./PrDashboard";
import { useStore } from "../state/store";
import type { PrInfo } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
afterEach(cleanup);

it("lists pull requests with their state in sentence case", () => {
  const pr = (number: number, state: string): PrInfo => ({ number, state, title: `Change ${number}`, url: "https://x", checks: "passing" });
  useStore.setState({ repositories: [], worktrees: {}, prs: { a: pr(1, "OPEN"), b: pr(2, "MERGED"), c: pr(3, "CLOSED") } });
  render(<PrDashboard onClose={vi.fn()} />);
  expect(screen.getByRole("dialog", { name: "Pull requests across all repos" })).toBeInTheDocument();
  for (const state of ["Open", "Merged", "Closed"]) expect(screen.getByText(state)).toBeInTheDocument();
});
