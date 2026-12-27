> Simulated participant (AI role-play) driving the real AgentPanel UI. Screenshot names refer to session captures that are not in the repo; key ones are in `screens/`.

# Desmond Achterberg: accessibility-dependent backend developer (low vision, RSI, keyboard only, screen reader when tired)

## Overall impression
I got through every task, and nearly all of it without a mouse, which is better than I expected. Session switching, the command palette and the focus ring show that somebody cares about the keyboard. But the app keeps dropping me: close the palette and my typing goes nowhere, open Settings and I am still behind it, sit in the terminal and no documented key lets me out. When I am tired and turn the screen reader on it falls apart, because the terminal, which is the whole product, reads as one empty text box. And the interface text cannot be enlarged at all, only the terminal's. One Ctrl+W, my normal "delete word" key, also killed a working agent without a question.

## Task log
| Task | Outcome | What happened |
|---|---|---|
| 1. Dismiss prompt, add shop-api | done | Nothing focused at launch; three Tabs to "No", then Enter. "+ Add your first repository" worked by keyboard. Focus fell to nowhere after each step. |
| 2. Create worktree, open terminal | done | Field focused itself, Enter submits, terminal opened with focus in it. Best flow of the session. |
| 3. Launch claude, prompt, approve | done (sighted) / failed (screen reader) | Palette > "Run claude" > type > Enter all worked. The approval question never appears in the accessibility tree. |
| 4. Terminal to sidebar and tab bar and back | done with difficulty | No key leaves the terminal. Workaround: Ctrl+Shift+P, Escape, then Tab. Back again: 23 Tabs from the session row, or Ctrl+1 then Ctrl+2 to force it. Tabs themselves cannot take focus. |
| 5. Focus, names, colour, contrast | done | Focus ring mostly good; many icon-only names; status dots differ by colour; secondary text is 2.2 to 2.9:1. |
| 6. Open diff and comment | done with difficulty | File comment works by keyboard. Line comment is mouse only. |
| 7. Dialogs, settings, palette | done with difficulty | Only "Machines & terminals" behaves properly. Settings, PR list, remove confirmation and palette all leak focus. |
| 8. Enlarge text, theme, 760x480 | partly failed | Terminal text enlarged to 24 px, using arrow keys only. Interface text cannot be enlarged. Light themes exist; none is labelled high contrast. |

**Mouse use:** two hovers and one click, all on the diff in task 6, to find out whether line comments exist after the keyboard gave me no way to make one.

**Contrast, measured from screenshot pixels (strongest text pixel against its background; WCAG AA for small text is 4.5:1):**

| Element | Tokyo Night (default) | GitHub Light |
|---|---|---|
| "+ new worktree" | 2.51 | 2.85 |
| Settings help text | 2.51 | 2.85 |
| Remove "✕" on the selected row | 2.17 | 1.51 |
| Changed-files badge on the selected row | 6.72 (passes) | 1.56 |
| Selected worktree name | not measured | 2.51 |
| "Comment on this file", dialog "Cancel", worktree explainer, Herdr "not found" error | 2.51 | not measured |
| "Select a worktree to open a terminal." | 2.76 | not measured |

## Ease of use: 2/5
Sighted keyboard work is possible once you learn the workarounds, but focus is lost constantly and the screen reader cannot read the terminal.

## What worked well
- Ctrl+Shift+P opens from inside the terminal, focuses its field, filters well, and covers most actions including themes.
- Ctrl+Shift+Up/Down and Ctrl+1-9 switch session or tab and put focus in the terminal.
- New worktree form: focus lands in a properly named field, Enter creates it, and the terminal is ready to type in.
- Buttons show a clear blue focus ring in both themes; text fields and dropdowns show a thinner coloured border.
- "Machines & terminals" is a model dialog: announced as a dialog, takes focus, traps Tab, closes on Escape and returns focus to its button.
- The sidebar session is named in words: "running", "waiting for input", "idle". An OS notification also fired when the agent needed input.
- After a restart my 24 px terminal size was kept, my session was restored, and focus was in the terminal.
- Removing a worktree with uncommitted changes was refused, with a clear explanation.

## Problems

### [blocker] Terminal content is invisible to a screen reader
- **What I did:** Ran claude and read the accessibility tree while it worked and while it asked for permission.
- **What I expected:** To hear the output and the "Do you want to make this edit?" options, or to find a screen reader mode.
- **What happened:** The terminal is only `textbox "Terminal input"`, with no output. I saw no screen reader option in Settings. I approved only because I could see the screen. (Tested through the accessibility tree, not a live VoiceOver session.)
- **Evidence:** 023-21-permission.png (question on screen, absent from the tree)
- **Reproduced:** yes
- **How it felt:** "It tells me the agent is waiting, but not what it is asking."

