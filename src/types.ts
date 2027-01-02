import type { Shortcuts } from "./lib/shortcuts";

// Mirrors the Rust `model.rs` structs (serialized camelCase).

/** A repository found directly inside a folder the user picked. */
export interface FoundRepo {
  path: string;
  name: string;
  /** already in the list */
  added: boolean;
}

export interface Repository {
  id: string;
  path: string;
  name: string;
  isGit: boolean;
  /** Local branch new worktrees start from; null = the primary checkout's HEAD. */
  defaultBranch: string | null;
  remote?: RemoteTarget;
}

export interface Worktree {
  id: string;
  repoId: string;
  path: string;
  name: string;
  branch: string | null;
  isPrimary: boolean;
  remote?: RemoteTarget;
}

/** One terminal pane = one Rust PTY session. A tab holds 1–2 panes. */
export interface Pane {
  id: string;
  /** command auto-run once this pane's shell spawns (agent quick-launch) */
  initialCommand?: string;
  /** the user's own command that is typed into each new shell of this pane; not an
   *  agent. Saved with the session. */
  startupCommand?: string;
  runtime?: HerdrRuntime;
  /** command that starts the agent running in this local pane again, or the one
   *  that ran there when the app closed; saved with the session */
  lastAgentCommand?: string;
  /** that agent stopped when the app closed, and the user has not dealt with it yet */
  stopped?: boolean;
}

export interface HerdrRuntime {
  kind: "herdr";
  executable: string;
  session: string;
  key: string;
  binding?: { coreId: string; address: string; machineId?: string };
  /** Imported programs are never started or terminated by this viewer. */
  attachOnly?: boolean;
  target?: RemoteTarget;
  existingOnly?: boolean;
}

export interface HerdrEndpoint { executable: string; session: string }
export interface RemoteTarget {
  endpoint: HerdrEndpoint; coreId: string; machine: string; machineId: string; session: string | null;
}
export interface HerdrMachine {
  name: string; coreId: string; host: string; session: string | null;
  state: string; why: string | null;
}
export interface HerdrTerminal {
  address: string; cwd: string; title: string | null; state: string; status: string | null;
}
export interface HerdrInventory {
  coreId: string; coreName: string; machines: HerdrMachine[]; terminals: HerdrTerminal[];
}

/** An open terminal tab. All its panes share the worktree (cwd). */
export interface TerminalTab {
  id: string;
  worktreeId: string;
  repoId?: string;
  cwd: string;
  title: string;
  panes: Pane[];
  /** Terminal-only attachment; never a local repository/worktree handle. */
  attachment?: { machine: string; session: string };
  remote?: RemoteTarget;
  /** for a 2-pane split: fraction of width given to the first pane (0.15–0.85) */
  splitRatio?: number;
  /** optional user-assigned tab color (hex), shown as a left accent stripe */
  color?: string;
  /** an agent was started from the app in the first pane; eligible for auto-title */
  agent?: boolean;
  /** user renamed this tab; stop inheriting titles from the running program */
  titlePinned?: boolean;
}

/** User settings (persisted in localStorage). */
export interface Settings {
  herdrBrowserEndpoint?: HerdrEndpoint;
  terminalRuntime: "local" | "herdr";
  herdrExecutable: string;
  herdrSession: string;
  shell: string;
  /** newline-separated KEY=VALUE pairs injected into each new terminal */
  terminalEnv: string;
  /** on macOS, auto-inject PATH from a login shell when PATH isn't set above */
  syncLoginPath: boolean;
  /** what a second pane runs beside the first terminal of a local worktree; "" for no such pane */
  sidePaneCommand: string;
  /** true once we've shown the macOS PATH onboarding tip */
  pathSyncHintShown: boolean;
  agentCommands: string[];
  /** CLI command used by "Open in editor", e.g. code, cursor, code-insiders */
  editorCommand: string;
  theme: string; // scheme slug
  /** xterm WebGL renderer — fast locally; turn off for smoother remote desktop */
  webgl: boolean;
  /** primary terminal font family; a Nerd Font fallback is appended for icons */
  fontFamily: string;
  /** terminal font size in px */
  fontSize: number;
  /** let screen readers read the terminals; slows down very busy ones */
  screenReaderMode: boolean;
  /** size of the whole interface in percent, one of `ZOOM_STEPS` */
  uiZoom: number;
  /** sidebar width in px; drag the divider next to the sidebar to change */
  sidebarWidth: number;
  /** width in px of Review and Notes; drag the divider next to the panel to change */
  reviewWidth: number;
  /** wrap long lines in Review */
  wrapDiff: boolean;
  /** OS + in-app notifications when an agent out of view finishes, needs input or exits */
  notifications: boolean;
  /** agent tabs take their title from the running CLI session (OSC title) */
  autoTabTitles: boolean;
  /** the shortcuts the user changed, "" for one that was removed; read them with
   *  `useShortcuts` or `currentShortcuts`, which add the defaults and skip what can't be used */
  shortcuts: Partial<Shortcuts>;
  /** dontAskKeys the user dismissed via "don't ask again" on a confirm dialog */
  confirmsDisabled: string[];
  /** keep each terminal's scrollback on disk so restored tabs come back with
   *  their text; stored locally in plain text, never transmitted */
  persistScrollback: boolean;
}

