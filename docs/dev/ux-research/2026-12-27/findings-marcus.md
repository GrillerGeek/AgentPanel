> Simulated participant (AI role-play) driving the real AgentPanel UI. Screenshot names refer to session captures that are not in the repo; key ones are in `screens/`.

# Marcus Oyelaran: power user (startup founding engineer, 4 to 8 agents, keyboard-first, macOS)

## Overall impression
The core is right: a worktree per agent, one flat list of live sessions, coloured status dots, and an alert that reaches me when an agent is blocked. I had five agents going in four repos in a little over two minutes and could approve four waiting ones almost entirely from the keyboard. Then the keyboard bit me. Ctrl+W, which my fingers use to delete a word in every shell, silently killed two working agents, while the mouse X on the same tab politely asks first. And nothing ever told me an agent had finished, though Settings says it will. For someone who works elsewhere while agents run, those two are most of the product.

## Task log
| Task | Outcome | What happened |
|---|---|---|
| 1. Add four repos | done | Pointed + Add at the parent `code` folder first; it was added as one plain "folder" entry, with no offer to add the repos inside. Removed it, then added each repo from the palette: one palette trip and one folder dialog per repo. |
| 2. Five agents, two new worktrees | done with difficulty | Agents in shop-api (2), web-app, billing, mobile, each with its own prompt. Launching from the palette is quick. Creating `feat/rate-limit` and `fix/invoice-rounding` needed the mouse; "new worktree" has no palette match. |
| 3. Switch sessions by keyboard | done with difficulty | Ctrl+Shift+Down/Up, Ctrl+Tab and Ctrl+1/2 work. The session list reshuffles on each switch, so "Down" does not move down the list. |
| 4. Learn when a background agent is blocked or finished | failed (half) | Blocked: OS notification and in-app toast every time I was elsewhere, with the right repo and worktree. Finished: no notification or toast in any of the completions I watched for. |
| 5. Approve several agents quickly | done | Four waiting agents approved with Enter, then Ctrl+Shift+Down, passing through one idle session. A toast click also landed in the right terminal, ready for Enter. |
| 6. Split, rename, colour, quick open, editor | done with difficulty | All work. Rename and colour are a right-click on the tab. I found quick open only by guessing Ctrl+P. Open in editor was a small toolbar icon; "editor" has no palette match. |
| 7. Close a tab with a working agent | failed (work lost) | Tab X: confirmation. Ctrl+W: agent gone instantly, twice. The palette's "Close active terminal" did not ask either. I found no way to reopen the tab. |
| 8. Quit and relaunch | done | Sessions, tabs, names, colour, split and scrollback came back. Agents did not, and there was no resume offer. |

## Ease of use: 3/5
Fast once agents are running, but the keyboard path is the least protected one and completion is silent.

## What worked well
- "Agent needs input" arrived as OS notification plus toast, naming repo and worktree, including for a background tab in the worktree I was already in (039-m39-sametree-bg.png).
- Waiting sessions rise to the top of Active terminals with an amber dot (043-m43-several-waiting.png).
- Clicking a toast jumps to the correct terminal with focus in it (044-m44-toast-click.png).
- Creating a worktree opens its terminal with focus already in it (014-m14-created.png).
- Agent tabs name themselves after the prompt, so I can tell them apart.
- Restore after relaunch is strong: split, tab names, colour and scrollback, with a clear "restored from your last session" line (075-m75-billing-restored.png).
- Quick open finds a file in the current worktree and opens it in the editor (068-m68-quickopen.png).

## Problems

