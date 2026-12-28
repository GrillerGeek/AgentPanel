import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { DiffComment } from "../types";
import { parseUnifiedDiff } from "./diffParse";
import { placeComments } from "./placeComments";
import { locateComments, readDiffBase } from "./reviewDiff";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./placeComments", async (original) => {
  const real = await original<typeof import("./placeComments")>();
  return { ...real, placeComments: vi.fn(real.placeComments) };
});

const cm = (id: string, file: string, code: string): DiffComment => ({ id, file, line: 1, code, body: "b" });

describe("locateComments", () => {
  beforeEach(() => { vi.mocked(placeComments).mockClear(); });

  it("places the comments of a file together, and keeps the order of all", () => {
    const comments = [cm("1", "a", "one"), cm("2", "b", "two"), cm("3", "a", "gone"), cm("4", "unread", "x"), cm("5", "left", "y")];
    const { located, outdated } = locateComments(comments, new Map([
      ["a", parseUnifiedDiff("@@ -7,1 +7,1 @@\n one\n")],
      ["b", parseUnifiedDiff("@@ -8,1 +8,1 @@\n two\n")],
      ["left", null],
    ]));
    expect(located.map((c) => [c.id, c.line])).toEqual([["1", 7], ["2", 8], ["3", 1], ["4", 1], ["5", 1]]);
    expect([...outdated].sort()).toEqual(["3", "5"]);
    expect(placeComments).toHaveBeenCalledTimes(2);
  });
});

describe("readDiffBase", () => {
  it.each([
    ["logs what git says", "fatal: bad revision", 1],
    ["is quiet about a plain folder", "not a git repository: /folder", 0],
  ])("%s, and never fails", async (_, error, logged) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(invoke).mockRejectedValueOnce(error);
    expect(await readDiffBase({ path: "/folder" })).toBeNull();
    expect(log).toHaveBeenCalledTimes(logged);
    log.mockRestore();
  });
});
