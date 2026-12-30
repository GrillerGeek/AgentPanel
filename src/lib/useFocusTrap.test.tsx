// @vitest-environment jsdom
import { lazy, StrictMode, Suspense, useRef, useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEscapeToClose } from "./useEscapeToClose";
import { focusWhenGone, useFocusTrap } from "./useFocusTrap";

const fallback = vi.fn();

afterEach(async () => {
  cleanup();
  await Promise.resolve(); // what is watched for removal is told now
  fallback.mockReset();
});

function Modal({ name, onClose = () => {}, children }: { name: string; onClose?: () => void; children?: ReactNode }) {
  const backdrop = useEscapeToClose<HTMLDivElement>(onClose);
  const dialog = useRef<HTMLDivElement>(null);
  useFocusTrap(dialog, { fallback });
  return (
    <div ref={backdrop}>
      <div ref={dialog} role="dialog" aria-label={name} tabIndex={-1}>{children}</div>
    </div>
  );
}

const button = (name: string) => screen.getByRole("button", { name });
const dialog = (name: string) => screen.getByRole("dialog", { name });

/** The page with one button, the opener, and the modals over it. */
const page = (opener: string | null, modals?: ReactNode) => <>{opener && <p><button>{opener}</button></p>}{modals}</>;

/** A modal opened with the focus on `name`. */
function openFrom(name: string) {
  const { rerender } = render(page(name));
  act(() => button(name).focus());
  rerender(page(name, <Modal name="Question" />));
  expect(dialog("Question")).toHaveFocus();
  return { opener: button(name), rerender, close: () => rerender(page(name)) };
}

describe("returning the focus", () => {
  it("goes back to the opener", () => {
    const { opener, close } = openFrom("Remove shop-api");
    close();
    expect(opener).toHaveFocus();
    expect(fallback).not.toHaveBeenCalled();
  });

  it.each([
    ["gone", (opener: HTMLElement) => opener.remove()],
    ["disabled", (opener: HTMLElement) => opener.setAttribute("disabled", "")],
  ])("uses the fallback when the opener is %s", (_, change) => {
    const { opener, close } = openFrom("Remove shop-api");
    change(opener);
    close();
    expect(fallback).toHaveBeenCalledOnce();
  });

  it("uses the fallback when the opener vanishes with the modal", async () => {
    const { rerender } = openFrom("Remove shop-api");
    rerender(page(null));
    await waitFor(() => expect(fallback).toHaveBeenCalledOnce());
  });

  it("uses the fallback when the opener vanishes a moment later", async () => {
    const { close, rerender } = openFrom("Remove shop-api");
    close();
    await act(async () => {});
    expect(fallback).not.toHaveBeenCalled();
    rerender(page(null));
    await waitFor(() => expect(fallback).toHaveBeenCalledOnce());
  });

  it("leaves the focus alone once it has moved on from the opener", async () => {
    const { opener, close } = openFrom("Remove shop-api");
    close();
    const other = document.body.appendChild(document.createElement("input"));
    other.focus();
    other.blur();
    opener.remove();
    await act(async () => {});
    expect(fallback).not.toHaveBeenCalled();
    other.remove();
  });

  it("leaves the focus where a command put it before the modal closed", () => {
    const { rerender } = render(page("Terminal"));
    act(() => button("Terminal").focus());
    rerender(page("Terminal", <Modal name="Palette" />));
    const other = document.body.appendChild(document.createElement("input"));
    act(() => other.focus());
    const opener = vi.spyOn(button("Terminal"), "focus");
    rerender(page("Terminal"));
    expect(other).toHaveFocus();
    expect(opener).not.toHaveBeenCalled(); // not taken and then restored by React
    other.remove();
  });

  it("leaves a key alone that is held where the focus stays", () => {
    const { rerender } = render(page("Terminal", <Modal name="Palette" />));
    const other = document.body.appendChild(document.createElement("input"));
    act(() => other.focus());
    fireEvent.keyDown(other, { key: "a" });
    rerender(page("Terminal"));
    expect(fireEvent.keyDown(other, { key: "a", repeat: true })).toBe(true);
    fireEvent.keyUp(other, { key: "a" });
    other.remove();
  });

  it("stops waiting for the opener to vanish once the page itself has the focus", async () => {
    const { opener, close, rerender } = openFrom("Remove shop-api");
    close();
    opener.blur();
    await act(async () => {});
    rerender(page(null));
    await act(async () => {});
    expect(fallback).not.toHaveBeenCalled();
  });

  it("uses the fallback in a browser that blurs the opener as it removes it", async () => {
    const { opener, close, rerender } = openFrom("Remove shop-api");
    close();
    opener.blur();
    rerender(page(null));
    await waitFor(() => expect(fallback).toHaveBeenCalledOnce());
  });

  it("still restores after a confirmation dialog took the focus", async () => {
    function Row({ ask, gone }: { ask: boolean; gone: boolean }) {
      const next = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={next}>Keep</button>
          {!gone && (
            <button
              onClick={(e) => {
                focusWhenGone(e.currentTarget, () => next.current);
              }}
            >
              Close
            </button>
          )}
          {ask && <Modal name="Question"><button>Cancel</button></Modal>}
        </>
      );
    }
    const { rerender } = render(<Row ask={false} gone={false} />);
    act(() => button("Close").focus());
    await userEvent.keyboard("{Enter}");
    rerender(<Row ask={true} gone={false} />);
    expect(dialog("Question")).toHaveFocus();
    rerender(<Row ask={false} gone={false} />);
    expect(button("Close")).toHaveFocus();
    rerender(<Row ask={false} gone={true} />);
    await waitFor(() => expect(button("Keep")).toHaveFocus());
  });

  it("survives a lazy modal and effects that run twice", async () => {
    let load!: (module: { default: typeof Modal }) => void;
    const Lazy = lazy(() => new Promise<{ default: typeof Modal }>((resolve) => { load = resolve; }));
    const at = (open: boolean) => (
      <StrictMode>{page("Settings", open && <Suspense fallback={null}><Lazy name="Settings"><input autoFocus /></Lazy></Suspense>)}</StrictMode>
    );
    const { rerender } = render(at(false));
    act(() => button("Settings").focus());
    rerender(at(true));
    expect(button("Settings")).toHaveFocus();
    await act(async () => load({ default: Modal }));
    expect(screen.getByRole("textbox")).toHaveFocus();
    rerender(at(false));
    expect(button("Settings")).toHaveFocus();
  });
});

