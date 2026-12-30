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

  describe.each([["2"], ["99"], ["100"], [""]])("typed as '%s'", (text) => {
    const size = () => useStore.getState().settings.fontSize;
    const toasts = () => useStore.getState().toasts.map((t) => t.message);
    const type = async () => {
      useStore.setState((s) => ({ settings: { ...s.settings, fontSize: 14 }, toasts: [] }));
      const { unmount } = render(<SettingsDialog onClose={() => unmount()} />);
      const field = screen.getByRole("spinbutton", { name: "Font size" });
      await userEvent.clear(field);
      if (text) await userEvent.type(field, text);
      return field;
    };

    it.each([["blur", () => userEvent.tab()], ["Enter", () => userEvent.keyboard("{Enter}")]])("keeps the size on %s, and says why in place", async (_, finish) => {
      const field = await type();
      await finish();
      expect(size()).toBe(14);
      expect(screen.getByRole("alert")).toHaveTextContent("Enter a number from 8 to 32.");
      expect(field).toBeInvalid();
      expect(field).toHaveAccessibleDescription(/^Enter a number from 8 to 32\./);
      expect(toasts()).toEqual([]);
    });

    it.each([
      ["Escape", () => userEvent.keyboard("{Escape}")],
      ["Done", () => userEvent.click(screen.getByRole("button", { name: "Done" }))],
      ["another section", () => userEvent.click(screen.getByRole("tab", { name: "About" }))],
    ])("keeps the size after %s, and a message names the field", async (_, leave) => {
      await type();
      await leave();
      expect(size()).toBe(14);
      expect(toasts()).toEqual(["Font size wasn't changed. Enter a number from 8 to 32."]);
    });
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
