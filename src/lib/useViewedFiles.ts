import { useEffect, useRef, useState } from "react";
import { useStore } from "../state/store";
import type { DiffFile } from "../types";
import { readFilePatch } from "./reviewDiff";
import { patchHash, viewState, type ViewState } from "./reviewProgress";

const NONE: Record<string, string> = {};

interface Checker {
  /** look whether the viewed files among these have changed */
  check: (files: DiffFile[]) => void;
  /** note what a file's hash is now; null when that isn't known */
  note: (file: string, hash: string | null) => void;
}

/**
 * Which files of a worktree's diff were viewed, and which have changed since.
 *
 * Only the patches of files marked as viewed are read, one at a time. `files` is a
 * new list after each refresh, which can be often while an agent works, so a refresh
 * during a check doesn't stop it: one more check follows, of the newest list.
 */
export function useViewedFiles(
  worktreeId: string | null,
  path: string | undefined,
  remoteRepoId: string | undefined,
  files: DiffFile[] | null,
) {
  const saved = useStore((s) => (worktreeId && s.viewedFiles[worktreeId]) || NONE);
  const setViewed = useStore((s) => s.setViewed);
  /** the hashes of viewed files as they are now, as far as known */
  const [current, setCurrent] = useState<{ worktreeId: string | null; hashes: Record<string, string> }>({ worktreeId, hashes: NONE });
  const checkerRef = useRef<Checker | null>(null);

  useEffect(() => {
    setCurrent({ worktreeId, hashes: NONE });
    if (!worktreeId || !path) return;
    let stopped = false;
    let running = false;
    let waiting: DiffFile[] | null = null;
    const savedHash = (file: string) => useStore.getState().viewedFiles[worktreeId]?.[file];
    const note = (file: string, hash: string | null) => {
      if (stopped) return;
      setCurrent(({ hashes }) => {
        const { [file]: _, ...rest } = hashes;
        return { worktreeId, hashes: hash === null ? rest : { ...rest, [file]: hash } };
      });
    };
    const check = async (list: DiffFile[]) => {
      waiting = list;
      if (running) return;
      running = true;
      while (waiting && !stopped) {
        const next: DiffFile[] = waiting;
        waiting = null;
        for (const { path: file } of next) {
          const before = savedHash(file);
          if (before === undefined) continue;
          const hash = await readFilePatch({ path, remoteRepoId }, file).then(patchHash, () => null);
          if (stopped) return;
          // Marked meanwhile, so this answer may be older than what was marked.
          if (savedHash(file) === before) note(file, hash);
        }
      }
      running = false;
    };
    checkerRef.current = { check: (list) => void check(list), note };
    return () => {
      stopped = true;
      checkerRef.current = null;
    };
  }, [worktreeId, path, remoteRepoId]);

  useEffect(() => {
    if (files) checkerRef.current?.check(files);
  }, [files]);

  const hashes = current.worktreeId === worktreeId ? current.hashes : NONE;
  /** A file that was viewed counts as new until it is known whether it changed. */
  const stateOf = (file: string): ViewState => (file in hashes ? viewState(saved[file], hashes[file]) : "new");

  /** `shown` is the patch on screen, so that nothing unseen is marked. Without it, the
   *  file as it is now is marked. */
  const mark = async (file: string, shown: string | null) => {
    if (!worktreeId || !path) return;
    const checker = checkerRef.current;
    try {
      const hash = patchHash(shown ?? await readFilePatch({ path, remoteRepoId }, file));
      setViewed(worktreeId, file, hash);
      checker?.note(file, hash);
      if (files) checker?.check(files);
    } catch (err) {
      useStore.getState().pushToast(`Couldn't mark ${file} as viewed: ${err}`);
    }
  };
  const unmark = (file: string) => {
    if (worktreeId) setViewed(worktreeId, file, null);
  };

  return { stateOf, mark, unmark };
}
