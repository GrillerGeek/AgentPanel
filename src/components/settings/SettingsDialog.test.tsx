// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ConfirmDialog } from "../ConfirmDialog";
import { SettingsDialog } from "./SettingsDialog";
import { useStore } from "../../state/store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn().mockResolvedValue("0.4.0") }));
vi.mock("../../lib/updater", () => ({ runUpdateCheck: vi.fn().mockResolvedValue(undefined) }));

const s = () => useStore.getState();
const initial = s().settings;
const toasts = () => s().toasts.map((t) => t.message);
const cleared = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "scrollback_clear").length;
const button = (name: string) => screen.getByRole("button", { name });
const tab = (name: string) => screen.getByRole("tab", { name });
const env = () => screen.getByLabelText("Environment variables");

function Page() {
  const [open, setOpen] = useState(true);
  return <>{open && <SettingsDialog onClose={() => setOpen(false)} />}<ConfirmDialog /></>;
}
async function openSection(name: string) {
  render(<StrictMode><Page /></StrictMode>);
  await userEvent.click(tab(name));
}
async function replace(label: string, text: string) {
  await userEvent.clear(screen.getByLabelText(label));
  await userEvent.type(screen.getByLabelText(label), text);
}
async function setHerdrSession(text: string) {
  await replace("Herdr core session", text);
  await userEvent.tab();
}

beforeEach(() => {
  vi.mocked(invoke).mockReset().mockImplementation(async (command) => {
    if (command === "get_telemetry_consent") return { consent: "denied", active_this_session: false };
    if (command === "detect_login_path") return "/login/bin\n";
    return [];
  });
  s().updateSettings({ ...initial, terminalRuntime: "herdr", herdrExecutable: "/opt/hc" });
  useStore.setState({ toasts: [] });
});
afterEach(() => {
  if (s().confirmState) act(() => s().resolveConfirm(false));
  cleanup();
  s().updateSettings(initial);
});

