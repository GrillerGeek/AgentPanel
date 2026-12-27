> Simulated participant (AI role-play) driving the real AgentPanel UI. Screenshot names refer to session captures that are not in the repo; key ones are in `screens/`.

# Ingrid Vasquez-Holm: Reviewer (tech lead accountable for what agents ship)
## Overall impression
Leaving a comment on a line is pleasantly direct, and the text the agent gets is well structured. PR and CI state is easy to find. But I cannot sign off from this panel. It never says what it compares against, it mixes committed and uncommitted work, it does not show what changed since I last looked, and my comments slid onto the wrong lines when the file changed. I ended up trusting git in a terminal, not the Review panel.

## Task log
| Task | Outcome | What happened |
|---|---|---|
| 1. Add both repos | done | Two folder picks, no trouble. |
| 2. Run claude and review everything it changed | done with difficulty | Agent ran and finished; the review list updated by itself. I opened only src/db.ts and src/search.ts. I never opened invoice.ts, notes.txt or the two test files, and nothing in the app reminded me. |
| 3. Diff base, committed vs uncommitted | failed in the app | No label or tooltip answers either. I worked it out with git in a shell outside the app: the list is everything different from main, committed and uncommitted together. |
| 4. Comments: add, edit, delete, send, survive | done with difficulty | Four comments over two files were sent. No edit exists, so I deleted and retyped. The agent got file, line, code and comment. Comments stay after sending, with no sent mark. |
| 5. Which terminal gets the review | done with difficulty | Found by trial: whichever tab is showing, including a plain shell. In a split it went to the left pane even after I clicked the right one. |
| 6. What changed since my last look | failed in the app | invoice.ts and a new test simply appeared among the old files. I spotted them by comparing with my earlier screenshot. |
| 7. PR and CI across repos | done | web-app #42 is failing, shop-api #41 is passing. |
| 8. Notes, switch away and return | done | Notes were kept per worktree and survived an app restart. |
| 9. Commit and push | done with difficulty | Done by typing git in the Terminal tab. I found no commit or push control in the toolbar, Review panel or the command palette list. |

## Ease of use: 2/5
Starting an agent and commenting are easy, but the questions a reviewer must answer (against what, what is new, what have I seen, who receives this) go unanswered or are answered misleadingly.

## What worked well
- Clicking any diff line opens a comment box right there.
- The message sent is clear: grouped by file, with line number, quoted code and my comment (032-32-sent-to-shell.png).
- Send inserts the text and waits for me to press Enter, so I get a last check.
- The file list picked up the agent's edits without a manual refresh.
- Failing CI is a red PR chip in the sidebar, and the palette's "Pull requests across all repos" lists both PRs; clicking one opens the browser (041-41-prs.png).
- Notes and saved comments survived a restart.

## Problems
### [major] Comments move to the wrong line when the file changes
- What I did: Commented on "export function filter" (line 19) and "// TODO: debounce" (line 22), then added three lines at the top of the file from the terminal.
- What I expected: Comments to follow their code, or be marked outdated.
- What happened: They stayed at lines 19 and 22. "Limit option is missing from this signature" now sat under "return xs.reduce", and "Remove this TODO" under the filter signature. Sending again quoted the original code but with the old, now wrong, line numbers.
- Evidence: 063-63-reopen-file.png , 065-65-drift.png , 067-67-drift-sent.png
- Reproduced: yes (repeated in src/db.ts, 078 and 079)
- How it felt: "My name is on a comment that now criticises the wrong line."

### [major] "Send to agent" will put the review into a plain shell
- What I did: With the ordinary Terminal tab showing and claude in the next tab, clicked "Send 4 to agent".
- What I expected: It to go to the agent, name the recipient, or refuse.
- What happened: All the text was pasted at the zsh prompt and a message said "press Enter in the terminal to send". With several tabs, the button never names its target. I did not press Enter.
- Evidence: 031-31-terminaltab.png , 032-32-sent-to-shell.png
- Reproduced: yes (067)
- How it felt: "It told me to press Enter on a shell prompt full of prose."

### [major] Nothing says what the diff is against, or what is committed
- What I did: Looked for a base label, hovered the Review heading, and compared with the sidebar and git.
- What I expected: "Compared with main" plus a committed/uncommitted split.
- What happened: No label. The sidebar said 1 changed file while Review listed 2; later 4 versus 6. An uncommitted line 23 looked identical to the committed lines above it.
- Evidence: 007-07-diff-before.png , 035-35-followup.png , 063-63-reopen-file.png
- Reproduced: yes
- How it felt: "I had to leave the review tool to learn what I was reviewing."

### [major] No way to see what changed since my last look, or which files I have not opened
- What I did: Sent comments, let the agent work, and came back to the list.
- What I expected: New or changed files marked, and some viewed state.
- What happened: New files looked the same as old ones. I committed and pushed with four files never opened, and saw no hint of it.
- Evidence: 034-34-after-send.png , 035-35-followup.png
- Reproduced: no (one follow-up round)
- How it felt: "Never approving something unseen is my one rule, and I broke it without noticing."

