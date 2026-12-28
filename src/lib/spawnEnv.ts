import { invoke } from "@tauri-apps/api/core";

/** Parse newline-separated KEY=VALUE pairs into an env map. */
export function parseInjectedEnv(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!key) continue;
    out[key] = trimmed.slice(eq + 1);
  }
  return out;
}

/** What a new local terminal gets on top of the app's own environment, or null for nothing. */
export async function resolveSpawnEnv(shell: string, terminalEnv: string, syncLoginPath: boolean): Promise<Record<string, string> | null> {
  const env = parseInjectedEnv(terminalEnv);
  if (syncLoginPath && !("PATH" in env)) {
    try {
      const path = await invoke<string>("detect_login_path", { shell: shell || null });
      if (path.trim()) env.PATH = path.trim();
    } catch {
      // Non-macOS or login-shell detection failed: keep explicit user env only.
    }
  }
  return Object.keys(env).length ? env : null;
}