describe("modals over each other", () => {
  it("takes over the return target of the modal it replaces", () => {
    const { opener, rerender } = openFrom("Terminal");
    rerender(page("Terminal", <Modal key="settings" name="Settings" />));
    expect(dialog("Settings")).toHaveFocus();
    rerender(page("Terminal"));
    expect(opener).toHaveFocus();
    expect(fallback).not.toHaveBeenCalled();
  });

  const stack = (under: boolean, over: boolean, field = true) => page("Terminal", <>
    {under && <Modal key="under" name="Settings">{field && <input />}</Modal>}
    {over && <Modal key="over" name="Question" />}
  </>);

  it("goes back into the modal below, even if the field there has gone", () => {
    const { rerender } = render(stack(true, false));
    act(() => screen.getByRole("textbox").focus());
    rerender(stack(true, true));
    rerender(stack(true, false));
    expect(screen.getByRole("textbox")).toHaveFocus();
    rerender(stack(true, true));
    rerender(stack(true, true, false));
    rerender(stack(true, false, false));
    expect(dialog("Settings")).toHaveFocus();
    expect(fallback).not.toHaveBeenCalled();
  });

  it("does not take the focus from a modal on top, when it loads late or closes first", () => {
    const { rerender } = render(stack(false, false));
    act(() => button("Terminal").focus());
    rerender(stack(false, true));
    rerender(stack(true, true));
    expect(dialog("Question")).toHaveFocus();
    rerender(stack(false, true));
    expect(dialog("Question")).toHaveFocus();
    rerender(stack(false, false));
    expect(button("Terminal")).toHaveFocus();
  });

  it("goes to the modal below if that one opened later", () => {
    const { rerender } = render(stack(false, false));
    act(() => button("Terminal").focus());
    rerender(stack(false, true));
    rerender(stack(true, true));
    rerender(stack(true, false));
    expect(dialog("Settings")).toHaveFocus();
  });

  it("traps Tab only in the top modal", async () => {
    render(<>
      <Modal name="Settings"><button>Save</button></Modal>
      <Modal name="Question"><button>Cancel</button><button>Remove</button></Modal>
    </>);
    const visited = [];
    for (let i = 0; i < 3; i++) {
      await userEvent.tab();
      visited.push(document.activeElement?.textContent);
    }
    expect(visited).toEqual(["Cancel", "Remove", "Cancel"]);
  });
});

