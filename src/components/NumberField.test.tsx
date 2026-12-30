// @vitest-environment jsdom
import { useState } from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NumberField } from "./NumberField";

const onCommit = vi.fn<(n: number) => void>();
afterEach(cleanup);
beforeEach(() => onCommit.mockReset());

const field = () => screen.getByRole("spinbutton", { name: "Font size" });
const element = (value: number) => (
  <NumberField label="Font size" value={value} min={8} max={32} hint="8 to 32 px." onCommit={onCommit} />
);

/** A parent that stores what is committed, as the settings store does. */
function Stored() {
  const [value, setValue] = useState(14);
  return (
    <NumberField label="Font size" value={value} min={8} max={32}
      onCommit={(n) => { onCommit(n); setValue(n); }} />
  );
}

async function type(text: string) {
  await userEvent.clear(field());
  if (text) await userEvent.type(field(), text);
}

describe("NumberField", () => {
  it("accepts 20 typed one digit at a time", async () => {
    render(element(14));
    await userEvent.clear(screen.getByLabelText("Font size"));
    await userEvent.type(field(), "20");
    await userEvent.tab();
    expect(onCommit).toHaveBeenLastCalledWith(20);
    expect(onCommit).not.toHaveBeenCalledWith(2);
  });

  it.each(["99", "2", ""])("keeps the value when '%s' is left in it, and says why", async (text) => {
    render(<Stored />);
    await type(text);
    await userEvent.tab();
    expect(onCommit.mock.lastCall?.[0] ?? 14).toBe(14); // "99" passes through 9
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a number from 8 to 32.");
    await type("20");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onCommit).toHaveBeenLastCalledWith(20);
  });

  it("goes back to the value from before when a number in range is typed on into one that isn't", async () => {
    render(<Stored />);
    await type("100");
    expect(onCommit.mock.calls).toEqual([[10], [14]]);
  });

  it("commits an in-range value while typing", async () => {
    render(element(14));
    await type("20");
    expect(onCommit).toHaveBeenLastCalledWith(20);
  });

  it("finishes on Enter without leaving the field", async () => {
    render(<Stored />);
    await type("17.6");
    await userEvent.keyboard("{Enter}");
    expect(onCommit).toHaveBeenLastCalledWith(18);
    expect(field()).toHaveValue(18);
    expect(field()).toHaveFocus();
  });

  it("rounds a decimal to a whole number", async () => {
    render(<Stored />);
    await type("17.6");
    await userEvent.tab();
    expect(onCommit).toHaveBeenLastCalledWith(18);
    expect(onCommit.mock.calls.every(([n]) => Number.isInteger(n))).toBe(true);
    expect(field()).toHaveValue(18);
  });

  it("lets Escape through", async () => {
    const onWindowKey = vi.fn<(e: KeyboardEvent) => void>();
    window.addEventListener("keydown", onWindowKey);
    render(element(14));
    await type("2");
    await userEvent.keyboard("{Escape}");
    window.removeEventListener("keydown", onWindowKey);
    const escape = onWindowKey.mock.calls.map(([e]) => e).find((e) => e.key === "Escape");
    expect(escape?.defaultPrevented).toBe(false);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("does not commit the value it already has", async () => {
    render(element(14));
    await type("14");
    await userEvent.tab();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("shows a value changed from outside", () => {
    const view = render(element(14));
    view.rerender(element(18));
    expect(field()).toHaveValue(18);
  });

  it("keeps unfinished text when the parent re-renders", async () => {
    const view = render(element(14));
    await type("2");
    view.rerender(element(14));
    expect(field()).toHaveValue(2);
  });

  it("shows an outside change after a change made without focusing the field", () => {
    const view = render(element(14));
    // The spinner arrows do not focus the input in every webview, so no blur follows.
    act(() => { fireEvent.change(field(), { target: { value: "15" } }); });
    view.rerender(element(15));
    view.rerender(element(18));
    expect(field()).toHaveValue(18);
  });

  it("describes the input with the hint", () => {
    render(element(14));
    expect(field()).toHaveAccessibleDescription("8 to 32 px.");
    expect(field()).toHaveAttribute("type", "number");
  });
});
