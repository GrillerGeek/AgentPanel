import { invoke } from "@tauri-apps/api/core";
import { checkRemoval, NOT_PUBLISHED, useStore } from "../state/store";
import type { Publish, PushTarget, Uncommitted, WorktreeRemoval } from "../types";
import { resolveSpawnEnv } from "./spawnEnv";

/** Run one commit or push of a worktree, unless one is running already. What comes of it
 *  goes to the store, as the panel can be closed or show another worktree by then.
 *  Returns why it failed, if it did. */
async function run(
  worktreeId: string,
  busy: NonNullable<Publish["busy"]>,
  work: (env: Record<string, string> | null) => Promise<Partial<Publish>>,
  explain: (error: string) => string = (error) => error,
): Promise<string | undefined> {
  const { setPublish, refreshStatuses, settings } = useStore.getState();
  const before = useStore.getState().publish[worktreeId] ?? NOT_PUBLISHED;
  if (before.busy) return "Another commit or push is still running in this worktree.";
  setPublish(worktreeId, { busy, error: undefined, done: undefined, seen: undefined });
  const ended = (before.ended ?? 0) + 1;
  try {
    // Hooks need the PATH that they have in a terminal.
    const result = await work(await resolveSpawnEnv(settings.shell, settings.terminalEnv, settings.syncLoginPath));
    setPublish(worktreeId, { ...result, busy: undefined, ended });
    void refreshStatuses();
  } catch (err) {
    const error = explain(String(err));
    setPublish(worktreeId, { busy: undefined, error, ended });
    return error;
  }
}

/** Commit `files`, and only those. The message is cleared once that worked. */
export function commitFiles(worktreeId: string, path: string, files: string[], message: string): Promise<string | undefined> {
  return run(worktreeId, "commit", async (env) => {
    const hash = await invoke<string>("commit_files", { path, files, message, env });
    return { message: "", done: { committed: hash } };
  });
}

/** Commit everything that the open removal lists, then remove that worktree. If something
 *  is still in the way after the commit, the dialog shows that instead. */
export async function commitAndRemove(message: string): Promise<void> {
  const { removal } = useStore.getState();
  if (!removal?.check || removal.busy) return;
  const { worktree, check } = removal;
  const { id, path } = worktree;
  const running: WorktreeRemoval = { worktree, check, busy: "commit" };
  useStore.setState({ removal: running });
  let committed: string | undefined;
  const error = await run(id, "commit", async (env) => {
    committed = await invoke<string>("commit_all_files", { path, branch: check.branch, listed: check.files, message, env });
    return { message: "", done: { committed } };
  });
  // Cancelled: the commit stays, and so does the worktree.
  const cancelled = () => useStore.getState().removal !== running;
  if (cancelled()) return;
  const next = await checkRemoval(worktree, { error, committed });
  if (cancelled()) return;
  useStore.setState({ removal: next });
  if (next.error || !next.check || next.check.refused || next.check.blockers.length) return;
  await useStore.getState().finishRemoval(worktree, []);
  const { removal: left, pushToast } = useStore.getState();
  if (!left) pushToast(`Committed as ${committed} on ${check.branch} and removed the worktree.`, "info");
}

/** Push to the target that the user confirmed. */
export function pushBranch(worktreeId: string, path: string, target: PushTarget): Promise<string | undefined> {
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

/** The part about pushing, which only changes with the branches and remotes. Never fails. */
export function readPush(path: string): Promise<Omit<Publishable, "uncommitted">> {
  return invoke<PushTarget>("push_target", { path }).then(
    (target) => ({ target, noPush: null }),
    (err) => ({ target: null, noPush: String(err) }),
  );
}

export async function readPublishable(path: string, push: ReturnType<typeof readPush>): Promise<Publishable> {
  const [uncommitted, rest] = await Promise.all([invoke<Uncommitted>("worktree_uncommitted", { path }), push]);
  return { uncommitted, ...rest };
}

/** Forget what `now`, read after `ended` commits and pushes, makes out of date: choices for
 *  files without changes, and the result of the last action once something, also the content
 *  of a listed file, is different from right after it. */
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
