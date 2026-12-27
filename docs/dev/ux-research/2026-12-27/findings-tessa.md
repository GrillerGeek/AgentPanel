> Simulated participant (AI role-play) driving the real AgentPanel UI. Screenshot names refer to session captures that are not in the repo; key ones are in `screens/`.

# Tessa Lindqvist: first-timer (product designer, three months into building with AI agents)

## Overall impression
The welcome text did its job: I understood that this app runs AI helpers side by side, each in its own copy of my project, and that I should add a project first. Adding shop-api and starting claude took very few clicks, and I believed the promise that my original was safe, because I could check it. But every time something went slightly off plan, the app talked to me in git. The button that shows what the agent changed had slid off the edge of the window, my review comment was typed into the wrong terminal and left a junk file in my project, and when I tried to tidy up I was told to "commit, stash or move" with no button for any of it. I finished, but I would not have finished without knowing two terminal commands.

## Task log
| Task | Outcome | What happened |
|---|---|---|
| 1. Cold open | done | Purpose was clear from "Run AI coding agents in parallel" and the 3 steps. Declined crash reports; "Learn what's collected" opened a GitHub page in the browser. I tried the topmost button, "Machines & terminals", and got a "Herdr" setup screen I could not make sense of. |
| 2. Add shop-api | done | "+ Add your first repository", chose the folder, done. An existing worktree (feat/search-filters) also appeared without explanation. |
| 3. Isolated place + claude | done with difficulty | Typed "improve empty search state" as the name and got a red git error. Guessed dashes and it worked. One click on claude started it. |
| 4. Follow and respond | done | Dot went green, then amber, and the question was in the terminal. With another worktree open I also got an in-app toast and an OS notification, "Agent needs input". |
| 5. See what changed; is the original safe? | done with difficulty | The Diff review button was off the right edge at the default window size; I found it only by widening the window. After that the file list was clear, and selecting main showed "No changes in this worktree." |
| 6. Symbols and labels | done with difficulty | The "?" is hover-only and explains arrows, the changed-files dot and PR colours, but not the coloured agent dots. I learned those by hovering each one. |
| 7. Clean up safely | done with difficulty | The x was refused because of unsaved files, and the message offered no action. I typed git commands in the terminal, then the x gave a clear confirmation. The branch and commit survived (verified with git). |
| 8. Look and bigger text | done with difficulty | Theme changed instantly. Typing 20 for the font size was ignored; only the small stepper arrows worked. Only the terminal text grew. |

## Ease of use: 3/5
The main path is short and well explained, but each detour (naming, reviewing, cleaning up, text size) needed git knowledge or guesswork.

## What worked well
- The three-step welcome text, and the plain explanation of a worktree inside the creation form.
- One click started claude in the right place, with the cursor ready; I typed without clicking first.
- Amber "waiting for input" dot, plus a toast and OS notification when I was looking at another worktree.
- The Review pane itself: file list, added lines, and "No changes in this worktree." for my original.
- Removal refuses to delete unsaved work, and the dialog says "The branch is kept."
- Creating a worktree with the name of the kept branch brought my work back.
- Themes apply to the whole app at once.

## Problems
### [major] "Send to agent" typed my comment into an ordinary terminal, and following its instruction created a junk file
- **What I did:** With the plain "Terminal" tab showing and claude in the next tab, I commented on src/db.ts, clicked "Send 1 to agent", then pressed Enter as the toast told me to.
- **What I expected:** The comment goes to claude.
- **What happened:** It was pasted at the shell prompt. Enter produced four zsh errors and created an empty file called "Please", which then appeared in Review as one of the changes (count went from 2 to 3).
- **Evidence:** 027-27-sent.png , 028-28-enter.png , 064-64-repeat-send.png
- **Reproduced:** yes (misdelivery twice; I pressed Enter only the first time)
- **How it felt:** "It said "agent", so I trusted it, and now there is a file called Please in my project."

### [major] Diff review, Notes and Settings are pushed off the window once claude is running
- **What I did:** Started claude at the default 1000x700 window size, then looked for what it had changed.
- **What I expected:** The buttons that were there a moment ago are still there.
- **What happened:** The extra tab pushed them past the right edge, with no overflow menu or hint. Scrolling over the bar did nothing. Once the tab took a longer title, even the claude button was cut off. Widening the window brought them back.
- **Evidence:** 012-12-claude.png , 016-16-done.png , 020-20-scrolltoolbar.png , 044-44-overflow-repeat.png
- **Reproduced:** yes
- **How it felt:** "I thought I had imagined the settings button."

### [major] Cleaning up is refused in git language with no next step
- **What I did:** Clicked the x beside the finished worktree.
- **What I expected:** A choice such as "save this work, then remove" or "keep it".
- **What happened:** A toast: "Couldn't remove worktree: Worktree contains modified, untracked, or ignored files. Commit, stash (include ignored files if needed), or move them before removing it." It was gone within about 8 seconds and had no buttons. I found no commit action in the app and had to type git commands. (Asking claude to commit did not work, but it is simulated here, so I do not count that.)
- **Evidence:** 032-32-remove.png , 033-33-toast-gone.png , 059-59-remove-dirty-repeat.png
- **Reproduced:** yes (second time on feat/search-filters)
- **How it felt:** "I am glad it stopped me, but it told me off without telling me what to click."

### [major] A normal name with spaces fails with a raw git error
- **What I did:** Typed "improve empty search state" and clicked Create.
- **What I expected:** Spaces accepted or turned into dashes.
- **What happened:** "fatal: 'improve empty search state' is not a valid branch name hint: See 'git help check-ref-format'...". It never says spaces are the problem. The path preview had shown the spaced name as if it were fine.
- **Evidence:** 008-08-spaces.png , 009-09-created.png , 010-10-repeat-error.png
- **Reproduced:** yes
- **How it felt:** "The word "fatal" on my second click made me want to close the app."

