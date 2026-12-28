/** GitHub's "OPEN", "MERGED" or "CLOSED" in sentence case. */
export const prStateLabel = (state: string): string => state.charAt(0).toUpperCase() + state.slice(1).toLowerCase();
