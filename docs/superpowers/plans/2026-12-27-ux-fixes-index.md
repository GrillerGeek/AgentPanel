# UX Fixes: Plan Index

This is the complete plan for all 35 findings in the [UX review](../../dev/ux-research/2026-12-27/report.md), the background-window alert noted beneath them, and all 16 findings in the [look and feel review](../../dev/ux-research/2026-12-27/visual-review.md). Nothing has been built yet.

The work is split into six plans. Each leaves the app working and can be released on its own.

| Order | Plan | What people will notice | Tasks |
|---|---|---|---|
| 1 | [Trust](2026-12-27-ux-1-trust.md) | Nothing closes or disappears without a fair warning | 6 |
| 2 | [Look and feel](2026-12-27-ux-2-look-and-feel.md) | The app looks finished and is readable in every theme | 6 |
| 3 | [Agent status](2026-12-27-ux-3-agent-status.md) | You hear when an agent finishes, and status is accurate | 5 |
| 4 | [Reliable review](2026-12-27-ux-4-review.md) | Review can be used for sign-off, then commit and push | 6 |
| 5 | [Keyboard and accessibility](2026-12-27-ux-5-accessibility.md) | Everything works without a mouse, with zoom and screen readers | 6 |
| 6 | [Smoother flows](2026-12-27-ux-6-flows.md) | Better Settings, palette, cleanup and first screen | 6 |

**Dependencies:** Plan 2 provides the components used by 4, 5 and 6. Plan 4 needs the agent detection from plan 3. Plan 6 uses pieces from 1, 2, 4 and 5. Follow the order above.

## Decisions to confirm

The plans assume these answers. Changing one affects only the task named.

| Decision | Assumed answer | Task |
|---|---|---|
| Ctrl+W on Windows and Linux | Still closes the terminal, but asks when an agent is working. On macOS, Ctrl+W goes to the shell and Cmd+W closes. | 1.1 |
| macOS shortcuts | Move to Cmd, which changes existing habits. | 5.6 |
| List order | Rows never move by themselves. A shortcut jumps to the next waiting agent. | 3.3 |
| Settings | Everything saves as you go. No Save button. | 6.1 |
| Commit and push in Review | Included. Merging and creating pull requests are not. | 4.6 |
| Ignored files when removing a worktree | Can be deleted after they are listed and confirmed. Today they always block removal. | 6.3 |

## Biggest risk

"Agent finished" (task 3.2) relies on agents going quiet after they work. That task starts by timing real `claude` and `codex` sessions. If quiet pauses during work look the same as finishing, stop and choose another signal before building it.

## Global Constraints

- Branch from `main`, one branch and pull request per plan. Commit these documents first, so task commits stay focused.
- Run `npm test`, `npx tsc --noEmit`, `cargo test --manifest-path src-tauri/Cargo.toml` and `cargo build --manifest-path src-tauri/Cargo.toml` before each pull request.
- Use Node 22, as CI does. On Node 26 many existing tests fail because its built-in `localStorage` replaces the test one; `NODE_OPTIONS=--no-experimental-webstorage` works around it.
- Check visible changes in `npm run tauri dev`, on macOS and Windows.
- No new runtime dependencies. Plan 1, task 1 adds three test-only ones.
- Text for people uses sentence case and plain verbs, and says what will happen. No ALL CAPS labels, no emoji as icons.
- Text contrast is at least 4.5:1 in every theme.
- Never write review text to a terminal with `pty_write`. Use `pasteToPane`.
- Never use `--force` with git removal or push.
- Anything that starts `git` or `gh` runs off the main thread.
- Remote and Herdr terminals: closing detaches from remote and imported programs, and never stops them.
- Saved data from older versions must still load. New settings need defaults.
- Update `docs/user-guide.md` in the same task when behaviour changes.
- Test snippets show names and expected results. Small helpers they use, such as `renderPanel` or `wt`, are written in the same test file.

## Coverage

UX review:

| Finding | Task | Finding | Task | Finding | Task |
|---|---|---|---|---|---|
| 1 | 1.1, 1.2 | 13 | 4.4 | 25 | 6.2 |
| 2 | 3.2 | 14 | 1.5 | 26 | 2.4, 6.4 |
| 3 | 1.3 | 15 | 3.3 | 27 | 6.4 |
| 4 | 4.1 | 16 | 6.3 | 28 | 4.5 |
| 5 | 4.2 | 17 | 5.5 | 29 | 3.5 |
| 6 | 1.4 | 18 | 2.1 | 30 | 3.3 |
| 7 | 2.3 | 19 | 5.1 | 31 | 3.1 |
| 8 | 5.2 | 20 | 5.3 | 32 | 5.6, 1.1 |
| 9 | 1.6 | 21 | 5.4, 1.5 | 33 | 4.6 |
| 10 | 6.1 | 22 | 5.5 | 34 | 6.5 |
| 11 | 3.4 | 23 | 1.4 | 35 | 4.3 (stale Review), 6.1 (environment lines), 6.6 (rest) |
| 12 | 4.3 | 24 | 2.5 | Background alert | 3.2 |

Look and feel review:

| Finding | Task | Finding | Task |
|---|---|---|---|
| V1 | 2.2 | V9 | 2.4 |
| V2 | 2.1 | V10 | 2.5 |
| V3 | 2.1 | V11 | 6.1 |
| V4 | 2.4 | V12 | 2.5, 6.6 |
| V5 | 2.4, 3.2 ("Finished") | V13 | 6.2 |
| V6 | 2.3 | V14 | 2.6 |
| V7 | 2.2 | V15 | 2.2 |
| V8 | 2.5 | V16 | 2.4 |

## After building

Repeat the riskiest tasks with three to five real users: closing a working agent, reviewing and sending comments, and removing a worktree. The first review used simulated people, so its scores are only a starting point.
