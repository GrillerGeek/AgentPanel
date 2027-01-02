import type { ComponentProps } from "react";
import { useStore } from "../state/store";
import { Button } from "./Button";
import { Icon } from "./Icon";

/** Asks for a folder to add. Says so while that is searched, and keeps the focus. */
export function AddRepositoryButton({ children, ...props }: Pick<ComponentProps<typeof Button>, "children" | "title" | "variant">) {
  const addRepository = useStore((s) => s.addRepository);
  const searching = useStore((s) => s.addStep === "search");
  return (
    <Button {...props} aria-disabled={searching || undefined} onClick={() => void addRepository()}>
      <Icon name="plus" />
      {searching ? "Searching…" : children}
    </Button>
  );
}