/** A pending confirmation prompt (driven through the store, resolved by a Promise). */
export interface ConfirmRequest {
  message: string;
  detail?: string;
  confirmLabel?: string;
  danger?: boolean;
  /** when set, offers "don't ask again" and remembers the choice in settings */
  dontAskKey?: string;
}

/** An interactive shell detected on the machine (from the Rust `list_shells`). */
export interface ShellInfo {
  /** Friendly name shown in Settings, e.g. "PowerShell 7". */
  label: string;
  /** Resolved path (or bare command) passed to the PTY. */
  path: string;
}

/** A transient notification (e.g. a failed git/gh op, or an agent update). */
export interface Toast {
  id: number;
  message: string;
  kind: "error" | "info";
  /** if set, clicking the toast activates this tab (jump-to-session) */
  focusTabId?: string;
}

/** Pull-request info for a worktree branch (via gh). */
export interface PrInfo {
  number: number;
  state: string; // OPEN | MERGED | CLOSED
  title: string;
  url: string;
  checks: string; // passing | failing | pending | none
}

/** Live status of a worktree (polled). */
export interface WorktreeStatus {
  branch: string | null;
  dirty: number;
  ahead: number;
  behind: number;
  lastCommit: string | null;
}

/** One changed file in a worktree's review diff (mirrors Rust `DiffFile`). */
export interface DiffFile {
  path: string;
  /** added | modified | deleted | untracked */
  status: string;
  added: number;
  removed: number;
  binary: boolean;
  /** has changes that aren't committed; always false for a remote worktree */
  uncommitted: boolean;
}

/** What a worktree's review is compared with (mirrors Rust `DiffBase`). */
export interface DiffBase {
  /** the branch, or `HEAD` when none was found: only uncommitted changes are shown */
  label: string;
  commits: number;
  /** the commit that is compared with, to read the list and the patches against */
  rev: string;
}

/** What there is to commit in a worktree (mirrors Rust `Uncommitted`). */
export interface Uncommitted {
  files: UncommittedFile[];
  /** folders that are repositories of their own, which can't be committed here */
  nested: string[];
}

export interface UncommittedFile {
  path: string;
  /** removed from git, but still in the folder; not ticked at first */
  kept: boolean;
  /** different once the content is */
  stamp: string;
}

/** A file that removing its worktree would lose (mirrors Rust `Blocker`). */
export interface Blocker {
  /** ends in "/" for an ignored folder, or a repository inside the worktree */
  path: string;
  /** hidden: git was told to ignore the change */
  kind: "changed" | "untracked" | "ignored" | "hidden";
}

/** What stands in the way of removing a worktree (mirrors Rust `RemovalCheck`). */
export interface RemovalCheck {
  blockers: Blocker[];
  /** what to commit to keep the changed and untracked files */
  files: UncommittedFile[];
  /** why they can't be committed here; `files` is then empty */
  noCommit: string | null;
  /** the branch that a commit would go to, and that stays; null if none is checked out */
  branch: string | null;
  /** why the worktree can't be removed, whatever its files are */
  refused: string | null;
}

/** A worktree that is being removed, or can't be without another answer. */
export interface WorktreeRemoval {
  worktree: Worktree;
  /** null when it could not be read, and for a remote worktree */
  check: RemovalCheck | null;
  busy?: "commit" | "remove";
  /** why the last step failed */
  error?: string;
  /** the commit that was just made */
  committed?: string;
  /** its folder no longer exists, or git no longer lists it: there is no worktree left to work in */
  gone?: boolean;
}

/** Where pushing a worktree's branch would take it (mirrors Rust `PushTarget`). */
export interface PushTarget {
  remote: string;
  /** the local branch, and the name it gets on the remote */
  branch: string;
  /** pushing also makes that the branch's upstream */
  setsUpstream: boolean;
  /** the id of the last commit to push; empty before the first one */
  commit: string;
  /** commits that aren't pushed yet, as far as is known here */
  ahead: number;
}

/** A worktree's commit message, and its last commit or push from Review. */
export interface Publish {
  message: string;
  /** the user's own choices, by file */
  ticks: Record<string, boolean>;
  busy?: "commit" | "push";
  /** why the last one failed */
  error?: string;
  /** what the last one did: the commit's short hash, or where it pushed */
  done?: { committed: string } | { pushed: PushTarget };
  /** what there was to commit and push right after that; the result goes when this
   *  changes */
  seen?: string;
  /** how many have ended, to refresh the review after each */
  ended?: number;
}

/** The text a line had, and its neighbours in the new file, to find it again. */
export interface CodeAnchor {
  /** the source text at the time of commenting, so a stale anchor still reads */
  code: string;
  /** the line above; missing if the diff didn't show it, or an older version saved this */
  before?: string;
  /** the line below, likewise */
  after?: string;
}

/** A review comment anchored to a line of a worktree's diff. Where that line is
 *  now is worked out each time by `placeComments`, never saved. */
export interface DiffComment extends CodeAnchor {
  id: string;
  /** worktree-relative path, as reported by `worktree_diff` */
  file: string;
  /** the new-side line number, or null for a comment about the whole file */
  line: number | null;
  body: string;
  /** when it was last put into an agent's terminal; missing if it wasn't since it was
   *  written or edited, or if an older version saved it */
  sentAt?: number;
  resolved?: boolean;
}
