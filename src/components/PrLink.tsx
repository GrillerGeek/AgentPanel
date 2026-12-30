import type { ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { prName } from "../lib/prState";
import type { PrInfo } from "../types";

/** Opens a pull request in the browser. A button, because the app's own window must
 *  never go to the address. */
export function PrLink({ pr, className, title, description, children }: {
  pr: PrInfo;
  className: string;
  title: string;
  /** read after the name, for what `children` show besides it */
  description?: string;
  children: ReactNode;
}) {
  return (
    <button
      role="link"
      className={className}
      aria-label={prName(pr)}
      aria-description={description}
      title={title}
      onClick={() => void openUrl(pr.url).catch(() => {})}
    >
      {children}
    </button>
  );
}