### [major] You cannot type a font size
- **What I did:** In Settings, selected 14 and typed 20; then tried clearing it and typing 2, then 0.
- **What I expected:** 20.
- **What happened:** The field stayed at 14 throughout, with no message, and saving kept 14. The stepper arrows did work, one pixel per click.
- **Evidence:** 051-51-font20.png , 053-53-font-cleared.png , 055-55-font-20.png , 056-56-spinner.png
- **Reproduced:** yes
- **How it felt:** "I thought the box was broken."

### [minor] Bigger text only affects the terminal
- **What I did:** Raised the font size to 20.
- **What I expected:** The small sidebar text to grow too.
- **What happened:** Only the terminal grew. The hint does say "Terminal text size", but I found no setting for the rest, which holds the smallest text.
- **Evidence:** 057-57-cancel.png
- **Reproduced:** no (one observation; read all of Settings)
- **How it felt:** "The part I squint at is the part that did not change."

### [minor] The "?" legend is hover-only and leaves out the agent status dots
- **What I did:** Clicked "?", then hovered it.
- **What I expected:** A click opens a key to everything in the sidebar.
- **What happened:** Clicking only highlighted it. The tooltip covers arrows, changed files and PR badges, not grey/green/amber agent dots. An amber dot means "waiting" in one list and "changed files" in the other.
- **Evidence:** 004-04-help-click.png , 016-16-done.png
- **Reproduced:** no (clicked once)
- **How it felt:** "I had to collect the meanings one hover at a time."

### [minor] Colours stop matching the legend in GitHub Light
- **What I did:** Switched to GitHub Light and looked at the same PR badge.
- **What I expected:** Green for passing, as the legend says.
- **What happened:** The passing badge is navy, as is the running dot, and added lines in Review are blue-grey.
- **Evidence:** 050-50-theme.png , 058-58-back.png , 064-64-repeat-send.png
- **Reproduced:** yes (seen across several screens; only this light theme tried)
- **How it felt:** "I had just learned that green means good, and then there was no green."

### [minor] Sidebar rows change order by themselves
- **What I did:** Added the project; later committed and went to click the x where my worktree had been.
- **What I expected:** Rows stay put.
- **What happened:** feat/search-filters moved above main with no action from me, and after the commit main moved above my worktree. My click aimed at the x landed on main. No harm done, but the x is a delete button.
- **Evidence:** 006-06-added.png , 007-07-newworktree.png , 035-35-commit.png , 037-37-remove2.png
- **Reproduced:** yes (order changed several times; one misclick)
- **How it felt:** "Things I might delete should not move."

### [minor] An unused "Terminal" tab hides the agent
- **What I did:** Created a worktree, started claude, later clicked the "2 changed" marker on that worktree.
- **What I expected:** To see the changes, or at least the agent.
- **What happened:** claude opened in a second tab beside an empty Terminal, and clicking the worktree took me to the empty one. It looked as if my conversation was gone.
- **Evidence:** 012-12-claude.png , 018-18-click-dot2.png
- **Reproduced:** no
- **How it felt:** "For a second I thought I had lost it."

### [minor] An idle terminal briefly shows as running when the window is resized
- **What I did:** Resized the window with nothing running in the Terminal tab.
- **What I expected:** Dot stays grey.
- **What happened:** It turned green and its tooltip said "running", then returned to idle.
- **Evidence:** 021-21-wide.png , 043-43-narrow-review.png
- **Reproduced:** yes
- **How it felt:** "Green made me think something had started."

### [minor] The most prominent button on first launch leads to expert setup
- **What I did:** Clicked "Machines & terminals" at the top of the sidebar.
- **What I expected:** A list of my machine and terminals.
- **What happened:** A form about a "Herdr executable" and "core session", already showing "entity not found".
- **Evidence:** 005-05-machines.png
- **Reproduced:** no
- **How it felt:** "I had been in the app one minute and already had an error for something I never asked for."

### [minor] The crash-report question looks unfinished
- **What I did:** Opened the app.
- **What I expected:** A styled notice.
- **What happened:** Default-looking text and grey buttons touching each other across the top, unlike the rest of the app.
- **Evidence:** 001-01-cold.png
- **Reproduced:** no (shown once)
- **How it felt:** "As a designer, this was my first impression."

### [minor] Settings mixes "applies instantly" with Save and Cancel
- **What I did:** Raised the font size, then clicked Cancel.
- **What I expected:** Cancel puts it back.
- **What happened:** The new size stayed.
- **Evidence:** 056-56-spinner.png , 057-57-cancel.png
- **Reproduced:** no
- **How it felt:** "So what does Cancel cancel?"

## Missing for my workflow
- Must-have: a "Save this work" (commit) button, in Review and in the blocked-removal message. Without it I need the terminal to finish.
- Must-have: guidance on what comes after "done", meaning how the work gets from the worktree into my original project. I found nothing in the screens I used.
- Must-have: a task-name field that makes the branch name for me.
- Nice-to-have: clicking the changed-files marker opens Review.
- Nice-to-have: a visible place for kept branches. After removal mine appeared only in the "based on" list, and I found the way back by retyping its name. Once committed, its row had also shown no marker that it held new work.
- Nice-to-have: a text size for the whole app.

## Top 3 asks
1. Send review comments to the agent, never to a plain terminal.
2. Keep Diff review and Settings visible at the default window size, with a word on the button and not only an icon.
3. Let me finish in plain language: accept names with spaces, and offer "Save and remove" when I clean up.

## Would I adopt it?
Maybe: the separate copy and the "needs input" alerts are what I want, but I would need saving and cleaning up to work without terminal commands.
