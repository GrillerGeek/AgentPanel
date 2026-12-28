/**
 * Program status (OSC 7501): programs, such as Claude Code, say in the terminal
 * what they are doing. `data` is what follows "7501;".
 * Protocol: http://contour-terminal.org/vt-extensions/program-status/
 *
 * Any output can contain these sequences, so nothing in one is trusted: a report
 * is read whole or not at all, and its `msg` and `title` are never kept.
 */
const STATES = ["idle", "working", "done", "blocked", "error", "clear"] as const;
export type ProgramState = (typeof STATES)[number];
export interface ProgramReport {
  state: ProgramState;
  /** The program's name, safe to show. */
  app?: string;
}

/** What a program sends to ask whether reports are read here. */
export const PROGRAM_STATUS_QUERY = "?";

/** The only thing ever sent back. It must reach the program before the reply to
 *  the device attributes query that follows, or the program takes it as a no. */
export const PROGRAM_STATUS_SUPPORT =
  "\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";

const REPORT_MAX = 4096;
const KEYS_MAX = 16;
const APP_MAX = 40;
const PAIR = /^([a-z]+)=([A-Za-z0-9_.,+/=-]*)$/;

/** The state a report gives for the whole program, or null if it is malformed or
 *  describes a single tool call (it has an `id`). */
export function parseProgramReport(data: string): ProgramReport | null {
  if (data.length > REPORT_MAX) return null;
  const pairs = data.split(":");
  if (pairs.length > KEYS_MAX) return null;
  const values = new Map<string, string>();
  for (const pair of pairs) {
    const match = PAIR.exec(pair);
    if (!match) return null;
    values.set(match[1], match[2]);
  }
  const state = STATES.find((s) => s === values.get("state"));
  if (!state || values.has("id")) return null;
  const app = values.get("app")?.replace(/[^A-Za-z0-9 ._-]/g, "").slice(0, APP_MAX);
  return app ? { state, app } : { state };
}
