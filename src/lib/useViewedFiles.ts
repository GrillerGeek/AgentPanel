import { useEffect, useRef, useState } from "react";
import { useStore } from "../state/store";
import type { DiffFile } from "../types";
import { readFilePatch } from "./reviewDiff";
import { own, patchHash, viewState, type ViewState } from "./reviewProgress";

const NONE: Record<string, string> = {};

interface Checker {
  /** look whether the viewed files among these, the whole list, have changed */
  checkAll: (files: DiffFile[]) => void;
  /** look whether this file has changed, if it is viewed */
  checkOne: (file: string) => void;
  /** note what a file's hash is now; null when that isn't known */
  note: (file: string, hash: string | null) => void;
}

/**
 * Which files of a worktree's diff were viewed, and which have changed since.
 *
 * Only the patches of files marked as viewed are read, one at a time. `files` is a
 * new list after each refresh, which can be often while an agent works. A file that
 * still waits for its turn then keeps its place, so all of them get one.
 */
export function useViewedFiles(
  worktreeId: string | null,
  path: string | undefined,
  remoteRepoId: string | undefined,
  files: DiffFile[] | null,
  /** what `files` were compared with; see `ReviewSource` */
  base: string | undefined,
) {
  const saved = useStore((s) => (worktreeId && s.viewedFiles[worktreeId]) || NONE);
  const setViewed = useStore((s) => s.setViewed);
  /** the hashes of viewed files as they are now, as far as known */
  const [current, setCurrent] = useState<{ worktreeId: string | null; hashes: Record<string, string> }>({ worktreeId, hashes: NONE });
  const checkerRef = useRef<Checker | null>(null);
  const baseRef = useRef(base);
  baseRef.current = base;

  useEffect(() => {
    setCurrent({ worktreeId, hashes: NONE });
    if (!worktreeId || !path) return;
    let stopped = false;
    let running = false;
    const waiting = new Set<string>();
    const savedHash = (file: string) => own(useStore.getState().viewedFiles[worktreeId], file);
    const note = (file: string, hash: string | null) => {
      if (stopped) return;
      setCurrent(({ hashes }) => {
        const { [file]: _, ...rest } = hashes;
        return { worktreeId, hashes: hash === null ? rest : { ...rest, [file]: hash } };
      });
    };
    const run = async () => {
      if (running) return;
      running = true;
      for (const file of waiting) { // also gives what is added meanwhile
        waiting.delete(file);
        const before = savedHash(file);
        if (before === undefined) continue;
        const hash = await readFilePatch({ path, remoteRepoId, base: baseRef.current }, file).then(patchHash, () => null);
        if (stopped) return;
        // Marked meanwhile, so this answer may be older than what was marked.
        if (savedHash(file) === before) note(file, hash);
      }
      running = false;
    };
    const checkAll = (files: DiffFile[]) => {
      const listed = new Set(files.map((f) => f.path));
      for (const file of waiting) if (!listed.has(file)) waiting.delete(file);
      for (const file of listed) waiting.add(file);
      void run();
    };
    const checkOne = (file: string) => {
      waiting.add(file);
      void run();
    };
    checkerRef.current = { checkAll, checkOne, note };
    return () => {
      stopped = true;
      checkerRef.current = null;
    };
  }, [worktreeId, path, remoteRepoId]);

  useEffect(() => {
    if (files) checkerRef.current?.checkAll(files);
  }, [files]);

  const hashes = current.worktreeId === worktreeId ? current.hashes : NONE;
  /** A file that was viewed counts as new until it is known whether it changed. */
  const stateOf = (file: string): ViewState => {
    const hash = own(hashes, file);
    return hash === undefined ? "new" : viewState(own(saved, file), hash);
  };

  /** `shown` is the patch on screen, so that nothing unseen is marked. Without it, the
   *  file as it is now is marked. */
  const mark = async (file: string, shown: string | null) => {
    if (!worktreeId || !path) return;
    const checker = checkerRef.current;
    try {
      const hash = patchHash(shown ?? await readFilePatch({ path, remoteRepoId, base }, file));
      setViewed(worktreeId, file, hash);
      checker?.note(file, hash);
      // What was on screen may be out of date already.
      if (shown !== null) checker?.checkOne(file);
    } catch (err) {
      useStore.getState().pushToast(`Couldn't mark ${file} as viewed: ${err}`);
    }
  };
  const unmark = (file: string) => {
    if (worktreeId) setViewed(worktreeId, file, null);
  };

  return { stateOf, mark, unmark };
}
