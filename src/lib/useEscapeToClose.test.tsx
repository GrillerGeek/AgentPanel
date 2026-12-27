// @vitest-environment jsdom
import { useState } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { useEscapeToClose } from "./useEscapeToClose";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useStore } from "../state/store";

afterEach(cleanup);

function Demo({ onClose }: { onClose: () => void }) {
  return <div ref={useEscapeToClose<HTMLDivElement>(onClose)} />;
}

/** Returns false when the default was prevented. */
const escape = (target: Element | Window = window, repeat = false) => fireEvent.keyDown(target, { key: "Escape", repeat });

describe("useEscapeToClose", () => {
  it("calls onClose when Escape is pressed anywhere in the window", () => {
    const onClose = vi.fn();
    render(<Demo onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("ignores other keys", () => {
    const onClose = vi.fn();
    render(<Demo onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Enter" });
    fireEvent.keyDown(window, { key: "e" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stops listening after unmount", () => {
    const onClose = vi.fn();
    const { unmount } = render(<Demo onClose={onClose} />);
    unmount();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes the modal painted on top, even if one underneath mounted later", () => {
    const under = vi.fn();
    const top = vi.fn();
    // As when a lazy dialog finishes loading after the palette opened over it.
    const modals = (loaded: boolean) => <>{loaded && <Demo onClose={under} />}<Demo onClose={top} /></>;
    const { rerender } = render(modals(false));
    rerender(modals(true));
    escape();
    expect(top).toHaveBeenCalledOnce();
    expect(under).not.toHaveBeenCalled();
  });
});

describe("holding Escape", () => {
  /** Settings with the palette over it, and a text field as the terminal. */
  function Layers({ onKeyDown }: { onKeyDown?: (repeat: boolean) => void }) {
    const [open, setOpen] = useState(["settings", "palette"]);
    return (
      <>
        <input onKeyDown={(e) => onKeyDown?.(e.repeat)} />
        {open.map((name) => (
          <Demo key={name} onClose={() => setOpen((all) => all.filter((n) => n !== name))} />
        ))}
        <output>{open.join()}</output>
      </>
    );
  }
  const open = () => screen.getByRole("status").textContent;

  it("closes one modal per press, and never leaves full screen", () => {
    render(<Layers />);
    expect(escape()).toBe(false);
    expect(open()).toBe("settings");
    expect(escape(window, true)).toBe(false);
    expect(escape(window, true)).toBe(false);
    expect(open()).toBe("settings");
    escape();
    expect(open()).toBe("");
  });

  it("goes no further once the last modal has closed, until the next press", () => {
    const heard = vi.fn();
    render(<Layers onKeyDown={heard} />);
    const terminal = screen.getByRole("textbox");
    escape();
    escape();
    expect(open()).toBe("");
    expect(escape(terminal, true)).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    expect(escape(terminal)).toBe(true);
    expect(escape(terminal, true)).toBe(true);
    expect(heard.mock.calls).toEqual([[false], [true]]);
  });

  it("does not close a modal that opened while the key was already down", () => {
    const onClose = vi.fn();
    render(<Demo onClose={onClose} />);
    expect(escape(window, true)).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("ConfirmDialog Escape-to-cancel", () => {
  it("cancels the pending confirm when Escape is pressed", async () => {
    const pending = useStore.getState().requestConfirm({ message: "Close it all?" });
    expect(screen.queryByText("Close it all?")).toBeNull(); // not rendered yet
    render(<ConfirmDialog />);
    expect(screen.getByText("Close it all?")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await expect(pending).resolves.toBe(false); // Escape = cancel
    expect(screen.queryByText("Close it all?")).toBeNull();
  });
});
