import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  ConfirmRequest,
  DiffComment,
  HerdrRuntime,
  HerdrEndpoint,
  HerdrInventory,
  HerdrTerminal,
  RemoteTarget,
  RemovalCheck,
  Pane,
  PrInfo,
  Publish,
  FoundRepo,
  Repository,
  Settings,
  TerminalTab,
  Toast,
  Worktree,
  WorktreeRemoval,
  WorktreeStatus,
} from "../types";
import { aggregateAgentState, panesNeedAttention, sortActiveSessions, type AgentState } from "./activity";
import {
  agentCommand, agentName, isAgentPane, isStarting, isUntouched, markAgentPane, noteShellInFront, noteStarted, paneBusy,
  runningAgentState, stateIsReported,
} from "./agentRuntime";
import { DEFAULT_THEME } from "../themes/apply";
import { saveAllScrollback } from "../lib/scrollbackRegistry";
import { bracketedPaste, focusPane, pasteToPane, runInPane } from "../lib/paneWriters";
import { composeReviewPrompt } from "../lib/reviewPrompt";
import { isUnsent } from "../lib/reviewProgress";
import { locateComments, readCommentedHunks, reviewSource } from "../lib/reviewDiff";
import { displayLabels } from "../lib/tabLabels";
import { parseDraftKey, withoutDrafts } from "../lib/diffDrafts";
import { nearestZoom, nextZoom } from "../lib/uiZoom";
import { alsoDeletesText, localRemovalText, repoWorktreeIds, reviewCounts } from "../lib/repoRemoval";

/** Reads the status of every listed worktree of a git repository. */
async function readStatuses(localOnly = false) {
  const started = ++statusSeq;
  const { repositories, worktrees } = useStore.getState();
  const gitRepoIds = new Set(repositories.filter((r) => r.isGit).map((r) => r.id));
  const all: Worktree[] = [];
  for (const [repoId, list] of Object.entries(worktrees)) {
    if (gitRepoIds.has(repoId)) all.push(...list.filter((wt) => !localOnly || !wt.remote));
  }
  const results = await Promise.all(
    all.map(async (wt): Promise<[string, WorktreeStatus | null, string | null]> => {
      try {
        return [wt.id, await invoke<WorktreeStatus>(wt.remote ? "remote_worktree_status" : "worktree_status",
          wt.remote ? { repoId: wt.repoId, path: wt.path } : { path: wt.path }), null];
      } catch (err) {
        return [wt.id, null, wt.remote ? String(err) : null];
      }
    }),
  );
  useStore.setState((s) => {
    const statuses = { ...s.statuses };
    const worktreeErrors = { ...s.worktreeErrors };
    for (const [id, status, error] of results) {
      if ((!status && !error) || started < (statusAsOf.get(id) ?? 0)) continue;
      statusAsOf.set(id, started);
      if (status) { statuses[id] = status; delete worktreeErrors[id]; }
      else if (error) { delete statuses[id]; worktreeErrors[id] = error; }
    }
    return { statuses, worktreeErrors };
  });
}

/** A list that git has just given replaces what was listed, and any error about it. */
function withWorktrees(
  s: { worktrees: Record<string, Worktree[]>; repositoryErrors: Record<string, string> },
  repoId: string,
  list: Worktree[],
) {
  return { worktrees: { ...s.worktrees, [repoId]: list }, repositoryErrors: without(s.repositoryErrors, [repoId]) };
}

/** What it takes to reopen a closed tab. Kept in memory only, never saved. */
export interface ClosedTab {
  worktreeId: string;
  repoId?: string;
  cwd: string;
  title: string;
  color?: string;
  titlePinned?: boolean;
  agent?: boolean;
}

const CLOSED_TABS_LIMIT = 10;
/** How many local repositories just added, or refreshed, have their worktrees read at the same time. */
const LOADS_AT_ONCE = 4;

let toastSeq = 0;
let statusPass: Promise<void> | null = null;
// Two passes can overlap. Each worktree keeps the answer of the one that started last.
let statusSeq = 0;
const statusAsOf = new Map<string, number>();
// Which answer about a repository's worktrees is the newest, so that a load that was
// slow to answer can't undo what happened since it started.
let worktreeSeq = 0;
const worktreesAsOf = new Map<string, number>();
const supersedeWorktrees = (repoId: string) => worktreesAsOf.set(repoId, ++worktreeSeq);
/** Read the worktrees of these repositories a few at a time, so that git doesn't take
 *  the whole computer. */
async function loadAFewAtATime(repoIds: string[]): Promise<void> {
  const waiting = [...repoIds];
  const loadNext = async () => {
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) await useStore.getState().loadWorktrees(id);
  };
  await Promise.all(Array.from({ length: LOADS_AT_ONCE }, loadNext));
}
// Resolver for the in-flight confirmation Promise (kept off-store; not serializable).
let confirmResolver: ((ok: boolean) => void) | null = null;

let tabSeq = 0;
const nextTabId = () => `t${++tabSeq}`;
let paneSeq = 0;
const nextPaneId = () => `p${++paneSeq}`;

/**
 * Advance the pane-id counter past every id restored from a saved session.
 *
 * Without this, `paneSeq` restarts at 0 each launch and would re-issue `p1` to
 * the next new pane while a restored `p1` is still open. The two panes would
 * then share a `paneSessions` entry and a scrollback file.
 */
function adoptPaneSeq(ids: string[]): void {
  for (const id of ids) {
    const n = Number(/^p(\d+)$/.exec(id)?.[1]);
    if (Number.isFinite(n) && n > paneSeq) paneSeq = n;
  }
}

const SESSION_KEY = "agentpanel.session";
/** Gates session persistence until restore has run, so boot-time store
 *  mutations (loading repos/worktrees) can't clobber the saved session. */
let hydrated = false;

interface SavedTab {
  worktreeId: string;
  repoId?: string;
  cwd: string;
  title: string;
  panes?: number;
  paneIds?: string[];
  runtimeByPane?: Record<string, HerdrRuntime>;
  attachment?: TerminalTab["attachment"];
  remote?: RemoteTarget;
  color?: string;
  titlePinned?: boolean;
  agentCommands?: Record<string, string>;
  startupCommands?: Record<string, string>;
  splitRatio?: number;
}

interface SavedSession {
  tabs: SavedTab[];
  activeIndex: number;
}

/** Whether two tabs show the same imported program, which should be open only once. */
const sameImport = (a: TerminalTab, b: TerminalTab) =>
  !!a.attachment && !!b.attachment && a.worktreeId === b.worktreeId;

/** `tab` with the name and color the person gave `other`, unless it has its own. Nothing
 *  else is taken over, so that a terminal that is already open stays as it is. */
const withLookOf = (tab: TerminalTab, other: TerminalTab): TerminalTab => ({
  ...tab,
  ...(!tab.titlePinned && other.titlePinned ? { title: other.title, titlePinned: true } : {}),
  color: tab.color ?? other.color,
});

/** The session as the last run saved it, or null without tabs. Reserves the pane ids of all
 *  its tabs, also of those that won't come back: their scrollback files may still be there,
 *  and a new pane with such an id would show and overwrite that text. */
function readSession(): SavedSession | null {
  const saved = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as SavedSession | null;
  if (!saved?.tabs?.length) return null;
  adoptPaneSeq(saved.tabs.flatMap((t) => t.paneIds ?? []));
  return saved;
}

// Now, since a terminal can be opened while the repositories load, before the restore.
try {
  readSession();
} catch {
  // restoreSession reports it.
}

/** Saved tabs that the restore left out, because their worktree was being removed. They
 *  stay in the saved session until it is known whether it is gone. */
let heldTabs: SavedTab[] = [];
/** For each of them, the ids of the open tabs that were saved before it. */
let openBeforeHeld = new Map<SavedTab, string[]>();
/** The one that was in front when it was saved, and the tab in front in its place, if any. */
let heldActive: { tab: SavedTab; instead: string | null } | null = null;

/** The saved tabs of this worktree that are not back yet. */
function tabsToRestore(worktreeId: string): SavedTab[] {
  try {
    return (hydrated ? heldTabs : readSession()?.tabs ?? []).filter((t) => t.worktreeId === worktreeId);
  } catch {
    return [];
  }
}

/** Forget the saved tabs of a worktree that has been removed, if they are not back yet. */
function forgetSavedTabs(worktreeId: string): void {
  heldTabs = heldTabs.filter((t) => t.worktreeId !== worktreeId);
  if (!tabsToRestore(worktreeId).length) return;
  try {
    const { tabs, activeIndex } = readSession()!;
    const left = tabs.filter((t) => t.worktreeId !== worktreeId);
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tabs: left, activeIndex: left.indexOf(tabs[activeIndex]) }));
  } catch (err) {
    console.error("session persist failed", err);
  }
}

/** Open the tabs that were left out, in their places: their worktree stays after all. The one
 *  that was in front is again, unless the person has gone to another tab since. */
function restoreHeldTabs(): void {
  const held = heldTabs;
  const tabs = held.map(savedToTab);
  heldTabs = [];
  if (!tabs.length) return;
  useStore.setState((s) => {
    const terminals = [...s.terminals];
    // From the last one, so that those with the same place stay in order.
    for (let i = tabs.length - 1; i >= 0; i--) {
      const before = openBeforeHeld.get(held[i]) ?? [];
      const place = terminals.reduce((after, t, at) => (before.includes(t.id) ? at + 1 : after), 0);
      terminals.splice(place, 0, tabs[i]);
    }
    const inFront = heldActive?.instead === s.activeTabId ? tabs[held.indexOf(heldActive.tab)] : undefined;
    return { terminals, activeTabId: inFront?.id ?? s.activeTabId ?? tabs[0].id };
  });
}

/** The part of the width that the left pane of a split can have. */
export const SPLIT_MIN = 0.15;
export const SPLIT_MAX = 0.85;

const SETTINGS_KEY = "agentpanel.settings";
const DEFAULT_SETTINGS: Settings = {
  terminalRuntime: "local",
  herdrExecutable: "herdr-core",
  herdrSession: "agentpanel",
  /** "" = system default: pty_spawn's default_shell() picks PowerShell on
   *  Windows and $SHELL on macOS/Linux. Never hardcode an exe here — a
   *  Windows-only default breaks fresh installs on other platforms. */
  shell: "",
  terminalEnv: "",
  syncLoginPath: true,
  sidePaneCommand: "",
  pathSyncHintShown: false,
  agentCommands: ["claude", "codex"],
  editorCommand: "code",
  theme: DEFAULT_THEME,
  webgl: true,
  fontFamily: "Cascadia Code",
  fontSize: 14,
  screenReaderMode: false,
  uiZoom: 100,
  sidebarWidth: 260,
  reviewWidth: 460,
  wrapDiff: true,
  notifications: true,
  autoTabTitles: true,
  shortcuts: {},
  confirmsDisabled: [],
  persistScrollback: true,
};
function readSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const settings: Settings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    const sidePaneCommand = typeof settings.sidePaneCommand === "string" ? settings.sidePaneCommand : "";
    return { ...settings, sidePaneCommand, uiZoom: nearestZoom(settings.uiZoom) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const EXPANDED_KEY = "agentpanel.expanded";
/** Set once the saved state is restored. Until then nothing is saved, so that a start in which
 *  the repositories can't be loaded keeps it. */
let expandedRestored = false;

/** Which repositories were expanded in the sidebar, of those in `repoIds`. */
export function loadExpanded(repoIds: string[]): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(([id, open]) => repoIds.includes(id) && typeof open === "boolean"),
    ) as Record<string, boolean>;
  } catch {
    return {};
  }
}

const NOTES_KEY = "agentpanel.notes";
const NOTES_OPEN_KEY = "agentpanel.notesOpen";

function readNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(NOTES_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function readNotesOpen(): boolean {
  try {
    return localStorage.getItem(NOTES_OPEN_KEY) === "true";
  } catch {
    return false;
  }
}

const DIFF_COMMENTS_KEY = "agentpanel.diffComments";

function readDiffComments(): Record<string, DiffComment[]> {
  try {
    const raw = localStorage.getItem(DIFF_COMMENTS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, DiffComment[]>) : {};
  } catch {
    return {};
  }
}

const DIFF_DRAFTS_KEY = "agentpanel.diffDrafts";

function readDiffDrafts(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DIFF_DRAFTS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([key, text]) => typeof text === "string" && text.trim() !== "" && parseDraftKey(key) !== null,
      ),
    );
  } catch {
    return {};
  }
}

const VIEWED_FILES_KEY = "agentpanel.viewedFiles";

function readViewedFiles(): Record<string, Record<string, string>> {
  try {
    const raw = localStorage.getItem(VIEWED_FILES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed)
        .filter(([, files]) => files && typeof files === "object")
        .map(([id, files]) => [id, Object.fromEntries(Object.entries(files).filter(([, hash]) => typeof hash === "string"))]),
    ) as Record<string, Record<string, string>>;
  } catch {
    return {};
  }
}

/** Nothing typed, committed or pushed yet. */
export const NOT_PUBLISHED: Publish = { message: "", ticks: {} };

let commentSeq = 0;
const nextCommentId = () => `c${Date.now().toString(36)}${++commentSeq}`;

interface AppState {
  repositories: Repository[];
  /** Whether `repositories` is what the person has. `error` says why loading failed, also
   *  while it is tried again. */
  repositoriesLoad: { state: "loading" | "loaded" | "failed"; error?: string };
  /** worktrees keyed by repository id */
  worktrees: Record<string, Worktree[]>;
  /** which repositories are expanded in the sidebar */
  expanded: Record<string, boolean>;
  /** live status keyed by worktree id (polled) */
  statuses: Record<string, WorktreeStatus>;
  repositoryErrors: Record<string, string>;
  worktreeErrors: Record<string, string>;
  /** PR info keyed by worktree id (polled via gh; null = no PR) */
  prs: Record<string, PrInfo | null>;

  /** open terminal tabs; each tab has 1-2 panes, each pane a live PTY */
  terminals: TerminalTab[];
  activeTabId: string | null;
  /** paneId -> Rust PTY session id, so panes can be closed deterministically */
  paneSessions: Record<string, number>;
  /** recently closed local tabs, newest last */
  closedTabs: ClosedTab[];
  /** remembers the last-active tab per worktree, so switching back to a worktree
   *  returns you to the tab you were on rather than its first one */
  lastTabByWorktree: Record<string, string>;
  /** live per-pane agent state (running/idle/awaiting/exited), keyed by paneId;
   *  recomputed by a 1s ticker from agentRuntime.ts */
  agentStatus: Record<string, AgentState>;
  /** panes whose agent finished or exited while nobody was looking, by paneId; not saved */
  unseenFinished: Record<string, true>;
  /** per-session notes, keyed by worktree id (= path); shared by a worktree's tabs */
  notes: Record<string, string>;
  /** whether the notes side panel is open (global toggle) */
  notesOpen: boolean;
  /** review comments keyed by worktree id, mirroring `notes` */
  diffComments: Record<string, DiffComment[]>;
  /** unsaved review text (new comments and edits), keyed by `draftKey` */
  diffDrafts: Record<string, string>;
  /** for each worktree id, the files marked as viewed, with the `patchHash` they had */
  viewedFiles: Record<string, Record<string, string>>;
  /** commit messages, commits and pushes by worktree id; not saved */
  publish: Record<string, Publish>;
  /** whether the diff review side panel is open (mutually exclusive with notes) */
  diffOpen: boolean;
  /** the diff file currently being read, or null for "none selected" */
  selectedDiffFile: string | null;
  /** auto-update state machine (issue #12) */
  updateStatus: "idle" | "checking" | "downloading" | "ready" | "error";
  /** the staged update's version, for the banner */
  updateVersion: string | null;
  settings: Settings;
  /** transient error/info notifications; Toasts.tsx dismisses each after a while */
  toasts: Toast[];
  /** the tab whose name and color menu the tab bar should open, until it has */
  tabMenuRequest: string | null;
  /** the repository whose New worktree form the sidebar should open, until it has */
  newWorktreeRequest: string | null;
  /** the pending confirmation prompt, if any (rendered by ConfirmDialog) */
  confirmState: ConfirmRequest | null;
  /** the worktree whose removal runs, failed or needs an answer (rendered by RemoveWorktreeDialog) */
  removal: WorktreeRemoval | null;
  /** the id of the worktree that is looked at before the question whether to remove it */
  checkingRemoval: string | null;

  loadRepositories: () => Promise<void>;
  /** Ask for a folder and add it, or offer the repositories in it. Does nothing while an
   *  earlier call still does that. */
  addRepository: () => Promise<void>;
  /** what `addRepository` waits for: the person to choose a folder, or the search in it */
  addStep: "choose" | "search" | null;
  /** a picked folder with repositories inside, while the user chooses among them */
  repositoryChoice: { path: string; found: FoundRepo[]; error?: string } | null;
  closeRepositoryChoice: () => void;
  /** add one folder, git repository or not */
  addFolder: (path: string) => Promise<void>;
  /** add each in turn; resolves with a line for every one that failed */
  addRepositories: (repos: FoundRepo[]) => Promise<string[]>;
  addRemoteRepository: (remote: RemoteTarget, path: string) => Promise<void>;
  removeRepository: (id: string) => Promise<void>;
  /** move repository `fromId` to the position of `toId` (sidebar drag; not saved) */
  moveRepository: (fromId: string, toId: string) => void;
  /** persist the current sidebar order (call when a drag ends) */
  saveRepositoryOrder: () => Promise<void>;
  /** sort repositories A→Z by name and persist */
  sortRepositoriesByName: () => Promise<void>;
  loadWorktrees: (repoId: string) => Promise<void>;
  /** reload every repository's worktrees, then their statuses and pull requests */
  refreshRepositories: () => Promise<void>;
  /** true while refreshRepositories runs */
  refreshing: boolean;
  /** how the last refreshRepositories ended, for screen readers; empty while one runs */
  refreshResult: string;
  toggleExpand: (repoId: string) => Promise<void>;
  /** expand or collapse every repository at once */
  setAllExpanded: (expanded: boolean) => void;
  refreshStatuses: () => Promise<void>;
  refreshPrs: () => Promise<void>;
  /** reopen previously-open worktree terminals (fresh shells), before those opened since the start */
  restoreSession: () => void;
  /** Create a worktree on new branch `branch`, started from `base` (a local
   *  branch). Passing `base` also saves it as the repo's default for next time;
   *  omitting it uses the saved default (or HEAD when none is saved). In a local
   *  repo, rejects with "branch-exists" if there is one, unless `useExisting` is
   *  set: that opens the branch as it is and ignores `base`. */
  createWorktree: (repoId: string, branch: string, base?: string, useExisting?: boolean) => Promise<void>;
  /** Local branch names of a repo, for the "based on" picker. */
  listBranches: (repoId: string) => Promise<string[]>;
  /** Remove a worktree, after asking. What stands in the way goes to `removal`. Does nothing
   *  while another worktree is checked or removed, or another question is open. */
  deleteWorktree: (repoId: string, worktreePath: string) => Promise<void>;
  /** Stop its terminals and remove it, once the user agreed. `acceptIgnored` has the path
   *  of every ignored file that may be lost; any other file stops the removal. */
  finishRemoval: (wt: Worktree, acceptIgnored: string[]) => Promise<void>;
  /** Keep the worktree. Does nothing while it is being removed. */
  closeRemoval: () => void;

  /** open (or focus the existing) terminal for a worktree. The first one in a local worktree
   *  gets a side pane if `sidePaneCommand` is set. */
  openWorktreeTerminal: (wt: Worktree) => void;
  attachHerdrTerminal: (endpoint: HerdrEndpoint, inventory: HerdrInventory, terminal: HerdrTerminal) => void;
  /** open an additional terminal (separate tab) for the active tab's worktree */
  duplicateActiveTerminal: () => void;
  /** run `command` in the active terminal if that is local, still untouched and not split
   *  (a startup command on the right doesn't count), and otherwise in a new terminal in the
   *  same worktree. Always a new one if new terminals open in Herdr. With `worktreeId`,
   *  always in that worktree. */
  runAgentInActive: (command: string, worktreeId?: string) => void;
  /** add a second pane to the active tab (split); in a local tab it can run a command */
  splitActiveTab: (startupCommand?: string) => void;
  /** close one pane; if it was the tab's last pane, close the tab */
  closePane: (tabId: string, paneId: string) => void;
  closeTab: (id: string) => void;
  /** close a tab, asking first if an agent in it is working. Resolves once the tab is
   *  gone, or to false when it stays: cancelled, or its program could not be stopped. This and the two below are what every
   *  button, shortcut and command should call. They do nothing while another
   *  question is open. */
  requestCloseTab: (id: string) => Promise<boolean>;
  /** close one pane, asking first if its agent is working */
  requestClosePane: (tabId: string, paneId: string) => Promise<void>;
  /** close all of a worktree's terminals, asking first unless it only detaches */
  requestCloseSession: (worktreeId: string) => Promise<void>;
  /** open a fresh shell where the most recently closed tab was */
  reopenLastTab: () => void;
  updateSettings: (partial: Partial<Settings>) => void;
  /** Make the interface a step larger (1) or smaller (-1), or 100% again (0). */
  zoom: (direction: 1 | -1 | 0) => void;
  setActiveTab: (id: string) => void;
  /** make a worktree the active one (its tabs fill the tab bar), returning to the
   *  tab last used in it */
  setActiveWorktree: (worktreeId: string) => void;
  /** go to the next tab with an agent that needs the user, in the order of the
   *  session list, and start over after the last; does nothing if there is none */
  goToNextWaiting: () => void;
  /** set (replace) the note text for a worktree */
  setNote: (worktreeId: string, text: string) => void;
  /** Review or Notes, if one is open, is behind the terminal: a narrow window shows only one
   *  of them. The toggles then bring it to the front (kept by App.tsx) */
  panelBehind: boolean;
  /** open/close the notes side panel */
  toggleNotes: () => void;
  /** attach a review comment to a line (or to a whole file when line is null) */
  addDiffComment: (worktreeId: string, draft: Omit<DiffComment, "id">) => void;
  /** replace a saved comment's text; blank text changes nothing */
  updateDiffComment: (worktreeId: string, id: string, body: string) => void;
  /** keep unsaved review text under a `draftKey`; blank text deletes it */
  setDiffDraft: (key: string, text: string) => void;
  removeDiffComment: (worktreeId: string, id: string) => void;
  clearDiffComments: (worktreeId: string) => void;
  /** a resolved comment is folded away and not sent */
  setResolved: (worktreeId: string, id: string, resolved: boolean) => void;
  /** save the `patchHash` that the user marked as viewed; null unmarks the file */
  setViewed: (worktreeId: string, file: string, hash: string | null) => void;
  setPublish: (worktreeId: string, change: Partial<Publish>) => void;
  /** open/close the diff review panel */
  toggleDiff: () => void;
  setSelectedDiffFile: (file: string | null) => void;
  /** insert a worktree's review comments that are neither sent nor resolved, or only
   *  `commentId`, into the terminal of one of its `reviewTargets`, and go there. Asks
   *  first if the agent waits for an answer, or if nothing says that it still runs.
   *  Gives the lines that the code is on now, and says which code has changed. The
   *  comments stay, and count as sent once they are pasted. */
  sendReviewToAgent: (worktreeId: string, paneId: string, commentId?: string) => Promise<void>;
  setUpdate: (status: AppState["updateStatus"], version?: string | null) => void;
  /** replace what is known about the agents (called by the 1s ticker) */
  setAgentStatus: (status: Record<string, AgentState>, unseenFinished: Record<string, true>) => void;
  /** keep each local pane's `lastAgentCommand` in step with what runs there
   *  (called by the 1s ticker). With `onlyAdd`, a command that is known stays even
   *  if its agent is gone. */
  syncAgentCommands: (onlyAdd?: boolean) => void;
  /** start the agent that stopped with the app in its pane again; does nothing
   *  while the pane's shell isn't connected */
  restartAgent: (paneId: string) => void;
  /** stop offering to restart the pane's agent */
  dismissStopped: (paneId: string) => void;
  /** note that the user has looked at a tab */
  markSeen: (tabId: string) => void;
  setPaneSession: (paneId: string, sessionId: number) => void;
  setPaneBinding: (paneId: string, binding: NonNullable<HerdrRuntime["binding"]>) => void;
  markRemoteAttempt: (paneId: string) => void;
  /** set the split ratio for a 2-pane tab (drag-resize) */
  setSplitRatio: (tabId: string, ratio: number) => void;
  /** ask for the menu of a tab in the active worktree; null once it is open */
  requestTabMenu: (tabId: string | null) => void;
  requestNewWorktree: (repoId: string | null) => void;
  /** rename a tab (right-click → rename); pins the title against auto-updates */
  renameTab: (tabId: string, title: string) => void;
  /** adopt the title an agent CLI reported via OSC (xterm onTitleChange) for the
   *  tab whose first pane is `paneId` — no-op unless the tab is an agent tab,
   *  isn't pinned, and the autoTabTitles setting is on */
  inheritTabTitle: (paneId: string, title: string) => void;
  /** assign or clear a tab's color (right-click → color) */
  setTabColor: (tabId: string, color: string | undefined) => void;
  /** move tab `fromId` to the position of `toId` (drag-reorder) */
  reorderTab: (fromId: string, toId: string) => void;
  /** close (await) all panes for a worktree so its directory is unlocked */
  closeWorktreeTerminals: (worktreeId: string, requireStopped?: boolean) => Promise<void>;
  pushToast: (message: string, kind?: Toast["kind"], focusTabId?: string) => void;
  dismissToast: (id: number) => void;
  /** show a confirmation dialog; resolves true if confirmed. Auto-true if the
   *  request's dontAskKey was previously dismissed. */
  requestConfirm: (req: ConfirmRequest) => Promise<boolean>;
  /** resolve the open confirmation (called by ConfirmDialog) */
  resolveConfirm: (ok: boolean, dontAskAgain?: boolean) => void;
}

