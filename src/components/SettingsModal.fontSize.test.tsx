// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsModal } from "./SettingsModal";
import { useStore } from "../state/store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue([]) }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn().mockResolvedValue("0.4.0") }));
vi.mock("../lib/updater", () => ({ runUpdateCheck: vi.fn().mockResolvedValue(undefined) }));

afterEach(cleanup);

describe("SettingsModal font size", () => {
  it("applies 20 typed one digit at a time", async () => {
    useStore.setState((s) => ({ settings: { ...s.settings, fontSize: 14 } }));
    render(<SettingsModal onClose={vi.fn()} />);
    const field = screen.getByRole("spinbutton", { name: "Font size" });
    await userEvent.clear(field);
    await userEvent.type(field, "20");
    expect(field).toHaveValue(20);
    expect(useStore.getState().settings.fontSize).toBe(20);
  });
});

describe("SettingsModal wrap long lines", () => {
  it("applies at once, without Save", async () => {
    render(<SettingsModal onClose={vi.fn()} />);
    const box = screen.getByRole("checkbox", { name: "Wrap long lines in Review" });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(useStore.getState().settings.wrapDiff).toBe(false);
  });
});