### [major] Long lines are cut off and the panel would not widen
- What I did: Read src/db.ts, dragged the panel edge, then enlarged the window to 1440x900.
- What I expected: Wrapping, a scrollbar, or a wider panel.
- What happened: Code was cut at the right edge with no visible scrollbar. The panel stayed the same width at both window sizes, and dragging its edge did nothing. (My driver only scrolls vertically, so I could not test sideways trackpad scrolling.)
- Evidence: 015-15-db.png , 018-18-resized.png , 048-48-wide.png
- Reproduced: yes
- How it felt: "I cannot approve the half of the line I cannot see."

### [major] Unsaved comment text is discarded silently
- What I did: Typed a comment, then clicked another line; later typed one and opened another file.
- What I expected: The draft to be kept, or a warning.
- What happened: The text was gone both times when I returned.
- Evidence: 018-18-resized.png , 019-19-draft-lost.png , 020-20-reopen.png , 024-24-back.png
- Reproduced: yes
- How it felt: "I click around while I think; that should not cost me my words."

### [major] Review, notes and settings buttons get pushed off the window
- What I did: At the default 1000x700 size, opened a claude tab and then a codex tab.
- What I expected: Those buttons to stay reachable.
- What happened: With the long claude tab title the review, notes and settings buttons were off the right edge; with codex added, most of the run buttons went too. The command palette or a wider window were my ways back.
- Evidence: 012-12-perm.png , 037-37-codex.png
- Reproduced: yes
- How it felt: "The button that closes the review left the building."

### [major] Comments on a file that leaves the diff become invisible but still count
- What I did: Reverted src/search.ts, which held two comments.
- What I expected: To see them listed as outdated.
- What happened: The file and its two comments disappeared from the panel, but the button still said "Send 4 to agent".
- Evidence: 068-68-orphans.png
- Reproduced: no (still so after a restart, 070)
- How it felt: "It wants to send four comments and will only show me two."

### [minor] Sent comments look the same as unsent ones
- What I did: Sent four comments and let the agent finish.
- What I expected: A sent or resolved mark.
- What happened: They stayed unchanged and the button still offered all four, so a second round would repeat them.
- Evidence: 035-35-followup.png
- Reproduced: yes
- How it felt: "Did I send these or not?"

### [minor] Comments cannot be edited
- What I did: Double-clicked and right-clicked a saved comment.
- What I expected: An edit option.
- What happened: Only a delete cross. I deleted and retyped it.
- Evidence: 028-28-tryedit.png , 029-29-rclick.png
- Reproduced: yes
- How it felt: "A typo should not mean starting over."

### [minor] Clear deletes every comment at once with no confirmation
- What I did: Clicked Clear with four comments, two of them not visible.
- What I expected: A confirmation or an undo.
- What happened: All gone immediately, with no message or undo offered. It sits right beside Send.
- Evidence: 070-70-review-restored.png , 071-71-cleared.png
- Reproduced: yes (080)
- How it felt: "That is an expensive neighbour for the Send button."

### [minor] File status is stale after a commit
- What I did: Committed new files in the Terminal tab and waited with Review open.
- What I expected: "?" to become "A".
- What happened: They still showed "?" more than 20 seconds later, although the sidebar had updated. Switching worktrees, or a later file change, refreshed it.
- Evidence: 059-59-pushed.png , 060-60-tabreturn.png , 066-66-stale2.png
- Reproduced: yes
- How it felt: "It told me committed files were untracked."

### [minor] Active terminals reorder when clicked, and both entries have the same branch name
- What I did: Switched to web-app, then clicked the first row to go back to shop-api.
- What I expected: Rows to stay where they were.
- What happened: The selected worktree had moved to the top, so I clicked web-app again. The repo name is there, but smaller than the identical branch name.
- Evidence: 050-50-notes-typed.png , 051-51-webapp.png , 053-53-back.png
- Reproduced: yes
- How it felt: "The list moved under my hand."

### [minor] No keyboard way found to save a comment
- What I did: Tried Enter, Ctrl+Enter and Cmd+Enter in the comment box.
- What I expected: Cmd+Enter to save.
- What happened: None saved it; I had to use the mouse for each one.
- Evidence: 017-17-two.png , 021-21-ctrlenter.png , 022-22-metaenter.png
- Reproduced: no (each key tried once)
- How it felt: "Every other review tool taught my fingers this."

## Missing for my workflow
- Must-have: a stated comparison base, with committed and uncommitted changes separable, because that defines what I am approving.
- Must-have: "changed since last review" and per-file viewed marks, because round two is most of my job.
- Must-have: a named recipient on Send, because I run more than one agent per worktree.
- Must-have: sent, resolved and outdated states on comments, so I can hold the agent to each point.
- Nice-to-have: comment counts in the file list, because I could not see where my comments were without opening files.
- Nice-to-have: which CI check failed, shown in the app; I only got "checks: failing" on hover.
- Nice-to-have: commit and push from the Review panel, ideally warning about unviewed files.
- Nice-to-have: notes and review visible together; opening one replaced the other.

## Top 3 asks
1. Keep comments attached to their code, and mark them sent, resolved or outdated.
2. State the diff base, separate committed from uncommitted, and show what is new since my last look and what I have not viewed.
3. Name the agent that will receive the review, and never send it to a plain shell.

## Would I adopt it?
Maybe: I would use it to run agents and watch CI, but I would do the actual review elsewhere until I can trust what the panel shows.