describe("Tab", () => {
  /** What Tab visits, starting on the dialog, until it is back at the first stop. */
  async function visited(shift = false) {
    const names: string[] = [];
    for (let i = 0; i < 20; i++) { // more than there are, so that a failure ends too
      await userEvent.tab({ shift });
      const name = document.activeElement!.getAttribute("aria-label")!;
      if (names.includes(name)) break;
      names.push(name);
    }
    return names;
  }

  it("visits every kind of control once, and skips what can't be used", async () => {
    render(<>
      <button aria-label="behind" />
      <Modal name="All">
        <button aria-label="disabled" disabled />
        <fieldset disabled><input aria-label="in a disabled group" /></fieldset>
        <a aria-label="link" href="#x">x</a>
        <a aria-label="no link">x</a>
        <select aria-label="select" />
        <input type="hidden" aria-label="hidden input" />
        <input type="radio" name="a" aria-label="a1" />
        <input type="radio" name="a" aria-label="a2" defaultChecked />
        <button aria-label="not a stop" tabIndex={-1} />
        <div style={{ display: "none" }}><button aria-label="not shown" /></div>
        <div style={{ visibility: "hidden" }}><button aria-label="invisible" /></div>
        <div aria-label="custom" tabIndex={0} />
        <textarea aria-label="textarea" />
        <input type="radio" name="b" aria-label="b1" />
        <input type="radio" name="b" aria-label="b2" />
      </Modal>
    </>);
    const stops = ["link", "select", "a2", "custom", "textarea", "b1"];
    expect(await visited()).toEqual(stops);
    act(() => dialog("All").focus());
    expect(await visited(true)).toEqual([...stops].reverse());
  });

  it("leaves a radio group from any of its buttons", async () => {
    render(<Modal name="Radios">
      <button>Before</button>
      <input type="radio" name="a" aria-label="a1" /><input type="radio" name="a" aria-label="a2" />
      <button>After</button>
    </Modal>);
    act(() => screen.getByLabelText("a2").focus());
    await userEvent.tab();
    expect(button("After")).toHaveFocus();
    act(() => screen.getByLabelText("a2").focus());
    await userEvent.tab({ shift: true });
    expect(button("Before")).toHaveFocus();
  });

  it("selects the text of the field it enters, as the browser does", async () => {
    render(<Modal name="Fields"><button>Before</button><input defaultValue="code" /></Modal>);
    await userEvent.tab();
    await userEvent.tab();
    const field = screen.getByRole<HTMLInputElement>("textbox");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 4]);
  });

  it("does not call select on a checkbox or radio", async () => {
    render(<Modal name="Toggles">
      <button>Before</button>
      <input type="checkbox" aria-label="on" />
      <input type="radio" name="g" aria-label="a" defaultChecked />
      <button>After</button>
    </Modal>);
    const box = screen.getByLabelText("on") as HTMLInputElement;
    const radio = screen.getByLabelText("a") as HTMLInputElement;
    const selectBox = vi.spyOn(box, "select");
    const selectRadio = vi.spyOn(radio, "select");
    act(() => button("Before").focus());
    await userEvent.tab();
    expect(box).toHaveFocus();
    await userEvent.tab();
    expect(radio).toHaveFocus();
    expect(selectBox).not.toHaveBeenCalled();
    expect(selectRadio).not.toHaveBeenCalled();
  });

  it("brings the focus back when it is outside, and stays put with nothing to visit", async () => {
    function Empty() {
      const [open, setOpen] = useState(false);
      return <><button onFocus={() => setOpen(true)}>Behind</button>{open && <Modal name="Empty" />}</>;
    }
    render(<Empty />);
    act(() => button("Behind").focus());
    act(() => button("Behind").focus());
    await userEvent.tab();
    expect(dialog("Empty")).toHaveFocus();
    await userEvent.tab();
    expect(dialog("Empty")).toHaveFocus();
  });
});
