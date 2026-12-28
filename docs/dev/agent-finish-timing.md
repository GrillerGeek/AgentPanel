# When agent CLIs print, and how to tell that one has finished

Measured 2026-12-27 on macOS with Claude Code 2.1.358 and Codex CLI 0.172.0.

AgentPanel now follows rule 1 below in local terminals (`src/lib/programStatus.ts`), and rule 3 for agents that don't report (`src/state/finishTracker.ts`). That uses 2 s of work, not 1 s, because it samples once a second and counts output as running for 1.5 s, so one repaint can look 1 s long. "The app" in this document means the version before that.

## Conclusion

**Claude Code: the gaps do not overlap.** The longest silence while it worked was **0.46 s**. After it finished it printed nothing for as long as we watched, **74 to 88 s**, until the next key or focus change.

- The planned 4 s of quiet is safe, with about nine times the longest working gap.
- The planned "printed for at least 3 s" is too long. Short answers print for 1.8 to 2.3 s, so 6 of 18 turns would never have been reported. Use **1 s**.
- Timing cannot tell "finished" from "waiting for an answer". Use the signals below for that.
- The app's current check for a waiting question **missed Claude's question dialog** in most samples (see "What the app would have shown").

**Codex: not measured.** It opened on a "Hooks need review" question, which asks the person to trust a changed hook. The test rules did not allow answering it, so the session was stopped there. Everything about Codex below comes from its published source and is marked as such.

## Rule to use

Take the first one that is available in the pane.

1. **OSC 7501 program status.** Answer Claude's support query (below), then read the state. `working` is running, `blocked` is awaiting, `done` is finished, `idle` is idle. No timing needed.
2. **Title mark plus quiet.** While Claude works the title starts with `◐` or `◑`. When it stops, the title starts with `✳`. The `✳` also appears while a question is open, so then look at output: **no output for 4 s means finished; output still arriving about once a second means a question is open.**
3. **Timing only.** After Enter, output spread over **at least 1 s**, then **4 s** of silence. Report once per Enter.

For 2 and 3:

- Arm the rule only on an Enter sent to the agent. Typing echoes for as long as the person types, and then goes quiet.
- Pressing Esc on a question is also followed by silence. Don't report that as finished.
- The 1 s minimum was not tested against slash commands or Enter on an empty prompt.

## Method

A Python script started a plain `zsh` in a 120x32 pseudo-terminal, with `TERM=xterm-256color`, `COLORTERM=truecolor` and no `TERM_PROGRAM`, as AgentPanel does. It typed the CLI's name, sent keystrokes and logged the time and bytes of every chunk read. It answered device attributes, cursor position, mode, foreground and background colour queries like xterm.js 5.5, and reported focus.

- **Sessions:** six of Claude Code (a trial run, then runs 1 to 5) and one of Codex.
- **Focus:** the pane was reported as unfocused for most of runs 2 to 5, to give notifications a reason to appear.
- **OSC 7501:** run 4 also claimed support for it.
- **Tool call:** `cat` on a FIFO that the script filled after 15, 20, 30 or 45 s.
- **"Working"** means from Enter to the moment the title mark (or OSC 7501 state) changed to finished or waiting.
- **Silence after finishing** ends at the script's next key. It is a lower bound.

Settings of the test machine that are **not** defaults: the full-screen renderer, auto permission mode, a custom status line and several hooks. The default renderer was not measured.

## Gaps: Claude Code

| Phase | Turns | Time working | Longest silent gap while working | Last output after the finish signal | Then silent for |
|---|---|---|---|---|---|
| a. Short answer | 4 | 1.6 s | 0.32 s | 0.4 to 0.5 s | 14.4 to 14.8 s (next key) |
| b. Puzzle, answered with little thinking | 3 | 1.8 to 3.3 s | 0.22 s | 0 to 0.8 s | 14.2 to 15.2 s (next key) |
| b. Long think before any text | 3 | 8.7 to 30.2 s | **0.46 s** | 0.4 s | 11.7 to 11.9 s (next key) |
| c. Silent tool call, 15 to 45 s | 4 | 21.1 to 52.0 s | 0.45 s | 0.3 to 0.6 s | 14.3 to 14.8 s, or 74 to 75 s where e followed directly |
| d. Question on screen for 20 s | 4 | 2.4 to 2.8 s before it appeared | 0.34 s | prints throughout; gaps of 0.6 to 1.0 s | about 15 s after Esc (next key) |
| e. Idle for 60 s | 4 | - | - | none | the full 60 s, no output at all |
| f. Typing, not sent | 4 | - | under 0.1 s at 16 keys a second | - | 15 s after the last key |

The trial run was left alone after its short answer and stayed silent for 88 s.

Three things print without the agent working:

- **An open question.** An elapsed-time counter updates about once a second.
- **Focus changes and the first key after a pause.** Each causes a small burst.
- **A falling-snow animation on the start screen**, with a `/snow` command to turn it off. It looks seasonal. Left alone, it printed for about 92 s after launch and then stopped. It ended at the first prompt.

Phase d used Claude's own multiple-choice question, not a permission prompt. In auto mode nothing we could safely ask for was sure to bring up a permission prompt, and the mode was not to be changed. Whether a permission prompt also has the counter is not known.

### What the app would have shown

The logs were replayed through the current rules: 2048 characters of tail, a 1.5 s running window and one sample a second.

| Phase | Result |
|---|---|
| Working | "running" throughout, correct |
| Idle after finishing | "idle" for all 60 s, correct |
| Question on screen | "awaiting" in 1 or 2 of about 20 samples, otherwise "running": **wrong** |
| Start screen with the animation | "running" while nothing is happening |
| Typing | "running" while the person types |

