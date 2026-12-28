import { useEffect, useState } from "react";
import { useStore } from "../state/store";
import { restartToUpdate } from "../lib/updater";
import { Button } from "./Button";

/**
 * Slim, non-blocking bar shown when an update has been downloaded and staged
 * (`updateStatus === "ready"`). "Later" hides it for this run; it reappears on
 * the next launch/interval check since the update stays staged. Deliberately
 * not a modal and not an auto-dismissing toast.
 */
export function UpdateBanner() {
  const status = useStore((s) => s.updateStatus);
  const version = useStore((s) => s.updateVersion);
  const [dismissed, setDismissed] = useState(false);

  // Re-show the banner when a different (newer) version gets staged.
  useEffect(() => {
    setDismissed(false);
  }, [version]);

  if (status !== "ready" || dismissed) return null;

  return (
    <div className="banner">
      <span className="banner-text">AgentPanel v{version} is ready.</span>
      <Button variant="quiet" onClick={() => setDismissed(true)}>
        Later
      </Button>
      <Button onClick={() => void restartToUpdate()}>
        Restart now
      </Button>
    </div>
  );
}
