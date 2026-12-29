import type { PrInfo } from "../types";

/** GitHub's "OPEN", "MERGED" or "CLOSED" in sentence case. */
export const prStateLabel = (state: string): string => state.charAt(0).toUpperCase() + state.slice(1).toLowerCase();

/** What a link to a pull request is called: "Pull request #41, Title, checks failing". */
export const prName = ({ number, title, checks }: PrInfo): string =>
  `Pull request #${number}, ${title}, ${checks === "none" ? "no checks" : `checks ${checks}`}`;