/** Closing this pane stops a Herdr program, rather than detaching from it. */
const stopsHerdrProgram = (p: Pane) => !!p.runtime && !p.runtime.attachOnly && !p.runtime.target;

/** Closing this tab only detaches; its programs keep running. */
const onlyDetaches = (t: TerminalTab) => !!t.attachment || !!t.remote;

/** `closed` plus those of `tabs` that can be reopened. A Herdr, attached or
 *  remote terminal is a program that lives elsewhere, which a fresh local shell
 *  would not bring back. */
function recordClosed(closed: ClosedTab[], tabs: TerminalTab[]): ClosedTab[] {
  const local = tabs.filter((t) => !t.attachment && !t.remote && !t.panes.some((p) => p.runtime));
  return [
    ...closed,
    ...local.map(({ worktreeId, repoId, cwd, title, color, titlePinned, agent }) =>
      ({ worktreeId, repoId, cwd, title, color, titlePinned, agent })),
  ].slice(-CLOSED_TABS_LIMIT);
}

/** `terminals` with every pane passed through `change`; the same array if that
 *  returns each pane as it was. */
function mapPanes(terminals: TerminalTab[], change: (pane: Pane) => Pane): TerminalTab[] {
  const next = terminals.map((t) => {
    const panes = t.panes.map(change);
    return panes.some((p, i) => p !== t.panes[i]) ? { ...t, panes } : t;
  });
  return next.some((t, i) => t !== terminals[i]) ? next : terminals;
}

function without<T>(record: Record<string, T>, keys: string[]): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));
}

/** What closing `panes` would interrupt: how many are busy, and what the agents
 *  among them are doing. Read live, since `agentStatus` shows a plain shell as idle. */
function interruptedBy(panes: Pane[]): { busy: number; agents: AgentState[] } {
  const now = Date.now();
  const busy = panes.flatMap((p) => paneBusy(p.id, now) ?? []);
  return { busy: busy.length, agents: busy.filter((b) => b.agent).map((b) => b.state) };
}

const OTHER_PROGRAM_ENDS = "Something here is still running — closing ends it.";

/** What a restored pane knows about what ran in it: its startup command, which runs
 *  again, or else the agent that stopped. */
function lastRun(tab: SavedTab, paneId: string): Partial<Pane> {
  const startupCommand: unknown = tab.remote || tab.attachment ? undefined : tab.startupCommands?.[paneId];
  if (startupCommand && typeof startupCommand === "string") return { startupCommand };
  const command = tab.agentCommands?.[paneId];
  return command ? { lastAgentCommand: command, stopped: true } : {};
}

/** A split ratio as it was saved, unless that is no ratio a split can have. */
const savedRatio = (ratio: unknown) =>
  typeof ratio === "number" && ratio >= SPLIT_MIN && ratio <= SPLIT_MAX ? ratio : undefined;

/** A tab as it was saved, with its panes, whose programs are not running. */
function savedToTab(t: SavedTab): TerminalTab {
  const saved = t.paneIds?.slice(0, 2) ?? [];
  const count = Math.max(1, Math.min(2, t.panes ?? saved.length ?? 1));
  // Sessions written by v0.6.x stored only a count; mint ids for those.
  const panes: Pane[] =
    saved.length > 0
      ? saved.map((id) => ({ id, ...lastRun(t, id), runtime: t.runtimeByPane?.[id] ? { ...t.runtimeByPane[id],
          ...(t.runtimeByPane[id].target ? { existingOnly: true } : {}) } : undefined }))
      : Array.from({ length: count }, () => ({ id: nextPaneId() }));
  return {
    id: nextTabId(),
    worktreeId: t.worktreeId,
    // Local tabs were once saved without it.
    repoId: t.repoId ?? Object.values(useStore.getState().worktrees).flat().find((w) => w.id === t.worktreeId)?.repoId,
    cwd: t.cwd,
    title: t.title,
    panes,
    attachment: t.attachment,
    remote: t.remote,
    color: t.color,
    titlePinned: t.titlePinned,
    splitRatio: savedRatio(t.splitRatio),
  };
}

/** Build a fresh single-pane tab for a worktree. */
function newPane(initialCommand?: string, remote?: RemoteTarget): Pane {
  const settings = useStore.getState().settings;
  if (remote) return { id: nextPaneId(), initialCommand, runtime: { kind: "herdr", ...remote.endpoint,
    key: crypto.randomUUID().replaceAll("-", ""), target: remote } };
  return { id: nextPaneId(), initialCommand, ...(settings.terminalRuntime === "herdr" ? {
    runtime: { kind: "herdr" as const, executable: settings.herdrExecutable, session: settings.herdrSession,
      key: crypto.randomUUID().replaceAll("-", "") },
  } : {}) };
}

function newTab(worktreeId: string, cwd: string, title: string, initialCommand?: string, agent?: boolean, remote?: RemoteTarget, repoId?: string): TerminalTab {
  return { id: nextTabId(), worktreeId, cwd, title, panes: [newPane(initialCommand, remote)], agent, remote, repoId };
}

/** List an added repository, expanded. The backend returns one it already had
 *  without saying so, so say it here. */
function showRepository(repo: Repository) {
  const { repositories, expanded, pushToast } = useStore.getState();
  const listed = repositories.find((r) => r.id === repo.id);
  useStore.setState({
    repositories: listed ? repositories : [...repositories, repo],
    expanded: { ...expanded, [repo.id]: true },
  });
  if (listed) pushToast(`${listed.name} is already in your list.`, "info");
}

/** Start an agent in the pane's own shell, and note that it runs there. Its tab is
 *  called `title`, if given, unless the user named it. Returns `false` and changes
 *  nothing when the shell isn't connected. */
function startAgentIn(paneId: string, command: string, title?: string): boolean {
  if (!runInPane(paneId, command)) return false;
  markAgentPane(paneId, command);
  useStore.setState((s) => ({
    terminals: mapPanes(s.terminals, (p) => (p.id === paneId ? { ...p, lastAgentCommand: command, stopped: undefined } : p))
      // A tab is named by its first pane, so an agent in the second one doesn't count.
      .map((t) => (t.panes[0]?.id === paneId ? { ...t, agent: true, title: (!t.titlePinned && title) || t.title } : t)),
  }));
  return true;
}

