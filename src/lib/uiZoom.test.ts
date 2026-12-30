import { afterEach, describe, expect, it, vi } from "vitest";
import { applyUiZoom, nearestZoom, nextZoom } from "./uiZoom";

const webview = vi.hoisted(() => ({ current: vi.fn(), setZoom: vi.fn() }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: webview.current }));

afterEach(() => vi.restoreAllMocks());

describe("nextZoom", () => {
  it("limits zoom to the offered steps", () => {
    expect(nextZoom(150, 1)).toBe(150);
    expect(nextZoom(100, 1)).toBe(110);
    expect(nextZoom(110, -1)).toBe(100);
    expect(nextZoom(90, -1)).toBe(90);
  });

  it("starts from the nearest step", () => {
    expect(nextZoom(120, 1)).toBe(150);
    expect(nextZoom(300, -1)).toBe(125);
  });
});

it("takes a saved value to the nearest step, and nonsense to 100", () => {
  expect([10, 97, 120, 140, 900].map(nearestZoom)).toEqual([90, 100, 125, 150, 150]);
  expect(["110", null, undefined, NaN, {}].map(nearestZoom)).toEqual([100, 100, 100, 100, 100]);
});

describe("applyUiZoom", () => {
  it("gives the webview a factor", () => {
    webview.setZoom.mockResolvedValue(undefined);
    webview.current.mockReturnValue({ setZoom: webview.setZoom });
    applyUiZoom(125);
    expect(webview.setZoom).toHaveBeenCalledExactlyOnceWith(1.25);
  });

  it.each([
    ["refuses", () => webview.current.mockReturnValue({ setZoom: () => Promise.reject(new Error("no permission")) })],
    ["is missing", () => webview.current.mockImplementation(() => { throw new Error("not in Tauri"); })],
  ])("logs it when the webview %s", async (_, arrange) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    arrange();
    expect(() => applyUiZoom(110)).not.toThrow();
    await vi.waitFor(() => expect(logged).toHaveBeenCalledOnce());
  });
});
