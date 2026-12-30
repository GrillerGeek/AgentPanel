import { useStore } from "../state/store";
import { focusWhenGone } from "../lib/useFocusTrap";
import { Button } from "./Button";

/** Shown until the repositories are known: that they load, or why they couldn't be. With
 *  `announce`, a screen reader says so; use that in one place only. */
export function RepositoriesLoad({ announce }: { announce?: boolean }) {
  const { state, error } = useStore((s) => s.repositoriesLoad);
  const loadRepositories = useStore((s) => s.loadRepositories);
  const loading = state === "loading";
  return (
    <>
      <p role={announce ? "status" : undefined}>
        {loading ? "Loading repositories…" : `Couldn't load your repositories: ${error}`}
      </p>
      {/* Stays while it is tried again, and keeps the focus. */}
      {error !== undefined && (
        <Button
          aria-disabled={loading || undefined}
          onClick={(e) => {
            if (loading) return;
            e.currentTarget.focus(); // WebKit doesn't on a click
            focusWhenGone(e.currentTarget, () => null);
            void loadRepositories();
          }}
        >
          Try again
        </Button>
      )}
    </>
  );
}
