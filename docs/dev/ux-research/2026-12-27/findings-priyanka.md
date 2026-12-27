> Simulated participant (AI role-play) driving the real AgentPanel UI. Screenshot names refer to session captures that are not in the repo; key ones are in `screens/`.

# Priyanka Raghunathan: cautious platform engineer, many repos, small laptop screen

## Overall impression
The careful parts of this app are better than I expected. It will not delete a worktree with uncommitted or even ignored files, it keeps my branches, and nothing on disk was lost in my session. What broke my trust was wording that did not match behaviour. "This only removes it from the app's list" also killed a running process. "New branch name, based on X" quietly opened an old branch and ignored X. After a restart, a dead agent still sat there asking "Do you want to make this edit?" On a small window the toolbar also runs off the edge, taking Diff, Notes and Settings with it.

## Task log
| Task | Outcome | What happened |
|---|---|---|
| 1. Add six repos and a plain folder | done | One picker per repo, no trouble. `runbooks` was accepted and tagged "folder". Existing worktrees appeared by themselves with changed-file counts and PR badges. |
| 2. Search, filter, collapse, reorder | done | Search looks inside collapsed repos, "Needs attention" works, drag reorder works. One click on A-Z replaced my manual order and clicking again did not bring it back. |
| 3. Provoke errors | done with difficulty | `bad..name` and a name with spaces: raw git text. Blank: no reaction. Existing branch: no message, it opened the old branch and ignored my base. Same repo twice: no reaction. Missing editor: clear message. |
| 4. Remove worktrees and a repo | done with difficulty | Dirty worktree refused, clean one removed after a clear confirmation, branch kept. Removing a repo killed the process running in its terminal without saying so. Disk check: all repos, branches and `notes.txt` files intact. |
| 5. Read and change Settings | done with difficulty | Shell and env variables reached new terminals only, as described. Font size could not be typed. Cancel kept the font change but dropped everything else. |
| 6. Machines & terminals | failed to understand | It needs something called Herdr core, which is never explained. I could not say what it would give me. (Actual connection was not possible in this study.) |
| 7. Two running jobs, then restart | done with difficulty | Tabs, text and notes came back; both programs were dead. The only notice was "restored from your last session". |
| 8. Work at 900x600 | done with difficulty | With two tabs, Codex, Diff, Notes and Settings were off the edge. Only the command palette got me to them. Diff and Notes cannot be open together. |

## Ease of use: 3/5
Everyday actions are quick and deletion is careful, but several messages were missing or untrue at the moments I most needed them.

## What worked well
- Worktree removal refuses if there are modified, untracked or ignored files, and it checks before stopping terminals: my running process survived the refusal.
- The confirmation for a clean worktree says exactly what happens: stops terminals, deletes the directory, keeps the branch.
- The new-worktree form explains what a worktree is and previews the folder it will create.
- Search finds branches inside collapsed repos, and "Needs attention" cut the list to the six worktrees with changes.
- "Couldn't run "nosuch-editor" - is it on your PATH?" is a model error message.
- Settings states that scrollback is stored in plain text, where, how much, and that it is never transmitted.
- Shell help says "New terminals use this shell; existing terminals keep theirs", and that was true.
- Session notes, tabs, repo order and font size survived restart.
- The command palette offered every toolbar action I needed when the toolbar was cut off.

## Problems

### [major] Removing a repo kills its running terminals, while the dialog says it only changes the list
- What I did: Left `sleep 401` running in a billing terminal and clicked the repo's X, then Remove. Repeated with `sleep 402` in mobile.
- What I expected: Either the process keeps running or the dialog warns me, as the worktree dialog does.
- What happened: The dialog said "This only removes it from the app's list. Your folder, code, and git history are untouched." The terminal disappeared and the process was gone (checked with pgrep before and after). It also offers "Don't ask again". With a real job this would have been lost work.
- Evidence: 046-45-remove-repo.png , 047-46-repo-removed.png , 049-48-remove-mobile.png
- Reproduced: yes
- How it felt: "You told me nothing would be touched, and then you killed my job."

### [major] Typing an existing branch name silently opens that branch and ignores "based on"
- What I did: Entered `fix/login-timeout` (already exists) in "new branch name", chose base `feat/search-filters`, clicked Create. Done in docs-site and web-app.
- What I expected: "That branch already exists. Open it, or choose another name?"
- What happened: A worktree opened with no message. In git the branch was still at its old commit (same as main), not at the base I picked.
- Evidence: 020-20-existing-base.png , 021-21-existing-base-result.png , 105-102-form-base.png , 106-103-after.png
- Reproduced: yes
- How it felt: "I would have built on the wrong code and found out in review."