export const useStore = create<AppState>((set, get) => ({
  repositories: [],
  repositoriesLoad: { state: "loading" },
  worktrees: {},
  expanded: {},
  statuses: {},
  repositoryErrors: {},
  worktreeErrors: {},
  refreshing: false,
  refreshResult: "",
  prs: {},
  terminals: [],
  activeTabId: null,
  paneSessions: {},
  closedTabs: [],
  lastTabByWorktree: {},
  agentStatus: {},
  unseenFinished: {},
  notes: readNotes(),
  notesOpen: readNotesOpen(),
  diffComments: readDiffComments(),
  diffDrafts: readDiffDrafts(),
  viewedFiles: readViewedFiles(),
  publish: {},
  diffOpen: false,
  panelBehind: false,
  selectedDiffFile: null,
  updateStatus: "idle",
  updateVersion: null,
  settings: readSettings(),
  toasts: [],
  tabMenuRequest: null,
  newWorktreeRequest: null,
  confirmState: null,
  removal: null,
  checkingRemoval: null,
  repositoryChoice: null,
  addStep: null,

  loadRepositories: async () => {
    set((s) => ({ repositoriesLoad: { ...s.repositoriesLoad, state: "loading" } }));
    let repositories: Repository[];
    try {
      repositories = await invoke<Repository[]>("list_repositories");
    } catch (err) {
      console.error("list_repositories failed", err);
      set({ repositoriesLoad: { state: "failed", error: String(err) } });
      return;
    }
    const restored = loadExpanded(repositories.map((r) => r.id));
    expandedRestored = true;
    // What was expanded or collapsed meanwhile wins.
    set((s) => ({ repositories, repositoriesLoad: { state: "loaded" }, expanded: { ...restored, ...s.expanded } }));
    // Remote discovery must not hold restored viewers behind an unavailable
    // host. Local tabs still need their worktree inventory before hydration.
    const remoteLoads = Promise.all(repositories.filter((r) => r.remote).map((r) => get().loadWorktrees(r.id)));
    await Promise.all(repositories.filter((r) => !r.remote).map((r) => get().loadWorktrees(r.id)));
    // Once: loading again must not open the saved tabs again.
    if (!hydrated) get().restoreSession();
    void get().refreshPrs();
    await remoteLoads;
    await get().refreshStatuses();
  },

  addRepository: async () => {
    if (get().addStep || get().repositoryChoice) return;
    let choice: NonNullable<AppState["repositoryChoice"]>;
    set({ addStep: "choose" });
    try {
      const path = await open({ directory: true, multiple: false, title: "Add repository or folder" });
      if (typeof path !== "string") return; // cancelled
      set({ addStep: "search" });
      choice = await invoke<FoundRepo[]>("find_repositories", { path }).then(
        (found) => ({ path, found }),
        (err) => ({ path, found: [], error: String(err) }),
      );
    } finally {
      set({ addStep: null });
    }
    if (choice.found.length || choice.error !== undefined) set({ repositoryChoice: choice });
    else await get().addFolder(choice.path);
  },

  closeRepositoryChoice: () => set({ repositoryChoice: null }),

  addFolder: async (path) => {
    let repo: Repository;
    try {
      repo = await invoke<Repository>("add_repository", { path });
    } catch (err) {
      get().pushToast(`Couldn't add repository: ${err}`);
      return;
    }
    showRepository(repo);
    await get().loadWorktrees(repo.id);
  },

  addRepositories: async (found) => {
    const added: Repository[] = [];
    const failed: string[] = [];
    // One at a time: each rewrites the whole saved list.
    for (const { path, name } of found) {
      try {
        added.push(await invoke<Repository>("add_repository", { path }));
      } catch (err) {
        failed.push(`${name}: ${err}`);
      }
    }
    set((s) => ({
      repositories: [...s.repositories, ...added.filter((r) => !s.repositories.some((x) => x.id === r.id))],
      expanded: { ...s.expanded, ...Object.fromEntries(added.map((r) => [r.id, true])) },
    }));
    // Not awaited: git takes a while in many repositories.
    void loadAFewAtATime(added.map((r) => r.id)).then(() => get().refreshStatuses());
    return failed;
  },

  addRemoteRepository: async (remote, path) => {
    const repo = await invoke<Repository>("add_remote_repository", { remote, path });
    showRepository(repo);
    await get().loadWorktrees(repo.id);
    await get().refreshStatuses();
  },

  moveRepository: (fromId, toId) =>
    set((s) => {
      if (fromId === toId) return s;
      const arr = [...s.repositories];
      const from = arr.findIndex((r) => r.id === fromId);
      const to = arr.findIndex((r) => r.id === toId);
      if (from < 0 || to < 0) return s;
      const [moved] = arr.splice(from, 1);
      arr.splice(to, 0, moved);
      return { repositories: arr };
    }),

  saveRepositoryOrder: async () => {
    try {
      await invoke("reorder_repositories", { ids: get().repositories.map((r) => r.id) });
    } catch (err) {
      get().pushToast(`Couldn't save repository order: ${err}`);
    }
  },

  sortRepositoriesByName: async () => {
    set((s) => ({
      repositories: [...s.repositories].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }),
      ),
    }));
    await get().saveRepositoryOrder();
  },

  removeRepository: async (id) => {
    try {
      await invoke("remove_repository", { id });
    } catch (err) {
      get().pushToast(`Couldn't remove repository: ${err}`);
      return;
    }
    supersedeWorktrees(id);
    set((s) => {
      const wtIds = repoWorktreeIds(s, id);
      const worktrees = { ...s.worktrees };
      delete worktrees[id];
      // Drop terminals belonging to this repo's worktrees (their panes unmount
      // and fire pty_close).
      const removed = s.terminals.filter((t) => wtIds.has(t.worktreeId));
      const terminals = s.terminals.filter((t) => !wtIds.has(t.worktreeId));
      const paneSessions = { ...s.paneSessions };
      for (const t of removed) for (const p of t.panes) delete paneSessions[p.id];
      const notes = { ...s.notes };
      for (const wtId of wtIds) delete notes[wtId];
      const diffComments = { ...s.diffComments };
      for (const wtId of wtIds) delete diffComments[wtId];
      const diffDrafts = withoutDrafts(s.diffDrafts, (d) => wtIds.has(d.worktreeId));
      const viewedFiles = without(s.viewedFiles, [...wtIds]);
      const publish = without(s.publish, [...wtIds]);
      const activeTabId =
        s.activeTabId && terminals.some((t) => t.id === s.activeTabId)
          ? s.activeTabId
          : (terminals.at(-1)?.id ?? null);
      return {
        repositories: s.repositories.filter((r) => r.id !== id),
        worktrees,
        terminals,
        paneSessions,
        notes,
        diffComments,
        diffDrafts,
        viewedFiles,
        publish,
        activeTabId,
      };
    });
  },

  loadWorktrees: async (repoId) => {
    const started = ++worktreeSeq;
    const outdated = () => started < (worktreesAsOf.get(repoId) ?? 0);
    try {
      const list = await invoke<Worktree[]>("list_worktrees", { repoId });
      if (outdated()) return;
      worktreesAsOf.set(repoId, started);
      set((s) => withWorktrees(s, repoId, list));
    } catch (err) {
      console.error(`list_worktrees failed for ${repoId}`, err);
      if (outdated()) return;
      // A failure outranks older answers only when there is a list to protect (a
      // repository that loaded has at least its own folder). Otherwise a slow
      // first load must still arrive, or startup drops the saved tabs.
      if (get().worktrees[repoId]?.length) worktreesAsOf.set(repoId, started);
      // What is listed already stays, possibly stale. A local repository that
      // never loaded shows as empty rather than loading for ever.
      set((s) => ({ worktrees: s.worktrees[repoId] || s.repositories.find((r) => r.id === repoId)?.remote ? s.worktrees : { ...s.worktrees, [repoId]: [] },
        repositoryErrors: { ...s.repositoryErrors, [repoId]: String(err) } }));
    }
  },

  refreshRepositories: async () => {
    if (get().refreshing) return;
    set({ refreshing: true, refreshResult: "" });
    try {
      const { repositories } = get();
      // As at startup, an unavailable host must not hold back anything local.
      const remoteLoads = Promise.all(repositories.filter((r) => r.remote).map((r) => get().loadWorktrees(r.id)));
      await loadAFewAtATime(repositories.filter((r) => !r.remote).map((r) => r.id));
      const prs = get().refreshPrs();
      // Local rows get their statuses now. Not through a running pass, which
      // may itself be waiting for a remote host.
      if (repositories.some((r) => r.remote)) await readStatuses(true);
      await remoteLoads;
      // A pass that is running may have started before the new rows were listed.
      while (statusPass) await statusPass;
      await Promise.all([get().refreshStatuses(), prs]);
    } finally {
      const unread = get().repositories.some((r) => get().repositoryErrors[r.id]);
      set({ refreshing: false, refreshResult: unread ? "Some repositories couldn't be read" : "Repositories refreshed" });
    }
  },

  toggleExpand: async (repoId) => {
    const willExpand = !get().expanded[repoId];
    set((s) => ({ expanded: { ...s.expanded, [repoId]: willExpand } }));
    if (willExpand && !get().worktrees[repoId]) {
      await get().loadWorktrees(repoId);
    }
  },

  setAllExpanded: (expanded) =>
    set((s) => {
      const next: Record<string, boolean> = {};
      for (const r of s.repositories) next[r.id] = expanded;
      return { expanded: next };
    }),

  refreshStatuses: async () => {
    // Polling never piles up: while a pass runs, another is not started.
    if (statusPass) return;
    statusPass = readStatuses().finally(() => { statusPass = null; });
    await statusPass;
  },

  refreshPrs: async () => {
    const gitRepoIds = new Set(get().repositories.filter((r) => r.isGit).map((r) => r.id));
    const all: Worktree[] = [];
    for (const [repoId, list] of Object.entries(get().worktrees)) {
      if (gitRepoIds.has(repoId)) all.push(...list.filter((wt) => !wt.remote));
    }
    const results = await Promise.all(
      all.map(async (wt): Promise<[string, PrInfo | null]> => {
        try {
          return [wt.id, await invoke<PrInfo | null>("worktree_pr", { path: wt.path })];
        } catch {
          return [wt.id, null];
        }
      }),
    );
    set((s) => {
      const prs = { ...s.prs };
      for (const [id, pr] of results) prs[id] = pr;
      return { prs };
    });
  },

  restoreSession: () => {
    let restored: { tabs: TerminalTab[]; activeTabId: string } | null = null;
    try {
      const saved = readSession();
      if (saved) {
        // Local tabs require a current worktree. Imported terminal bindings
        // survive independently, including while their machine is offline.
        const existing = new Set(Object.values(get().worktrees).flat().map((w) => w.id));
        const usable = saved.tabs.filter((t) => t.attachment
          ? t.paneIds?.length === 1 && t.paneIds.every((id) => {
              const r = t.runtimeByPane?.[id];
              return r?.attachOnly && r.binding?.coreId && r.binding.address && t.cwd;
            })
          : t.remote ? !!t.paneIds?.length && t.paneIds.every((id) => !!t.runtimeByPane?.[id]?.target)
          : existing.has(t.worktreeId) && !Object.values(t.runtimeByPane ?? {}).some((r) => r.attachOnly || r.target));
        // Not into a folder that is being deleted, where a startup command would run.
        const { removal } = get();
        const removing = removal?.busy === "remove" ? removal.worktree.id : undefined;
        heldTabs = usable.filter((t) => t.worktreeId === removing);
        const valid = usable.filter((t) => t.worktreeId !== removing);
        const activeSaved = saved.tabs[saved.activeIndex] ?? saved.tabs[0];
        // Not if a terminal was opened while the repositories loaded: the person stays in that.
        heldActive = heldTabs.includes(activeSaved) && !get().activeTabId ? { tab: activeSaved, instead: null } : null;
        if (valid.length) {
          const tabs = valid.map(savedToTab);
          openBeforeHeld = new Map(heldTabs.map((held) =>
            [held, tabs.filter((_, i) => usable.indexOf(valid[i]) < usable.indexOf(held))
              // An imported terminal that is open already takes the place of its saved tab.
              .map((t) => (get().terminals.find((open) => sameImport(open, t)) ?? t).id)]));
          const active = tabs[valid.indexOf(activeSaved)] ?? tabs.find((t) => t.worktreeId === activeSaved.worktreeId) ?? tabs[0];
          // A session may have been saved with an imported terminal in it twice.
          const single = tabs.reduce<TerminalTab[]>((kept, tab) =>
            kept.some((t) => sameImport(t, tab))
              ? kept.map((t) => (sameImport(t, tab) ? withLookOf(t, tab) : t))
              : [...kept, tab], []);
          restored = { tabs: single, activeTabId: (single.find((t) => sameImport(t, active)) ?? active).id };
        }
      }
    } catch (err) {
      console.error("restoreSession failed", err);
    }
    // First, so that the merged tabs are saved.
    hydrated = true;
    if (!restored) return;
    const { tabs, activeTabId } = restored;
    if (heldActive) heldActive.instead = activeTabId;
    // Terminals opened while the repositories loaded stay as they are, after the saved
    // ones, and the person stays in the one they are in. An imported terminal attached
    // meanwhile takes the place of its saved tab, or its program would be shown twice.
    set((s) => ({
      terminals: [
        ...tabs.map((tab) => {
          const open = s.terminals.find((t) => sameImport(t, tab));
          return open ? withLookOf(open, tab) : tab;
        }),
        ...s.terminals.filter((t) => !tabs.some((tab) => sameImport(tab, t))),
      ],
      activeTabId: s.activeTabId ?? activeTabId,
    }));
  },

  createWorktree: async (repoId, branch, base, useExisting) => {
    const remote = !!get().repositories.find((r) => r.id === repoId)?.remote;
    const list = await (remote
      ? invoke<Worktree[]>("remote_create_worktree", { repoId, branch, base })
      : invoke<Worktree[]>("create_worktree", { repoId, branch, base, useExisting }));
    supersedeWorktrees(repoId);
    set((s) => ({
      ...withWorktrees(s, repoId, list),
      expanded: { ...s.expanded, [repoId]: true },
      repositories: base && !remote && !useExisting
        ? s.repositories.map((r) => (r.id === repoId ? { ...r, defaultBranch: base } : r))
        : s.repositories,
    }));
    const wt = list.find((w) => w.branch === branch);
    if (wt) get().openWorktreeTerminal(wt);
  },

  listBranches: (repoId) => invoke<string[]>(get().repositories.find((r) => r.id === repoId)?.remote ? "remote_list_branches" : "list_branches", { repoId }),

  deleteWorktree: async (repoId, worktreePath) => {
    if (get().removal || get().checkingRemoval || get().confirmState) return;
    const wt = (get().worktrees[repoId] ?? []).find((w) => w.path === worktreePath);
    if (!wt || wt.isPrimary) {
      get().pushToast("Couldn't remove worktree: Select a linked worktree to remove.");
      return;
    }
    const remote = isRemoteRepo(get(), repoId);
    set({ checkingRemoval: wt.id });
    const removal = await checkRemoval(wt);
    set({ checkingRemoval: null });
    if (removal.error || removal.check?.refused || removal.check?.blockers.length) {
      set({ removal });
      return;
    }
    const counts = reviewCounts(get(), [wt.id]);
    if (!await get().requestConfirm({
      message: `Remove worktree "${wt.name}"${remote ? ` on ${wt.remote?.machine}` : ""}?`,
      detail: remote
        ? `Deletes the remote directory ${worktreePath}.${alsoDeletesText(counts)} The branch is kept. All programs in this machine's selected Herdr session must have exited; closing tabs only detaches. Modified, untracked, ignored files, locked and detached worktrees block removal. Stop other tools using this checkout before continuing.`
        : `${localRemovalText(counts, removal.check?.branch)} If files that are in no commit turn up before that, nothing is deleted and AgentPanel asks again.`,
      confirmLabel: remote ? "Remove remote worktree" : "Stop terminals and remove",
      danger: true,
    })) return;
    await get().finishRemoval(wt, []);
  },

  finishRemoval: async (wt, acceptIgnored) => {
    const running = get().removal;
    if (running?.busy) {
      // Not if it is this one, as after a second click.
      if (running.worktree.id !== wt.id) {
        get().pushToast(`Worktree "${wt.name}" was not removed, because AgentPanel is still busy with worktree "${running.worktree.name}". Try again when that is done.`);
      }
      return;
    }
    set({ removal: { worktree: wt, check: null, busy: "remove" } });
    const { repoId, path: worktreePath } = wt;
    const prev = get().worktrees[repoId] ?? [];
    const remote = isRemoteRepo(get(), repoId);
    try {
      // Release Windows cwd locks only after preflight and explicit consent.
      // The backend repeats the check to protect edits made since preflight.
      if (!remote) {
        // A program in Herdr outlives AgentPanel, and only an open tab can stop it.
        if (tabsToRestore(wt.id).some((t) => Object.keys(t.runtimeByPane ?? {}).length)) {
          throw new Error("AgentPanel has not opened this worktree's saved terminals yet, and one may still run in Herdr. Wait until the repositories have loaded, then try again.");
        }
        await get().closeWorktreeTerminals(wt.id, true);
      }
      const list = await (remote
        ? invoke<Worktree[]>("remote_delete_worktree", { repoId, worktreePath })
        : invoke<Worktree[]>("delete_worktree", { repoId, worktreePath, acceptIgnored }));
      // Before waiting for anything: a load that started earlier still has the row.
      supersedeWorktrees(repoId);
      set((s) => withWorktrees(s, repoId, list));
      // A list loaded while this waits is newer than `list` and stays.
      // For a local one, what was opened there since.
      await get().closeWorktreeTerminals(wt.id);
      forgetSavedTabs(wt.id);
      set((s) => {
        const stillThere = new Set(list.map((w) => w.id));
        const removedIds = prev.filter((w) => !stillThere.has(w.id)).map((w) => w.id);
        const notes = { ...s.notes };
        for (const wtId of removedIds) delete notes[wtId];
        const diffComments = { ...s.diffComments };
        for (const wtId of removedIds) delete diffComments[wtId];
        const diffDrafts = withoutDrafts(s.diffDrafts, (d) => removedIds.includes(d.worktreeId));
        const viewedFiles = without(s.viewedFiles, removedIds);
        const publish = without(s.publish, removedIds);
        return { notes, diffComments, diffDrafts, viewedFiles, publish, removal: null,
          closedTabs: s.closedTabs.filter((t) => t.worktreeId !== wt.id) };
      });
    } catch (err) {
      const error = String(err);
      if (remote) {
        set({ removal: { worktree: wt, check: null, error } });
        restoreHeldTabs();
        return;
      }
      // Git takes a worktree off its list even if it can't delete all of the folder.
      await get().loadWorktrees(repoId);
      const { worktrees, repositoryErrors } = get();
      const unlisted = !repositoryErrors[repoId] && !worktrees[repoId]?.some((w) => w.id === wt.id);
      const left = await checkRemoval(wt, { error });
      if (unlisted || left.gone) heldTabs = []; // there is no folder to open them in, or only what is left of it
      set({
        removal: unlisted && !left.gone ? {
          worktree: wt, check: null, gone: true,
          error: `Git no longer lists this worktree, but its folder ${worktreePath} is still there. Look at what is left in it, and delete it yourself if you don't need that. What went wrong: ${error}`,
        } : left,
      });
      restoreHeldTabs();
    }
  },

  closeRemoval: () => set((s) => (s.removal?.busy === "remove" ? s : { removal: null })),

  openWorktreeTerminal: (wt) => {
    const existing = get().terminals.find((t) => t.worktreeId === wt.id);
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }
    const tab = newTab(wt.id, wt.path, wt.name, undefined, undefined, wt.remote, wt.repoId);
    const startupCommand = get().settings.sidePaneCommand;
    if (startupCommand && !wt.remote && !tabsToRestore(wt.id).length) tab.panes.push({ ...newPane(), startupCommand });
    set((s) => ({ terminals: [...s.terminals, tab], activeTabId: tab.id }));
  },

  attachHerdrTerminal: (endpoint, inventory, terminal) => {
    const remote = terminal.address.includes("/");
    const machineName = remote ? terminal.address.split("/")[0] : "This computer";
    const machine = remote ? inventory.machines.find((m) => m.name === machineName) : undefined;
    if (terminal.state !== "live" || !terminal.cwd || !inventory.coreId ||
        (remote && (!machine?.coreId || machine.state !== "connected"))) {
      get().pushToast("Terminal is unavailable. Refresh Machines before attaching.");
      return;
    }
    const binding = { coreId: inventory.coreId, address: terminal.address,
      ...(machine ? { machineId: machine.coreId } : {}) };
    // Include endpoint and remote core identity: equal paths and short terminal
    // IDs on different machines/sessions must never collide with local worktrees.
    const worktreeId = `herdr:${JSON.stringify([endpoint.executable, endpoint.session, binding])}`;
    const existing = get().terminals.find((t) => t.worktreeId === worktreeId);
    if (existing) { set({ activeTabId: existing.id }); return; }
    const pane: Pane = { id: nextPaneId(), runtime: { kind: "herdr", ...endpoint,
      key: crypto.randomUUID().replaceAll("-", ""), binding, attachOnly: true } };
    const tab: TerminalTab = { id: nextTabId(), worktreeId, cwd: terminal.cwd,
      title: terminal.title || terminal.address, panes: [pane],
      attachment: { machine: machineName, session: machine?.session ?? (machine ? "default" : endpoint.session) } };
    set((s) => ({ terminals: [...s.terminals, tab], activeTabId: tab.id, diffOpen: false }));
  },

  duplicateActiveTerminal: () => {
    const active = get().terminals.find((t) => t.id === get().activeTabId);
    if (!active || active.attachment) return;
    const tab = newTab(active.worktreeId, active.cwd, active.title, undefined, undefined, active.remote, active.repoId);
    set((s) => ({ terminals: [...s.terminals, tab], activeTabId: tab.id }));
  },

  runAgentInActive: (command, worktreeId) => {
    const { terminals, activeTabId } = get();
    const inWorktree = worktreeId === undefined ? terminals : terminals.filter((t) => t.worktreeId === worktreeId);
    const active = inWorktree.find((t) => t.id === activeTabId) ?? (worktreeId === undefined ? undefined : inWorktree.at(-1));
    if (!active || active.attachment) return;
    const title = `${active.title} · ${command}`;
    const [pane, second] = active.panes;
    // With Herdr chosen for new terminals, the agent is meant to outlive the app.
    const reuse = !active.remote && (!second || second.startupCommand) && get().settings.terminalRuntime !== "herdr" && isUntouched(pane.id);
    if (reuse && startAgentIn(pane.id, command, title)) return;
    const tab = newTab(active.worktreeId, active.cwd, title, command, true, active.remote, active.repoId);
    set((s) => ({ terminals: [...s.terminals, tab], activeTabId: tab.id }));
  },

  splitActiveTab: (startupCommand) =>
    set((s) => {
      const tab = s.terminals.find((t) => t.id === s.activeTabId);
      if (!tab || tab.attachment || tab.panes.length >= 2) return s;
      const pane = newPane(undefined, tab.remote);
      const panes = [...tab.panes, startupCommand && !tab.remote ? { ...pane, startupCommand } : pane];
      return { terminals: s.terminals.map((t) => (t.id === tab.id ? { ...t, panes } : t)) };
    }),

  closePane: (tabId, paneId) => {
    const pane = get().terminals.find((t) => t.id === tabId)?.panes.find((p) => p.id === paneId);
    const complete = () => set((s) => {
      const tab = s.terminals.find((t) => t.id === tabId);
      if (!tab) return s;
      const paneSessions = { ...s.paneSessions };
      delete paneSessions[paneId];
      const remaining = tab.panes.filter((p) => p.id !== paneId);
      if (remaining.length === 0) {
        const terminals = s.terminals.filter((t) => t.id !== tabId);
        let activeTabId = s.activeTabId;
        if (s.activeTabId === tabId) {
          // Prefer staying in the same worktree; fall back to any remaining tab.
          const sameWt = terminals.filter((t) => t.worktreeId === tab.worktreeId);
          activeTabId = (sameWt.at(-1) ?? terminals.at(-1))?.id ?? null;
        }
        return { terminals, activeTabId, paneSessions, closedTabs: recordClosed(s.closedTabs, [tab]) };
      }
      return {
        terminals: s.terminals.map((t) => (t.id === tabId ? { ...t, panes: remaining } : t)),
        paneSessions,
      };
    });
    if (pane && stopsHerdrProgram(pane)) {
      const id = get().paneSessions[paneId];
      if (id === undefined) {
        void get().requestConfirm({ message: "Forget this unconnected pane?",
          detail: "AgentPanel cannot confirm that its terminal stopped. A terminal may keep running in Herdr core; reconnect first if you want to stop it.",
          confirmLabel: "Forget pane", danger: true }).then((ok) => { if (ok) complete(); });
        return;
      }
      void invoke("herdr_terminate", { id }).then(complete).catch((err) => get().pushToast(`Could not stop terminal: ${err}`));
    } else complete();
  },

  closeTab: (id) => {
    void endTab(id);
  },

  requestCloseTab: async (id) => {
    const tab = get().terminals.find((t) => t.id === id);
    if (!tab || get().confirmState) return false;
    return (await confirmClosingPanes(tab, tab.panes)) && endTab(id);
  },

  requestClosePane: async (tabId, paneId) => {
    const tab = get().terminals.find((t) => t.id === tabId);
    const pane = tab?.panes.find((p) => p.id === paneId);
    if (!tab || !pane || get().confirmState) return;
    if (await confirmClosingPanes(tab, [pane])) get().closePane(tabId, paneId);
  },

  requestCloseSession: async (worktreeId) => {
    const { terminals, repositories, worktrees, confirmState } = get();
    const tabs = terminals.filter((t) => t.worktreeId === worktreeId);
    if (tabs.length === 0 || confirmState) return;
    if (!tabs.every(onlyDetaches)) {
      const { busy, agents } = interruptedBy(tabs.flatMap((t) => t.panes));
      const name = worktreeLabels(repositories, worktrees)[worktreeId]?.branch ?? "this worktree";
      const ending =
        busy === 0 ? "Ends the shell sessions in this worktree."
        : agents.length === 0 ? OTHER_PROGRAM_ENDS
        : agents.length === 1 ? "1 agent is still active here — closing ends its session."
        : `${agents.length} agents are still active here — closing ends their sessions.`;
      const ok = await get().requestConfirm({
        message: `Close all terminals in "${name}"?`,
        detail: `${ending} Your code isn't affected.`,
        confirmLabel: "Close",
        danger: true,
        // Work in progress would be lost: ask even after "Don't ask again".
        ...(busy ? {} : { dontAskKey: "close-session" }),
      });
      if (!ok) return;
    }
    await get().closeWorktreeTerminals(worktreeId);
  },

  setActiveTab: (id) =>
    set((s) => {
      const wt = s.terminals.find((t) => t.id === id)?.worktreeId;
      return wt
        ? { activeTabId: id, lastTabByWorktree: { ...s.lastTabByWorktree, [wt]: id } }
        : { activeTabId: id };
    }),

  setAgentStatus: (agentStatus, unseenFinished) => set({ agentStatus, unseenFinished }),

  syncAgentCommands: (onlyAdd = false) =>
    set((s) => {
      const terminals = mapPanes(s.terminals, (p) => {
        // A stopped agent is still on offer until another one runs there.
        if (p.runtime || (p.stopped && !isAgentPane(p.id))) return p;
        const command = agentCommand(p.id);
        if (onlyAdd && !command) return p;
        return p.stopped || p.lastAgentCommand !== command ? { ...p, lastAgentCommand: command, stopped: undefined } : p;
      });
      return terminals === s.terminals ? s : { terminals };
    }),

  restartAgent: (paneId) => {
    const pane = get().terminals.flatMap((t) => t.panes).find((p) => p.id === paneId);
    const command = pane?.stopped ? pane.lastAgentCommand : undefined;
    if (command) startAgentIn(paneId, command);
  },

  dismissStopped: (paneId) =>
    set((s) => {
      const terminals = mapPanes(s.terminals, (p) =>
        p.id === paneId && p.stopped ? { ...p, lastAgentCommand: undefined, stopped: undefined } : p);
      return terminals === s.terminals ? s : { terminals };
    }),

  markSeen: (tabId) =>
    set((s) => {
      const panes = s.terminals.find((t) => t.id === tabId)?.panes ?? [];
      return panes.some((p) => s.unseenFinished[p.id])
        ? { unseenFinished: without(s.unseenFinished, panes.map((p) => p.id)) }
        : s;
    }),

  goToNextWaiting: () => {
    const { terminals, activeTabId, agentStatus, unseenFinished } = get();
    const tabs = sortActiveSessions(terminals.map((t) => t.worktreeId))
      .flatMap((wt) => terminals.filter((t) => t.worktreeId === wt));
    const after = tabs.findIndex((t) => t.id === activeTabId) + 1;
    const next = [...tabs.slice(after), ...tabs.slice(0, after)]
      .find((t) => panesNeedAttention(t.panes.map((p) => p.id), agentStatus, unseenFinished));
    if (!next) return;
    get().setActiveTab(next.id);
    // Showing a tab does this too, but not for the one that is already shown.
    get().markSeen(next.id);
  },

  setActiveWorktree: (worktreeId) =>
    set((s) => {
      const tabs = s.terminals.filter((t) => t.worktreeId === worktreeId);
      if (tabs.length === 0) return s;
      const remembered = s.lastTabByWorktree[worktreeId];
      const target = tabs.find((t) => t.id === remembered) ?? tabs[tabs.length - 1];
      return { activeTabId: target.id };
    }),

  setNote: (worktreeId, text) =>
    set((s) => ({ notes: { ...s.notes, [worktreeId]: text } })),

  toggleNotes: () => set((s) => ({ notesOpen: !s.notesOpen || s.panelBehind, diffOpen: false, panelBehind: false })),

  addDiffComment: (worktreeId, draft) =>
    set((s) => ({
      diffComments: {
        ...s.diffComments,
        [worktreeId]: [...(s.diffComments[worktreeId] ?? []), { ...draft, id: nextCommentId() }],
      },
    })),

  updateDiffComment: (worktreeId, id, body) => {
    const text = body.trim();
    if (!text) return;
    set((s) => ({
      diffComments: {
        ...s.diffComments,
        // The agent hasn't seen a new text.
        [worktreeId]: (s.diffComments[worktreeId] ?? []).map((c) =>
          (c.id === id && c.body !== text ? { ...c, body: text, sentAt: undefined, resolved: undefined } : c)),
      },
      diffDrafts: withoutDrafts(s.diffDrafts, (d) => d.worktreeId === worktreeId && d.commentId === id),
    }));
  },

  setDiffDraft: (key, text) =>
    set((s) => ({
      diffDrafts: text.trim() ? { ...s.diffDrafts, [key]: text } : without(s.diffDrafts, [key]),
    })),

  removeDiffComment: (worktreeId, id) =>
    set((s) => ({
      diffComments: {
        ...s.diffComments,
        [worktreeId]: (s.diffComments[worktreeId] ?? []).filter((c) => c.id !== id),
      },
      diffDrafts: withoutDrafts(s.diffDrafts, (d) => d.worktreeId === worktreeId && d.commentId === id),
    })),

  clearDiffComments: (worktreeId) =>
    set((s) => ({
      diffComments: { ...s.diffComments, [worktreeId]: [] },
      // Unfinished edits go with their comments; drafts of new comments stay.
      diffDrafts: withoutDrafts(s.diffDrafts, (d) => d.worktreeId === worktreeId && d.commentId !== undefined),
    })),

  setResolved: (worktreeId, id, resolved) =>
    set((s) => ({
      diffComments: {
        ...s.diffComments,
        [worktreeId]: (s.diffComments[worktreeId] ?? []).map((c) => (c.id === id ? { ...c, resolved } : c)),
      },
    })),

  setViewed: (worktreeId, file, hash) =>
    set((s) => {
      const files = without(s.viewedFiles[worktreeId] ?? {}, [file]);
      return { viewedFiles: { ...s.viewedFiles, [worktreeId]: hash === null ? files : { ...files, [file]: hash } } };
    }),

  setPublish: (worktreeId, change) =>
    set((s) => ({ publish: { ...s.publish, [worktreeId]: { ...(s.publish[worktreeId] ?? NOT_PUBLISHED), ...change } } })),

  // Only one side panel at a time, so the terminal never loses two panels'
  // width (spec D8).
  toggleDiff: () => set((s) => s.terminals.find((t) => t.id === s.activeTabId)?.attachment ? s : ({ diffOpen: !s.diffOpen || s.panelBehind, notesOpen: false, panelBehind: false })),

  setSelectedDiffFile: (file) => set({ selectedDiffFile: file }),

  sendReviewToAgent: async (worktreeId, paneId, commentId) => {
    if (sendingReviews.has(worktreeId)) return;
    sendingReviews.add(worktreeId);
    const toSend = () => (get().diffComments[worktreeId] ?? []).filter((c) => (commentId ? c.id === commentId : isUnsent(c)));
    // What the user has said yes to. Each answer takes time, so everything is
    // checked again after it.
    let agreed = { unsure: false, waiting: false };
    try {
      for (;;) {
        // Read again after each answer, since the agent may have edited meanwhile.
        const hunks = await readCommentedHunks(reviewSource(get(), worktreeId), toSend());
        const busy = await programInFront(paneId);
        // No waiting from here to the paste, so what is checked still holds then.
        const { pushToast, requestConfirm, setActiveTab, syncAgentCommands } = get();
        const comments = toSend();
        if (comments.length === 0) {
          pushToast("No review comments to send.", "info");
          return;
        }
        const now = Date.now();
        const target = reviewTargets(get(), worktreeId).find((t) => t.paneId === paneId);
        if (isReady(paneId, busy)) noteStarted(paneId);
        if (target && (busy === false ? !noteShellInFront(paneId, now) : isStarting(paneId, now))) {
          pushToast(`${target.agent ?? "The agent"} is still starting. Try again in a moment.`, "info");
          return;
        }
        if (!target || busy === false) {
          syncAgentCommands();
          pushToast("That agent is no longer running. Your comments are still here.");
          return;
        }
        // Every line break would be an Enter. Where the system can't say what runs, the
        // mode may be hidden too, so it proves nothing there.
        if (busy && bracketedPaste(paneId) === false) {
          pushToast(`${target.agent ?? "The agent"} isn't ready for comments yet. Your comments are still here.`, "info");
          return;
        }

        const agent = target.agent ?? "the agent";
        const reported = stateIsReported(paneId, now) && target.state !== "unknown";
        const unsure = busy === null && !reported && !agreed.unsure;
        const waiting = target.state === "awaiting" && !agreed.waiting;
        if (unsure || waiting) {
          const toShell = "If only its shell is left, that gets the comments instead.";
          const confirmed = await requestConfirm(waiting ? {
            message: `${target.agent ?? "The agent"} is waiting for an answer.`,
            detail: "The comments could end up in its question."
              + (unsure ? ` AgentPanel also can't tell whether ${agent} is still running in this terminal. ${toShell}` : ""),
            confirmLabel: "Paste anyway",
            danger: true,
          } : {
            message: `Is ${agent} still running in this terminal?`,
            detail: `AgentPanel can't tell. ${toShell}`,
            confirmLabel: "Paste comments",
            danger: true,
          });
          if (!confirmed) return;
          agreed = { unsure: agreed.unsure || unsure, waiting: agreed.waiting || waiting };
          continue;
        }

        // Inserted, not submitted (spec D6): the user reads it in the agent's own
        // input box and presses Enter. Auto-submitting could fire a large prompt at
        // an agent that is mid-task.
        //
        // Routed through term.paste() (via the pane-writer registry), NEVER
        // pty_write directly: composeReviewPrompt is always multi-line, and a bare
        // `\n` written straight to a PTY is Enter to readline — a raw pty_write
        // would EXECUTE the review comments as shell commands in a plain shell
        // pane. term.paste() consults the terminal's actual bracketed-paste mode,
        // exactly like a real clipboard paste (see paneWriters.ts and
        // terminalClipboard.ts's "exactly one paste pipeline"). If there's no live
        // pane to paste into, that's an error to surface, not a fallback to write.
        const { located, outdated } = locateComments(comments, hunks);
        if (!pasteToPane(paneId, composeReviewPrompt(located, outdated))) {
          pushToast("Couldn't reach that terminal. Your comments are still here.");
          return;
        }
        const sent = new Set(comments.map((c) => c.id));
        set((s) => ({
          diffComments: {
            ...s.diffComments,
            [worktreeId]: s.diffComments[worktreeId].map((c) => (sent.has(c.id) ? { ...c, sentAt: now } : c)),
          },
        }));
        setActiveTab(target.tabId);
        // Two frames: showing a tab focuses its last used pane in the next one.
        requestAnimationFrame(() => requestAnimationFrame(() => focusPane(paneId)));
        const one = comments.length === 1;
        pushToast(`Inserted ${comments.length} comment${one ? "" : "s"}. Press Enter in the terminal to send ${one ? "it" : "them"}.`, "info");
        return;
      }
    } finally {
      sendingReviews.delete(worktreeId);
    }
  },

  setUpdate: (status, version) =>
    set((s) => ({
      updateStatus: status,
      updateVersion: version === undefined ? s.updateVersion : version,
    })),

  setPaneSession: (paneId, sessionId) =>
    set((s) => ({ paneSessions: { ...s.paneSessions, [paneId]: sessionId } })),

  setPaneBinding: (paneId, binding) => set((s) => ({
    terminals: s.terminals.map((tab) => ({ ...tab, panes: tab.panes.map((pane) =>
      pane.id === paneId && pane.runtime ? { ...pane, runtime: { ...pane.runtime, binding } } : pane) })),
  })),

  markRemoteAttempt: (paneId) => set((s) => ({
    terminals: s.terminals.map((tab) => ({ ...tab, panes: tab.panes.map((pane) =>
      pane.id === paneId && pane.runtime?.target ? { ...pane, runtime: { ...pane.runtime, existingOnly: true } } : pane) })),
  })),

  setSplitRatio: (tabId, ratio) =>
    set((s) => ({
      terminals: s.terminals.map((t) => (t.id === tabId ? { ...t, splitRatio: ratio } : t)),
    })),

  requestTabMenu: (tabMenuRequest) => set({ tabMenuRequest }),
  requestNewWorktree: (newWorktreeRequest) => set({ newWorktreeRequest }),

  renameTab: (tabId, title) =>
    set((s) => ({
      terminals: s.terminals.map((t) => (t.id === tabId ? { ...t, title, titlePinned: true } : t)),
    })),

  inheritTabTitle: (paneId, title) =>
    set((s) => {
      if (!s.settings.autoTabTitles) return s;
      // OSC payloads are subprocess-controlled: strip control chars and cap the
      // length so a runaway program can't bloat state / the session snapshot.
      const next = title.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120);
      if (!next) return s;
      // Only the first pane propagates: quick-launch puts the agent in pane 0,
      // so a shell in a later split pane can't clobber the session title. Nor can a
      // startup command, which comes first once the left pane is closed.
      const tab = s.terminals.find((t) => t.agent && !t.titlePinned && t.panes[0]?.id === paneId && !t.panes[0].startupCommand);
      if (!tab || tab.title === next) return s;
      return { terminals: s.terminals.map((t) => (t.id === tab.id ? { ...t, title: next } : t)) };
    }),

  setTabColor: (tabId, color) =>
    set((s) => ({
      terminals: s.terminals.map((t) => (t.id === tabId ? { ...t, color } : t)),
    })),

  reorderTab: (fromId, toId) =>
    set((s) => {
      if (fromId === toId) return s;
      const arr = [...s.terminals];
      const from = arr.findIndex((t) => t.id === fromId);
      const to = arr.findIndex((t) => t.id === toId);
      if (from < 0 || to < 0) return s;
      const [moved] = arr.splice(from, 1);
      arr.splice(to, 0, moved);
      return { terminals: arr };
    }),

  zoom: (direction) =>
    get().updateSettings({ uiZoom: direction ? nextZoom(get().settings.uiZoom, direction) : 100 }),

  updateSettings: (partial) => {
    // Turning the feature off must also delete what is already on disk —
    // an off switch that leaves the data behind is not an off switch.
    if (partial.persistScrollback === false && get().settings.persistScrollback) {
      void invoke("scrollback_clear").catch(() => {});
    }
    set((s) => {
      const settings = { ...s.settings, ...partial };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      } catch (err) {
        console.error("settings persist failed", err);
      }
      return { settings };
    });
  },

  closeWorktreeTerminals: async (worktreeId, requireStopped = false) => {
    const tabs = get().terminals.filter((t) => t.worktreeId === worktreeId);
    const panes = tabs.flatMap((t) => t.panes);
    if (requireStopped && panes.some((p) => p.runtime?.attachOnly || p.runtime?.target)) {
      throw new Error("Imported terminals cannot authorize worktree removal.");
    }
    if (requireStopped && panes.some((p) => p.runtime && get().paneSessions[p.id] === undefined)) {
      throw new Error("A persistent terminal is still connecting. Wait before removing its worktree.");
    }
    // Await EVERY pane's PTY close so all shells are dead (and the directory is
    // unlocked) before the caller removes the worktree.
    const failures: unknown[] = [];
    await Promise.all(
      panes.map(async (p) => {
        const sid = get().paneSessions[p.id];
        if (sid !== undefined) {
          try {
            await invoke(p.runtime?.attachOnly || p.runtime?.target ? "herdr_detach" : p.runtime?.kind === "herdr" ? "herdr_terminate" : "pty_close", { id: sid });
          } catch (err) {
            failures.push(err);
            console.error(`pty_close failed for pane ${p.id}`, err);
          }
        }
      }),
    );
    if (requireStopped && failures.length) {
      throw new Error("Could not stop all terminals. The worktree has not been removed; retry after stopping them.");
    }
    set((s) => {
      const tabIds = new Set(tabs.map((t) => t.id));
      const terminals = s.terminals.filter((t) => !tabIds.has(t.id));
      const paneSessions = { ...s.paneSessions };
      for (const p of panes) delete paneSessions[p.id];
      const activeTabId =
        s.activeTabId && terminals.some((t) => t.id === s.activeTabId)
          ? s.activeTabId
          : (terminals.at(-1)?.id ?? null);
      // Only tabs still open: one closed on its own while we waited is already
      // recorded. `requireStopped` means the worktree is about to be deleted.
      const closedTabs = requireStopped
        ? s.closedTabs
        : recordClosed(s.closedTabs, s.terminals.filter((t) => tabIds.has(t.id)));
      return { terminals, paneSessions, activeTabId, closedTabs };
    });
  },

  reopenLastTab: () => {
    const { closedTabs, worktrees, pushToast } = get();
    const last = closedTabs.at(-1);
    if (!last) {
      pushToast("Nothing to reopen.", "info");
      return;
    }
    set({ closedTabs: closedTabs.slice(0, -1) });
    const wt = Object.values(worktrees).flat().find((w) => w.id === last.worktreeId);
    if (!wt) {
      pushToast("That worktree no longer exists.");
      return;
    }
    // An agent tab comes back as a plain shell, so it can't keep the agent's name.
    const title = last.agent && !last.titlePinned ? wt.name : last.title;
    const tab: TerminalTab = {
      ...newTab(last.worktreeId, last.cwd, title, undefined, undefined, undefined, wt.repoId),
      color: last.color,
      titlePinned: last.titlePinned,
    };
    set((s) => ({ terminals: [...s.terminals, tab], activeTabId: tab.id }));
  },

  pushToast: (message, kind = "error", focusTabId) => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts, { id, message, kind, focusTabId }] }));
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  requestConfirm: (req) => {
    const s = get();
    // Honor a previous "don't ask again" for this action.
    if (req.dontAskKey && s.settings.confirmsDisabled.includes(req.dontAskKey)) {
      return Promise.resolve(true);
    }
    // Replace any stale dialog (resolve it false first).
    confirmResolver?.(false);
    return new Promise<boolean>((resolve) => {
      confirmResolver = resolve;
      set({ confirmState: req });
    });
  },

  resolveConfirm: (ok, dontAskAgain) => {
    const s = get();
    const key = s.confirmState?.dontAskKey;
    if (ok && dontAskAgain && key && !s.settings.confirmsDisabled.includes(key)) {
      get().updateSettings({ confirmsDisabled: [...s.settings.confirmsDisabled, key] });
    }
    set({ confirmState: null });
    const resolve = confirmResolver;
    confirmResolver = null;
    resolve?.(ok);
  },
}));

