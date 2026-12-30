/**
 * Lightweight subsequence fuzzy match. Returns a score (higher = better) when
 * every char of `query` appears in `text` in order, or null when it doesn't.
 * Consecutive matches are rewarded so tighter matches rank higher.
 */
export function fuzzyScore(query: string, text: string): number | null {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let qi = 0;
  let score = 0;
  let lastMatch = -2;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += ti === lastMatch + 1 ? 3 : 1; // bonus for adjacency
      if (ti === 0) score += 2; // bonus for matching the start
      lastMatch = ti;
      qi++;
    }
  }
  return qi === q.length ? score : null;
}

/** Parts of a name such as "feat/ux-flows" or "Theme:", which can be typed on their own. */
const parts = (token: string) => [token, ...token.split(/[^\p{L}\p{N}]+/u).filter(Boolean)];
const split = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);

/** How well one word of the query matches one of `tokens`: whole above a prefix,
 *  and both above scattered letters, which must all be in the same one. */
function wordScore(word: string, tokens: string[]): number | null {
  const all = tokens.flatMap(parts);
  if (all.includes(word)) return word.length * 5;
  if (all.some((t) => t.startsWith(word))) return word.length * 4;
  // At most 3 a letter, so always below the two above.
  const scores = tokens.map((t) => fuzzyScore(word, t)).filter((s) => s !== null);
  return scores.length ? Math.max(...scores) : null;
}

/**
 * Match the words of `query` against `text` in any order. Returns a score (higher
 * = better), or null unless every word matches. A query of a single word may also
 * run across the words of the text, as "newterm" does.
 */
export function matchWords(query: string, text: string): number | null {
  const words = split(query);
  const tokens = split(text);
  let score = 0;
  for (const word of words) {
    const s = wordScore(word, tokens) ?? (words.length === 1 ? fuzzyScore(word, text) : null);
    if (s === null) return null;
    score += s;
  }
  return score;
}

/** Whether every word of `query` is a word of `text`, or starts one. */
export function isWordMatch(query: string, text: string): boolean {
  const words = split(query);
  const all = split(text).flatMap(parts);
  return words.length > 0 && words.every((word) => all.some((t) => t.startsWith(word)));
}
