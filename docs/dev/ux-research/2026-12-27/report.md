# AgentPanel UX review: 27 December 2026

Version tested: v0.9.0-beta.1 (`e8f21c8`). Individual feedback: [Tessa](findings-tessa.md), [Marcus](findings-marcus.md), [Ingrid](findings-ingrid.md), [Desmond](findings-desmond.md), [Priyanka](findings-priyanka.md).

## Summary

The core idea works. All five participants got agents running in separate worktrees, and all praised some part of it. All five also answered "maybe" on adopting it. What held them back was trust: the app can stop work without asking, says some things that are not true, and stays quiet when an agent finishes.

| Participant | Type of user | Ease of use | What would change their mind |
|---|---|---|---|
| Tessa | Designer, new to git | 3/5 | Saving and cleaning up without terminal commands |
| Marcus | Power user, 5+ agents, keyboard-first | 3/5 | Safe Ctrl+W, and an alert when agents finish |
| Ingrid | Tech lead who reviews agent work | 2/5 | A diff panel she can rely on for sign-off |
| Desmond | Low vision, keyboard only | 2/5 | Screen reader access, reliable focus, larger interface text |
| Priyanka | Platform engineer, small Linux screen | 3/5 | Accurate messages on repo removal and restart |

## How the study was run, and its limits

- Five AI-simulated participants each used a private copy of the app. They could not see the source code or each other's notes.
- **Real:** the React interface, the app's own git, diff and PR code, and live shells.
- **Simulated:** `claude`, `codex` and GitHub PR data. The native window was replaced by headless Chromium and a small stand-in for the Tauri layer.
- **Not covered:** real Herdr and remote connections, Windows, native window behaviour, and a live VoiceOver session.
- These are not real users. Treat scores and opinions as hypotheses. The behaviours marked "confirmed in code" were checked against the source and do not depend on the simulation.

## Improvements, in priority order

Effort: S = hours, M = a day or two, L = longer. These are rough guesses.

### P0: stop losing work and saying untrue things

| # | Improvement | Why | Raised by | Effort |
|---|---|---|---|---|
| 1 | **Ask before closing a tab with a working agent, however it is closed.** On macOS, give Ctrl+W back to the shell and use Cmd+W. Add "reopen closed terminal". | Ctrl+W and the palette close a working agent instantly; only the tab ✕ asks. Ctrl+W is also "delete word" in most shells. Confirmed in code: `src/App.tsx:360`, `src/components/CommandPalette.tsx:69`, versus `src/components/TabBar.tsx:223`. | Marcus, Desmond | S (reopen: M) |
| 2 | **Alert when an agent finishes its task,** and keep a "done, not seen" mark until it is viewed. | Settings promises this (`src/components/SettingsModal.tsx:381`), but the alert fires only when the process *exits* (`src/App.tsx:214`). Agent CLIs normally return to their prompt, so it stays silent. Needs a "was working, now idle" rule that ignores plain shells. | Marcus | M |
| 3 | **Warn that removing a repo stops its terminals.** | The dialog says it "only removes it from the app's list" (`src/components/Sidebar.tsx:213`), then running programs are killed (`src/state/store.ts:376`). The same code also deletes that repo's notes and review comments. | Priyanka | S |
| 4 | **Send reviews to a named agent, never to a plain shell.** | "Send to agent" pastes into the first pane of whichever tab is showing (`src/state/store.ts:789`). Tessa pressed Enter as instructed; the shell ran the text and created a junk file. | Tessa, Ingrid | M |
| 5 | **Keep review comments attached to their code,** and mark them outdated when the code changes. | Comments are matched by line number only (`src/components/DiffView.tsx:131`), so they slide onto unrelated lines. Comments on files that leave the diff are hidden but still sent. | Ingrid | M |
| 6 | **Say when a branch already exists** instead of opening it silently and ignoring "based on". | Work can start from the wrong code. Confirmed in code: `src-tauri/src/git.rs:115`. | Priyanka | S |

### P1: remove the main daily obstacles

| # | Improvement | Why | Raised by | Effort |
|---|---|---|---|---|
| 7 | **Pin Review, Notes and Settings to the right of the tab bar;** let only the tabs scroll. | At the default 1000x700 window, one agent tab pushes them out of view. The whole bar scrolls as one, with no visible cue (`src/App.css:962`). | Tessa, Ingrid, Desmond, Priyanka | S |
| 8 | **Return focus to the terminal** when the palette, a dialog or a rename closes. Add shortcuts to move between sidebar, tabs, terminal and Review. | Typing goes nowhere after closing the palette, and no key leaves the terminal. | Marcus, Desmond | M |
| 9 | **Let people type a font size.** | Each keystroke is checked against 8 to 32, so the "2" of "20" is rejected (`src/components/SettingsModal.tsx:329`). | Tessa, Desmond, Priyanka | S |
| 10 | **Make Settings behave one way:** all instant, or all Save/Cancel. Warn before discarding edits. | Cancel keeps some changes and silently drops others. | Tessa, Priyanka | M |
| 11 | **Mark stopped sessions clearly after a restart,** with a "start agent again" button. | An old permission question still looks live above a plain shell; the only cue is a faint line (`src/Terminal.tsx:265`). | Marcus, Priyanka | M |
| 12 | **Show what the diff compares against,** and separate committed from uncommitted changes. | The base is worked out in `src-tauri/src/diff.rs:64` but never shown. | Ingrid | M |
| 13 | **Track review progress:** viewed files, changes since last look, sent and resolved comments. | Ingrid committed four files she had never opened, with nothing to warn her. | Ingrid | L |
| 14 | **Protect review text:** keep unsaved drafts, confirm Clear, allow editing. | Clicking another line discards a draft; Clear deletes everything at once (`src/components/DiffPanel.tsx:137`). | Ingrid | S |
| 15 | **Stop rows moving under the pointer.** Keep a stable order and show attention with marks. | Terminals, commits and session switches all reorder lists (`src/state/activity.ts:164`, `src/state/activity.ts:128`). Two people clicked the wrong row, once next to a delete button. | Tessa, Marcus, Ingrid, Priyanka | M |
| 16 | **Offer next steps when worktree removal is blocked:** list the files, then "Commit and remove" or "Open terminal". | The refusal is safe but names no files (`src-tauri/src/git.rs:146`) and disappears after 6 seconds. Ignored files such as `node_modules` also block it. | Tessa, Priyanka | M |