/** Whether a repository's worktrees couldn't be read and none are listed from before. */
export const worktreesUnread = (s: Pick<AppState, "repositoryErrors" | "worktrees">, repoId: string) =>
  !!s.repositoryErrors[repoId] && !s.worktrees[repoId]?.length;

const isRemoteRepo = (s: AppState, repoId: string) => !!s.repositories.find((r) => r.id === repoId)?.remote;

/** Look at what removing a worktree would lose. Never fails: `error` then says why it
 *  can't be removed. `after` is what the last step did. */
export async function checkRemoval(
  worktree: Worktree,
  after: Pick<WorktreeRemoval, "error" | "committed"> = {},
): Promise<WorktreeRemoval> {
  const { repoId, path: worktreePath } = worktree;
  try {
    if (isRemoteRepo(useStore.getState(), repoId)) {
      await invoke("remote_check_worktree_removal", { repoId, worktreePath });
      return { worktree, check: null, ...after };
    }
    return { worktree, check: await invoke<RemovalCheck>("check_worktree_removal", { repoId, worktreePath }), ...after };
  } catch (err) {
    if (err !== "worktree-gone") return { worktree, check: null, ...after, error: after.error ?? String(err) };
    void useStore.getState().loadWorktrees(repoId);
    const error = `The folder ${worktreePath} is already gone. If the worktree stays in the list, run "git worktree prune" in its repository, then choose Refresh repositories.`;
    return { worktree, check: null, ...after, error, gone: true };
  }
}

