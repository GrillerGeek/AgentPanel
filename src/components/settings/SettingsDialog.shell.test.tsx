// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useState } from "react";
import { SettingsDialog } from "./SettingsDialog";
import { useStore } from "../../state/store";
import type { ShellInfo } from "../../types";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue([]) }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn().mockResolvedValue("0.4.0") }));
vi.mock("../../lib/updater", () => ({ runUpdateCheck: vi.fn().mockResolvedValue(undefined) }));

const MAC_SHELLS: ShellInfo[] = [
  { label: "Bash", path: "/bin/bash" },
  { label: "Zsh", path: "/bin/zsh" },
];
const WIN_SHELLS: ShellInfo[] = [
  { label: "PowerShell 7", path: "C:\\Program Files\\PowerShell\\7\\pwsh.exe" },
  {
    label: "Windows PowerShell",
    path: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  },
];

function mockShellList(list: ShellInfo[]) {
  vi.mocked(invoke).mockImplementation((cmd) =>
    Promise.resolve(cmd === "list_shells" ? list : cmd === "check_shell" ? null : []),
  );
}

function setShellSetting(shell: string) {
  useStore.setState((s) => ({ settings: { ...s.settings, shell } }));
}

afterEach(cleanup);
beforeEach(() => mockShellList([]));

describe("default shell setting", () => {
  it("defaults to the system-default sentinel, not a Windows-only executable", () => {
    // Fresh install (empty localStorage): the shell must be the empty sentinel so
    // the backend's platform-aware default_shell() picks $SHELL on macOS/Linux
    // and PowerShell on Windows. A hardcoded "powershell.exe" breaks macOS.
    expect(useStore.getState().settings.shell).toBe("");
  });
});

