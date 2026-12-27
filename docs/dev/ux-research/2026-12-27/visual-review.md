# AgentPanel look and feel review: 27 December 2026

Version reviewed: v0.9.0-beta.1 (`e8f21c8`). This follows the [five-person UX review](report.md), which covered behaviour. The fixes for both are in the [implementation plan](../../../superpowers/plans/2026-12-27-ux-fixes-index.md).

## Summary

AgentPanel has a good base: calm dark palettes, compact rows and a clear three-part layout. It looks unfinished because the details don't agree with each other. Two interface fonts sit side by side, icons come from five different symbol sets, small text is too faint in every theme, and colour marks names instead of what needs attention.

**Direction: quiet chrome, loud state.** Names, borders and buttons go neutral. Colour is kept for what an agent is doing. The signature element is the session row, which says in words what each agent needs.

I built this direction in a throwaway copy of the app to test it. Nothing in the app itself has changed.

## Before and after

| | Before | After (prototype) |
|---|---|---|
| Main window | ![](screens/visual/main-before.jpg) | ![](screens/visual/main-after.jpg) |
| Review | ![](screens/visual/review-before.jpg) | ![](screens/visual/review-after.jpg) |
| Writing a comment | ![](screens/visual/editor-before.jpg) | ![](screens/visual/editor-after.jpg) |
| GitHub Light | ![](screens/visual/light-before.jpg) | ![](screens/visual/light-after.jpg) |
| Default window, 1000x700 | ![](screens/visual/small-before.jpg) | ![](screens/visual/small-after.jpg) |
| Confirmation | ![](screens/visual/confirm-before.jpg) | ![](screens/visual/confirm-after.jpg) |

## Findings, in priority order

"Shown" means the prototype already demonstrates the fix.

### High: these make the app look unfinished

| # | Finding | Fix | Shown |
|---|---|---|---|
| V1 | **Two interface fonts.** Buttons and inputs don't inherit the app font, so they fell back to Arial beside system-font headings. Review comments use the code font. | One interface font everywhere. Code font only for code, paths in diffs and the terminal. | Yes |
| V2 | **Faint text in every theme.** Secondary text on the sidebar misses the 4.5:1 readability minimum in all 21 themes (best 3.77, worst 1.36 in Nord). On selected rows it drops as low as 1.17. | Work out text, border and selection colours from each palette, with a guaranteed minimum. | Yes |
| V3 | **Status colours change meaning by theme.** In GitHub Light, "added" is navy and "removed" is brown, while repo names are red. | Give themes real success, warning and danger colours where their code colours mislead: GitHub Light, GitHub Dark, Rosé Pine. | Two of three |
| V4 | **Colour is spent on names.** Every branch is blue and every repo purple, so a waiting agent doesn't stand out. | Neutral names. Colour only for state, pull request checks and the main button. | Yes |
| V5 | **Agent status is only a dot.** | Two-line session rows with "Needs your input", "Working", "Finished" or "Idle" in words. | Yes, except "Finished" |
| V6 | **The toolbar looks improvised.** It mixes text symbols with a full-colour emoji, has no labels, and leaves Review stranded away from Notes and Settings. | One line-icon set. Review and Notes get labels and stay at the right with Settings. Only tabs scroll. | Yes |

### Medium: consistency

| # | Finding | Fix | Shown |
|---|---|---|---|
| V7 | **No size system.** 8 font sizes, 8 corner radii, 37 different paddings, 4 shadows. | Text 11/12/13/15. Corners 4/6/10. Controls 28px high, 24px in rows. One shadow. | Mostly |
| V8 | **Raw browser buttons** in the crash-report banner, the comment editor and Machines & terminals. | Three button styles: main, standard, quiet. One main button per view. | Yes |
| V9 | **A delete ✕ on every row, all the time.** | Show row actions on hover and keyboard focus. Name them. | Yes |
| V10 | **Dialogs don't look related.** Cancel looks like disabled text and sits after the main button. | One dialog frame: title, body, footer, Cancel then the main action. | Confirmation only |
| V11 | **Settings is one long scroll.** Unrelated options are mixed, Save is only at the bottom, and a red "Clear scrollback" is the loudest thing on the page. | Sections with side navigation, a fixed header, quieter destructive actions. | No |
| V12 | **The first impression is bare.** An unstyled banner, then one dim sentence in a large empty area. | A styled banner, and an empty state that shows the next step. | Banner styled, not captured |

### Low: finishing touches

| # | Finding | Fix | Shown |
|---|---|---|---|
| V13 | **The palette is a flat list** that starts with "Add repository", a rare action. | Group by sessions, actions and themes. Show shortcuts on the right. | No |
| V14 | **Review shows raw git output:** `@@ -15,3 +15,8 @@` and `-0`. Notes has no title. | "Lines 15 to 22", hide zero counts, title the Notes panel. | No |
| V15 | **Keyboard focus is invisible** in several places, and the pulsing dot ignores the reduced-motion setting. | One focus ring everywhere. Respect reduced motion. | Yes |
| V16 | **Shouting and clutter in the sidebar:** all-caps headings, "main main", a clipped search hint, and Machines & terminals in the top spot. | Sentence case, "main primary", a short hint, Machines & terminals moved to the footer. | Yes |

## Design rules

These are the values the plan uses.

| Token | Value |
|---|---|
| Interface font | System font: San Francisco on macOS, Segoe UI on Windows |
| Text sizes | 11 detail, 12 controls, 13 body, 15 titles |
| Weights | 400 text, 500 names, 600 headings and main buttons |
| Control height | 28px; 24px inside rows; toolbar 40px |
| Corners | 4 small controls, 6 buttons and rows, 10 dialogs |
| Contrast | At least 4.5:1 for all text and status colours, on every surface including selected rows |
| Icons | One set drawn on a 16px grid with 1.4px lines, included in the app |
| Colour | Yellow: needs you. Green: working or added. Red: failed or removed. Accent: the one main action, the active tab and keyboard focus |
| Motion | Only the waiting dot moves by itself |

## Keep these

- The dark palettes and the theme range.
- Compact density. The prototype adds a little height to session rows and nothing elsewhere of note.
- Pull request badges coloured by check result.
- The terminal as the visual centre of the window.

## What was checked, and what wasn't

- **Contrast:** calculated for all 21 themes in the prototype, covering 7 text and status colours on 4 surfaces, plus button text. No failures; the lowest is 4.50:1. This is the interface only. Terminal text keeps each theme's own colours.
- **Prototype limits:** it type-checks and builds, but 10 of the app's 374 tests fail against it. Those tests look for old labels and symbols, or need a scrolling function the test browser lacks. The plan updates them.
- **Known rough edges in the prototype:** long branch names are cut short when a pull request badge appears in the default-width sidebar, and "Comment on this file" still uses the code font.
- **Not checked:** the native macOS and Windows windows. Screens came from headless Chromium, so the font fallback in V1 needs a look on both. GPU terminal drawing was off for the screenshots.
- This is one design opinion, not user testing.

The prototype is saved as [visual-prototype.patch](visual-prototype.patch) for reference. It is a sketch to copy values from, not code to merge.