/** A worktree's tabs, with the names the tab bar shows. */
function labelledTabs(s: AppState, worktreeId: string): { tab: TerminalTab; label: string }[] {
  const tabs = s.terminals.filter((t) => t.worktreeId === worktreeId);
  const branch = worktreeLabels(s.repositories, s.worktrees)[worktreeId]?.branch;
  const labels = displayLabels(tabs.map((t) => t.title), branch);
  return tabs.map((tab, i) => ({ tab, label: labels[i] }));
}

export interface ReviewTarget {
  paneId: string;
  tabId: string;
  /** the tab's name, and which side if both sides of a split run an agent */
  label: string;
  /** what to call the agent, if known */
  agent?: string;
  state: AgentState;
  /** it was only just started and may not be ready (see `isStarting`) */
  starting: boolean;
}

/** The panes of a worktree that run an agent now, in the order of their tabs. A
 *  helper like `worktreeLabels`, not a selector. It also reads what
 *  `agentRuntime` knows, which can change without the store. */
export function reviewTargets(s: AppState, worktreeId: string): ReviewTarget[] {
  const now = Date.now();
  return labelledTabs(s, worktreeId).flatMap(({ tab, label }) => {
    const running = tab.panes.flatMap((pane, i) => {
      const state = runningAgentState(pane.id, now);
      return state ? [{ paneId: pane.id, state, side: i === 0 ? "left" : "right" }] : [];
    });
    return running.map(({ paneId, state, side }) => ({
      paneId, tabId: tab.id, label: running.length > 1 ? `${label}, ${side}` : label, agent: agentName(paneId), state,
      starting: isStarting(paneId, now),
    }));
  });
}

