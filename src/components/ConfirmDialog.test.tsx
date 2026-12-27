// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialog } from "./ConfirmDialog";
import { useStore } from "../state/store";
import type { ConfirmRequest } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

const ask = (extra: Partial<ConfirmRequest> = {}) => {
  let answer!: Promise<boolean>;
  act(() => { answer = useStore.getState().requestConfirm({ message: "Close it?", confirmLabel: "Close", ...extra }); });
  return answer;
};
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  useStore.setState({ confirmState: null });
  render(<ConfirmDialog />);
});
afterEach(cleanup);

describe("ConfirmDialog", () => {
  it.each(["{Enter}", " "])("cancels a dangerous question when %j is typed straight after it opens", async (key) => {
    const answer = ask({ danger: true });
    expect(button("Cancel")).toHaveFocus();
    await userEvent.keyboard(key);
    expect(await answer).toBe(false);
  });

  it("starts on the confirm button when nothing is at risk", async () => {
    const answer = ask();
    expect(button("Close")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(await answer).toBe(true);
  });

  it("confirms a dangerous question once its button is focused", async () => {
    const answer = ask({ danger: true });
    act(() => button("Close").focus());
    await userEvent.keyboard("{Enter}");
    expect(await answer).toBe(true);
  });

  it("does not confirm on Enter in the checkbox", async () => {
    void ask({ danger: true, dontAskKey: "k" });
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.keyboard("{Enter}");
    expect(useStore.getState().confirmState).not.toBeNull();
  });

  it("moves to Cancel when a dangerous question replaces an open one", async () => {
    const first = ask();
    void ask({ danger: true });
    expect(await first).toBe(false);
    expect(button("Cancel")).toHaveFocus();
  });
});