### [major] After a restart, dead sessions look alive
- What I did: Left a tick loop and a claude session waiting for permission, then restarted. Repeated with a second claude session.
- What I expected: A plain statement that the programs were stopped, and a way to start the agent again.
- What happened: The agent tab kept its task name and still showed "Do you want to make this edit? 1. Yes", followed by a faint "restored from your last session" and an ordinary bash prompt. Nothing said that the loop or the agent had ended. I saw no resume option in the tab.
- Evidence: 083-80-after-restart.png , 084-81-agent-tab-after.png , 110-107-agent-dead.png
- Reproduced: yes
- How it felt: "Restored what? The text came back, the work did not."

### [major] The toolbar runs off the window, hiding Diff, Notes and Settings
- What I did: Worked at 900x600 with the default two agent buttons and opened a second tab. Also opened four tabs at 1280x720.
- What I expected: Tabs shrink or scroll while the tool buttons stay put.
- What happened: At 900x600 with two tabs, Codex was cut off and Diff, Notes and Settings were gone. With four tabs, even + and split were gone. At 1280x720 with four tabs, Settings was gone and Notes was half cut. One wheel scroll over the bar did not move it. The Review panel has no close button of its own, so I needed Ctrl+Shift+P to open or close it.
- Evidence: 103-100-900-2tabs.png , 087-84-900.png , 113-110.png , 098-95-feat-diff.png
- Reproduced: yes
- How it felt: "If I had not read about the palette in Settings, I could not have got back to Settings."

### [major] Settings mixes instant changes with Save, and closing drops the rest silently
- What I did: Changed font size, shell, env variables and agent commands, then clicked outside the dialog. Later repeated with the Cancel button.
- What I expected: Cancel undoes everything, or everything applies at once; a warning before my edits are thrown away.
- What happened: Font size stayed changed both times. After the click outside, shell and env variables were back to their old values with no warning. Theme, font and font size say "Applies instantly"; Agent commands and Editor command do not say when they apply. Save and Cancel are only visible after scrolling to the very bottom.
- Evidence: 069-66-top.png , 070-67-clicked-outside.png , 071-68-reopened.png , 072-69-cancelled.png
- Reproduced: yes
- How it felt: "Cancel should mean cancel."

### [major] Font size cannot be typed
- What I did: Selected 14 and typed 22; then typed 2, then 2; then cleared the box and typed 18.
- What I expected: The number I typed.
- What happened: The box stayed at 14 every time. Only the arrow keys changed it.
- Evidence: 063-60-size-2.png , 064-61-size-22.png , 066-63-size-18.png , 067-64-size-arrows.png
- Reproduced: yes
- How it felt: "I thought my keyboard had stopped working."

### [major] Machines & terminals assumes I know what Herdr is
- What I did: Opened the top button in the sidebar, pressed Find automatically, then looked in Settings for the same thing.
- What I expected: One sentence on what it does for me, what to install, and the steps in order.
- What happened: "Attach to a running terminal in a Herdr core session" is the whole explanation. The not-found message is the same grey as the help text and includes "entity not found". Find automatically produced no visible change. The message sends me to "Settings -> Herdr core executable", which only appears after choosing the experimental Herdr runtime. The one feature I was curious about, terminals that survive closing the app, is mentioned only in small print in Settings.
- Evidence: 078-75-machines.png , 079-76-find.png , 081-78-herdr-setting.png
- Reproduced: no (seen once)
- How it felt: "It is the first button in the app and I still cannot tell you what it is for."

### [minor] A worktree with only ignored files cannot be removed, and the message does not say which files
- What I did: Put `node_modules` and `.env` (both git-ignored) in a worktree and clicked X.
- What I expected: A list of what is blocking, and a deliberate way to proceed.
- What happened: Refused with a general message covering modified, untracked or ignored files. The row showed no changed-file marker, no files were named, and the message was gone about four seconds later. The only way forward is to clean up by hand.
- Evidence: 040-39-remove-ignored.png , 034-33-remove-dirty.png , 035-34-toast-later.png
- Reproduced: no (seen once)
- How it felt: "Safe, thank you, but every project I have contains node_modules."