/** Whether a program, rather than the shell, is in front in the pane's terminal.
 *  Null when the system can't say, as for Herdr terminals and on Windows. */
async function programInFront(paneId: string): Promise<boolean | null> {
  const { terminals, paneSessions } = useStore.getState();
  const pane = terminals.flatMap((t) => t.panes).find((p) => p.id === paneId);
  const id = paneSessions[paneId];
  if (!pane || pane.runtime || id === undefined) return null;
  return invoke<boolean | null>("pty_foreground_busy", { id }).catch(() => null);
}

/** Whether an agent that was only just started is ready: another program than the
 *  shell is in front, and it has bracketed paste on. Only one of the two could still
 *  be the shell at its prompt, or a command that it runs while it loads. */
const isReady = (paneId: string, busy: boolean | null) => busy === true && bracketedPaste(paneId) === true;

/** Look whether the pane's agent, which is starting, is ready now. */
export async function checkStarted(paneId: string): Promise<void> {
  if (isReady(paneId, await programInFront(paneId))) noteStarted(paneId);
}

/** Worktrees with a review being sent. */
const sendingReviews = new Set<string>();

/** Close a tab, at once unless programs in Herdr must be stopped first. Resolves to
 *  whether it is gone. */
async function endTab(id: string): Promise<boolean> {
  const { terminals, paneSessions, requestConfirm, pushToast } = useStore.getState();
  const persistent = terminals.find((t) => t.id === id)?.panes.filter(stopsHerdrProgram) ?? [];
  if (persistent.some((p) => paneSessions[p.id] === undefined) && !(await requestConfirm({
    message: "Forget unconnected panes in this tab?",
    detail: "Their terminals may keep running in Herdr core. Connected terminals will be stopped. Reconnect first to confirm every terminal stops.",
    confirmLabel: "Stop connected terminals and forget tab",
    danger: true,
  }))) return false;
  if (persistent.length) {
    try {
      await Promise.all(persistent.flatMap((p) => {
        const sid = useStore.getState().paneSessions[p.id];
        return sid === undefined ? [] : [invoke("herdr_terminate", { id: sid })];
      }));
    } catch (err) {
      pushToast(`Could not stop terminal: ${err}`);
      return false;
    }
  }
  useStore.setState((s) => {
    const tab = s.terminals.find((t) => t.id === id);
    const terminals = s.terminals.filter((t) => t.id !== id);
    let activeTabId = s.activeTabId;
    if (s.activeTabId === id) {
      // Prefer another tab in the same worktree so closing a tab keeps you in
      // the same session; otherwise fall back to any remaining tab.
      const sameWt = tab ? terminals.filter((t) => t.worktreeId === tab.worktreeId) : [];
      activeTabId = (sameWt.at(-1) ?? terminals.at(-1))?.id ?? null;
    }
    const paneSessions = { ...s.paneSessions };
    if (tab) for (const p of tab.panes) delete paneSessions[p.id];
    return { terminals, activeTabId, paneSessions, closedTabs: recordClosed(s.closedTabs, tab ? [tab] : []) };
  });
  return true;
}