### [blocker] Ctrl+W kills a working agent with no confirmation and no undo
- What I did: Pressed Ctrl+W about 3 seconds into a running agent task, in web-app/main and later in shop-api/feat/search-filters. Also pressed Ctrl+W in a plain shell with a half-typed command, as I would to delete a word.
- What I expected: In a terminal on a Mac, Ctrl+W deletes the previous word. If it must close the tab, the same warning the X button gives.
- What happened: The tab and its agent vanished at once. The mouse X on a working tab does ask ("An agent here is running, closing ends its session"). The half-typed shell command was lost with its tab too. Ctrl+Shift+T and Cmd+Shift+T did not bring a closed tab back; I got a new empty terminal. The palette's "Close active terminal", used 2 seconds after I sent a prompt, also closed without asking.
- Evidence: before 050-m50-working.png, after 051-m51-ctrlw-working.png; repeat 070-m70-working2.png and 071-m71-ctrlw-repro.png; X button's dialog 057-m57-tabx.png; shell 047-m47-before-ctrlw.png and 048-m48-ctrlw.png; palette 082-m82-palette-close.png
- Reproduced: yes (Ctrl+W on a working agent twice; palette close once)
- How it felt: "I tried to delete a word and you deleted my agent."

### [major] No alert when a background agent finishes
- What I did: Approved agents, switched to another session, waited, and checked for OS notifications and toasts. Tried it across worktrees, with claude and codex, with a background tab in the same worktree, and once more after relaunch with a 25-second wait.
- What I expected: What Settings promises: "Notify (OS + in-app) when a background agent finishes or needs input." The setting was on.
- What happened: Nothing. The dot goes from green to the same grey used for an idle shell that never ran anything. No unread or done mark.
- Evidence: working 031-m31-approve2-down.png, then finished and silent 033-m33-wait2.png; same worktree 040-m40-sametree-finish.png; clean repeat 080-m80-left-working.png and 081-m81-finish-clean.png
- Reproduced: yes
- How it felt: "So I'm back to polling five terminals by eye, which is what I was trying to get away from."

### [major] Leaving the palette, quick open or tab rename drops keyboard focus
- What I did: Opened the palette over a terminal, pressed Escape, typed "hello". Separately, pressed Enter to finish a tab rename, and opened a file from quick open.
- What I expected: Focus back in the terminal I was in.
- What happened: Nothing had focus and my typing went nowhere. I had to click the terminal or switch session.
- Evidence: 058-m58-escfocus.png (no "hello" in the terminal), 069-m69-qo-after.png, 062-m62-renamed.png
- Reproduced: yes
- How it felt: "Every escape costs me a trip to the mouse."

### [major] Palette can rank a closed worktree above the running session
- What I did: With an agent session live in mobile/main, opened the palette, typed "mobile", pressed Enter, pressed Ctrl+2 and typed a prompt.
- What I expected: The running mobile session first.
- What happened: It opened a new terminal in mobile/feat/search-filters, and my prompt ran as a shell command ("tidy the splash screen" launched the `tidy` program). Checked again later with mobile/main still the only live mobile session: "Open feat/search-filters" and "Open main" both sat above "Go to main". For web-app the live session did come first, so I can't predict it.
- Evidence: 053-m53-sessx.png, 083-m83-rank.png, contrast 049-m49-pal-webapp-sess.png
- Reproduced: yes for the ordering; I ran a prompt in the wrong place once
- How it felt: "My prompt just got executed by zsh. That could have been a worse sentence."

### [major] Session list reorders under the switching shortcut
- What I did: Pressed Ctrl+Shift+Down repeatedly with five sessions.
- What I expected: The highlight to move to the next row down.
- What happened: The session I land on jumps up the list, usually to the top row, so the order on screen changes on each press and does not predict where the next press goes.
- Evidence: 026-m26-five.png, 027-m27-down1.png, 028-m28-down2.png; again 078-m78-nav1.png, 079-m79-nav2.png
- Reproduced: yes
- How it felt: "I press Down and the furniture moves."

### [minor] Common actions are missing from the palette
- What I did: Searched the palette for "new worktree" and "editor".
- What I expected: Both, since these are things I do all day.
- What happened: "No matches" for each. Creating a worktree meant clicking in the sidebar; opening the editor meant a small icon.
- Evidence: 011-m11-palette-newwt.png, 065-m65-pal-editor.png
- Reproduced: one search each; neither was in the full command list I read with a session open
- How it felt: "The one thing I do for every task is the one thing I can't type."

