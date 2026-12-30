// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../App";
import { sessionStatusText, type SessionState } from "../state/activity";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string) =>
    Promise.resolve(["list_repositories", "list_shells", "list_fonts"].includes(cmd) ? [] : undefined)),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setZoom: vi.fn().mockResolvedValue(undefined) }) }));
vi.mock("../lib/appInfo", () => ({ applyVersionWindowTitle: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../lib/telemetry", () => ({
  initTelemetry: vi.fn().mockResolvedValue(undefined),
  getTelemetryConsent: vi.fn().mockResolvedValue({ consent: "denied" }),
}));
vi.mock("../Terminal", () => ({ TerminalPane: () => null }));
vi.mock("./TelemetryBanner", () => ({ TelemetryBanner: () => null }));

beforeEach(() => { render(<App />); });
afterEach(cleanup);

const opener = () => screen.getByRole("button", { name: "What the symbols mean" });
const open = async () => {
  await userEvent.click(opener());
  return screen.findByRole("dialog", { name: "What the symbols mean" });
};

it("opens on click and covers every agent status, uncommitted files and commits to push", async () => {
  const dialog = await open();
  // A Record, so that a new state doesn't compile until it is listed here.
  const states: Record<SessionState, true> = {
    awaiting: true, running: true, finished: true, failed: true,
    idle: true, disconnected: true, exited: true, unknown: true,
  };
  const names = [
    ...(Object.keys(states) as SessionState[]).map(sessionStatusText),
    "Uncommitted files", "Commits to push", "Commits to pull",
  ];
  for (const name of names) expect(within(dialog).getByText(name, { selector: "strong" })).toBeVisible();
});

it("reads as sentences, and says how to tell the states with the same symbol apart", async () => {
  const dialog = await open();
  expect(dialog).toHaveTextContent("Finished: the agent is done and you have not looked at it yet");
  expect(dialog).toHaveTextContent(
    "Disconnected, Exited and No status have the same symbol. The words in the session or in the tab's tooltip say which it is.",
  );
});

it.each([
  ["Escape", () => userEvent.keyboard("{Escape}")],
  ["a click beside it", async () => { fireEvent.click(document.querySelector(".palette-backdrop")!); }],
])("closes on %s and gives the focus back", async (_, close) => {
  const dialog = await open();
  await userEvent.click(within(dialog).getByRole("heading", { name: "Worktrees" }));
  expect(dialog).toBeInTheDocument();
  await close();
  expect(dialog).not.toBeInTheDocument();
  await waitFor(() => expect(opener()).toHaveFocus());
});
