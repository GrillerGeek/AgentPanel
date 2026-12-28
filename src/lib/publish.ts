import { invoke } from "@tauri-apps/api/core";
import { NOT_PUBLISHED, useStore } from "../state/store";
import type { Publish, PushTarget, Uncommitted } from "../types";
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
  setPublish(worktreeId, { busy, error: undefined, done: undefined, seen: undefined });
  const ended = (before.ended ?? 0) + 1;
  try {
    // Hooks need the PATH that they have in a terminal.
    const result = await work(await resolveSpawnEnv(settings.shell, settings.terminalEnv, settings.syncLoginPath));
    setPublish(worktreeId, { ...result, busy: undefined, ended });
    void refreshStatuses();
  } catch (err) {
    setPublish(worktreeId, { busy: undefined, error: explain(String(err)), ended });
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

/** What there is to commit and push in a worktree. */
export interface Publishable {
  uncommitted: Uncommitted;
  /** null when there is nowhere to push to; `noPush` then has the error */
  target: PushTarget | null;
  noPush: string | null;
}

export async function readPublishable(path: string): Promise<Publishable> {
  const [uncommitted, push] = await Promise.all([
    invoke<Uncommitted>("worktree_uncommitted", { path }),
    invoke<PushTarget>("push_target", { path }).then(
      (target) => ({ target, noPush: null }),
      (err) => ({ target: null, noPush: String(err) }),
    ),
  ]);
  return { uncommitted, ...push };
}

/** Forget what `now`, read after `ended` commits and pushes, makes out of date: choices for
 *  files without changes, and the result of the last action once something is different
 *  from right after it. */
export function dropOutdated(worktreeId: string, now: Publishable, ended: number | undefined): void {
  const { publish, setPublish } = useStore.getState();
  const state = publish[worktreeId];
  if (!state || state.busy || state.ended !== ended) return;
  const listed = new Set(now.uncommitted.files.map((f) => f.path));
  const ticks = Object.fromEntries(Object.entries(state.ticks).filter(([file]) => listed.has(file)));
  const seen = JSON.stringify(now);
  const old = state.seen !== undefined && state.seen !== seen;
  setPublish(worktreeId, { ticks, ...(old ? { done: undefined, error: undefined, seen: undefined } : (state.done || state.error) && { seen }) });
}
