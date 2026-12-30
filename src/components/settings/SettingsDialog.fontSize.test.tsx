// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsDialog } from "./SettingsDialog";
import { useStore } from "../../state/store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue([]) }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn().mockResolvedValue("0.4.0") }));
vi.mock("../../lib/updater", () => ({ runUpdateCheck: vi.fn().mockResolvedValue(undefined) }));

afterEach(cleanup);

describe("SettingsDialog font size", () => {
  it("applies 20 typed one digit at a time", async () => {
    useStore.setState((s) => ({ settings: { ...s.settings, fontSize: 14 } }));
    render(<SettingsDialog onClose={vi.fn()} />);
    const field = screen.getByRole("spinbutton", { name: "Font size" });
    await userEvent.clear(field);
    await userEvent.type(field, "20");
    expect(field).toHaveValue(20);
    expect(useStore.getState().settings.fontSize).toBe(20);
  });

  it("says so when Escape closes Settings with a size that can't be used", async () => {
    useStore.setState((s) => ({ settings: { ...s.settings, fontSize: 14 }, toasts: [] }));
    render(<SettingsDialog onClose={vi.fn()} />);
    const field = screen.getByRole("spinbutton", { name: "Font size" });
    await userEvent.clear(field);
    await userEvent.type(field, "2{Escape}");
    expect(useStore.getState().settings.fontSize).toBe(14);
    expect(useStore.getState().toasts.map((t) => t.message)).toEqual(["Font size stays at 14. Enter 8 to 32."]);
  });
});

describe("SettingsDialog wrap long lines", () => {
  it("applies at once", async () => {
    render(<SettingsDialog onClose={vi.fn()} />);
    const box = screen.getByRole("checkbox", { name: "Wrap long lines in Review" });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(useStore.getState().settings.wrapDiff).toBe(false);
  });
});
