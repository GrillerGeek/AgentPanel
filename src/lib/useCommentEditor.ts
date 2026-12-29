import { useLayoutEffect, useRef, useState } from "react";
import { swallowHeldKey } from "./useEscapeToClose";

/**
 * Which one editor of a list of comments is open, by draft key, and where the
 * focus goes when it closes. Opening and closing move the focus, so a key that did
 * it does nothing more while it is held.
 */
export function useCommentEditor() {
  const [openEditor, setOpen] = useState<string | null>(null);
  const returnTo = useRef<(() => HTMLElement | null | undefined) | null>(null);

  useLayoutEffect(() => {
    const find = returnTo.current;
    returnTo.current = null;
    find?.()?.focus();
  }, [openEditor]);

  return {
    openEditor,
    setOpenEditor: (key: string | null) => {
      swallowHeldKey();
      setOpen(key);
    },
    /** Close it, then focus what `find` returns. That runs once the page has changed. */
    closeEditor: (find: () => HTMLElement | null | undefined) => {
      swallowHeldKey();
      returnTo.current = find;
      setOpen(null);
    },
    /** For while rendering: the editor is gone, and the focus is not its business. */
    forgetEditor: () => setOpen(null),
  };
}

/** The button in `list` that edits the comment or draft with this draft key. */
export function editButton(list: HTMLElement | null, key: string): HTMLElement | undefined {
  return [...(list?.querySelectorAll<HTMLElement>("[data-edit]") ?? [])].find((b) => b.dataset.edit === key);
}