### [minor] Branch-name errors are raw git output, and blank or duplicate input gets no response
- What I did: Created `bad..name`, `my new feature` and a blank name; added billing a second time (twice).
- What I expected: A short message by the field, such as "Branch names can't contain spaces or '..'", and "billing is already in your list".
- What happened: Invalid names show several lines of git text, including advice to run "git config set advice.refSyntax false". Blank does nothing, and the previous error stays on screen, so it looks like the answer. The duplicate repo gives no feedback. After an error, focus leaves the name field.
- Evidence: 022-22-badname.png , 025-25-spaces.png , 026-26-blank.png , 031-30-dup-now.png
- Reproduced: yes
- How it felt: "Do not suggest I change my git config because I typed a space."

### [minor] The new-worktree form remembers the last base branch, and cancelled input
- What I did: Created a worktree based on `feat/search-filters`, then reopened the form. Separately, cancelled after an error and reopened.
- What I expected: A fresh form starting from main.
- What happened: The base was still `feat/search-filters`; my next branch, `chore/tmp-clean`, started from there because I did not recheck it. After Cancel, the old name and old error were still there.
- Evidence: 114-111-sticky-base.png , 041-40-tmpclean.png , 032-31-reopened.png
- Reproduced: yes
- How it felt: "It remembered the one thing I wanted it to forget."

### [minor] Rows move when terminals open or close
- What I did: Closed the terminal of `chore/tmp-clean`, then clicked the X where that row had been.
- What I expected: Rows stay where they are.
- What happened: Worktrees with terminals sit at the top of their repo, so the row dropped down and I clicked remove on `feat/search-filters` instead. The uncommitted-files check stopped it.
- Evidence: 042-41-closed-terminal.png , 043-42-after-close.png , 044-43-remove-clean-nofterm.png
- Reproduced: no
- How it felt: "Only the safety check saved me from removing the wrong one."

### [minor] Invalid environment lines are saved without comment
- What I did: Entered `MYVAR=priyanka` and `this is not valid`, then Save.
- What I expected: The bad line pointed out.
- What happened: Saved and closed. The first variable worked in a new terminal, the second line did nothing, and it is still in the box.
- Evidence: 076-73-newtab.png , 077-74-env-kept.png
- Reproduced: no
- How it felt: "A typo in PATH would cost me an hour."

### [minor] Sidebar: small losses of state and feedback
- What I did: Searched for nonsense, pressed Escape, used A-Z after dragging, narrowed the sidebar, restarted with two repos expanded.
- What I expected: A "no matches" line, Escape to clear, an undo for sorting, and the same view after restart.
- What happened: Empty list with no message; Escape did nothing; A-Z discarded my order; + Add was cut off when I narrowed the sidebar to about 180 px; every repo was collapsed after restart.
- Evidence: 008-08-search-none.png , 009-09-search-esc.png , 015-15-sort-again.png , 090-87-narrow-sidebar.png , 109-106-restart2.png
- Reproduced: no (each seen once)
- How it felt: "Little things, but I have a lot of repos."

### [minor] The folder preview uses Windows backslashes
- What I did: Opened the new-worktree form.
- What I expected: `billing-worktrees/fix-login-timeout`
- What happened: It shows `billing-worktrees\fix-login-timeout`, cut short with "..." for a normal-length name.
- Evidence: 018-18-existing-typed.png , 114-111-sticky-base.png
- Reproduced: yes
- How it felt: "For a moment I wondered whether it would create a folder with a backslash in its name."

## Missing for my workflow
- Must-have: an honest end-of-session record per terminal ("stopped when AgentPanel closed") with a one-click way to start the agent again, because I return after days away.
- Must-have: a plain explanation of how to get terminals that survive a restart, and what has to be installed.
- Must-have: tool buttons that stay visible on a small screen.
- Nice-to-have: add several repos at once, or scan a parent folder. I added seven one at a time.
- Nice-to-have: groups or pins for repos, because one flat list will not suit everything I manage.
- Nice-to-have: see Diff and Notes together, or as tabs in one panel. Opening one replaces the other.
- Nice-to-have: palette search across repo and branch together. "shop-api feat" returned "No matches".
- Nice-to-have: Settings in sections, with terminal, agents, privacy and updates separated. Updates sits second, above the shell.

## Top 3 asks
1. Make the words match the behaviour: warn that removing a repo stops its terminals, and say when a branch already exists and the base will be ignored.
2. After a restart, clearly mark what stopped, and offer to resume it.
3. Keep Diff, Notes and Settings reachable at any window size, and make Settings either all instant or all Save/Cancel.

## Would I adopt it?
Maybe: its care with uncommitted files earned a second look, but I would wait until the repo-removal and restart messages tell me the truth.
