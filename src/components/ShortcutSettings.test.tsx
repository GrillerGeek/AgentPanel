// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialog } from "./ConfirmDialog";
import { ShortcutSettings } from "./ShortcutSettings";
import { useStore } from "../state/store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
const platform = vi.hoisted(() => ({ IS_MAC: false, IS_WINDOWS: true }));
vi.mock("../lib/platform", () => platform);

const saved = () => useStore.getState().settings.shortcuts;
const row = (name: string | RegExp) => within(screen.getByRole("group", { name }));
const button = (name: string) => screen.getByRole("button", { name });
const change = (label: string) => button(`Change ${label}`);
const field = (label: string) => screen.getByRole("textbox", { name: `New shortcut for ${label}` });
const press = (key: string, more = {}) => fireEvent.keyDown(document.activeElement!, { key, ...more });
/** What a shortcut elsewhere in the app would see. */
const elsewhere = vi.fn();
const show = (shortcuts = {}) => {
  useStore.getState().updateSettings({ shortcuts });
  render(<><ShortcutSettings /><ConfirmDialog /></>);
};

beforeEach(() => {
  elsewhere.mockReset();
  window.addEventListener("keydown", elsewhere, { capture: true });
});
afterEach(() => {
  window.removeEventListener("keydown", elsewhere, { capture: true });
  if (useStore.getState().confirmState) useStore.getState().resolveConfirm(false);
  cleanup();
  platform.IS_MAC = false;
  useStore.getState().updateSettings({ shortcuts: {} });
});

