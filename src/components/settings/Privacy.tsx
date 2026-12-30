import { useEffect, useState } from "react";
import { getTelemetryConsent, setTelemetryConsent } from "../../lib/telemetry";
import { useStore } from "../../state/store";
import { CheckSetting } from "./fields";

export function Privacy() {
  const pushToast = useStore((s) => s.pushToast);
  const [crashReports, setCrashReports] = useState(false);

  // Reflect the Rust-owned consent file (source of truth; not localStorage).
  useEffect(() => {
    let alive = true;
    void getTelemetryConsent()
      .then((info) => {
        if (alive) setCrashReports(info.consent === "granted");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const change = async (checked: boolean) => {
    const prev = crashReports;
    setCrashReports(checked);
    try {
      await setTelemetryConsent(checked ? "granted" : "denied");
    } catch (err) {
      // Write failure: surface as a toast, leave consent (and the checkbox)
      // as it was rather than showing a value that didn't actually persist.
      setCrashReports(prev);
      pushToast(`Couldn't update crash-report setting: ${err}`, "error");
    }
  };

  return (
    <CheckSetting label="Send anonymous crash reports" checked={crashReports} onChange={(checked) => void change(checked)}
      help="Takes effect after restart." />
  );
}
