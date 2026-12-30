import { describe, it, expect } from "vitest";
import { fuzzyScore, isWordMatch, matchWords } from "./fuzzy";

describe("fuzzyScore", () => {
  it("returns 0 for an empty query (matches everything)", () => {
    expect(fuzzyScore("", "anything")).toBe(0);
  });

  it("returns null when chars are missing or out of order", () => {
    expect(fuzzyScore("xyz", "main")).toBeNull();
    expect(fuzzyScore("niam", "main")).toBeNull(); // wrong order
  });

  it("matches a subsequence", () => {
    expect(fuzzyScore("mn", "main")).not.toBeNull();
  });

  it("is case-insensitive", () => {
    expect(fuzzyScore("MA", "main")).not.toBeNull();
  });

  it("ranks a prefix/contiguous match above a scattered one", () => {
    const contiguous = fuzzyScore("main", "main")!;
    const scattered = fuzzyScore("main", "m-a-i-n")!;
    expect(contiguous).toBeGreaterThan(scattered);
  });

  it("rewards a start-of-string match", () => {
    const atStart = fuzzyScore("ag", "agent-1")!;
    const inMiddle = fuzzyScore("ag", "my-agent")!;
    expect(atStart).toBeGreaterThan(inMiddle);
  });
});

describe("matchWords", () => {
  it("matches words in any order", () => {
    expect(matchWords("light github", "Theme: GitHub Light")).not.toBeNull();
    expect(matchWords("light nord", "Theme: GitHub Light")).toBeNull();
  });

  it("matches everything with an empty or blank query", () => {
    expect(matchWords("", "anything")).toBe(0);
    expect(matchWords("  ", "anything")).toBe(0);
  });

  it("ranks a whole word above a prefix, and a prefix above scattered letters", () => {
    const whole = matchWords("new", "New terminal")!;
    const prefix = matchWords("new", "Newest terminal")!;
    const scattered = matchWords("new", "nxexw")!;
    expect(whole).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(scattered);
  });

  it("does not collect the letters of one of several words from across the text", () => {
    expect(matchWords("td dark", "Theme: Nord dark")).toBeNull();
  });

  it("lets a single word run across words, as before", () => {
    expect(matchWords("newterm", "New terminal")).not.toBeNull();
  });
});

describe("isWordMatch", () => {
  it("is true when every word is a word of the text or starts one", () => {
    expect(isWordMatch("log fea", "Go to feat/login")).toBe(true);
    expect(isWordMatch("shop-api", "Open main shop-api")).toBe(true);
    expect(isWordMatch("lgn", "Go to feat/login")).toBe(false);
    expect(isWordMatch("", "anything")).toBe(false);
  });
});
