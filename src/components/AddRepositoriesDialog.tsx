import { useEffect, useId, useRef, useState } from "react";
import { useStore } from "../state/store";
import type { FoundRepo } from "../types";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

/** How many are shown; the search returns one more when it left some out. */
const SHOWN = 200;

const count = (n: number) => `${n} ${n === 1 ? "repository" : "repositories"}`;

type Choice = NonNullable<ReturnType<typeof useStore.getState>["repositoryChoice"]>;

/** Which of the repositories inside a picked folder to add. */
export function AddRepositoriesDialog() {
  const choice = useStore((s) => s.repositoryChoice);
  return choice && <OpenDialog key={choice.path} choice={choice} />;
}

function OpenDialog({ choice: { path, found, error } }: { choice: Choice }) {
  const repositories = useStore((s) => s.repositories);
  const close = useStore((s) => s.closeRepositoryChoice);
  const addFolder = useStore((s) => s.addFolder);
  const addRepositories = useStore((s) => s.addRepositories);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** how many are being added */
  const [adding, setAdding] = useState(0);
  const busy = adding > 0;
  const [failures, setFailures] = useState<string[]>([]);
  const allRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const aboutId = useId();

  const shown = found.slice(0, SHOWN);
  const listed = new Set(repositories.map((r) => r.id));
  const isAdded = (r: FoundRepo) => r.added || listed.has(r.path);
  const open = shown.filter((r) => !isAdded(r));
  const chosen = open.filter((r) => picked.has(r.path));
  const folder = path.split(/[\\/]/).filter(Boolean).pop() ?? path;

  // Takes the focus, which also scrolls it into view.
  useEffect(() => failureRef.current?.focus(), [failures]);

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  const add = async (button: HTMLElement) => {
    if (busy || !chosen.length) return;
    // WebKit doesn't on a click. This button keeps it while all others are disabled.
    button.focus();
    setAdding(chosen.length);
    setFailures([]);
    const failed = await addRepositories(chosen);
    setAdding(0);
    if (failed.length) setFailures(failed);
    else close();
  };

  return (
    <Dialog
      title={`Add repositories from ${folder}`}
      // Closing while they are added would hide which ones failed.
      onClose={busy ? () => {} : close}
      width={520}
      describedBy={aboutId}
      initialFocus={open.length ? allRef : cancelRef}
      footer={
        <>
          <Button ref={cancelRef} disabled={busy} onClick={close}>{failures.length ? "Close" : "Cancel"}</Button>
          <Button
            variant={error ? "primary" : "standard"}
            disabled={busy}
            onClick={() => {
              close();
              void addFolder(path);
            }}
          >
            Add this folder as it is
          </Button>
          {!error && (
            <Button variant="primary" disabled={!busy && !chosen.length} aria-disabled={busy || undefined} onClick={(e) => void add(e.currentTarget)}>
              {busy ? "Adding…" : chosen.length ? `Add ${count(chosen.length)}` : "Add repositories"}
            </Button>
          )}
        </>
      }
    >
      <div className="visually-hidden" role="status">{busy ? `Adding ${count(adding)}…` : ""}</div>
      {failures.length > 0 && (
        <div ref={failureRef} className="commit-error found-failures" role="alert" tabIndex={-1}>
          Couldn't add {count(failures.length)}:
          {failures.map((f) => <div key={f}>{f}</div>)}
        </div>
      )}
      {error ? (
        <p id={aboutId} className="confirm-detail commit-error" role="alert">
          Couldn't look for repositories in this folder: {error}
        </p>
      ) : (
        <>
          <p id={aboutId} className="confirm-detail">
            {open.length ? "Each repository you tick is added to your list on its own." : "All of these are in your list already."}
            {found.length > SHOWN && ` Only the first ${SHOWN} by name are shown.`}
          </p>
          {open.length > 0 && (
            <label className="settings-check found-all">
              <input
                ref={(el) => {
                  allRef.current = el;
                  if (el) el.indeterminate = chosen.length > 0 && chosen.length < open.length;
                }}
                type="checkbox"
                disabled={busy}
                checked={chosen.length === open.length}
                onChange={() => setPicked(new Set(chosen.length === open.length ? [] : open.map((r) => r.path)))}
              />
              <span>Select all</span>
            </label>
          )}
          <ul className="found-repos" aria-label="Repositories in this folder">
            {shown.map((r) => (
              <li key={r.path}>
                <label className="settings-check" title={r.path}>
                  <input
                    type="checkbox"
                    disabled={busy || isAdded(r)}
                    checked={isAdded(r) || picked.has(r.path)}
                    onChange={() => toggle(r.path)}
                  />
                  <span>{r.name}</span>
                  {isAdded(r) && <span className="commit-note found-added"> Already added</span>}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}