describe("the list", () => {
  it("says each action with its shortcut, and keeps the tabs fixed", () => {
    show({ find: "" });
    expect(row("Command palette, Ctrl+Shift+P").getByText("Ctrl+Shift+P", { selector: "kbd" })).toBeInTheDocument();
    for (const name of ["Quick open, Ctrl+P", "Next session, Ctrl+Shift+Down arrow", "Zoom in, Ctrl+Plus", "Find in terminal, no shortcut"]) {
      expect(screen.getByRole("group", { name })).toBeInTheDocument();
    }
    const tabs = row("Select tab, Ctrl+1 to 9");
    expect(tabs.getByText("Ctrl+1–9")).toBeInTheDocument();
    expect(tabs.queryByRole("button")).toBeNull();
  });

  it("uses symbols on macOS, and words for screen readers", () => {
    platform.IS_MAC = true;
    show();
    expect(row("Command palette, Command Shift P").getByText("⇧⌘P")).toBeInTheDocument();
    expect(row("Select tab, Command 1 to 9").getByText("⌘1–9")).toBeInTheDocument();
  });

  it("says the action and its shortcut once, in the name of the row", () => {
    show({ find: "" });
    const read = (name: string) => {
      const copy = screen.getByRole("group", { name }).cloneNode(true) as HTMLElement;
      copy.querySelectorAll("[aria-hidden=true], button").forEach((el) => el.remove());
      return copy.textContent;
    };
    expect(read("Command palette, Ctrl+Shift+P")).toBe("");
    expect(read("Find in terminal, no shortcut")).toBe("");
    expect(read("Select tab, Ctrl+1 to 9")).toBe("Can't be changed");
  });

  it("offers Remove only where there is a shortcut, and Reset only where it was changed", () => {
    show({ find: "", palette: "Ctrl+K" });
    expect(screen.queryByRole("button", { name: "Remove Find in terminal" })).toBeNull();
    expect(button("Reset Find in terminal")).toBeInTheDocument();
    expect(button("Remove Quick open")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset Quick open" })).toBeNull();
  });
});

describe("changing one", () => {
  it("takes the next key press, saves it at once and goes back to Change", async () => {
    show();
    act(() => change("Command palette").focus());
    await userEvent.keyboard("{Enter}");
    expect(field("Command palette")).toHaveFocus();
    press("Control", { ctrlKey: true });
    expect(field("Command palette")).toBeInTheDocument();
    expect(press("k", { ctrlKey: true })).toBe(false);
    expect(saved()).toEqual({ palette: "Ctrl+K" });
    expect(change("Command palette")).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Command palette, Ctrl+K");
    expect(screen.getByRole("group", { name: "Command palette, Ctrl+K" })).toBeInTheDocument();
  });

  it("shows what was pressed and why it can't be used, and keeps listening", async () => {
    show();
    await userEvent.click(change("Command palette"));
    press("t", { ctrlKey: true });
    expect(field("Command palette")).toHaveValue("Ctrl+T");
    expect(screen.getByRole("alert")).toHaveTextContent("Already used by New terminal.");
    expect(field("Command palette")).toHaveAccessibleDescription(/Already used by New terminal\./);
    press("Enter");
    expect(field("Command palette")).toHaveValue("Enter");
    expect(screen.getByRole("alert")).toHaveTextContent("Include Ctrl, Alt or Cmd, or use a function key.");
    expect(saved()).toEqual({});
    press("F9");
    expect(saved()).toEqual({ palette: "F9" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names the use of a key that is fixed, such as the menu key", async () => {
    show();
    await userEvent.click(change("Command palette"));
    press("ContextMenu");
    expect(field("Command palette")).toHaveValue("Menu");
    expect(screen.getByRole("alert")).toHaveTextContent("Already used by Tab menu.");
    expect(saved()).toEqual({});
  });

  it("saves nothing when the default is pressed again", async () => {
    show({ palette: "Ctrl+K" });
    await userEvent.click(change("Command palette"));
    press("P", { ctrlKey: true, shiftKey: true });
    expect(saved()).toEqual({});
  });

  it("cancels on Escape", async () => {
    show();
    await userEvent.click(change("Command palette"));
    press("c", { ctrlKey: true });
    press("Escape");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(change("Command palette")).toHaveFocus();
    expect(saved()).toEqual({});
  });

  it("stops when Tab moves on", async () => {
    show();
    await userEvent.click(change("Command palette"));
    await userEvent.tab();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    press("k", { ctrlKey: true });
    expect(saved()).toEqual({});
  });

  it("keeps every key from the rest of the app, also while the new shortcut is still held", async () => {
    show();
    act(() => change("Command palette").focus());
    await userEvent.keyboard("{Enter}");
    elsewhere.mockClear();
    press("Enter", { repeat: true });
    expect(field("Command palette")).toHaveValue("");
    press("w", { ctrlKey: true });
    press("Escape", { repeat: true });
    press("k", { ctrlKey: true });
    press("k", { ctrlKey: true, repeat: true });
    expect(elsewhere).not.toHaveBeenCalled();
    press("k", { ctrlKey: true });
    expect(elsewhere).toHaveBeenCalledOnce();
  });

  it("goes on after the window was away", async () => {
    show();
    await userEvent.click(change("Command palette"));
    fireEvent.blur(field("Command palette")); // it is still the page's active element
    press("k", { ctrlKey: true });
    expect(saved()).toEqual({ palette: "Ctrl+K" });
  });

  it("copes with a damaged settings file", async () => {
    show(null as never);
    await userEvent.click(change("Command palette"));
    press("k", { ctrlKey: true });
    expect(saved()).toEqual({ palette: "Ctrl+K" });
  });
});

describe("Remove and Reset", () => {
  it("removes a shortcut, and gives the default back", async () => {
    show();
    await userEvent.click(button("Remove Quick open"));
    expect(saved()).toEqual({ quickOpen: "" });
    expect(change("Quick open")).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Quick open, no shortcut");
    await userEvent.click(button("Reset Quick open"));
    expect(saved()).toEqual({});
    expect(change("Quick open")).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Quick open, Ctrl+P");
  });

  it("explains why a default can't come back while another action has it", async () => {
    show({ palette: "Ctrl+P", quickOpen: "Ctrl+K" });
    await userEvent.click(button("Reset Quick open"));
    expect(screen.getByRole("alert")).toHaveTextContent("Already used by Command palette.");
    expect(saved()).toEqual({ palette: "Ctrl+P", quickOpen: "Ctrl+K" });
  });

  it("resets all only after a question", async () => {
    show({ palette: "Ctrl+K", find: "" });
    await userEvent.click(button("Reset all"));
    expect(saved()).toEqual({ palette: "Ctrl+K", find: "" });
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(saved()).toEqual({ palette: "Ctrl+K", find: "" });
    await userEvent.click(button("Reset all"));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reset all" }));
    expect(saved()).toEqual({});
    expect(screen.getByRole("status")).toHaveTextContent("All shortcuts are back to their defaults");
  });
});
