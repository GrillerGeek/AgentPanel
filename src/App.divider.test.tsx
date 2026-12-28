// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { ResizeHandle } from "./components/ResizeHandle";
import { useStore } from "./state/store";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string) =>
    Promise.resolve(["list_repositories", "list_shells", "list_fonts"].includes(cmd) ? [] : undefined)),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("./lib/appInfo", () => ({ applyVersionWindowTitle: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./lib/telemetry", () => ({ initTelemetry: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./Terminal", () => ({ TerminalPane: () => null }));
vi.mock("./components/TelemetryBanner", () => ({ TelemetryBanner: () => null }));

afterEach(cleanup);

describe("ResizeHandle", () => {
  const onCommit = vi.fn();
  beforeEach(() => onCommit.mockReset());

  const renderHandle = (side: "left" | "right", value = 460) => {
    render(<ResizeHandle side={side} value={value} min={320} max={900} label="Resize Review" onCommit={onCommit} />);
    const sep = screen.getByRole("separator", { name: "Resize Review" });
    sep.focus();
    return sep;
  };

  it("resizes by keyboard within limits", async () => {
    const sep = renderHandle("right");
    await userEvent.keyboard("{ArrowLeft}");
    expect(onCommit).toHaveBeenLastCalledWith(476);
    expect(sep).toHaveAttribute("aria-valuenow", "460");
    await userEvent.keyboard("{ArrowRight}");
    expect(onCommit).toHaveBeenLastCalledWith(444);
    await userEvent.keyboard("{Home}");
    expect(onCommit).toHaveBeenLastCalledWith(320);
    await userEvent.keyboard("{End}");
    expect(onCommit).toHaveBeenLastCalledWith(900);
  });

  it("grows a panel on the left with the right arrow", async () => {
    renderHandle("left");
    await userEvent.keyboard("{ArrowRight}");
    expect(onCommit).toHaveBeenLastCalledWith(476);
  });

  it("stops at the limit", async () => {
    renderHandle("right", 890);
    await userEvent.keyboard("{ArrowLeft}");
    expect(onCommit).toHaveBeenLastCalledWith(900);
  });
});

describe("panel width in the app", () => {
  beforeEach(async () => {
    localStorage.clear();
    useStore.setState({ terminals: [], activeTabId: null });
    render(<App />);
    await waitFor(() => expect(screen.getByText("Select a worktree to open a terminal.")).toBeInTheDocument());
    await new Promise((r) => setTimeout(r));
    useStore.setState({
      terminals: [{ id: "t1", worktreeId: "/wt1", cwd: "/wt1", title: "feature", panes: [{ id: "p1" }] }],
      activeTabId: "t1",
      notesOpen: false,
      diffOpen: false,
    });
    useStore.getState().updateSettings({ reviewWidth: 460 });
    await screen.findByRole("button", { name: /Notes/ });
  });

  it("has a handle only while Review or Notes is open, and both use one width", async () => {
    expect(screen.queryByRole("separator", { name: /Resize (Review|Notes)/ })).toBeNull();
    act(() => useStore.getState().toggleNotes());
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize Notes" }), { key: "ArrowLeft" });
    expect(useStore.getState().settings.reviewWidth).toBe(476);
    act(() => useStore.getState().toggleDiff());
    expect(screen.getByRole("separator", { name: "Resize Review" })).toHaveAttribute("aria-valuenow", "476");
  });

  it("drags the panel's left edge and saves on release", () => {
    act(() => useStore.getState().toggleNotes());
    const sep = screen.getByRole("separator", { name: "Resize Notes" });
    const row = sep.parentElement as HTMLElement;
    vi.spyOn(sep.nextElementSibling as HTMLElement, "getBoundingClientRect").mockReturnValue({ right: 1200 } as DOMRect);
    fireEvent.pointerDown(sep);
    fireEvent(window, new MouseEvent("pointermove", { clientX: 700 }));
    expect(row.style.getPropertyValue("--review-width")).toBe("500px");
    expect(useStore.getState().settings.reviewWidth).toBe(460);
    fireEvent(window, new MouseEvent("pointerup"));
    expect(useStore.getState().settings.reviewWidth).toBe(500);
  });
});

describe("settings saved by an older version", () => {
  it("get the default width and wrapping", async () => {
    localStorage.setItem("agentpanel.settings", JSON.stringify({ sidebarWidth: 300 }));
    vi.resetModules();
    const { useStore: fresh } = await import("./state/store");
    expect(fresh.getState().settings).toMatchObject({ sidebarWidth: 300, reviewWidth: 460, wrapDiff: true });
    localStorage.clear();
  });
});
