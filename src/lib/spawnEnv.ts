import { invoke } from "@tauri-apps/api/core";
import { parseInjectedEnv } from "./env";

/** What a new local terminal gets on top of the app's own environment, or null for nothing. */
export async function resolveSpawnEnv(shell: string, terminalEnv: string, syncLoginPath: boolean): Promise<Record<string, string> | null> {
  const { env } = parseInjectedEnv(terminalEnv);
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