### [minor] Palette search depends on word order
- What I did: Typed "web-app main", then "main web-app".
- What I expected: The same result.
- What happened: The first gave "No matches", the second found it. The sidebar reads repo first, so repo-first is what I type.
- Evidence: 018-m18-pal-webapp.png, 020-m20-pal-main-webapp.png
- Reproduced: no (one try each way)
- How it felt: "It's right there on screen in that order."

### [minor] "Needs attention" does not mean an agent needs me
- What I did: Turned the filter on with three agents waiting.
- What I expected: Those three.
- What happened: Eight worktrees, including ones with finished agents and ones with no agent at all. Everything listed was either waiting or had uncommitted files.
- Evidence: 034-m34-needs-att.png
- Reproduced: no (used once)
- How it felt: "After one round of agents, everything needs attention, so nothing does."

### [minor] Shortcuts are not Mac shortcuts, and quick open is not listed
- What I did: Tried Cmd+Shift+P, Cmd+K and Cmd+P; read the shortcut list in Settings.
- What I expected: Cmd equivalents on macOS and a complete list.
- What happened: None of the three did anything. The app uses Ctrl, which overlaps shell keys (Ctrl+W above; Ctrl+P is previous command in my shell and here opens quick open). Ctrl+P is not in the Settings list, and I saw no way to rebind keys. The new worktree form also shows a Windows-style path, `shop-api-worktrees\<branch>`.
- Evidence: 002-m02-palette-cold.png, 003-m03-cmdk.png, 064-m64-cmdp.png, 013-m13-newwt.png
- Reproduced: no (each Cmd shortcut tried once)
- How it felt: "This was clearly not built on a Mac."

### [minor] Green "working" dot also lights for plain shells
- What I did: Typed in a plain shell; after relaunch, switched to restored shells with no agent running.
- What I expected: Green to mean an agent is working.
- What happened: The dot went green briefly for typing and for simply arriving at the shell.
- Evidence: 047-m47-before-ctrlw.png, 079-m79-nav2.png
- Reproduced: yes
- How it felt: "If green can mean 'you looked at it', I stop trusting green."

### [minor] After relaunch, a dead agent still looks like it is waiting
- What I did: Quit while the billing agent was waiting for permission, then relaunched.
- What I expected: The agent resumed, or a clear "agent ended, resume?" prompt.
- What happened: The old question "Do you want to make this edit? 1. Yes" is on screen above a plain shell prompt. The only cue is the grey "restored" line. The repo tree also came back collapsed, though I had left it expanded.
- Evidence: 075-m75-billing-restored.png, 074-m74-relaunched.png
- Reproduced: no (one relaunch)
- How it felt: "The room is exactly as I left it, except everyone in it is gone."

## Missing for my workflow
- Must-have: a finished alert, plus an unread mark that stays until I look. That is how I schedule my day around agents.
- Must-have: reopen closed terminal, and one close rule for mouse, keyboard and palette.
- Must-have: "New worktree" in the palette, ideally branch, agent and prompt in one step; today that is a click, a form, a palette trip and then the prompt.
- Must-have: a "next waiting agent" shortcut that skips idle sessions.
- Nice-to-have: Cmd shortcuts and rebinding, because Ctrl belongs to my shell.
- Nice-to-have: resume agents after relaunch.
- Nice-to-have: add several repos at once from a parent folder.
- Nice-to-have: launch the agent in the empty terminal a new worktree opens; I ended up with an unused shell tab beside every agent.
- Nice-to-have: tab name or prompt in the notification, for two agents in one worktree.

## Top 3 asks
1. Never kill a working agent without asking, whatever I used to close it, and stop taking Ctrl+W from the shell on macOS.
2. Tell me when an agent finishes, and keep it marked until I have seen it.
3. Make the keyboard path whole: focus returns to the terminal, a stable session order, live sessions first, and new worktree in the palette.

## Would I adopt it?
Maybe: the needs-input alerts and restore beat my tmux setup, but I would not trust it with real work until Ctrl+W is safe and finished agents say so.