### P1: accessibility

| # | Improvement | Why | Effort |
|---|---|---|---|
| 17 | **Add a screen reader mode for the terminal.** | Terminal output is missing from the accessibility tree, including approval questions. xterm.js has a `screenReaderMode` option that the app never sets. Confirm with VoiceOver. | S to try, M to polish |
| 18 | **Raise the contrast of small text to 4.5:1.** | Secondary text measured about 2.5:1, and as low as 1.5:1 on selected rows in GitHub Light. It all uses one colour variable (`src/themes/apply.ts:49`). | S to M |
| 19 | **Make every dialog behave like Machines & terminals:** take focus, hold it, return it. Start destructive dialogs on Cancel. | Tab moves behind Settings, the PR list and confirmations. Confirmations start on the destructive button (`src/components/ConfirmDialog.tsx:48`). | M |
| 20 | **Name the controls and structure the lists.** | Many buttons are announced as "✕" or "⑂". Tabs, PR badges and PR rows cannot be reached by keyboard. | M |
| 21 | **Allow line comments by keyboard,** including Cmd/Ctrl+Enter to save. | Line comments need a mouse. Ingrid also wanted the save shortcut. | M |
| 22 | **Add interface zoom,** and use more than colour for agent status and added/removed lines. | Only terminal text can be enlarged. | M |

### P2: smoother and clearer

| # | Improvement | Raised by | Effort |
|---|---|---|---|
| 23 | Accept branch names with spaces by converting them to dashes, and replace raw git errors with plain messages. Respond to blank names and duplicate repos. | Tessa, Priyanka | S |
| 24 | Style the crash-report banner. It has no CSS at all (`src/components/TelemetryBanner.tsx:46`), and it is the first thing new users see. | Tessa, Desmond | S |
| 25 | Palette: add "New worktree" and "Open in editor", match words in any order, rank live sessions first. | Marcus, Priyanka | S |
| 26 | Explain Herdr in one sentence and make Machines & terminals less prominent for newcomers. | Tessa, Priyanka | S |
| 27 | Make the "?" legend clickable and include the agent status dots. | Tessa, Desmond | S |
| 28 | Make the Review panel resizable (fixed at 460px, `src/App.css:1376`) and wrap long lines. | Ingrid | S |
| 29 | Launch the agent in the new worktree's empty terminal instead of adding a second tab. | Tessa, Marcus | S |
| 30 | Limit "Needs attention" to agents that are waiting, finished or failing. Filter uncommitted work separately. | Marcus | S |
| 31 | Show green "running" only for agents. Typing in or resizing a plain shell triggers it today. | Tessa, Marcus | M |
| 32 | Add Cmd shortcuts on macOS, allow rebinding, and list Ctrl+P in Settings. | Marcus, Desmond | M |
| 33 | Add commit and push to Review, with guidance on getting finished work back into the main project. | Tessa, Ingrid | L |
| 34 | Add several repos at once from a parent folder. | Marcus, Priyanka | M |
| 35 | Small fixes: Windows backslash in the path preview on every platform (`src/components/Sidebar.tsx:59`); Review status stale after a commit, because `.git` changes are ignored (`src-tauri/src/watcher.rs:20`); invalid environment lines skipped silently (`src/Terminal.tsx:43`); expanded repos collapse on restart; no "no matches" message in sidebar search; new-worktree form keeps cancelled input. | Ingrid, Marcus, Priyanka | S each |

**Found in code, not seen in a session:** alerts are skipped for the active tab even when AgentPanel is in the background (`src/App.tsx:208`). Someone working in their browser would probably miss a permission request from the last agent they viewed. Worth fixing with item 2.

## Keep these

- The agent-per-worktree model, and the three-step welcome text.
- "Agent needs input" alerts that name the repo and branch, and jump to the right terminal when clicked.
- Refusing to remove a worktree that holds unsaved work, and saying that the branch is kept.
- Session restore of tabs, names, colours, splits, notes and text.
- The structure of the review message agents receive.
- The Machines & terminals dialog's keyboard behaviour, which is the model for the others.

## Where people disagree

- **Remembered base branch:** Priyanka was caught out by it, but it is a deliberate feature. Showing the base more prominently is safer than removing it.
- **Confirmations:** Marcus wants speed and Tessa wants safety. Ask only when an agent is working, and offer "reopen" for everything else.
- **List order:** attention sorting helped Marcus spot waiting agents but caused misclicks. Moving only waiting agents, and never the row being used, may suit both.

## Suggested order of work

1. **Quick trust fixes:** 1, 3, 6, 7, 9, 14 and 24. All small, apart from "reopen closed terminal" in item 1.
2. **Agent status:** 2, 11, 30 and 31, plus the background-window alert.
3. **Review people can rely on:** 4, 5, 12, then 13.
4. **Keyboard and accessibility:** 8, 17 to 22.

Before building item 2, try it with real `claude` and `codex` sessions, since their output timing decides whether "finished" can be detected reliably. Then repeat the riskiest tasks with three to five real users.
