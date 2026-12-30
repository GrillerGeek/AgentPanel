/** Parse newline-separated KEY=VALUE pairs. `invalid` has the numbers, from 1, of the lines
 *  that are ignored because they aren't one; empty lines and # comments are fine. */
export function parseInjectedEnv(raw: string): { env: Record<string, string>; invalid: number[] } {
  const env: Record<string, string> = {};
  const invalid: number[] = [];
  raw.split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) {
      invalid.push(i + 1);
      return;
    }
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1);
  });
  return { env, invalid };
}
