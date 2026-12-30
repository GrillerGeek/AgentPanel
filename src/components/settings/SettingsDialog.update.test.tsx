// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { SettingsDialog } from "./SettingsDialog";
import { runUpdateCheck } from "../../lib/updater";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue([]) }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn().mockResolvedValue("0.3.2") }));
vi.mock("../../lib/updater", () => ({ runUpdateCheck: vi.fn().mockResolvedValue(undefined) }));

afterEach(cleanup);

describe("SettingsDialog check for updates", () => {
  it("shows the current version and runs a manual check on click", async () => {
    render(<SettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "About" }));
    await waitFor(() => expect(screen.getByText(/0\.3\.2/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /check for updates/i }));
    expect(runUpdateCheck).toHaveBeenCalledWith({ manual: true });
  });

  it("ends with Done", () => {
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} />);
    const last = screen.getAllByRole("button").at(-1)!;
    expect(last).toHaveTextContent("Done");
    fireEvent.click(last);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