describe("SettingsDialog shell picker", () => {
  it("shows 'System default' selected when no shell is configured", async () => {
    setShellSetting("");
    mockShellList(MAC_SHELLS);
    render(<SettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
    await waitFor(() => expect(screen.getByRole("option", { name: "Zsh" })).toBeTruthy());
    const sysDefault = screen.getByRole("option", {
      name: /system default/i,
    }) as HTMLOptionElement;
    expect(sysDefault.selected).toBe(true);
    // No stray "Custom…" input pre-filled with a bogus executable.
    expect(screen.queryByPlaceholderText(/full path/i)).toBeNull();
  });

  it("still resolves a saved Windows shell to its detected entry", async () => {
    // Existing Windows users keep their concrete saved value and see it matched.
    setShellSetting("powershell.exe");
    mockShellList(WIN_SHELLS);
    render(<SettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("option", { name: "Windows PowerShell" }) as HTMLOptionElement)
          .selected,
      ).toBe(true),
    );
  });

  it("keeps the system-default sentinel when the path is left empty", async () => {
    setShellSetting("");
    mockShellList(MAC_SHELLS);
    render(<SettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
    await waitFor(() => expect(screen.getByRole("option", { name: "Zsh" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Shell"), { target: { value: "__custom__" } });
    await userEvent.type(screen.getByLabelText("Path to the shell"), "  ");
    await userEvent.tab();
    expect(useStore.getState().settings.shell).toBe("");
  });

  it("saves a concrete shell picked from the list", async () => {
    setShellSetting("");
    mockShellList(MAC_SHELLS);
    render(<SettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
    await waitFor(() => expect(screen.getByRole("option", { name: "Zsh" })).toBeTruthy());
    const select = (screen.getByRole("option", { name: "Zsh" }) as HTMLOptionElement)
      .closest("select") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "/bin/zsh" } });
    expect(useStore.getState().settings.shell).toBe("/bin/zsh");
  });

  it("saves a custom path, and shows it again next time", async () => {
    setShellSetting("");
    mockShellList(MAC_SHELLS);
    const { unmount } = render(<SettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
    await userEvent.selectOptions(screen.getByLabelText("Shell"), "Custom…");
    await userEvent.type(screen.getByLabelText("Path to the shell"), " /opt/fish {Enter}");
    await waitFor(() => expect(useStore.getState().settings.shell).toBe("/opt/fish"));
    unmount();
    render(<SettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
    expect(await screen.findByLabelText("Path to the shell")).toHaveValue("/opt/fish");
  });
});

describe("a typed path to the shell", () => {
  const shell = () => useStore.getState().settings.shell;
  const toasts = () => useStore.getState().toasts.map((t) => t.message);
  const field = () => screen.getByLabelText("Path to the shell");
  const checked = () => vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "check_shell").map(([, args]) => args);
  const NONE = "There is no program at this path.";
  const flush = () => act(async () => {});

  /** `check` gives what the app answers for a path: null if it is a program, or why not. */
  function mockCheck(check: (path: string) => Promise<string | null>) {
    vi.mocked(invoke).mockImplementation((cmd, args) =>
      cmd === "check_shell" ? check((args as { shell: string }).shell) : Promise.resolve(cmd === "list_shells" ? MAC_SHELLS : []));
  }
  /** Checks that wait until `answer` is called for their path. */
  function slowCheck() {
    const waiting = new Map<string, (reason: string | null) => void>();
    mockCheck((path) => new Promise((resolve) => waiting.set(path, resolve)));
    return (path: string, reason: string | null) => act(async () => waiting.get(path)!(reason));
  }
  function Page() {
    const [open, setOpen] = useState(true);
    return open ? <SettingsDialog onClose={() => setOpen(false)} /> : <button onClick={() => setOpen(true)}>Open</button>;
  }
  async function type(text: string) {
    await userEvent.clear(field());
    await userEvent.type(field(), text);
  }
  async function start(saved = "/opt/fish") {
    setShellSetting(saved);
    render(<StrictMode><Page /></StrictMode>);
    fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
    await screen.findByLabelText("Path to the shell");
  }
  beforeEach(() => {
    vi.mocked(invoke).mockClear();
    useStore.setState({ toasts: [] });
    useStore.getState().updateSettings({ terminalEnv: "" });
  });

  const leave: [string, () => Promise<unknown>][] = [
    ["Escape", () => userEvent.keyboard("{Escape}")],
    ["Done", () => userEvent.click(screen.getByRole("button", { name: "Done" }))],
    ["another section", () => userEvent.click(screen.getByRole("tab", { name: "About" }))],
  ];

  it("is not saved on blur when it is no program, and says why in place", async () => {
    mockCheck(async () => NONE);
    await start();
    await type("/opt/fi");
    await userEvent.tab();
    expect(await screen.findByRole("alert")).toHaveTextContent(NONE);
    expect(field()).toHaveValue("/opt/fi");
    expect(field()).toBeInvalid();
    expect(shell()).toBe("/opt/fish");
    expect(toasts()).toEqual([]);
  });

  it.each(leave)("is not saved after %s when it is no program, and a message names the field", async (_, go) => {
    mockCheck(async () => NONE);
    await start();
    await type("/opt/fi");
    await go();
    await waitFor(() => expect(toasts()).toEqual([`Path to the shell wasn't changed. ${NONE}`]));
    expect(shell()).toBe("/opt/fish");
  });

  it.each(leave)("is saved after %s when it is a program, even if the answer comes later", async (_, go) => {
    const answer = slowCheck();
    await start();
    await type(" /opt/nu ");
    await go();
    expect(shell()).toBe("/opt/fish");
    await answer("/opt/nu", null);
    expect(shell()).toBe("/opt/nu");
    expect(toasts()).toEqual([]);
    expect(checked()).toHaveLength(1);
  });

  it("is checked with the environment that terminals get", async () => {
    useStore.getState().updateSettings({ terminalEnv: "PATH=/opt/bin\nA=1" });
    mockCheck(async () => null);
    await start();
    await type("nu{Enter}");
    await waitFor(() => expect(shell()).toBe("nu"));
    expect(checked()).toEqual([{ shell: "nu", env: { PATH: "/opt/bin", A: "1" } }]);
  });

  it("can be emptied without a check", async () => {
    mockCheck(async () => NONE);
    await start();
    await userEvent.clear(field());
    await userEvent.tab();
    expect(shell()).toBe("");
    expect(checked()).toEqual([]);
  });

  it.each([["that is in the list", "/bin/zsh"], ["that is empty", ""]])("keeps the focus in the field after Enter on one %s", async (_, path) => {
    mockCheck(async () => null);
    await start();
    await userEvent.clear(field());
    await userEvent.type(field(), `${path}{Enter}`);
    await waitFor(() => expect(shell()).toBe(path));
    await flush();
    expect(field()).toHaveFocus();
    expect(field()).toHaveValue(path);
  });

  it("does not replace a newer one that was typed meanwhile", async () => {
    const answer = slowCheck();
    await start();
    await type("/opt/old");
    await userEvent.tab();
    await type("/opt/new");
    await userEvent.tab();
    await answer("/opt/new", null);
    await answer("/opt/old", null);
    expect(shell()).toBe("/opt/new");
    await type("/opt/bad");
    await userEvent.tab();
    await type("/opt/half");
    await answer("/opt/bad", NONE);
    expect(field()).toHaveValue("/opt/half");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not replace a newer one that was typed after Settings was opened again", async () => {
    const answer = slowCheck();
    await start();
    await type("/opt/old{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
    await screen.findByLabelText("Path to the shell");
    await type("/opt/new{Escape}");
    await answer("/opt/new", null);
    await answer("/opt/old", null);
    expect(shell()).toBe("/opt/new");
  });

  it.each(["System default", "Zsh"])("does not replace %s, picked from the list while the check runs", async (name) => {
    const answer = slowCheck();
    await start();
    await type("/opt/nu");
    await userEvent.selectOptions(screen.getByLabelText("Shell"), name);
    const picked = shell();
    expect(picked).not.toBe("/opt/fish");
    await answer("/opt/nu", null);
    expect(shell()).toBe(picked);
    expect(toasts()).toEqual([]);
  });

  it("is dropped without a message when one is picked from the list after it was refused", async () => {
    mockCheck(async () => NONE);
    await start();
    await type("/opt/fi");
    await userEvent.tab();
    await screen.findByRole("alert");
    await userEvent.selectOptions(screen.getByLabelText("Shell"), "Zsh");
    await flush();
    expect(shell()).toBe("/bin/zsh");
    expect(toasts()).toEqual([]);
    expect(checked()).toHaveLength(1);
  });

  it("is not saved when it can't be checked, and says so", async () => {
    mockCheck(() => Promise.reject("disk error"));
    await start();
    await type("/opt/nu");
    await userEvent.tab();
    expect(await screen.findByRole("alert")).toHaveTextContent("It couldn't be checked: disk error");
    expect(shell()).toBe("/opt/fish");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(toasts()).toEqual(["Path to the shell wasn't changed. It couldn't be checked: disk error"]));
  });

  it("is not saved when the check takes too long", async () => {
    const answer = slowCheck();
    await start();
    await type("/net/nu");
    vi.useFakeTimers();
    try {
      fireEvent.blur(field());
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(screen.getByRole("alert")).toHaveTextContent("It couldn't be checked: no answer after 10 seconds");
    } finally {
      vi.useRealTimers();
    }
    await answer("/net/nu", null);
    expect(shell()).toBe("/opt/fish");
  });
});
