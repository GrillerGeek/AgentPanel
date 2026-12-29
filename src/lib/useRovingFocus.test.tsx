// @vitest-environment jsdom
import { memo, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRovingFocus } from "./useRovingFocus";

afterEach(cleanup);

const rendered = vi.fn();
const Item = memo(({ name, tabIndex }: { name: string; tabIndex: number }) => {
  rendered(name);
  return <div role="option" aria-selected={false} aria-label={name} tabIndex={tabIndex}><input aria-label={`in ${name}`} tabIndex={-1} /></div>;
});

function List({ names, orientation = "vertical", wrap }: { names: string[]; orientation?: "horizontal" | "vertical"; wrap?: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const roving = useRovingFocus(names.length, orientation, (i) => list.current?.children[i] as HTMLElement, { wrap });
  return (
    <div ref={list} role="listbox" onKeyDown={roving.onKeyDown}>
      {names.map((name, i) => <Item key={name} name={name} tabIndex={roving.tabIndex(i)} />)}
    </div>
  );
}
const item = (name: string) => screen.getByRole("option", { name });
/** The items Tab can reach. */
const stops = () => screen.queryAllByRole("option").filter((el) => el.tabIndex === 0).map((el) => el.getAttribute("aria-label"));

describe("useRovingFocus", () => {
  it("is one tab stop, which moves with the arrows, wraps, and knows Home and End", async () => {
    render(<List names={["a", "b", "c"]} />);
    expect(stops()).toEqual(["a"]);
    await userEvent.tab();
    for (const [key, name] of [["ArrowDown", "b"], ["ArrowUp", "a"], ["ArrowUp", "c"], ["ArrowDown", "a"], ["End", "c"], ["Home", "a"]]) {
      await userEvent.keyboard(`{${key}}`);
      expect(item(name)).toHaveFocus();
      expect(stops()).toEqual([name]);
    }
  });

  it("can stay at the ends instead of wrapping", () => {
    render(<List names={["a", "b"]} wrap={false} />);
    item("a").focus();
    for (const [key, name] of [["ArrowUp", "a"], ["ArrowDown", "b"], ["ArrowDown", "b"], ["ArrowUp", "a"]]) {
      expect(fireEvent.keyDown(document.activeElement!, { key })).toBe(false);
      expect(item(name)).toHaveFocus();
      expect(stops()).toEqual([name]);
    }
  });

  it("uses only the arrows of its orientation, without modifiers", () => {
    render(<List names={["a", "b"]} orientation="horizontal" />);
    item("a").focus();
    expect(fireEvent.keyDown(item("a"), { key: "ArrowDown" })).toBe(true);
    expect(fireEvent.keyDown(item("a"), { key: "ArrowRight", ctrlKey: true })).toBe(true);
    expect(item("a")).toHaveFocus();
    expect(fireEvent.keyDown(item("a"), { key: "ArrowRight" })).toBe(false);
    expect(item("b")).toHaveFocus();
  });

  it("goes on from the item that has the focus, however it got it", () => {
    render(<List names={["a", "b", "c"]} />);
    item("b").focus();
    fireEvent.keyDown(item("b"), { key: "ArrowDown" });
    expect(item("c")).toHaveFocus();
  });

  it("leaves the keys to a field inside an item", () => {
    render(<List names={["a", "b"]} />);
    const field = screen.getByRole("textbox", { name: "in a" });
    field.focus();
    expect(fireEvent.keyDown(field, { key: "ArrowDown" })).toBe(true);
    expect(field).toHaveFocus();
  });

  it("does not render to move", () => {
    render(<List names={["a", "b", "c"]} />);
    item("a").focus();
    rendered.mockClear();
    fireEvent.keyDown(item("a"), { key: "ArrowDown" });
    fireEvent.keyDown(item("b"), { key: "ArrowDown" });
    expect(stops()).toEqual(["c"]);
    expect(rendered).not.toHaveBeenCalled();
  });

  it("stays with its item when others appear or vanish before it", () => {
    const { rerender } = render(<List names={["a", "b", "c"]} />);
    item("a").focus();
    fireEvent.keyDown(item("a"), { key: "ArrowDown" });
    rerender(<List names={["new", "a", "b", "c"]} />);
    expect(stops()).toEqual(["b"]);
    rerender(<List names={["b", "c"]} />);
    expect(stops()).toEqual(["b"]);
    fireEvent.keyDown(item("b"), { key: "ArrowDown" });
    expect(item("c")).toHaveFocus();
    rerender(<List names={["b", "c"]} />);
    expect(stops()).toEqual(["c"]);
  });

  it("copes with its item vanishing, and with no items at all", () => {
    const { rerender } = render(<List names={["a", "b", "c"]} />);
    item("a").focus();
    fireEvent.keyDown(item("a"), { key: "End" });
    rerender(<List names={["a", "b"]} />);
    expect(stops()).toEqual(["b"]);
    rerender(<List names={[]} />);
    expect(stops()).toEqual([]);
    expect(fireEvent.keyDown(screen.getByRole("listbox"), { key: "ArrowDown" })).toBe(true);
    rerender(<List names={["x", "y"]} />);
    expect(stops()).toEqual(["x"]);
  });
});
