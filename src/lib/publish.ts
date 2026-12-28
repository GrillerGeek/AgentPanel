import { invoke } from "@tauri-apps/api/core";
import { NOT_PUBLISHED, useStore } from "../state/store";
import type { Publish, PushTarget } from "../types";
import { resolveSpawnEnv } from "./spawnEnv";

/** Run one commit or push of a worktree, unless one is running already. What comes of it
 *  goes to the store, as the panel can be closed or show another worktree by then. */
async function run(
  worktreeId: string,
  busy: NonNullable<Publish["busy"]>,
  work: (env: Record<string, string> | null) => Promise<Partial<Publish>>,
  explain: (error: string) => string = (error) => error,
): Promise<void> {
  const { setPublish, refreshStatuses, settings } = useStore.getState();
  const before = useStore.getState().publish[worktreeId] ?? NOT_PUBLISHED;
  if (before.busy) return;
  setPublish(worktreeId, { busy, error: undefined, done: undefined });
  try {
    // Hooks need the PATH that they have in a terminal.
    const result = await work(await resolveSpawnEnv(settings.shell, settings.terminalEnv, settings.syncLoginPath));
    setPublish(worktreeId, { ...result, busy: undefined, finished: (before.finished ?? 0) + 1 });
    void refreshStatuses();
  } catch (err) {
    setPublish(worktreeId, { busy: undefined, error: explain(String(err)) });
  }
}

/** Commit `files`, and only those. The message is cleared once that worked. */
export function commitFiles(worktreeId: string, path: string, files: string[], message: string): Promise<void> {
  return run(worktreeId, "commit", async (env) => {
    const hash = await invoke<string>("commit_files", { path, files, message, env });
    return { message: "", done: { committed: hash } };
  });
}

/** Push to the target that the user confirmed. */
export function pushBranch(worktreeId: string, path: string, target: PushTarget): Promise<void> {
  return run(
    worktreeId,
    "push",
    async (env) => {
      await invoke("push_branch", { path, target, env });
      void useStore.getState().refreshPrs();
      return { done: { pushed: target } };
    },
    (error) => (error === "push-rejected"
      ? `${target.remote} has newer commits. Ask the agent to bring them in, then push again.`
      : error),
  );
}
