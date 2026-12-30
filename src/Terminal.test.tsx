// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ mac: false, state: {} as any, term: {} as any, open: vi.fn(), initial: vi.fn(), factory: vi.fn(), invoke: vi.fn(), output: undefined as any, failure: undefined as any, report: undefined as any, exit: undefined as any }));
vi.mock("./state/store", () => ({ useStore: Object.assign((selector: any) => selector(mocks.state), { getState: () => mocks.state }) }));
vi.mock("./lib/terminalRenderer/xtermRenderer", () => ({ createXtermRenderer: mocks.factory }));
vi.mock("./lib/terminalRuntime", () => ({ openTerminal: mocks.open, startInitialCommand: mocks.initial }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async (_: string, listener: any) => { mocks.exit = listener; return vi.fn(); }) }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ readText: vi.fn(), writeText: vi.fn() }));
vi.mock("./lib/platform", () => ({ get IS_MAC() { return mocks.mac; }, IS_WINDOWS: false }));
vi.mock("./state/agentRuntime", async (original) => {
  const real = await original<typeof import("./state/agentRuntime")>();
  return { ...real, markAgentPane: vi.fn(real.markAgentPane), noteInput: vi.fn(real.noteInput) };
});
import { Dialog } from "./components/Dialog";
import { TerminalPane } from "./Terminal";
import { agentCommand, agentName, forgetPane, isAgentPane, isPaneBusy, isUntouched, markAgentPane, noteInput, snapshotStates, submittedAt, takeReportedDone } from "./state/agentRuntime";
import { PROGRAM_STATUS_SUPPORT } from "./lib/programStatus";
import { bracketedPaste, focusPane, pasteToPane, runInPane } from "./lib/paneWriters";
import { focusActiveTerminal } from "./lib/focusRegions";
import { livePaneIds, snapshotAll } from "./lib/scrollbackRegistry";
const connection = () => ({ id: 10, created: true, write: vi.fn(async () => {}), resize: vi.fn(async () => {}), dispose: vi.fn(async () => {}) });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1)); vi.stubGlobal("cancelAnimationFrame", vi.fn());
  mocks.state = { settings: { shell: "/bin/sh", terminalEnv: "", syncLoginPath: false, pathSyncHintShown: true, theme: "tokyo-night", webgl: true, fontFamily: "Menlo", fontSize: 14, persistScrollback: true, agentCommands: ["claude"] },
    setPaneSession: vi.fn(), inheritTabTitle: vi.fn(), pushToast: vi.fn(), updateSettings: vi.fn(), dismissStopped: vi.fn(), restartAgent: vi.fn(), terminals: [{ panes: [{ id: "pane" }] }], confirmState: null };
  mocks.term = { cols: 80, rows: 24, capabilities: { styledHistory: "supported" }, write: vi.fn(), whenIdle: vi.fn(async () => {}), fit: vi.fn(), paste: vi.fn(),
    getSelection: vi.fn(() => ({ status: "supported", value: "" })), hasSelection: vi.fn(() => false), clearSelection: vi.fn(), setKeyHandler: vi.fn(), isMouseTracking: vi.fn(() => false),
    onData: vi.fn(() => ({ dispose: vi.fn() })), onTitleChange: vi.fn(() => ({ dispose: vi.fn() })),
    onProgramStatus: vi.fn((listener) => { mocks.report = listener; return { dispose: vi.fn() }; }),
    onError: vi.fn((listener) => { mocks.failure = listener; return { dispose: vi.fn() }; }),
    restoreStyledHistory: vi.fn(async (data: string) => { mocks.term.write(data); await mocks.term.whenIdle(); return { status: "supported", value: undefined }; }),
    serializeStyledHistory: vi.fn(() => ({ status: "supported", value: "\x1b[31mhistory" })), setAppearance: vi.fn(), setVisibility: vi.fn(), search: vi.fn(), clearSearch: vi.fn(), focus: vi.fn(), dispose: vi.fn() };
  mocks.factory.mockReturnValue(mocks.term); mocks.invoke.mockImplementation(async (command: string) => command === "scrollback_load" ? "saved ANSI" : undefined);
  mocks.open.mockImplementation(async (options) => { mocks.output = options.output; return connection(); }); mocks.initial.mockResolvedValue(true);
});
afterEach(() => { cleanup(); forgetPane("pane"); vi.unstubAllGlobals(); });
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
describe("TerminalPane renderer boundary", () => {
  it("finishes saved ANSI and restore banner before capture registration and shell spawn", async () => {
    let parsed!: () => void; mocks.term.whenIdle.mockReturnValue(new Promise<void>((resolve) => { parsed = resolve; }));
    render(<TerminalPane paneId="pane" initialCommand="launch" />); await settle();
    expect(mocks.term.write.mock.calls.map(([value]: any[]) => value)).toEqual(["saved ANSI"]);
    expect(mocks.open).not.toHaveBeenCalled(); expect(livePaneIds()).toEqual([]);
    await act(async () => { parsed(); }); await settle();
    expect(mocks.open).toHaveBeenCalledOnce(); expect(livePaneIds()).toEqual(["pane"]); expect(mocks.initial).toHaveBeenCalledWith(expect.anything(), "launch");
    expect(snapshotAll()).toEqual([{ paneId: "pane", data: "\x1b[31mhistory" }]);
  });
  it("live appearance, theme and visibility changes preserve renderer and attachment", async () => {
    const view = render(<TerminalPane paneId="pane" active />); await settle();
    mocks.state.settings.fontSize = 18; mocks.state.settings.theme = "dracula";
    view.rerender(<TerminalPane paneId="pane" active={false} />); await settle();
    expect(mocks.factory).toHaveBeenCalledOnce(); expect(mocks.open).toHaveBeenCalledOnce();
    expect(mocks.term.setAppearance).toHaveBeenCalledWith(expect.objectContaining({ fontSize: 18 }));
    expect(mocks.term.setVisibility).toHaveBeenLastCalledWith(false, true);
  });
  it("follows screen reader mode without a remount, and only while its tab is shown", async () => {
    mocks.state.settings.screenReaderMode = true;
    const view = render(<TerminalPane paneId="pane" active />); await settle();
    expect(mocks.factory.mock.calls[0][1]).toMatchObject({ screenReaderMode: true });
    const last = () => mocks.term.setAppearance.mock.calls.map(([a]: any[]) => a).filter((a: any) => "screenReaderMode" in a).at(-1).screenReaderMode;
    view.rerender(<TerminalPane paneId="pane" active={false} />); expect(last()).toBe(false);
    view.rerender(<TerminalPane paneId="pane" active />); expect(last()).toBe(true);
    mocks.state.settings.screenReaderMode = false;
    view.rerender(<TerminalPane paneId="pane" active />); expect(last()).toBe(false);
    expect(mocks.factory).toHaveBeenCalledOnce();
  });
  it("does not register or save an unsupported history result", async () => {
    mocks.term.capabilities.styledHistory = "unsupported";
    mocks.term.serializeStyledHistory.mockReturnValue({ status: "unsupported", reason: "no replayable ANSI" });
    const view = render(<TerminalPane paneId="pane" />); await settle(); expect(livePaneIds()).toEqual([]);
    view.unmount(); expect(mocks.invoke.mock.calls.filter(([command]: any[]) => command === "scrollback_save")).toEqual([]);
  });
  it("handles fatal parse failure before open resolves by detaching the eventual attachment without initial command", async () => {
    let opened!: (value: any) => void; const session = connection();
    mocks.open.mockImplementation(() => new Promise((resolve) => { opened = resolve; }));
    render(<TerminalPane paneId="pane" initialCommand="do-not-replay" />); await settle();
    act(() => { mocks.failure(new Error("parse failed during open")); });
    await act(async () => { opened(session); }); await settle();
    expect(session.dispose).toHaveBeenCalledExactlyOnceWith(false); expect(mocks.initial).not.toHaveBeenCalled(); expect(mocks.state.setPaneSession).not.toHaveBeenCalled();
  });
  it("preserves the archive and blocks spawn/registration/cleanup saves when explicit replay fails", async () => {
    mocks.term.restoreStyledHistory.mockResolvedValue({ status: "unsupported", reason: "bad saved grid" });
    const view = render(<TerminalPane paneId="pane" initialCommand="never-start" />); await settle();
    expect(view.getByRole("alert").textContent).toContain("saved archive was preserved"); expect(view.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(mocks.open).not.toHaveBeenCalled(); expect(mocks.initial).not.toHaveBeenCalled(); expect(livePaneIds()).toEqual([]);
    expect(mocks.term.write).not.toHaveBeenCalled(); view.unmount();
    expect(mocks.term.serializeStyledHistory).not.toHaveBeenCalled(); expect(mocks.invoke.mock.calls.filter(([command]: any[]) => command === "scrollback_save")).toEqual([]);
  });
  it("opens transport once at the final replay dimensions after the success banner", async () => {
    mocks.term.restoreStyledHistory.mockImplementation(async () => { mocks.term.cols = 96; mocks.term.rows = 32; return { status: "supported", value: undefined }; });
    render(<TerminalPane paneId="pane" />); await settle();
    expect(mocks.open).toHaveBeenCalledOnce(); expect(mocks.open.mock.calls[0][0]).toMatchObject({ rows: 32, cols: 96 });
    expect(mocks.term.write).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("restored from your last session"));
  });
  it("retries from the button after a failed restore", async () => {
    mocks.term.restoreStyledHistory.mockResolvedValueOnce({ status: "unsupported", reason: "bad saved grid" });
    const view = render(<TerminalPane paneId="pane" />); await settle();
    const retry = view.getByRole("button", { name: "Retry" }); expect(retry).toHaveClass("btn");
    fireEvent.click(retry); await settle();
    expect(mocks.open).toHaveBeenCalledOnce(); expect(view.queryByRole("alert")).toBeNull();
  });
  it("reconnects a Herdr terminal from the button", async () => {
    mocks.open.mockRejectedValueOnce("core unavailable");
    const view = render(<TerminalPane paneId="pane" runtime={{ kind: "herdr", executable: "hc", session: "work" } as any} />); await settle();
    const reconnect = view.getByRole("button", { name: "Reconnect" }); expect(reconnect).toHaveClass("btn");
    fireEvent.click(reconnect); await settle();
    expect(mocks.open).toHaveBeenCalledTimes(2); expect(view.queryByRole("button", { name: "Reconnect" })).toBeNull();
  });
  it("knows whether bracketed paste is on, and turns off what saved text left on", async () => {
    render(<TerminalPane paneId="pane" />); await settle();
    mocks.term.isBracketedPaste = vi.fn(() => true); expect(bracketedPaste("pane")).toBe(true);
    expect(bracketedPaste("other")).toBeUndefined();
    expect(mocks.term.write.mock.calls.map(([value]: any[]) => value).join("")).toMatch(/saved ANSI[^]*\x1b\[\?2004l/);
  });
  it("takes pasted text and the focus from the app, but no text once the connection is lost", async () => {
    render(<TerminalPane paneId="pane" runtime={{ kind: "herdr", executable: "hc", session: "work" } as any} />); await settle();
    expect(pasteToPane("pane", "review")).toBe(true); expect(mocks.term.paste).toHaveBeenCalledExactlyOnceWith("review");
    focusPane("pane"); expect(mocks.term.focus).toHaveBeenCalledOnce();
    mocks.state.confirmState = { message: "Close?" }; expect(pasteToPane("pane", "review")).toBe(false); mocks.state.confirmState = null;
    act(() => { mocks.open.mock.calls[0][0].disconnected("core went away"); });
    expect(pasteToPane("pane", "review")).toBe(false); expect(mocks.term.paste).toHaveBeenCalledOnce();
  });
  it("finds text with the keys and the named buttons, and returns the focus to the terminal", async () => {
    const view = render(<TerminalPane paneId="pane" />); await settle();
    const openFind = () => act(() => { mocks.term.setKeyHandler.mock.calls[0][0](new KeyboardEvent("keydown", { key: "f", ctrlKey: true })); });
    openFind();
    const input = view.getByPlaceholderText("Find in terminal"); expect(input).toHaveFocus();
    for (const [name, keys] of [["Previous match", "Shift+Enter"], ["Next match", "Enter"], ["Close find", "Escape"]]) {
      expect(view.getByRole("button", { name })).toHaveAttribute("aria-keyshortcuts", keys);
    }
    await userEvent.type(input, "err"); expect(mocks.term.search).toHaveBeenLastCalledWith("err", false);
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}"); expect(mocks.term.search).toHaveBeenLastCalledWith("err", true);
    await userEvent.keyboard("{Enter}"); expect(mocks.term.search).toHaveBeenLastCalledWith("err", false);
    await userEvent.click(view.getByRole("button", { name: "Previous match" })); expect(mocks.term.search).toHaveBeenLastCalledWith("err", true);
    await userEvent.click(view.getByRole("button", { name: "Next match" })); expect(mocks.term.search).toHaveBeenLastCalledWith("err", false);
    expect(view.container.querySelector(".term-search")).not.toHaveTextContent(/[↑↓✕]/);
    mocks.term.focus.mockClear();
    await userEvent.click(view.getByRole("button", { name: "Close find" }));
    expect(view.queryByPlaceholderText("Find in terminal")).toBeNull(); expect(mocks.term.clearSearch).toHaveBeenCalledOnce(); expect(mocks.term.focus).toHaveBeenCalledOnce();
    openFind(); await userEvent.keyboard("{Escape}");
    expect(view.queryByPlaceholderText("Find in terminal")).toBeNull(); expect(mocks.term.focus).toHaveBeenCalledTimes(2);
  });
  it("can be focused as the active terminal for as long as it is there, also after a reconnect", async () => {
    mocks.state.terminals = [{ id: "t1", panes: [{ id: "pane" }] }]; mocks.state.activeTabId = "t1";
    mocks.open.mockRejectedValueOnce("core unavailable");
    const view = render(<TerminalPane paneId="pane" runtime={{ kind: "herdr", executable: "hc", session: "work" } as any} />); await settle();
    fireEvent.click(view.getByRole("button", { name: "Reconnect" })); await settle();
    mocks.term.focus.mockClear();
    expect(focusActiveTerminal()).toBe(true); expect(mocks.term.focus).toHaveBeenCalledOnce();
    view.unmount(); expect(focusActiveTerminal()).toBe(false);
  });
  it("focuses Retry instead of a terminal that failed, and the terminal again once retried", async () => {
    mocks.state.terminals = [{ id: "t1", panes: [{ id: "pane" }] }]; mocks.state.activeTabId = "t1";
    mocks.term.restoreStyledHistory.mockResolvedValueOnce({ status: "unsupported", reason: "bad saved grid" });
    const view = render(<TerminalPane paneId="pane" />); await settle();
    expect(focusActiveTerminal()).toBe(true); expect(mocks.term.focus).not.toHaveBeenCalled();
    const retry = view.getByRole("button", { name: "Retry" }); expect(retry).toHaveFocus();
    fireEvent.click(retry); await settle();
    expect(view.queryByRole("alert")).toBeNull(); expect(mocks.term.focus).toHaveBeenCalledOnce();
  });
  it("gives the focus back to Retry when that fails again, unless it has left the terminal", async () => {
    mocks.term.restoreStyledHistory.mockResolvedValue({ status: "unsupported", reason: "bad saved grid" });
    const field = document.createElement("textarea");
    mocks.term.focus.mockImplementation(() => field.focus());
    const view = render(<><TerminalPane paneId="pane" /><button>Elsewhere</button></>); await settle();
    view.container.querySelector(".terminal-pane")!.append(field);
    const retry = () => view.getByRole("button", { name: "Retry" });
    act(() => retry().focus());
    fireEvent.click(retry()); expect(field).toHaveFocus(); await settle();
    expect(retry()).toHaveFocus();
    fireEvent.click(retry()); act(() => view.getByText("Elsewhere").focus()); await settle();
    expect(retry()).toBeInTheDocument(); expect(view.getByText("Elsewhere")).toHaveFocus();
  });
  it("leaves the focus in a terminal that connected after Retry and is lost later", async () => {
    const field = document.createElement("textarea");
    mocks.term.focus.mockImplementation(() => field.focus());
    mocks.open.mockRejectedValueOnce("core unavailable");
    const view = render(<TerminalPane paneId="pane" runtime={{ kind: "herdr", executable: "hc", session: "work" } as any} />); await settle();
    view.container.querySelector(".terminal-pane")!.append(field);
    const reconnect = () => view.getByRole("button", { name: "Reconnect" });
    act(() => reconnect().focus());
    fireEvent.click(reconnect()); await settle();
    act(() => { mocks.open.mock.calls[1][0].disconnected("core went away"); });
    expect(reconnect()).toBeInTheDocument(); expect(field).toHaveFocus();
  });
  it("waits for an open dialog to close before it takes the focus", async () => {
    mocks.state.terminals = [{ id: "t1", panes: [{ id: "other" }, { id: "pane" }] }]; mocks.state.activeTabId = "t1";
    const page = (open: boolean) => <><TerminalPane paneId="pane" />{open && <Dialog title="Question" onClose={() => {}}>?</Dialog>}</>;
    const view = render(page(true)); await settle();
    focusPane("pane");
    expect(view.getByRole("dialog")).toHaveFocus(); expect(mocks.term.focus).not.toHaveBeenCalled();
    view.rerender(page(false));
    expect(mocks.term.focus).toHaveBeenCalledOnce();
  });
  it("focuses the pane of a split that last had the focus when its tab is shown again", async () => {
    const frames: (() => void)[] = []; vi.stubGlobal("requestAnimationFrame", vi.fn((run: () => void) => frames.push(run)));
    mocks.state.terminals = [{ id: "t1", panes: [{ id: "left" }, { id: "right" }] }]; mocks.state.activeTabId = "t1";
    const [left, right] = [vi.fn(), vi.fn()];
    mocks.factory.mockReturnValueOnce({ ...mocks.term, focus: left }).mockReturnValueOnce({ ...mocks.term, focus: right });
    const split = (active: boolean) => <><TerminalPane paneId="left" active={active} autoFocus={active} /><TerminalPane paneId="right" active={active} /></>;
    const view = render(split(true)); await settle();
    frames.splice(0).forEach((run) => run()); expect(left).toHaveBeenCalledOnce(); expect(right).not.toHaveBeenCalled();
    fireEvent.focusIn(view.container.querySelector("[data-pane=right]")!);
    view.rerender(split(false)); view.rerender(split(true));
    frames.splice(0).forEach((run) => run()); expect(right).toHaveBeenCalledOnce(); expect(left).toHaveBeenCalledOnce();
  });
  it("follows a changed find shortcut in a terminal that is already open", async () => {
    const view = render(<TerminalPane paneId="pane" />); await settle();
    const press = (key: string) => act(() => mocks.term.setKeyHandler.mock.calls[0][0](new KeyboardEvent("keydown", { key, ctrlKey: true })));
    mocks.state.settings = { ...mocks.state.settings, shortcuts: { find: "Ctrl+K" } };
    press("f"); expect(view.queryByPlaceholderText("Find in terminal")).toBeNull();
    press("k"); expect(view.getByPlaceholderText("Find in terminal")).toBeInTheDocument();
  });
  it("keeps a held Escape that closed find from the program", async () => {
    const view = render(<TerminalPane paneId="pane" />); await settle();
    act(() => { mocks.term.setKeyHandler.mock.calls[0][0](new KeyboardEvent("keydown", { key: "f", ctrlKey: true })); });
    fireEvent.keyDown(view.getByPlaceholderText("Find in terminal"), { key: "Escape" });
    const terminal = view.container.querySelector(".terminal-pane")!;
    expect(fireEvent.keyDown(terminal, { key: "Escape", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(terminal, { key: "Escape" })).toBe(true);
  });
  it("marks the pane as an agent only when its command was started", async () => {
    const view = render(<TerminalPane paneId="pane" initialCommand="claude" />); await settle();
    expect(markAgentPane).toHaveBeenCalledExactlyOnceWith("pane", "claude");
    view.unmount(); vi.mocked(markAgentPane).mockClear();
    mocks.initial.mockResolvedValue(false);
    render(<TerminalPane paneId="pane" initialCommand="claude" />); await settle();
    expect(mocks.initial).toHaveBeenCalledTimes(2); expect(markAgentPane).not.toHaveBeenCalled();
  });
  it("does not mark a pane that closed while its command was being sent", async () => {
    let started!: (value: boolean) => void; mocks.initial.mockReturnValue(new Promise((resolve) => { started = resolve; }));
    const view = render(<TerminalPane paneId="pane" initialCommand="claude" />); await settle();
    view.unmount(); await act(async () => { started(true); });
    expect(markAgentPane).not.toHaveBeenCalled();
  });
  it("still knows the agent after a Herdr terminal reconnects, until its pane closes", async () => {
    const view = render(<TerminalPane paneId="pane" initialCommand="claude" runtime={{ kind: "herdr", executable: "hc", session: "work" } as any} />); await settle();
    mocks.term.onData.mock.calls[0][0]("hi\r");
    const sent = submittedAt("pane"); expect(sent).toEqual(expect.any(Number));
    act(() => { mocks.open.mock.calls[0][0].disconnected("connection lost"); });
    mocks.initial.mockResolvedValue(false); // the program is already there
    fireEvent.click(view.getByRole("button", { name: "Reconnect" })); await settle();
    expect(mocks.open).toHaveBeenCalledTimes(2); expect(markAgentPane).toHaveBeenCalledOnce();
    expect(isAgentPane("pane")).toBe(true); expect(agentCommand("pane")).toBe("claude"); expect(submittedAt("pane")).toBe(sent);
    mocks.state.terminals = []; view.unmount();
    expect(isAgentPane("pane")).toBe(false);
  });
  it("passes on that Herdr called an agent done, which looks idle", async () => {
    render(<TerminalPane paneId="pane" runtime={{ kind: "herdr", executable: "hc", session: "work" } as any} />); await settle();
    const { status } = mocks.open.mock.calls[0][0];
    status("working"); expect(snapshotStates(Date.now()).pane).toBe("running");
    status("done"); expect(snapshotStates(Date.now()).pane).toBe("idle"); expect(takeReportedDone("pane")).toBeDefined();
  });
  it("forgets the agent when a local terminal starts a new shell", async () => {
    const view = render(<TerminalPane paneId="pane" initialCommand="claude" />); await settle();
    mocks.term.onData.mock.calls[0][0]("hi\r"); expect(isAgentPane("pane")).toBe(true);
    mocks.initial.mockResolvedValue(false);
    act(() => { mocks.failure(new Error("parse failed")); });
    fireEvent.click(view.getByRole("button", { name: "Retry" })); await settle();
    expect(mocks.open).toHaveBeenCalledTimes(2);
    expect(isAgentPane("pane")).toBe(false); expect(agentCommand("pane")).toBeUndefined(); expect(submittedAt("pane")).toBeUndefined();
  });
  it("follows typing that reaches the terminal, and none that a question blocks", async () => {
    render(<TerminalPane paneId="pane" />); await settle();
    const send = mocks.term.onData.mock.calls[0][0];
    mocks.state.confirmState = { message: "Close?" }; send("x");
    expect(noteInput).not.toHaveBeenCalled();
    mocks.state.confirmState = null; send("claude\r");
    expect(noteInput).toHaveBeenCalledExactlyOnceWith("pane", "claude\r", ["claude"], expect.any(Number));
  });
  it("answers the status query, and does not count the answer as typing", async () => {
    render(<TerminalPane paneId="pane" />); await settle();
    const session = await mocks.open.mock.results[0].value;
    mocks.report("?");
    expect(session.write).toHaveBeenCalledExactlyOnceWith(PROGRAM_STATUS_SUPPORT); expect(noteInput).not.toHaveBeenCalled();
  });
  it("follows the state a local program reports, and sends nothing back", async () => {
    render(<TerminalPane paneId="pane" />); await settle();
    const session = await mocks.open.mock.results[0].value;
    mocks.output(btoa("x"), vi.fn()); mocks.report("state=blocked:app=demo");
    expect(snapshotStates(Date.now()).pane).toBe("awaiting"); expect(agentName("pane")).toBe("demo");
    mocks.report("state=working:id=t1"); mocks.report("state=nonsense");
    expect(snapshotStates(Date.now()).pane).toBe("awaiting");
    mocks.report("state=done"); expect(takeReportedDone("pane")).toBeDefined();
    mocks.report("state=clear"); expect(isAgentPane("pane")).toBe(false);
    expect(session.write).not.toHaveBeenCalled();
  });
  it("listens for reports only after the saved text is back", async () => {
    let parsed!: () => void; mocks.term.whenIdle.mockReturnValue(new Promise<void>((resolve) => { parsed = resolve; }));
    render(<TerminalPane paneId="pane" />); await settle();
    expect(mocks.term.write).toHaveBeenCalled(); expect(mocks.term.onProgramStatus).not.toHaveBeenCalled();
    await act(async () => { parsed(); }); await settle();
    expect(mocks.term.onProgramStatus).toHaveBeenCalledOnce();
  });
  it("keeps a report that xterm reads at once after a long silence", async () => {
    render(<TerminalPane paneId="pane" />); await settle();
    const start = Date.now(); const now = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      mocks.output(btoa("x"), vi.fn()); mocks.report("state=working");
      now.mockReturnValue(start + 90_000);
      mocks.term.write.mockImplementationOnce(() => mocks.report("state=working")); // xterm does this after a key press
      mocks.output(btoa("y"), vi.fn());
      expect(snapshotStates(start + 95_000).pane).toBe("running");
    } finally { now.mockRestore(); }
  });
  it("leaves the reports in a Herdr terminal to Herdr", async () => {
    render(<TerminalPane paneId="pane" runtime={{ kind: "herdr", executable: "hc", session: "work" } as any} />); await settle();
    expect(mocks.open).toHaveBeenCalledOnce(); expect(mocks.term.onProgramStatus).not.toHaveBeenCalled();
  });
  it("runs a command in its own shell while that is connected, and focuses the terminal", async () => {
    let opened!: (value: any) => void; const session = connection();
    mocks.open.mockImplementation(() => new Promise((resolve) => { opened = resolve; }));
    const view = render(<TerminalPane paneId="pane" />); await settle();
    expect(runInPane("pane", "claude")).toBe(false);
    await act(async () => { opened(session); }); await settle();
    expect(runInPane("pane", "claude --verbose")).toBe(true);
    expect(session.write).toHaveBeenCalledExactlyOnceWith("claude --verbose\r"); expect(mocks.term.focus).toHaveBeenCalledOnce();
    act(() => { mocks.exit({ payload: { sessionId: 10, code: 0 } }); });
    expect(runInPane("pane", "claude")).toBe(false);
    view.unmount(); expect(session.write).toHaveBeenCalledOnce();
  });
  it("is untouched once its shell is there, until a command runs in it", async () => {
    mocks.invoke.mockResolvedValue(""); // nothing was saved
    let opened!: (value: any) => void;
    mocks.open.mockImplementation(() => new Promise((resolve) => { opened = resolve; }));
    render(<TerminalPane paneId="pane" />); await settle();
    expect(isUntouched("pane")).toBe(false);
    await act(async () => { opened(connection()); }); await settle();
    expect(isUntouched("pane")).toBe(true);
    runInPane("pane", "ls"); expect(isUntouched("pane")).toBe(false);
  });
  it("is never untouched in a Herdr terminal, connected or not", async () => {
    mocks.invoke.mockResolvedValue("");
    render(<TerminalPane paneId="pane" runtime={{ kind: "herdr", executable: "hc", session: "work" } as any} />);
    expect(isUntouched("pane")).toBe(false);
    await settle();
    expect(mocks.state.setPaneSession).toHaveBeenCalledOnce(); // connected
    expect(isUntouched("pane")).toBe(false);
  });
  it("is not untouched with restored text", async () => {
    render(<TerminalPane paneId="pane" />); await settle();
    expect(mocks.open).toHaveBeenCalledOnce(); expect(isUntouched("pane")).toBe(false);
  });
  it("is not untouched while its own command is being sent", async () => {
    mocks.invoke.mockResolvedValue(""); mocks.initial.mockReturnValue(new Promise(() => {}));
    render(<TerminalPane paneId="pane" initialCommand="claude" />); await settle();
    expect(mocks.initial).toHaveBeenCalledOnce(); expect(isUntouched("pane")).toBe(false);
  });
  it("types a startup command into its new shell after the restored text, without taking it for an agent", async () => {
    render(<TerminalPane paneId="pane" startupCommand="quest-watch" />); await settle();
    expect(mocks.initial).toHaveBeenCalledExactlyOnceWith(await mocks.open.mock.results[0].value, "quest-watch");
    expect(mocks.initial.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.term.write.mock.invocationCallOrder.at(-1));
    expect(markAgentPane).not.toHaveBeenCalled(); expect(isUntouched("pane")).toBe(false);
    mocks.output(btoa("quest 3/7"), vi.fn()); mocks.report("state=working:app=quest-watch");
    expect(isAgentPane("pane")).toBe(false); expect(snapshotStates(Date.now()).pane).toBe("idle"); expect(isPaneBusy("pane", Date.now())).toBe(false);
  });
  it("runs a startup command again in the new shell after Retry", async () => {
    const view = render(<TerminalPane paneId="pane" startupCommand="quest-watch" />); await settle();
    act(() => { mocks.failure(new Error("parse failed")); });
    fireEvent.click(view.getByRole("button", { name: "Retry" })); await settle();
    expect(mocks.initial).toHaveBeenCalledTimes(2); expect(mocks.initial).toHaveBeenLastCalledWith(await mocks.open.mock.results[1].value, "quest-watch");
  });
  it("does not type a startup command again into a Herdr program that still runs", async () => {
    mocks.initial.mockImplementation((await vi.importActual<typeof import("./lib/terminalRuntime")>("./lib/terminalRuntime")).startInitialCommand);
    const [first, second] = [connection(), { ...connection(), created: false }];
    mocks.open.mockResolvedValueOnce(first).mockImplementationOnce(async (options) => { mocks.output = options.output; return second; });
    const view = render(<TerminalPane paneId="pane" startupCommand="quest-watch" runtime={{ kind: "herdr", executable: "hc", session: "work" } as any} />); await settle();
    expect(first.write).toHaveBeenCalledExactlyOnceWith("quest-watch\r");
    act(() => { mocks.open.mock.calls[0][0].disconnected("connection lost"); });
    fireEvent.click(view.getByRole("button", { name: "Reconnect" })); await settle();
    expect(mocks.open).toHaveBeenCalledTimes(2); expect(second.write).not.toHaveBeenCalled(); expect(first.write).toHaveBeenCalledOnce();
    mocks.output(btoa("quest 3/7"), vi.fn()); expect(isPaneBusy("pane", Date.now())).toBe(false);
  });
  it("types no startup command after a restart when the saved Herdr program still runs", async () => {
    mocks.initial.mockImplementation((await vi.importActual<typeof import("./lib/terminalRuntime")>("./lib/terminalRuntime")).startInitialCommand);
    const session = { ...connection(), created: false };
    mocks.open.mockResolvedValueOnce(session);
    const runtime = { kind: "herdr", executable: "hc", session: "work", key: "k", binding: { coreId: "core", address: "t7" } } as const;
    render(<TerminalPane paneId="pane" startupCommand="quest-watch" runtime={runtime} />); await settle();
    expect(mocks.open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ runtime }));
    expect(mocks.state.setPaneSession).toHaveBeenCalledExactlyOnceWith("pane", 10); // connected
    expect(session.write).not.toHaveBeenCalled();
  });
  it("keeps the focus on the left while a startup command starts on the right", async () => {
    const frames: (() => void)[] = []; vi.stubGlobal("requestAnimationFrame", vi.fn((run: () => void) => frames.push(run)));
    mocks.state.terminals = [{ id: "t1", panes: [{ id: "left" }, { id: "right" }] }]; mocks.state.activeTabId = "t1";
    const [left, right] = [vi.fn(), vi.fn()];
    mocks.factory.mockReturnValueOnce({ ...mocks.term, focus: left }).mockReturnValueOnce({ ...mocks.term, focus: right });
    let connected!: (value: any) => void;
    mocks.open.mockResolvedValueOnce(connection()).mockImplementationOnce(() => new Promise((resolve) => { connected = resolve; }));
    render(<><TerminalPane paneId="left" active autoFocus /><TerminalPane paneId="right" active startupCommand="quest-watch" /></>); await settle();
    frames.splice(0).forEach((run) => run());
    await act(async () => { connected(connection()); }); await settle(); frames.splice(0).forEach((run) => run());
    expect(mocks.initial).toHaveBeenCalledWith(expect.anything(), "quest-watch");
    expect(left).toHaveBeenCalledOnce(); expect(right).not.toHaveBeenCalled();
  });
  it("shows the PATH hint once when two panes start together", async () => {
    mocks.mac = true; mocks.state.settings.pathSyncHintShown = false;
    mocks.state.updateSettings.mockImplementation((change: object) => { mocks.state.settings = { ...mocks.state.settings, ...change }; });
    try { render(<><TerminalPane paneId="left" /><TerminalPane paneId="right" /></>); await settle(); }
    finally { mocks.mac = false; }
    expect(mocks.state.pushToast).toHaveBeenCalledOnce();
  });
  it("offers a stopped agent once the shell is there, and says whether the text is history", async () => {
    mocks.state.terminals = [{ panes: [{ id: "pane", stopped: true, lastAgentCommand: "claude" }] }];
    let opened!: (value: any) => void;
    mocks.open.mockImplementation(() => new Promise((resolve) => { opened = resolve; }));
    const view = render(<TerminalPane paneId="pane" />); await settle();
    const start = view.getByRole("button", { name: "Start claude again" });
    expect(view.getByRole("status")).toHaveTextContent("The text above is history."); expect(start).toBeDisabled();
    // After the terminal in the page, not over it.
    expect(view.container.querySelector(".terminal-pane")!.nextElementSibling).toContainElement(start);
    await act(async () => { opened(connection()); }); await settle();
    expect(start).toBeEnabled(); expect(isAgentPane("pane")).toBe(false);
    act(() => { mocks.exit({ payload: { sessionId: 10, code: 0 } }); });
    expect(start).toBeDisabled();
  });
  it.each([
    ["the setting is off", () => { mocks.state.settings.persistScrollback = false; }],
    ["nothing was saved", () => { mocks.invoke.mockResolvedValue(""); }],
    ["the restore failed", () => { mocks.term.restoreStyledHistory.mockResolvedValue({ status: "unsupported", reason: "bad saved grid" }); }],
  ])("does not call the text history when %s", async (_, prepare) => {
    mocks.state.terminals = [{ panes: [{ id: "pane", stopped: true, lastAgentCommand: "claude" }] }];
    prepare();
    const view = render(<TerminalPane paneId="pane" />); await settle();
    expect(view.getByRole("status").textContent).toBe("claude stopped when AgentPanel closed.");
  });
  it("dismisses the offer on typing, not on focus, the mouse or automatic replies", async () => {
    render(<TerminalPane paneId="pane" />); await settle();
    const send = mocks.term.onData.mock.calls[0][0];
    send("\x1b[I"); send("\x1b[<0;5;5M"); send("\x1b[?1;2c");
    expect(mocks.state.dismissStopped).not.toHaveBeenCalled();
    send("l"); expect(mocks.state.dismissStopped).toHaveBeenCalledExactlyOnceWith("pane");
  });
  it("forwards original bytes and exact consumed callback to the adapter", async () => {
    render(<TerminalPane paneId="pane" />); await settle(); const consumed = vi.fn();
    mocks.output(btoa("raw\x1b[31m"), consumed);
    expect(mocks.term.write).toHaveBeenLastCalledWith(Uint8Array.from([114, 97, 119, 27, 91, 51, 49, 109]), consumed); expect(consumed).not.toHaveBeenCalled();
  });
});