describe("sections", () => {
  it("are one tab stop, move with the arrow keys and show what they name", async () => {
    render(<Page />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Appearance", "Agents", "Terminal", "Notifications", "Shortcuts", "Privacy", "About"]);
    expect(screen.getByRole("tablist", { name: "Sections" })).toHaveAttribute("aria-orientation", "vertical");
    await userEvent.tab();
    expect(tab("Appearance")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(tab("Agents")).toHaveFocus();
    expect(tab("Agents")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Agents" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Theme")).toBeNull();
    await userEvent.tab();
    expect(screen.getByLabelText("Agent commands")).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(tab("Agents")).toHaveFocus();
  });
});

describe("text", () => {
  it("saves text on blur and has no Save button", async () => {
    await openSection("Agents");
    await userEvent.clear(screen.getByLabelText("Editor command")); await userEvent.type(screen.getByLabelText("Editor command"), "cursor"); await userEvent.tab();
    expect(s().settings.editorCommand).toBe("cursor");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("saves on Enter, tidied up", async () => {
    await openSection("Agents");
    await replace("Agent commands", "claude,, codex ,gemini -y{Enter}");
    expect(s().settings.agentCommands).toEqual(["claude", "codex", "gemini -y"]);
    expect(screen.getByLabelText("Agent commands")).toHaveValue("claude, codex, gemini -y");
    await replace("Editor command", " {Enter}");
    expect(s().settings.editorCommand).toBe("code");
    expect(screen.getByLabelText("Editor command")).toHaveValue("code");
  });

  it("saves what is typed when Escape closes Settings", async () => {
    await openSection("Agents");
    await replace("Editor command", "zed{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(s().settings.editorCommand).toBe("zed");
    expect(toasts()).toEqual([]);
  });

  it("keeps the last valid value and says why", async () => {
    await openSection("Terminal"); await setHerdrSession("not valid!");
    expect(screen.getByRole("alert")).toHaveTextContent("Use 1 to 32 letters, numbers, hyphens or underscores.");
    expect(s().settings.herdrSession).toBe("agentpanel");
    const field = screen.getByLabelText("Herdr core session");
    expect(field).toHaveValue("not valid!");
    expect(field).toBeInvalid();
    expect(field).toHaveAccessibleDescription(/^Use 1 to 32 letters/);
    await setHerdrSession("mine");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field).toBeValid();
    expect(s().settings.herdrSession).toBe("mine");
  });

  it.each([
    ["Escape", () => userEvent.keyboard("{Escape}")],
    ["Done", () => userEvent.click(button("Done"))],
    ["another section", () => userEvent.click(tab("About"))],
  ])("names the field whose value was not saved after %s", async (_, leave) => {
    await openSection("Terminal");
    await replace("Herdr core session", "not valid!");
    await leave();
    expect(s().settings.herdrSession).toBe("agentpanel");
    expect(toasts()).toEqual(["Herdr core session wasn't changed. Use 1 to 32 letters, numbers, hyphens or underscores."]);
  });
});

describe("environment variables", () => {
  it("names the lines that are ignored", async () => {
    await openSection("Terminal");
    await userEvent.type(env(), "A=1\nB=2\nFOO");
    await userEvent.tab();
    expect(s().settings.terminalEnv).toBe("A=1\nB=2\nFOO");
    expect(screen.getByText("Line 3 isn't KEY=VALUE, so it's ignored.")).toBeInTheDocument();
    expect(env()).toHaveAccessibleDescription(/Line 3 isn't/);
    await userEvent.type(env(), "\n=x\nBAR");
    await userEvent.tab();
    expect(screen.getByText("Lines 3, 4 and 5 aren't KEY=VALUE, so they're ignored.")).toBeInTheDocument();
  });

  it("says to leave out export, beside the lines that are ignored", async () => {
    await openSection("Terminal");
    await userEvent.type(env(), "export A=1");
    await userEvent.tab();
    expect(env()).toHaveAccessibleDescription(/^Leave out "export" in line 1, or terminals don't get that variable\./);
    expect(s().settings.terminalEnv).toBe("export A=1");
    await userEvent.type(env(), "\nFOO\nexport B=2");
    await userEvent.tab();
    expect(env()).toHaveAccessibleDescription(
      /^Line 2 isn't KEY=VALUE, so it's ignored\. Leave out "export" in lines 1 and 3, or terminals don't get those variables\./,
    );
  });

  it("gets PATH from the login shell, in place of the one that was there", async () => {
    s().updateSettings({ terminalEnv: "PATH=/old\nA=1" });
    await openSection("Terminal");
    await userEvent.type(env(), "\nB=2");
    await userEvent.click(button("Import PATH from login shell"));
    await waitFor(() => expect(s().settings.terminalEnv).toBe("A=1\nB=2\nPATH=/login/bin"));
    expect(env()).toHaveValue("A=1\nB=2\nPATH=/login/bin");
    expect(screen.getByText("Imported PATH from your login shell.")).toBeInTheDocument();
  });

  it("keeps what is typed while PATH is on its way", async () => {
    let found!: (path: string) => void;
    vi.mocked(invoke).mockImplementation((command) => command === "detect_login_path"
      ? new Promise((resolve) => { found = resolve as typeof found; }) : Promise.resolve([]));
    await openSection("Terminal");
    await userEvent.click(button("Import PATH from login shell"));
    await userEvent.type(env(), "A=1");
    await act(async () => found("/login/bin"));
    expect(s().settings.terminalEnv).toBe("A=1\nPATH=/login/bin");
  });
});

describe("saved scrollback", () => {
  it("is cleared only after a yes", async () => {
    await openSection("Terminal");
    await userEvent.click(button("Clear saved scrollback"));
    expect(screen.getByRole("dialog", { name: "Clear saved scrollback?" })).toBeInTheDocument();
    await userEvent.click(button("Cancel"));
    expect(cleared()).toBe(0);
    await userEvent.click(button("Clear saved scrollback"));
    await userEvent.click(button("Clear"));
    await waitFor(() => expect(toasts()).toEqual(["Saved scrollback cleared."]));
    expect(cleared()).toBe(1);
  });

  it("says when it could not be cleared", async () => {
    vi.mocked(invoke).mockImplementation((command) => command === "scrollback_clear" ? Promise.reject("no folder") : Promise.resolve([]));
    await openSection("Terminal");
    await userEvent.click(button("Clear saved scrollback"));
    await userEvent.click(button("Clear"));
    await waitFor(() => expect(toasts()).toEqual(["Couldn't clear saved scrollback: no folder"]));
  });
});

it("still has every on/off setting, each saved at once", async () => {
  render(<Page />);
  for (const [section, name, key] of [
    ["Appearance", "Wrap long lines in Review", "wrapDiff"],
    ["Appearance", "Screen reader mode", "screenReaderMode"],
    ["Agents", "Name agent tabs automatically", "autoTabTitles"],
    ["Terminal", "Use PATH from your login shell", "syncLoginPath"],
    ["Terminal", "Remember terminal text between launches", "persistScrollback"],
    ["Terminal", "GPU acceleration", "webgl"],
    ["Notifications", "Agent notifications", "notifications"],
  ] as const) {
    await userEvent.click(tab(section));
    const box = screen.getByRole("checkbox", { name });
    const before = s().settings[key];
    expect((box as HTMLInputElement).checked).toBe(before);
    await userEvent.click(box);
    expect(s().settings[key]).toBe(!before);
  }
});

it("applies the theme and the font at once", async () => {
  render(<Page />);
  await userEvent.selectOptions(screen.getByLabelText("Theme"), "dracula");
  expect(s().settings.theme).toBe("dracula");
  await replace("Terminal font", "Menlo");
  expect(s().settings.fontFamily).toBe("Menlo");
});

describe("the command for a side pane", () => {
  const label = "Command for a side pane";
  const field = () => screen.getByLabelText(label);

  it("is off at first, and says what it does", async () => {
    await openSection("Terminal");
    expect(field()).toHaveValue("");
    expect(field()).toHaveAccessibleDescription(/first terminal you open in a local worktree.*second pane on the right.*again when AgentPanel restarts/);
  });

  it("is saved without the spaces around it, and can be cleared", async () => {
    await openSection("Terminal");
    await replace(label, "  quest-watch --all ");
    await userEvent.tab();
    expect(s().settings.sidePaneCommand).toBe("quest-watch --all");
    await userEvent.clear(field());
    await userEvent.tab();
    expect(s().settings.sidePaneCommand).toBe("");
  });

  it("refuses pasted text with a line break, says why and keeps what was there", async () => {
    await openSection("Terminal");
    await replace(label, "quest-watch");
    await userEvent.paste("one\ntwo");
    expect(screen.getByRole("alert")).toHaveTextContent("The command has to be on one line, without line breaks.");
    expect(field()).toBeInvalid();
    expect(field()).toHaveValue("quest-watch");
    await userEvent.tab();
    expect(s().settings.sidePaneCommand).toBe("quest-watch");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("takes a pasted line with its line break at the end", async () => {
    await openSection("Terminal");
    await userEvent.click(field());
    await userEvent.paste("quest-watch\n");
    await userEvent.tab();
    expect(s().settings.sidePaneCommand).toBe("quest-watch");
  });
});