### [blocker] Ctrl+W closes the terminal, even with an agent working, with no confirmation
- **What I did:** Typed a line in the shell and pressed Ctrl+W to delete a word. Later pressed it while claude was mid-task.
- **What I expected:** The shell's delete-word, or at least a question.
- **What happened:** Both times the terminal vanished at once: first with my half-typed line, then with the running agent. No confirmation or undo appeared. Settings does list Ctrl+W as "Close terminal".
- **Evidence:** 068-66-agent-running.png then 069-67-ctrlw-agent.png; shell case 065-63-before-ctrlw.png then 066-64-after-ctrlw.png
- **Reproduced:** yes
- **How it felt:** "My fingers have done that for twenty years, and it just shot my agent."

### [major] No key takes you out of the terminal
- **What I did:** Tried Tab, Shift+Tab, Escape, F6, Shift+F6, Ctrl+F6, Ctrl+M and others, then searched the palette for "focus".
- **What I expected:** A documented key for sidebar, tab bar and terminal.
- **What happened:** The terminal kept focus and some keys typed junk at the prompt. The palette said "No matches", and the shortcut list in Settings has nothing for it. The Review panel comes after the terminal in Tab order, so tabbing forward never reaches it; I got there by Ctrl+Shift+P, Escape, Shift+Tab.
- **Evidence:** 013-12-palette-focus.png; 029-27-trapped.png
- **Reproduced:** yes
- **How it felt:** "I found the exit by accident, through a side effect."

### [major] Closing the palette or finishing an action drops focus to nowhere
- **What I did:** Typed in the terminal, opened the palette, pressed Escape, kept typing.
- **What I expected:** Focus back in the terminal.
- **What happened:** Nothing was focused and my typing was discarded. The same loss followed adding a repository, opening Settings, the PR list, Notes or Review from the palette, and adding or cancelling a review comment. Ctrl+2 on the tab already showing did not restore focus; nor did palette "Go to" the current session (tried once).
- **Evidence:** 019-17-lost.png ("LOST" was typed and never arrived)
- **Reproduced:** yes
- **How it felt:** "Every time I close something I have to go and find myself again."

### [major] Settings, PR list and remove confirmation do not hold focus, and the palette can get stuck
- **What I did:** Opened each one and pressed Tab, Shift+Tab and Escape.
- **What I expected:** Focus to start inside, stay inside, and return on close, as in "Machines & terminals".
- **What happened:** Settings and the PR list open without taking focus. In all of them Tab reaches the dimmed controls behind; under Settings I landed on "Remove worktree". None is announced as a dialog. If you Tab out of the palette, Escape no longer closes it; only Ctrl+Shift+P does.
- **Evidence:** 046-44-dialog-tab.png; 014-13-palette-tabbed.png; 064-62-strand2.png
- **Reproduced:** yes
- **How it felt:** "I was one Enter away from removing something I could not properly see."

### [major] Line comments in the diff are mouse only
- **What I did:** Opened src/db.ts in Review, tabbed through it, and pressed Enter, C, Space and Shift+F10 on a line.
- **What I expected:** To move by line and comment with a key.
- **What happened:** Nothing. Only lines too long to fit take focus, and they do nothing. One mouse click on the same line opened "Comment on this line...". I used "Comment on this file" and typed the line number myself. Escape does not cancel the comment box.
- **Evidence:** 033-31-line-enter.png (keyboard); 036-34-mouse-line.png (mouse)
- **Reproduced:** yes (several keys)
- **How it felt:** "The feature I want most is behind the one device I cannot use."

### [major] Interface text cannot be enlarged
- **What I did:** Looked through Settings; tried Cmd+=, Ctrl+= and Ctrl+Shift+=; set the terminal to 24 px; tried 760x480.
- **What I expected:** An interface size setting or zoom.
- **What happened:** Only terminal text grows. Sidebar, tabs, diff code, badges and help stay tiny. At 760x480 with Review open the terminal shrinks to about two characters wide and the toolbar runs off the right edge.
- **Evidence:** 055-53-font24.png; 056-54-small.png
- **Reproduced:** yes
- **How it felt:** "The agent shouts and everything else whispers."

### [major] Secondary text and icons fail contrast in the default theme and in GitHub Light
- **What I did:** Sampled colours from my screenshots (table above).
- **What I expected:** At least 4.5:1 for small text.
- **What happened:** Help text, "+ new worktree", "✕", "Cancel" and even the Herdr error are about 2.5:1. Switching to GitHub Light, which I hoped would help, makes the selected row worse: 1.51:1 for "✕" and 1.56:1 for the change badge.
- **Evidence:** 006-06-newwt.png; 049-47-light.png; 061-59-machines.png
- **Reproduced:** yes (two themes)
- **How it felt:** "The explanations I need most are the ones I cannot read."

