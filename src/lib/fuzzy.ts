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

/** Parts of a name such as "feat/ux-flows" or "Theme:", which can be typed on their own:
 *  each part, and the name from each part on, as in "ux-flows". */
const parts = (token: string) => [
  token,
  ...token.split(/[^\p{L}\p{N}]+/u).filter(Boolean),
  ...Array.from(token.matchAll(/(?<![\p{L}\p{N}])[\p{L}\p{N}]/gu), (m) => token.slice(m.index)),
];
const split = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);

/** How well one word of the query matches one of `tokens`: whole above a prefix,
 *  and both above scattered letters. Those must all be in one token, but may cross
 *  what divides its parts, such as the slash in "feat/ux-flows". */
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

const pieces = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** How closely the words of the query stand together in `title`, then how near its
 *  start, both higher the better. Closeness is 2 side by side in order, 1 side by side
 *  in another order, else 0. In a title that ends in `name`, the words before the
 *  name count as one, so that "Go to x" and "Open x" are equally near. */
function placing(query: string, title: string, name?: string): [closeness: number, nearness: number] {
  const words = pieces(query);
  const all = pieces(title);
  const verb = name === undefined ? 0 : Math.max(0, all.length - pieces(name).length - 1);
  let best: [number, number] = [0, -all.length];
  for (let i = 0; words.length > 0 && i + words.length <= all.length; i++) {
    const beside = all.slice(i, i + words.length);
    const nearness = -Math.max(0, i - verb);
    if (words.every((word, k) => beside[k].startsWith(word))) return [2, nearness];
    if (best[0] === 0 && words.every((word) => {
      const at = beside.findIndex((t) => t.startsWith(word));
      return at >= 0 && beside.splice(at, 1).length > 0;
    })) best = [1, nearness];
  }
  return best[0] === 0 ? [0, 0] : best;
}

/**
 * How a command with this title and subtitle ranks for `query`, or null when it
 * doesn't match (see `matchWords`; the words may be split between the two).
 * `name` is what the title calls the thing it goes to, such as a branch.
 * Compare two results with `compareRanks`.
 */
export function rankCommand(query: string, title: string, subtitle = "", name?: string): number[] | null {
  const text = `${title} ${subtitle}`;
  const score = matchWords(query, text);
  if (score === null) return null;
  // Typing all of a name asks for that thing, even if it is called "split".
  const named = Number(query.trim().toLowerCase() === name?.toLowerCase());
  const tier = isWordMatch(query, title) ? 3
    : isWordMatch(query, text) ? 2
    : matchWords(query, title) !== null ? 1 : 0;
  // A word on its own counts for more than the same as part of a name: "settings"
  // means "Open settings…" rather than a repository called settings-service.
  const alone = split(title).map((token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""));
  const onTheirOwn = split(query).filter((word) => alone.includes(word)).length;
  const inTitle = split(query).filter((word) => isWordMatch(word, title)).length;
  return [named, tier, ...placing(query, title, name), onTheirOwn, inTitle, score];
}

/** For `sort`: negative when the rank `a` comes before `b`, 0 when they are equal. */
export function compareRanks(a: number[], b: number[]): number {
  const i = a.findIndex((n, k) => n !== b[k]);
  return i < 0 ? 0 : b[i] - a[i];
}