/** Ask before closing `panes` of `tab` if an agent or another program in
 *  them is busy. Resolves true when closing should go ahead. */
async function confirmClosingPanes(tab: TerminalTab, panes: Pane[]): Promise<boolean> {
  const { paneSessions, requestConfirm } = useStore.getState();
  const { busy, agents } = interruptedBy(panes);
  if (onlyDetaches(tab) || !busy) return true;
  // closeTab and closePane ask their own question about a Herdr pane that never
  // connected. Leave it to them, so nobody answers two questions for one close.
  if (panes.some((p) => stopsHerdrProgram(p) && paneSessions[p.id] === undefined)) return true;

  const state = aggregateAgentState(agents);
  const label = labelledTabs(useStore.getState(), tab.worktreeId).find((t) => t.tab === tab)?.label;
  return requestConfirm({
    message: panes.length < tab.panes.length ? `Close this pane of "${label}"?` : `Close "${label}"?`,
    detail: state ? `An agent here is ${state === "awaiting" ? "waiting for your input" : "working"} — closing ends its session.` : OTHER_PROGRAM_ENDS,
    confirmLabel: "Close",
    danger: true,
    dontAskKey: "close-running-tab",
  });
}

/** The worktree whose terminals are currently shown — derived from the active
 *  tab, so it's always consistent with which tab is focused. */
export const selectActiveWorktreeId = (s: AppState): string | null =>
  s.terminals.find((t) => t.id === s.activeTabId)?.worktreeId ?? null;

/** Build a `worktreeId -> { repo, branch }` label map for the active-sessions
 *  list and the tab-bar context chip.
 *
 *  NOTE: this is a plain helper, NOT a Zustand selector — it constructs a new
 *  object, so passing it straight to `useStore` would return a fresh reference
 *  every render and trip useSyncExternalStore's infinite-loop guard (blank app).
 *  Call it inside `useMemo` over the stable `repositories` / `worktrees` slices. */
export function worktreeLabels(
  repositories: Repository[],
  worktrees: Record<string, Worktree[]>,
): Record<string, { repo: string; branch: string }> {
  const repoName: Record<string, string> = {};
  for (const r of repositories) repoName[r.id] = r.remote ? `${r.name} · ${r.remote.machine}` : r.name;
  const out: Record<string, { repo: string; branch: string }> = {};
  for (const [repoId, list] of Object.entries(worktrees)) {
    for (const w of list) {
      out[w.id] = { repo: repoName[repoId] ?? repoId, branch: w.name };
    }
  }
  return out;
}

/**
 * What a session is called in the session list and in Notes: an imported terminal
 * by its title, a worktree or folder by its label (from `worktreeLabels`), a
 * remote session without either by its tab title.
 */
export function sessionName(
  worktreeId: string,
  terminals: TerminalTab[],
  labels: Record<string, { branch: string }>,
): string {
  const tabs = terminals.filter((t) => t.worktreeId === worktreeId);
  return tabs.find((t) => t.attachment)?.title
    ?? labels[worktreeId]?.branch
    ?? tabs.find((t) => t.remote)?.title
    ?? "terminal";
}

// Showing a tab, by whatever route, marks what finished in it as seen, and a pane
// that is gone leaves no mark behind.
let lastShownTab: string | null = null;
useStore.subscribe((s, before) => {
  if (s.activeTabId !== lastShownTab) {
    lastShownTab = s.activeTabId;
    if (s.activeTabId) s.markSeen(s.activeTabId);
  }
  if (s.terminals === before.terminals) return;
  const open = new Set(s.terminals.flatMap((t) => t.panes.map((p) => p.id)));
  const { unseenFinished } = useStore.getState();
  const gone = Object.keys(unseenFinished).filter((id) => !open.has(id));
  if (gone.length) useStore.setState({ unseenFinished: without(unseenFinished, gone) });
});

// Persist open terminal tabs (ephemeral UI session) to localStorage on change.
// Gated by `hydrated` so boot-time store loads don't overwrite the saved session
// before restoreSession() runs. Debounced (like the notes subscriber) because
// auto-inherited tab titles can update on every OSC title an agent CLI emits;
// flushed on hide/unload below so the last state isn't lost on quit.
let lastSessionSnapshot = "";
let sessionWriteTimer: ReturnType<typeof setTimeout> | undefined;
useStore.subscribe((s) => {
  if (!hydrated) return;
  const snapshot = JSON.stringify({
    tabs: [...s.terminals.map((t) => ({
      worktreeId: t.worktreeId,
      repoId: t.repoId,
      cwd: t.cwd,
      title: t.title,
      // Ids, not a count: scrollback is keyed on them and must survive a
      // restart. `panes` is still read on restore for v0.6.x sessions.
      paneIds: t.panes.map((p) => p.id),
      runtimeByPane: Object.fromEntries(t.panes.filter((p) => p.runtime).map((p) => [p.id, p.runtime])),
      attachment: t.attachment,
      remote: t.remote,
      color: t.color,
      // An agent started again in the tab must not rename it.
      titlePinned: t.titlePinned,
      // Whatever ran is stopped by the time this is read, so `stopped` is implied.
      agentCommands: Object.fromEntries(t.panes.filter((p) => p.lastAgentCommand).map((p) => [p.id, p.lastAgentCommand])),
      startupCommands: Object.fromEntries(t.panes.filter((p) => p.startupCommand).map((p) => [p.id, p.startupCommand])),
      splitRatio: t.splitRatio,
    })), ...heldTabs],
    activeIndex: s.terminals.findIndex((t) => t.id === s.activeTabId),
  });
  if (snapshot === lastSessionSnapshot) return;
  lastSessionSnapshot = snapshot;
  if (sessionWriteTimer) clearTimeout(sessionWriteTimer);
  sessionWriteTimer = setTimeout(() => {
    sessionWriteTimer = undefined;
    try {
      localStorage.setItem(SESSION_KEY, snapshot);
    } catch (err) {
      console.error("session persist failed", err);
    }
    // Drop saved buffers for panes that no longer exist (spec R3). Rides the
    // debounced session write, so closing a tab cleans up within ~300ms rather
    // than leaving an orphan file until the next launch.
    void invoke("scrollback_prune", {
      keep: [...useStore.getState().terminals.flatMap((t) => t.panes.map((p) => p.id)),
        ...heldTabs.flatMap((t) => t.paneIds ?? [])],
    }).catch(() => {});
  }, 300);
});

// Keep the Rust file watcher's path set in sync with the git worktrees. One call at
// a time, then only the newest paths: calls at once could take effect in any order.
let pathsToWatch: string[] | null = null;
let settingWatcher = false;
async function watchPaths(paths: string[]) {
  pathsToWatch = paths;
  if (settingWatcher) return;
  settingWatcher = true;
  while (pathsToWatch) {
    const next: string[] = pathsToWatch;
    pathsToWatch = null;
    await invoke("set_watched_paths", { paths: next }).catch((err) => console.error("set_watched_paths failed", err));
  }
  settingWatcher = false;
}
let lastWatchedSnapshot = "";
useStore.subscribe((s) => {
  const gitRepoIds = new Set(s.repositories.filter((r) => r.isGit).map((r) => r.id));
  const paths: string[] = [];
  for (const [repoId, list] of Object.entries(s.worktrees)) {
    if (gitRepoIds.has(repoId)) for (const w of list) if (!w.remote) paths.push(w.path);
  }
  const snapshot = paths.slice().sort().join("|");
  if (snapshot !== lastWatchedSnapshot) {
    lastWatchedSnapshot = snapshot;
    void watchPaths(paths);
  }
});

// Persist per-session notes to localStorage, debounced so a burst of keystrokes
// collapses into one write. Gated by a snapshot string like the other subscribers.
let lastNotesSnapshot = JSON.stringify(useStore.getState().notes);
let notesWriteTimer: ReturnType<typeof setTimeout> | undefined;
useStore.subscribe((s) => {
  const snapshot = JSON.stringify(s.notes);
  if (snapshot === lastNotesSnapshot) return;
  lastNotesSnapshot = snapshot;
  if (notesWriteTimer) clearTimeout(notesWriteTimer);
  notesWriteTimer = setTimeout(() => {
    try {
      localStorage.setItem(NOTES_KEY, snapshot);
    } catch (err) {
      console.error("notes persist failed", err);
    }
  }, 300);
});

/**
 * Save one part of the state to localStorage, debounced so a burst of
 * keystrokes collapses into one write. Returns a function that writes a pending
 * change at once, for when the window is hidden or closing.
 */
function persistDebounced(key: string, select: (s: AppState) => unknown, label: string): () => void {
  let lastSnapshot = JSON.stringify(select(useStore.getState()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = (action: "persist" | "flush") => {
    timer = undefined;
    try {
      localStorage.setItem(key, lastSnapshot);
    } catch (err) {
      console.error(`${label} ${action} failed`, err);
    }
  };
  useStore.subscribe((s) => {
    const snapshot = JSON.stringify(select(s));
    if (snapshot === lastSnapshot) return;
    lastSnapshot = snapshot;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => write("persist"), 300);
  });
  return () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    write("flush");
  };
}

const flushDiffComments = persistDebounced(DIFF_COMMENTS_KEY, (s) => s.diffComments, "diff comments");
const flushDiffDrafts = persistDebounced(DIFF_DRAFTS_KEY, (s) => s.diffDrafts, "diff drafts");
const flushViewedFiles = persistDebounced(VIEWED_FILES_KEY, (s) => s.viewedFiles, "viewed files");
const flushExpanded = persistDebounced(EXPANDED_KEY, (s) => (expandedRestored ? s.expanded : undefined), "expanded repositories");

// Flush a pending (debounced) notes write synchronously when the window is
// hidden or closing, so the last keystrokes aren't lost if the app quits
// within the debounce window.
function flushNotes() {
  if (notesWriteTimer === undefined) return;
  clearTimeout(notesWriteTimer);
  notesWriteTimer = undefined;
  try {
    localStorage.setItem(NOTES_KEY, lastNotesSnapshot);
  } catch (err) {
    console.error("notes flush failed", err);
  }
}
/** Same for the debounced session write, so tab state (incl. auto-inherited
 *  titles) isn't lost if the app quits within the debounce window. Includes agents
 *  started since the last tick. Those that are gone stay in, since shells may be
 *  ending because the app is closing. */
function flushSession() {
  useStore.getState().syncAgentCommands(true);
  if (sessionWriteTimer === undefined) return;
  clearTimeout(sessionWriteTimer);
  sessionWriteTimer = undefined;
  try {
    localStorage.setItem(SESSION_KEY, lastSessionSnapshot);
  } catch (err) {
    console.error("session flush failed", err);
  }
}
/** Snapshot every live terminal to disk. Called from the same hide/unload
 *  hooks as the notes and session flushes — the window going to the background
 *  is the last reliable signal before a crash or a force-quit. */
function flushScrollback() {
  // Before the restore no tab is saved that this text could belong to. Its file would stay,
  // and the next start could give its pane id to another terminal.
  if (!hydrated || !useStore.getState().settings.persistScrollback) return;
  void saveAllScrollback();
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    flushNotes();
    flushDiffComments();
    flushDiffDrafts();
    flushViewedFiles();
    flushExpanded();
    flushSession();
    flushScrollback();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushNotes();
      flushDiffComments();
      flushDiffDrafts();
      flushViewedFiles();
      flushExpanded();
      flushSession();
      flushScrollback();
    }
  });
}

// Persist the notes panel open/closed flag immediately (single boolean).
let lastNotesOpen = useStore.getState().notesOpen;
useStore.subscribe((s) => {
  if (s.notesOpen === lastNotesOpen) return;
  lastNotesOpen = s.notesOpen;
  try {
    localStorage.setItem(NOTES_OPEN_KEY, JSON.stringify(s.notesOpen));
  } catch (err) {
    console.error("notesOpen persist failed", err);
  }
});
