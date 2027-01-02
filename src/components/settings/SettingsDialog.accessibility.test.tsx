// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsDialog } from "./SettingsDialog";
import { useStore } from "../../state/store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue([]) }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn().mockResolvedValue("0.4.0") }));
vi.mock("../../lib/updater", () => ({ runUpdateCheck: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../../lib/platform", () => ({ IS_MAC: false, IS_WINDOWS: false }));

const settings = () => useStore.getState().settings;
const group = () => within(screen.getByRole("region", { name: "Accessibility" }));
beforeEach(() => {
  useStore.getState().updateSettings({ uiZoom: 100, screenReaderMode: false });
  render(<SettingsDialog onClose={vi.fn()} />);
});
afterEach(cleanup);

it("offers the five sizes, applies one at once, and leaves its shortcuts to Shortcuts", async () => {
  const size = group().getByRole("combobox", { name: "Interface size" });
  expect(within(size).getAllByRole("option").map((o) => o.textContent)).toEqual(["90%", "100%", "110%", "125%", "150%"]);
  await userEvent.selectOptions(size, "125%");
  expect(settings().uiZoom).toBe(125);
  await userEvent.click(screen.getByRole("tab", { name: "Shortcuts" }));
  for (const keys of ["Ctrl++", "Ctrl+-", "Ctrl+0"]) expect(screen.getAllByText(keys, { selector: "kbd" })).toHaveLength(1);
});

it("turns screen reader mode on at once, and warns that it can be slow", async () => {
  const box = group().getByRole("checkbox", { name: "Screen reader mode" });
  expect(box).not.toBeChecked();
  await userEvent.click(box);
  expect(settings().screenReaderMode).toBe(true);
  expect(group().getByText("Lets screen readers read the terminal, which can slow down very busy ones.")).toBeInTheDocument();
});
