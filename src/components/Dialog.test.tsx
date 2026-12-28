// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { Dialog } from "./Dialog";
import { useStore } from "../state/store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

beforeEach(() => useStore.setState({ confirmState: null }));
afterEach(cleanup);

describe("ConfirmDialog", () => {
  it("labels the dialog and puts Cancel before the action", () => {
    useStore.setState({ confirmState: { message: "Remove \"a\"?", confirmLabel: "Remove", danger: true } });
    render(<ConfirmDialog />);
    const dlg = screen.getByRole("dialog", { name: 'Remove "a"?' });
    expect(within(dlg).getAllByRole("button").map((b) => b.textContent)).toEqual(["Cancel", "Remove"]);
  });

  it("describes the dialog with the details, if there are any", () => {
    render(<ConfirmDialog />);
    act(() => useStore.setState({ confirmState: { message: "Remove?", detail: "The branch is kept." } }));
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription("The branch is kept.");
    act(() => useStore.setState({ confirmState: { message: "Remove?" } }));
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-describedby");
  });
});

describe("Dialog", () => {
  it("closes on a click beside it, not inside it", async () => {
    const onClose = vi.fn();
    render(<Dialog title="Machines" onClose={onClose}>Body</Dialog>);
    await userEvent.click(screen.getByText("Body"));
    expect(onClose).not.toHaveBeenCalled();
    // The shortcut handler in App.tsx finds an open dialog by this class.
    await userEvent.click(document.querySelector(".palette-backdrop")!);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes only the question on Escape when one opens over a dialog", async () => {
    const onClose = vi.fn();
    // As in App.tsx: the question comes last, so it is painted on top.
    render(<><Dialog title="Machines" onClose={onClose}>Body</Dialog><ConfirmDialog /></>);
    let answer!: Promise<boolean>;
    act(() => { answer = useStore.getState().requestConfirm({ message: "Remove?" }); });
    await userEvent.keyboard("{Escape}");
    expect(await answer).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("Button", () => {
  it("is a standard button that never submits a form unless asked to", () => {
    render(<><Button>Refresh</Button><Button variant="primary" type="submit" className="wide">Save</Button></>);
    expect(screen.getByRole("button", { name: "Refresh" })).toHaveAttribute("type", "button");
    expect(screen.getByRole("button", { name: "Refresh" })).toHaveClass("btn-standard");
    expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("type", "submit");
    expect(screen.getByRole("button", { name: "Save" })).toHaveClass("btn-primary", "wide");
  });
});
