import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { runUpdateCheck } from "../../lib/updater";
import { Button } from "../Button";

export function About() {
  const [version, setVersion] = useState("");

  useEffect(() => {
    let alive = true;
    void getVersion()
      .then((v) => alive && setVersion(v))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="settings-field">
      <div className="settings-update-row">
        <span className="settings-version">Current version: {version || "unknown"}</span>
        <Button onClick={() => void runUpdateCheck({ manual: true })}>Check for updates</Button>
      </div>
      <small>AgentPanel also checks each time it starts.</small>
    </div>
  );
}
