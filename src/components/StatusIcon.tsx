import type { SessionState } from "../state/activity";
import { Icon, type IconName } from "./Icon";

const STATE_ICONS: Record<SessionState, IconName> = {
  running: "dot",
  idle: "ring",
  awaiting: "alert",
  finished: "check",
  failed: "close",
  disconnected: "dash",
  exited: "dash",
  unknown: "dash",
};

const CHECK_ICONS: Record<string, IconName> = { passing: "check", failing: "close", pending: "dot" };

/** What an agent does, as a shape and a colour. Decorative: say it in words too. */
export function StatusIcon({ state }: { state: SessionState | null }) {
  const shown = state ?? "unknown";
  return <span className={`agent-dot agent-${shown}`} aria-hidden="true"><Icon name={STATE_ICONS[shown]} /></span>;
}

/** The checks of a pull request (`PrInfo.checks`), likewise. */
export function CheckIcon({ checks }: { checks: string }) {
  return <span className={`pr-dot pr-${checks}`} aria-hidden="true"><Icon name={CHECK_ICONS[checks] ?? "dash"} /></span>;
}
