// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { SettingsDialog } from "./SettingsDialog";
import { useStore } from "../../state/store";
const platform = vi.hoisted(() => ({ IS_MAC: false, IS_WINDOWS: false }));
vi.mock("../../lib/platform", () => platform);
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn().mockResolvedValue("0.7.1") }));
vi.mock("../../lib/updater", () => ({ runUpdateCheck: vi.fn() }));
beforeEach(() => {
  useStore.getState().updateSettings({ terminalRuntime: "herdr", herdrExecutable: "herdr-core", herdrSession: "agentpanel" });
  vi.mocked(invoke).mockReset().mockImplementation((command) => {
    if (command === "herdr_detect_executable") return Promise.resolve("/home/user/.local/bin/hc");
    if (command === "get_telemetry_consent") return Promise.resolve({ consent: "denied", active_this_session: false });
    return Promise.resolve([]);
  });
});
afterEach(cleanup);
it("finds an untouched default in Settings, saves its full path, and never connects", async () => {
  render(<SettingsDialog onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
  await screen.findByText("Found: /home/user/.local/bin/hc");
  expect(useStore.getState().settings.herdrExecutable).toBe("/home/user/.local/bin/hc");
  expect(vi.mocked(invoke).mock.calls.some(([command]) => command === "herdr_inventory" || command === "herdr_open")).toBe(false);
});
it("preserves a custom path and does not run discovery on opening Settings", async () => {
  useStore.getState().updateSettings({ herdrExecutable: "/custom/core with spaces" });
  render(<SettingsDialog onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
  expect((screen.getByLabelText("Herdr core executable") as HTMLInputElement).value).toBe("/custom/core with spaces");
  expect(vi.mocked(invoke).mock.calls.some(([command]) => command === "herdr_detect_executable")).toBe(false);
});
it("are under Advanced, and need the Herdr runtime", async () => {
  useStore.getState().updateSettings({ terminalRuntime: "local" });
  render(<SettingsDialog onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
  const advanced = within(screen.getByRole("region", { name: "Advanced" }));
  expect(advanced.queryByLabelText("Herdr core session")).toBeNull();
  await userEvent.selectOptions(advanced.getByLabelText("Runtime for new local terminals"), "herdr");
  expect(useStore.getState().settings.terminalRuntime).toBe("herdr");
  expect(advanced.getByLabelText("Herdr core session")).toHaveValue("agentpanel");
  expect(advanced.getByLabelText("Herdr core executable")).toBeInTheDocument();
});
it("never turns Herdr on with a session or executable that an older version saved but can't be used", async () => {
  useStore.getState().updateSettings({ terminalRuntime: "local", herdrSession: "not valid!", herdrExecutable: " " });
  render(<SettingsDialog onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
  await userEvent.selectOptions(screen.getByLabelText("Runtime for new local terminals"), "herdr");
  expect(useStore.getState().settings).toMatchObject({ terminalRuntime: "herdr", herdrSession: "agentpanel" });
  expect(await screen.findByText("Found: /home/user/.local/bin/hc")).toBeInTheDocument();
});
it("doesn't save the executable on an Enter that only accepts what an input method offers", () => {
  useStore.getState().updateSettings({ herdrExecutable: "/custom/core" });
  render(<SettingsDialog onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
  const field = screen.getByLabelText("Herdr core executable");
  fireEvent.change(field, { target: { value: "/custom/コア" } });
  fireEvent.keyDown(field, { key: "Enter", isComposing: true });
  expect(useStore.getState().settings.herdrExecutable).toBe("/custom/core");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(useStore.getState().settings.herdrExecutable).toBe("/custom/コア");
});
it.each([true, false])("says that Herdr isn't available on Windows, only there (%s)", (isWindows) => {
  platform.IS_WINDOWS = isWindows;
  useStore.getState().updateSettings({ terminalRuntime: "local" });
  render(<SettingsDialog onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
  const runtime = screen.getByLabelText("Runtime for new local terminals");
  if (isWindows) expect(runtime).toHaveAccessibleDescription(/Herdr core isn't available on Windows\./);
  else expect(runtime).not.toHaveAccessibleDescription(/Windows/);
  platform.IS_WINDOWS = false;
});
it("saves a typed executable on blur, but not an empty one", async () => {
  useStore.getState().updateSettings({ herdrExecutable: "/custom/core" });
  render(<SettingsDialog onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
  const field = screen.getByLabelText("Herdr core executable");
  await userEvent.type(field, "2");
  expect(useStore.getState().settings.herdrExecutable).toBe("/custom/core");
  await userEvent.tab();
  expect(useStore.getState().settings.herdrExecutable).toBe("/custom/core2");
  await userEvent.clear(field);
  await userEvent.tab();
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a name or a full path.");
  expect(field).toBeInvalid();
  expect(field).toHaveAccessibleDescription(/^Enter a name or a full path\./);
  expect(useStore.getState().settings.herdrExecutable).toBe("/custom/core2");
});