### [major] Many controls have no meaningful name, and structure is missing
- **What I did:** Read the accessibility tree and tab order on each screen.
- **What I expected:** "Remove worktree feat/a11y-errors", a tab list, a list of commands.
- **What happened:** Buttons are named ✕, ⊟, ⟨/⟩, ◫, ⑂, 📝 and ⚙. Tooltips exist, but they do not name the worktree, and every row has an identical ✕. Terminal tabs are plain text, cannot take focus, and give no status or selected state. The palette's commands are one run of text with no selected item. The "?" help, the PR badge and rows in the PR list cannot be reached by Tab. The file comment box has no label.
- **Evidence:** 011-10-created.png; 012-11-palette.png; 059-57-prs.png
- **Reproduced:** yes
- **How it felt:** "'Cross, button. Cross, button. Cross, button.' Which one deletes my work?"

### [major] Font size rejects typed numbers
- **What I did:** In Settings > Font size, selected all and typed 24. Then retried with Backspace, 2, 4.
- **What I expected:** 24.
- **What happened:** It stayed at 14 with no message; even Backspace did nothing. Only the arrow keys work, one pixel at a time: ten presses to reach 24.
- **Evidence:** 053-51-font-typed.png; 054-52-font-arrows.png
- **Reproduced:** yes
- **How it felt:** "The one setting made for people like me fights my hands."

### [minor] Status and diff changes rely on colour on screen
- **What I did:** Compared idle, running and waiting agents, and read a diff.
- **What I expected:** A shape, word or +/- sign.
- **What happened:** Small dots go grey, green or amber; amber has only a faint halo. Added diff lines have no "+", just a background 1.35:1 from its surroundings, and nothing marks them in the accessibility tree.
- **Evidence:** 022-20-thinking.png; 023-21-permission.png; 031-29-file.png
- **Reproduced:** yes
- **How it felt:** "I lean in and guess."

### [minor] A long tab title pushes Review, Notes and Settings off screen
- **What I did:** Prompted claude, which retitled its tab, at the default 1000x700 window.
- **What I expected:** The toolbar to stay put.
- **What happened:** The three icons slid past the right edge and returned only when I tabbed to them.
- **Evidence:** 023-21-permission.png
- **Reproduced:** yes
- **How it felt:** "I thought I had closed them."

### [minor] In-app notices are brief and not announced as alerts
- **What I did:** Waited on another tab for the agent to need input.
- **What I expected:** A notice that is announced and that I can reach.
- **What happened:** "Agent needs input" showed for roughly six seconds as plain text, not an alert or status, and was not exposed as a button. The OS notification did fire.
- **Evidence:** 041-39-notif.png (after it had gone)
- **Reproduced:** no (seen once)
- **How it felt:** "Gone before I had moved the magnifier."

### [minor] The remove confirmation starts on the destructive button
- **What I did:** Pressed Enter on the ✕ beside a clean worktree.
- **What I expected:** Focus on Cancel.
- **What happened:** Focus was on "Stop terminals and remove", so a repeated Enter would confirm it. Cancel is faint (2.51:1).
- **Evidence:** 045-43-after-remove.png
- **Reproduced:** no (opened once)
- **How it felt:** "My hands double-press on bad days."

### [minor] The crash-report prompt looks unfinished
- **What I did:** Opened the app for the first time.
- **What I expected:** A spaced, readable banner.
- **What happened:** Text and grey buttons are jammed against the top-left edge.
- **Evidence:** 001-01-cold.png
- **Reproduced:** no (first launch only)
- **How it felt:** "I wondered if something had failed to load."

## Missing for my workflow
- Must-have: a screen reader mode for the terminal; without it I cannot use the app when tired.
- Must-have: keys to focus sidebar, tabs, terminal and Review, shown in the palette and shortcut list.
- Must-have: interface zoom (Cmd +/-), because I need large text everywhere.
- Must-have: remappable shortcuts, or at least a way to give Ctrl+W back to the shell.
- Must-have: line-by-line keyboard movement and commenting in the diff.
- Nice-to-have: a theme labelled high contrast, so I do not have to try 21 of them.
- Nice-to-have: a "go to next agent waiting for input" key, to save keystrokes.

## Top 3 asks
1. Make terminal output, and especially approval requests, readable by a screen reader.
2. Fix focus everywhere: a key out of the terminal, dialogs that hold focus, and focus returned to where I was. Copy "Machines & terminals".
3. Let me enlarge the whole interface, and bring small text up to 4.5:1.

## Would I adopt it?
Maybe: on good days I could work around it, but not while the screen reader is shut out of the terminal and Ctrl+W can kill a running agent.