The likely cause is the tail. The dialog is drawn once with cursor movements, and later chunks redraw only the counter, so the raw tail soon no longer holds the question. Reading the rendered terminal buffer instead of raw bytes should avoid this.

The planned rule of 3 s of output and 4 s of quiet, replayed over 18 turns:

| Turns | Result |
|---|---|
| 8 longer answers and tool calls | reported, correct |
| 6 short answers (all 4 in phase a, 2 in phase b) | **not reported** |
| 4 questions declined with Esc | reported as finished, 4 s after Esc: **wrong** |
| False reports while still working | none |

## Signals: Claude Code

| Signal | Seen | On by default |
|---|---|---|
| Title, OSC 0 | `◐` and `◑` in turn about every 0.96 s while working; `✳` when idle, finished or asking; followed by a short topic | Yes. `CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1` turns it off |
| Title, OSC 2 | Never | - |
| Program status, OSC 7501 | Sends the query `OSC 7501 ; ?` at start. With support claimed: `idle`, `working`, `blocked` with `kind=question`, `done`, `idle` after Esc, `clear` at quit | Yes, if the terminal answers the query |
| Bell | Never | No. The setting `preferredNotifChannel: "terminal_bell"` turns it on |
| Notifications, OSC 9, 99, 777 | Never, focused or not | Only in terminals it recognises, such as Ghostty, Kitty and iTerm2 (its documentation) |
| Progress, OSC 9;4 | Never | Not in this terminal. Others were not tested |

In run 4 the `done` state arrived within about 0.2 s of the answer appearing, and `blocked` within about 0.1 s of the dialog.

The reply that turned OSC 7501 on:

```text
ESC ] 7501 ; ? : states=idle,working,done,blocked,error : kinds=permission,question,auth ESC \
```

(Spaces are for reading only.) It must be sent **before** the reply to the device attributes query `CSI c` that follows. Notes for an implementation:

- With support claimed, Claude leaves the `◐`/`✳` mark out of the title. Don't claim support without using the states.
- Extra reports with an `id` describe single tool calls. Read the ones without an `id` for the pane's state.
- `msg` and `title` are base64 text that can include what the agent is asking. Treat it as untrusted, and don't log it.

### Start and quit

| Moment | Sequences, in order |
|---|---|
| Start | `?2004h` `?2031h` `?1004h`; title `Claude Code`; `?1049h`, clear, `?1000h` `?1002h` `?1003h` `?1006h` `?25l`; title `✳ Claude Code`; queries `CSI > 0 q`, `CSI ? u`, `OSC 7501 ; ?`, `CSI c` |
| Quit | `?1006l` `?1003l` `?1002l` `?1000l`; `?25h`; `?1004l`, the mouse modes again, `?1049l`, `CSI > 4 m`, `?2031l`, `?2004l`, `?1016l`, `?7h` `?25h`; OSC 7501 `clear` if in use; **empty title** `OSC 0 ; BEL`; then a resume hint and the shell prompt |

`/exit` and pressing Ctrl+C twice gave the same quit sequences. The empty title is a good sign that Claude has returned to the shell; it appeared at no other time. The alternate screen (`?1049`) belongs to the full-screen renderer, so don't rely on it.

## Signals: Codex CLI

**Observed**, up to the hook question only:

- Start: `?2004h`, `CSI > 4 ; 0 m`, `CSI > 7 u`, `?1004h`; queries `CSI ? u`, `?1007$p`, `CSI c`, `CSI 6 n`, OSC 10 and OSC 11; then `?1049h`, `?1007l`, `?1000h` `?1002h` `?1003h` `?1006h`, cursor style reset.
- No title, bell, notification or status report before or during the question.
- Output stopped 3.9 s after launch while the question was on screen. A pane can therefore wait for the person without printing.
- Launching Codex also started two background server processes that outlived it.

**From the source at tag `rust-v0.172.0`, not observed.** The files were read through a tool that summarises pages, so confirm before relying on this:

| Signal | Behaviour | On by default |
|---|---|---|
| Title, OSC 0 | A Braille spinner (`⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`) every 100 ms while working; `[ ! ] Action Required`, alternating with `[ . ]` each second, when it needs the person; no mark when idle | Yes |
| Program status, OSC 7501 | `working`, `blocked` with a kind, `done`, `error`, `idle`. Sent without asking the terminal first | Yes, in terminals it does not recognise |
| Notification | Bell in unrecognised terminals; OSC 9 in Ghostty, iTerm2, Kitty, Warp and WezTerm. Only while the terminal reports that it is unfocused | Yes |
| Progress, OSC 9;4 | None found in the files read | - |
| Quit | Leaves the alternate screen, turns off bracketed paste and focus reports, resets and shows the cursor, clears the status | Yes |

If this holds, rules 1 and 2 cover Codex too. Its working gaps, and so the 4 s limit, remain unverified.

## Not measured

- Codex: every phase from a to g.
- A real permission prompt in Claude Code.
- Claude Code's default renderer, its notifications in recognised terminals, subagents and background tasks.
- Thinking or tool calls longer than about 50 s, a lost network connection, and a computer that sleeps or is under heavy load.

## Sources

- [Claude Code: configure your terminal](https://code.claude.com/docs/en/terminal-config)
- [Contour: program status](http://contour-terminal.org/vt-extensions/program-status/) for the OSC 7501 query and reply
- [Codex source, `codex-rs/tui/src` at `rust-v0.172.0`](https://github.com/openai/codex/tree/rust-v0.172.0/codex-rs/tui/src): `chatwidget/status_surfaces.rs`, `terminal_program_status.rs`, `notifications/mod.rs`, `tui.rs`
