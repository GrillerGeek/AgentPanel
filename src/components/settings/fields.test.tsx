// @vitest-environment jsdom
import { StrictMode, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TextSetting } from "./fields";

afterEach(cleanup);

it("doesn't save what is typed as the field appears until it is left, also when StrictMode mounts it twice", async () => {
  const onCommit = vi.fn();
  let show = () => {};
  function Page() {
    const [shown, setShown] = useState(false);
    show = () => setShown(true);
    return shown && <TextSetting label="Name" value="old" onCommit={onCommit} />;
  }
  const { container, unmount } = render(<StrictMode><Page /></StrictMode>);
  // Without act, as when a list loads by itself: the page changes first, and StrictMode's second mount comes in
  // a later task. The observer types between the two.
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    await new Promise<void>((resolve) => {
      new MutationObserver((_, observer) => {
        observer.disconnect();
        fireEvent.change(screen.getByLabelText("Name"), { target: { value: "new" } });
        resolve();
      }).observe(container, { childList: true, subtree: true });
      show();
    });
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = true;
  }
  await act(async () => {});
  expect(onCommit).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Name")).toHaveValue("new");
  unmount();
  await act(async () => {});
  expect(onCommit).toHaveBeenCalledExactlyOnceWith("new");
});
