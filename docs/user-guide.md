# AgentPanel user guide

AgentPanel organizes development terminals by repository and Git worktree. Use a separate
worktree for each task or agent so their working files stay separate. Optional Herdr core
support keeps programs running when you close AgentPanel and lets you work on remote machines.

This guide describes the features on `main`. If an installed release does not show the controls
below, use a build containing these features or [build from source](../README.md#build-from-source).
Herdr support is experimental on macOS/Linux and disabled on Windows; Windows users can use
the default local terminals. Herdr integration has native macOS and Linux runtime/SSH test
coverage; physical-machine, WAN, and sleep/wake acceptance remains pending.

## Start with a local project

1. Install AgentPanel using the [platform instructions](../README.md#install). Install Git and
   any agent CLIs you want to use separately.
2. Click **Add** in the sidebar and choose a local folder. Git repositories show their
   worktrees; ordinary folders can also have terminals. If you choose a repository or folder that
   is already in your list, it isn't added twice: AgentPanel expands it in the sidebar and tells you
   so. To add several repositories at once, choose the folder they are in; see
   [Add several repositories](#add-several-repositories). While AgentPanel looks through the folder,
   the button says **Searching…**, and you can't add another one.
3. Select a worktree to open a terminal. While no terminal is open, the middle of the window offers
   up to five worktrees to open: those whose terminals you closed last since AgentPanel started,
   then others in the order of the sidebar. Before you have added anything, it offers
   **Add repository** instead. If your list of repositories can't be loaded, AgentPanel says why and
   offers **Try again**. Use **+** in the tab bar for another terminal or the
   split button for a second pane. If the tabs do not all fit, use the
   mouse wheel or trackpad over them; a faded edge shows there are more. Agent quick-launch
   buttons run their configured command in the open terminal if it is a Local PTY one that is
   not split and has not been used: nothing was typed, run or restored in it. A pane on the right that
   [runs a command by itself](#run-a-command-beside-each-worktree) doesn't count as a split. Otherwise, or while
   its shell is still starting or asks a question, they open a new terminal for the active
   worktree. They always open a new one if Settings has new local terminals run in Herdr core.
4. For a separate task, expand the repository and choose **New worktree**. Enter a branch
   name, choose **based on**, and click **Create**. For local repositories the base choice is
   remembered. The checkout goes in a sibling `<repo>-worktrees/<branch>` directory, with
   slashes in the branch name replaced by hyphens. See
   [Branch names and existing branches](#branch-names-and-existing-branches). **Cancel** or **Escape**
   in the name field clears the form.
5. Use **Review** to inspect changes and leave comments, **Notes** for task notes (its header
   names the branch they belong to), and
   **Open in editor** for a local checkout. Review, Notes and Settings stay at the right end of
   the tab bar; in a narrow window Review and Notes show only their icons. GitHub PR/CI
   information requires the `gh` CLI.
   Drag the left edge of Review or Notes to change the width, which both share. You can also
   move to the edge with the keyboard: the arrow keys move it, and Home and End make the panel
   as narrow or as wide as it goes. In a narrow window the panel gives up width so that the
   terminal keeps its room, but it stays wide enough to read, so a very narrow window narrows
   the terminal too. There, the edge moves only as far as it can show, and the width you chose
   comes back when the window is wider. The sidebar's edge is moved the same way.

The default **Local PTY** runtime starts a shell owned by AgentPanel. Closing the app stops
those shells. Session restore can reopen tabs and restore saved terminal text, but that text
is not a running process or an agent conversation resumed in place. If you open a terminal while
AgentPanel is still starting, it stays open and in front, and the restored tabs appear before it.
An existing terminal that you attach meanwhile takes the place of its restored tab.

If an agent was running in a Local PTY terminal when you closed the app, a bar below that
terminal says so, such as **claude stopped when AgentPanel closed**. **Start claude again** runs
the same agent command from Settings in that terminal's shell, as a new conversation unless the
command itself resumes one. If you typed the agent's name yourself, the button runs the matching
command from Settings, but never with options you did not type. Point at the button to see the whole
command. The close button, or typing in the terminal, dismisses the bar. Until you do either, it
comes back the next time you open AgentPanel. An agent that does not report its status and that you
quit before closing the app can still be offered, and one that AgentPanel did not see start is not.

If saved text cannot be restored, the pane shows an error and **Retry**. Its saved archive
stays untouched, and the shell does not start. Resolve the reported problem and retry, or
turn off **Remember terminal text between launches** in Settings, under **Terminal**, then retry to start
without restoring that text.

### Read the sidebar

**Sessions** lists every worktree that has a terminal open. The second line of each row shows its
repository, how many terminals it has if there are two or more, and what its agent is doing:

| Status | Symbol | Meaning |
| --- | --- | --- |
| **Needs your input** | Exclamation mark, yellow | The agent is waiting for an answer |
| **Working** | Filled circle, green | The agent is working |
| **Finished** | Tick | An agent finished and you have not looked at it yet |
| **Idle** | Ring | Nothing new is happening, or no agent was started here |
| **Exited** | Short dash | The program has ended |
| **Failed** | Cross, red | The agent reported an error |
| **Disconnected** | Short dash | The connection is lost; reconnect to see the program |
| **No status** | Short dash | Nothing is known yet, or the program does not report it |

If a session has several terminals, the row shows the one that needs you most. The symbol on a
tab shows the same for that tab; point at it for the words. Opening the tab, or returning to the
window while the tab is open, clears **Finished**, and so does new work there.

Sessions stay in the order of their first tabs, whatever their agents do. The heading says how many
need you, such as **2 need you**: those with an agent that needs your input, failed, or finished or
exited while you were not looking. Click it, or press **Ctrl+Shift+A** (**⇧⌘A** on macOS), to
go to the next tab that needs you. Repeat to visit each in turn. Seeing a finish or an exit takes it
off the count; an agent that waits or failed stays on it until that changes.

AgentPanel also shows an alert when an agent finishes, needs your input, reports an error or exits,
unless you are looking at its tab in a window that has focus. Nor do you get one for a finish you
just watched before leaving. An agent that needs your input again within 10 seconds of such an alert
gets the next one when they are over, if it still waits. Each alert names the agent and where it
runs, and also comes from your system if you allow that. Click the one in AgentPanel to go to the
terminal. **Agent notifications** in Settings, under **Notifications**, turns alerts off; **Finished** still shows.

Some agents, such as Claude Code, tell the terminal what they are doing. In a Local PTY terminal
AgentPanel shows what they report, however you started them, until they quit. If an agent reports
that it is working but prints nothing for a minute, AgentPanel stops relying on that report.

For other agents AgentPanel goes by what they print. One counts as finished when, after you
pressed Enter or answered a question, it has printed for about 2 seconds without a break and
then stays silent for about 5 to 6. A long silent step can therefore look finished; if the agent
then works on, it counts as finished once more at the end. An answer shorter than 2 seconds can be
missed. AgentPanel knows an agent is there when you start it with its button or type one of the
agent commands from Settings, but not when you use shell history, Tab completion or an alias. If you
quit such an agent but keep its shell open, the terminal still counts as an agent's until the shell
ends, or until you try to send a review there and AgentPanel finds the agent gone. The same is true
of any agent that is killed instead of quitting; one killed while it waits for you keeps showing
**Needs your input**. Other programs, such as a build, show **Idle** even while they print.

**Repositories** lists each repository with its worktrees, its own folder first and the rest by
name. **primary** marks the repository's own folder. ↑ counts commits to push and ↓ commits to
pull, ● counts uncommitted files, and # is the pull request. Before it, a tick means
that its checks passed, a cross that some failed, and a filled circle that they still run; without a
symbol it has none. The **?** button above the list shows every symbol with its meaning.
**Unavailable** means Git's status could not be read; point at it for the reason. A narrow sidebar
hides ↑ and ↓ first. Point at a row to see its full name and those counts, or drag the sidebar's
edge to widen it.

AgentPanel remembers which repositories you expanded, and expands them again the next time you open
it.

The list does not follow changes made outside AgentPanel by itself. When an agent or a terminal has
added or removed worktrees or branches, choose **Refresh repositories** (the circular arrow above the
list). It reads every repository's worktrees again, then their statuses and pull requests. What is
expanded, the order and the filters stay as they are, and so do open terminals, notes and review
comments, also those of a worktree that is gone. A repository that can't be read keeps what was
listed and says why; with nothing listed, it shows only the reason, and **New worktree** comes back once
it can be read. A worktree whose folder you deleted by hand stays listed until you run
`git worktree prune` in the repository, then choose **Refresh repositories** again.

Type in **Filter repositories** to find a repository or branch by name. If nothing matches, the list
says so with what you typed. **Needs attention** shows
only worktrees with an agent that needs you, as counted in the heading, or a pull request whose checks
fail. **Uncommitted** shows only those with changed files. With both on, a worktree that matches
either is shown. Collapsed repositories are searched too, and open while a filter is on. Closing one
then, or all with the button above the list, lasts until no filter is on any more; the list then looks
as it did before. If some worktrees could not be checked, or not yet, an empty list says so. It can't tell when pull request checks could not be read, because
`gh` is missing or failed, nor does it say that those of remote repositories are not looked up.

Point at a row, or move to it with Tab, to show the button at its end. It closes or detaches a
session, removes a repository from AgentPanel, or removes a worktree; point at the button to see
which. **Machines & terminals** is always at the bottom of the sidebar.

### Move around with the keyboard

Press **F6** for the next area of the window and **Shift+F6** for the previous one: the sidebar, the
tab bar, the terminal, Review or Notes if one is open, messages in the corner while there are any, and
the bar at the bottom while it tells of an update or asks about crash reports. Each area takes you back
to where you last were in it, but among the tabs to the selected one. The keys work inside a terminal
too, so programs there don't get them. They do nothing while a dialog or menu is open.

In the tab bar, **Tab** takes you to the selected tab. From there:

| Key | What it does |
| --- | --- |
| **Left** and **Right** arrow, **Home**, **End** | Move between the tabs without selecting one |
| **Enter** or **Space** | Selects the tab. You stay in the tab bar; press **F6** for the terminal |
| **Delete** (**Fn+Delete** on a Mac laptop) | Closes the tab, with the usual question, and moves to the one next to it |
| **F2**, **Shift+F10** or the menu key | Opens the menu to rename or color the tab |

A right-click on a tab opens the same menu, and so does **Rename terminal…** in the command palette for
the tab you are in.

In a file's diff in **Review**, **Tab** takes you to the number of the first changed line, or of the
line you were on last:

| Key | What it does |
| --- | --- |
| **Up** and **Down** arrow | Move between the lines you can comment on; deleted lines are skipped |
| **Page Up**, **Page Down**, **Home**, **End** | Move by a screen, or to the first or last line |
| **Enter** or **Space** | Opens the comment box of the line, or closes it |

When you save, cancel or leave the comment box, you are back on the line, or on **Edit** if you were
editing a comment. If the line is gone, you are on **Comment on this file**. After you delete a comment
or draft there, you are on its line, or if it has none on **Comment on this file**.

The divider of a split terminal is moved like the edges of the sidebar and Review: go to it with **Tab**,
then use the arrow keys, **Home** and **End**.

Messages in the corner go away by themselves after 6 seconds, but not while you point at one or are in
one with the keyboard. Each has a button to dismiss it, which shows when you do either.

### Run a command beside each worktree

AgentPanel can open worktrees with a second pane on the right that runs a command of yours, such as
`quest-watch` to follow an agent's progress. In **Settings**, under **Terminal**, enter `quest-watch` in
**Command for a side pane**. It has to be one line.

From then on, the first terminal you open in a local worktree, also a new one, is split. You start in
the shell on the left. The right pane opens your usual shell in the worktree's folder and types the command
there, so functions and aliases from files such as `~/.zshrc` work. When the command ends, or if it isn't
found, the shell stays open for you to use. More terminals in the same worktree, remote worktrees and
imported terminals get no such pane.

The pane, its command and the width you gave it come back when you restart AgentPanel, and the command runs
again in the new shell. If the pane runs in Herdr core and its program is still there, AgentPanel
reconnects to it and doesn't type the command again.

The command doesn't count as an agent: its pane shows no status, sends no alerts and doesn't name the tab.
Closing it doesn't ask first either, until you type something in that pane. Then the
[usual rules](#closing-terminals-and-the-app) apply, as they do after AgentPanel has reconnected to a
Herdr program that kept running while AgentPanel was closed. From then on, a command that itself reports
a status, as some agents do, can show that status and send alerts like an agent. If you start an agent there yourself,
AgentPanel doesn't offer to start it again after a restart, because the command runs there then.

A change to the setting, or clearing it, affects only terminals you open later. To get the pane in a
terminal that is open and not split, run **Split and run quest-watch** from the command palette. The command
only ever comes from your settings, never from a file in a repository.

### Command palette

The palette lists what you can do under four headings: **Sessions** (those that need you come first),
**Actions**, **Worktrees** and **Themes**. **Actions** has, among others, **Start claude** (one for
each agent command in Settings), **Open in editor** for a local worktree, and **New worktree in …**
for each Git repository. The last one opens that repository in the sidebar, clears any filter there,
and puts you in the branch name field. Shortcuts are shown on the right.

Type any words of what you want, in any order, such as `light github`; all of them have to match.
A word may leave out letters, as `gthb` does. A single word may also skip from one word to the next,
as `newterm` does. The best match is selected first, and its heading moves to the top. A match in a
name counts for more than one that needs the smaller text beside it, and words side by side, near the
start, for more than words apart. Type the whole name of a branch to go to it. Between matches that
are equally good, and before you type, the headings keep the order above.

### Change settings

Open **Settings** at the right end of the tab bar, or with **Open settings…** in the command palette. The
sections are on the left; with the keyboard, go to them with **Tab** and move with the arrow keys.

Everything saves as you go, so there is nothing to confirm: **Done** and **Escape** both just close
Settings. Text is saved when you leave its field, press **Enter** or close Settings. If it can't be used, you
see why and the value from before stays. If you close Settings anyway, a message names the field.

- **Appearance** has the theme, the font and size of terminal text, and the size of the whole interface.
  A Nerd Font, such as FiraCode Nerd Font or CaskaydiaCove Nerd Font, has the icons that some prompts use.
  Terminals don't show ligatures.
- **Agents** has the commands behind the agent buttons, the command for **Open in editor**, and whether
  agent tabs are named after their session. A tab that you rename keeps your name.
- **Terminal** has what new local terminals start with; open ones keep what they have.
  - **Shell**: the system default is PowerShell on Windows and your login shell on macOS and Linux.
    For **Custom…**, enter a full path, or the name of a program on your PATH. AgentPanel checks that the
    program is there, without running it, before it saves the path.
  - **Environment variables**: one `KEY=VALUE` on each line. Lines that start with `#` are notes. Other
    lines are ignored, and Settings says which. It also points out lines such as `export FOO=bar`: leave
    out `export`, or terminals don't get `FOO`. Set `PATH` here if terminals can't find tools like
    `starship` or `fnm`, or choose **Import PATH from login shell** on macOS to fill it in.
  - **Use PATH from your login shell** does the same for each new terminal on macOS, where an app
    started from Finder doesn't get the PATH that Terminal.app has. A `PATH` you set yourself wins.
  - **Command for a side pane** runs beside the first terminal of each local worktree; see
    [Run a command beside each worktree](#run-a-command-beside-each-worktree).
  - **Remember terminal text between launches** keeps up to 256 KB for each terminal, as plain text in
    AgentPanel's data folder. It is never sent anywhere. Turning it off deletes what was saved. **Clear
    saved scrollback** asks first and deletes it once: terminals that are open save their text again when
    you hide or close the window.
  - **GPU acceleration** is fastest on your own computer. Turn it off if AgentPanel is slow over remote
    desktop, such as RustDesk or RDP.
  - **Advanced** has the runtime for new local terminals; see
    [Set up persistent local terminals](#set-up-persistent-local-terminals).
- **Notifications**, **Shortcuts** and **Privacy** have the alerts, the keyboard shortcuts and the crash
  reports. A change to crash reports takes effect when you restart AgentPanel.
- **About** has your version and **Check for updates**.

### Keyboard shortcuts

These are the shortcuts at first. Tooltips, the command palette and Settings show the ones you have now.

| Action | Windows and Linux | macOS |
| --- | --- | --- |
| Command palette | **Ctrl+Shift+P** | **⇧⌘P** |
| Quick open, to find a file in a local worktree | **Ctrl+P** | **⌘P** |
| Find in terminal, while you are in it | **Ctrl+F** | **⌘F** |
| New terminal | **Ctrl+T** | **⌘T** |
| Close terminal | **Ctrl+W** | **⌘W** |
| Reopen closed terminal | **Ctrl+Shift+T** | **⇧⌘T** |
| Next tab, previous tab | **Ctrl+Tab**, **Ctrl+Shift+Tab** | **⌃Tab**, **⌃⇧Tab** |
| Select tab 1 to 9 (can't be changed) | **Ctrl+1–9** | **⌘1–9** |
| Next session, previous session | **Ctrl+Shift+↓**, **Ctrl+Shift+↑** | **⌃⇧↓**, **⌃⇧↑** |
| Next agent that needs you | **Ctrl+Shift+A** | **⇧⌘A** |
| Next area, previous area | **F6**, **Shift+F6** | **F6**, **⇧F6** |
| Zoom in, zoom out, reset zoom | **Ctrl++**, **Ctrl+-**, **Ctrl+0** | **⌘+**, **⌘-**, **⌘0** |

On macOS, ⌘ is Cmd, ⇧ is Shift, ⌥ is Option and ⌃ is Ctrl. AgentPanel now uses Cmd there for the command
palette, quick open, find, new terminals and selecting a tab. **Ctrl+T**, **Ctrl+P**, **Ctrl+Shift+P**,
**Ctrl+F** and **Ctrl+1–9**, which did this before, go to the program in the terminal.

To change a shortcut, open **Settings** and go to **Shortcuts**. Choose **Change** next to the
action and press the new shortcut. It works at once, also in open terminals. If it can't be used, you see
why and can press another one; **Escape** cancels. **Remove** leaves the action without a shortcut, so the
key goes to the terminal. **Reset** brings the default back, unless another action has it by now, and
**Reset all** does so for every action.

A shortcut needs Ctrl, Alt or Cmd, or a function key. You can't use those that terminals need, such as
**Ctrl+C**, that your system or the app's menu uses, such as **⌘Z** on macOS, or that always do the same in
AgentPanel: **Ctrl+Enter** and **⌘Enter** save a comment, and **F2**, **Shift+F10** and the menu key open
the menu of a tab. Nor can you use Option with a letter on macOS, or Ctrl+Alt with one on Windows, because
these type characters.

On a keyboard whose letters aren't Latin, such as a Russian or Greek one, press the key that has the letter on
a US keyboard. This doesn't work for keys that type punctuation instead of a letter, such as those of W and Q
on a Hebrew keyboard: switch to a Latin layout for these, or choose another shortcut. On macOS, a shortcut with
Option and Cmd or Ctrl also goes by the place of the key on a US keyboard, whatever your layout, if Option
changes what the key types and the key has a letter, a digit or one of **[ ] ; ' , . `** there. For other
keys, it goes by what Option makes them type.

### Make everything larger or smaller

Press **Ctrl++** to zoom in, **Ctrl+-** to zoom out and **Ctrl+0** to go back to 100%, or **⌘+**, **⌘-** and
**⌘0** on macOS. You need no Shift for the plus.

The sizes are 90, 100, 110, 125 and 150%. They apply to the whole app, terminals included, and stay
when you restart. The keys work everywhere, also in a terminal, so programs there don't get them; in
Bash, use **Ctrl+X Ctrl+U** to undo where **Ctrl+-** did that. You can also choose
**Interface size** in Settings, under **Appearance**, or **Zoom in**, **Zoom out** and **Reset zoom** in
the command palette. To change only the text in terminals, use **Font size** there.

If a small window gets too narrow for both, Review or Notes covers the terminal, and the sidebar can
be narrower than you made it. **F6** switches between the terminal and the panel. So does the panel's
button in the tab bar while the terminal is in front; while the panel is, it closes the panel. Your
widths come back when there is room.

### Use a screen reader

Turn on **Screen reader mode** in Settings, under **Appearance**, to have your screen reader read
the terminal: new output as it comes, and the lines on the screen when you move through them. It
applies at once, to the terminals you can see. It can slow down very busy terminals, so it is off at first.

AgentPanel tells screen readers what an agent is doing in the name of its tab, such as **claude, needs
your input**, and in its row under **Sessions**. Changes are not read out each time; the alerts are.

### Branch names and existing branches

Spaces in a branch name become hyphens. As you type, the form shows the name it will use:
`fix login page` is created as `fix-login-page`. Nothing else is changed for you; if Git
does not allow the name, the form says why.

If the branch already exists in a local repository, AgentPanel does not open it without
asking. Choose **Open existing branch** to check it out in a new worktree with its own
history. **based on** does not apply, and your remembered base branch stays the same. To
start a new branch instead, edit the name. If Git cannot create the worktree for another
reason, for example because the branch is already open in another worktree, Git's message is
under **Details**.

## Add several repositories

Click **Add** and choose a folder that is not a git repository itself but has some directly
inside it, such as your `code` folder. AgentPanel lists them, sorted by name. Tick the ones
you want, or **Select all**, and click **Add**; the button says how many will be added.
You also get this list for such a folder that you have added before.
Repositories already in your list are ticked and marked **Already added**. If some can't be
added, the others still are, and the dialog says which failed and why.

**Add this folder as it is** adds the chosen folder as a plain folder instead. A folder with no
repositories directly inside it is added that way without asking.

AgentPanel looks one level down only, and lists folders that have a `.git` folder. It leaves
out linked worktrees and submodules (their `.git` is a file), bare repositories, links to
folders and folders it can't read; add one of those by choosing it itself. Only the first 200
are shown.

## Set up persistent local terminals

1. Install [herdr-core](https://herdr.dev/core/) separately on your computer. AgentPanel does
   not bundle it. The integration was validated with core **0.1.16**; other versions must
   provide the compatible generation 1 API.
2. In a normal terminal, check `hc --version` (or use the executable name your installation
   provides). On macOS/Linux, `command -v hc` gives its path if it is on your shell's PATH.
3. Open AgentPanel **Settings** and go to **Terminal**. Under **Advanced**, set **Runtime for new
   local terminals** to **Herdr core (experimental)**. It does not work on Windows.
4. AgentPanel looks for an untouched default `hc` or `herdr-core` executable automatically, and
   saves the full path if it finds one.
   Use **Find automatically** to search again, or **Browse…** to select the installed file.
   Discovery checks your app's PATH, `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`,
   and `/usr/bin` without starting core or connecting to a session. The requested command
   name takes priority over its other alias. A detected absolute path also works when a
   GUI-launched app has a smaller PATH than your shell.
   You can still enter a custom executable name or full path, without arguments. Custom
   paths are left untouched and never replaced as a fallback if invalid. **Install Herdr
   core ↗** opens the installation instructions in your browser; AgentPanel does not install it.
5. Set **Herdr core session** to a dedicated name such as `agentpanel`.
   Names contain 1–32 letters, numbers, hyphens, or underscores.
6. Create a new terminal. Its status strip identifies the Herdr session. Existing panes keep
   their previous runtime and session; changing Settings affects new local panes.

**Machines & terminals** has the same discovery and file picker. Detection updates only its
editable executable field; choose **Refresh terminals** yourself to connect and read inventory.
If launch reports a missing or nonexecutable file, use Find or Browse to select an executable
file. An explicitly entered relative path is relative to the app's
working directory; prefer an absolute path or Browse. Shell expansions such as `~/bin/hc` are
not applied to custom paths.

Quit and reopen AgentPanel to reconnect to the saved program. This is attachment to the same
runtime-owned process; AgentPanel does not replay the agent launch command or the command of a
side pane. A missing program or changed runtime identity produces an error instead of silently
starting a replacement.

Herdr owns persistent terminal history. **Remember terminal text between launches**
controls saved text for Local PTY panes, not Herdr's history. Turning it off or clearing
AgentPanel's saved scrollback does not erase core's history, which can contain terminal output.

## Closing terminals and the app

**Detach** closes AgentPanel's viewer while leaving the program running. **Stop** ends the
program. A terminal can therefore keep running after its tab disappears.

| Terminal type | Close its pane or tab | Quit AgentPanel |
| --- | --- | --- |
| Local PTY, the default | Stops its program | Stops its program |
| Local Herdr terminal created by AgentPanel | Stops its program; a failed stop keeps the tab visible | Detaches; program continues |
| Existing terminal imported through **Machines & terminals**, local or remote | Detaches | Detaches |
| Terminal created for a remote project | Detaches | Detaches |

Close the current terminal with **Ctrl+W** on Windows and Linux, or **⌘W** on macOS, where
Ctrl+W goes to the shell and deletes a word. AgentPanel asks first when closing would end an
agent that is running or waiting for input, or another program that is printing or waiting at a
question, such as a build. It asks whether you use the close button on a tab or pane, the
keyboard, or the command palette. **Don't ask again** turns off that question. Closing every
terminal in a worktree at once asks too. If agents there are still active, it says how many. It
always asks while anything there is busy; otherwise **Don't ask again** turns off the question.
Questions about closing or deleting start on **Cancel**, so a key meant for the terminal does not
confirm them. Holding the shortcut closes only one tab. Detaching never asks.

In every dialog, including Settings and the command palette, **Tab** and **Shift+Tab** stay inside
it until you close it, and **Escape** closes it. The keyboard then goes back to where it was
before. If that is gone, as after removing a repository, it goes to the terminal, or without one to
the first control in the sidebar. Renaming or coloring a tab, and hiding Review or Notes while you
are in it, also put you back in the terminal, unless you opened the tab's menu from the tab with the
keyboard: then you are back on the tab. Closing a pane puts you in the other one, and going to
a split tab puts you in the pane you last used there. If a terminal failed, you land on its **Retry**
or **Reconnect** button. Holding the key that closed something does not type into the terminal.

To bring back a terminal you closed, press **Ctrl+Shift+T** on Windows and Linux, or
**⇧⌘T** on macOS, or run **Reopen closed terminal** from the command palette. It
starts a fresh shell in the same worktree with the tab's name and color; it does not restart
the agent or restore what was on screen. An agent's tab comes back with the worktree's name,
unless you renamed the tab yourself. A split tab comes back as a single terminal,
also if its right pane ran a command by itself. Press
again to go further back, up to the last 10 tabs. The list is forgotten when you quit, and
does not include Herdr, imported or remote terminals, or tabs closed by removing a worktree.

To stop a remote program, finish or exit it in its terminal. If exiting an agent returns you
to a shell, that shell is still a live program: run `exit` when you are done with it too.
Closing its tab is not a stop command. Use **Machines & terminals** to attach again if you
previously detached. AgentPanel currently has no remote stop/kill button.

To remove a repository, point at it in the sidebar and click the button at the end of its row.
This does not change your folder, code or git history. It does close that repository's terminals
in AgentPanel, also in worktrees that are no longer listed, and delete its notes and review comments,
including drafts. Local terminals are
stopped; remote and imported programs keep running. A Herdr terminal that is not connected may
also keep running, so reconnect it first if you want to stop it. When terminals will stop, notes
or comments will be deleted, or a terminal is not connected, AgentPanel always asks and says how
many. Otherwise **Don't ask again** turns off the question. Removing a worktree is a separate
action that deletes a checkout directory after safety checks, along with the worktree's notes and
review comments, including drafts. It always asks, and says how many notes and comments will be
deleted. For local worktrees, removal stops connected AgentPanel terminals after confirmation;
remote removal follows the rules below.

### When a local worktree has files that would be lost

AgentPanel first looks for files that are in no commit. If there are any, it lists them and stops
no terminals:

- **Changed and new files**: type a commit message and choose **Commit and remove**. This commits
  every listed file to the worktree's branch, then removes the worktree. If a file has changed since
  it was listed, or git or a hook refuses, the reason is shown and nothing is removed. A commit is
  not offered during a merge, with merge conflicts, without a branch checked out, when staged content
  differs from the file on disk, or for a repository inside the worktree and other changes that
  can't be committed here; the dialog says why. If another branch has been checked out since the list
  was made, nothing is committed.
- **Changes that git was told to ignore**, with `git update-index --assume-unchanged` or
  `--skip-worktree`: these files are listed too if they are on disk and differ from what git has. Save
  them elsewhere, or let git see them again, in a terminal first.
- **Files that git ignores**, such as `.env` or `node_modules`: choose **Delete these files and
  remove** only if you don't need them, as they can't be restored. An ignored folder is listed once,
  and everything in it is deleted. If there are more than 20, **Show all** makes the list longer and
  goes to the first of the rest. After a commit, AgentPanel asks about these files separately.
- **Open terminal** goes to the worktree's terminal, to sort it out yourself. **Cancel** keeps
  everything. While a commit runs, **Cancel** keeps the worktree, but the commit still finishes.

AgentPanel looks again right before it deletes the folder, and never forces git. If other files have
turned up by then, nothing is deleted and you see the new list; terminals that were stopped stay
stopped. While AgentPanel is still starting, the worktree's saved tabs stay away until the removal has
ended, and come back only if the worktree is still there. If one of them may still run in Herdr, nothing
is deleted until it is open. If git can't delete all of the folder, it can take the worktree off its list anyway. The
dialog then says so, and you delete what is left yourself.

Some worktrees can't be removed here at all, and the dialog says why before anything is stopped or
committed: one that is locked, with the reason if git has one; one with submodules that are set up;
and one without a branch checked out whose commits are on no branch or tag, since they would be lost.
Create a branch for those commits first. If a branch or tag has them, the worktree can be removed.

## Connect a remote machine

You need SSH access to the remote computer and Herdr core there. Configure and authenticate
in a normal terminal before using AgentPanel. AgentPanel does not manage SSH credentials or
complete interactive password, host-key, or MFA prompts.

For example, using the `hc` executable in a macOS/Linux shell, replace `dev@buildbox` with your
SSH target:

```sh
HC_SESSION=agentpanel hc machine add dev@buildbox --name devbox --session agentpanel
HC_SESSION=agentpanel hc machine ls
```

`HC_SESSION=agentpanel` selects the **local** core session that AgentPanel will browse.
`--session agentpanel` selects the **remote** session. `devbox` is the local name for this
machine connection. Herdr may offer to install or update core on the remote host; review that
prompt in your terminal. For login problems and alternative SSH setups, follow the official
[Herdr machine guide](https://github.com/herdrdev/herdr-core/blob/de82c962fa6d2a7780d4e5058fda288c14bd0d8f/docs/machines.md).
Sessions separate terminals and state; they do not restrict the SSH account's permissions.

In AgentPanel:

1. Click **Machines & terminals** in the sidebar.
2. Enter the installed **Herdr executable** and the same **Local core session** (`agentpanel`
   in the example).
3. Click **Refresh terminals**. Check the machine name, remote session, and connection state.
4. If the machine needs login, complete it through Herdr/OpenSSH in your normal terminal,
   then refresh again. For this example: `HC_SESSION=agentpanel hc machine login devbox`.

The browser remembers the last successfully browsed endpoint separately from Settings' default
runtime for new local terminals. Changing that default does not redirect existing remote tabs.
A failed refresh leaves the previous inventory marked stale and disables attachment until a
successful refresh.

To view the same remote programs from another computer, install AgentPanel/core there,
configure SSH access to the same remote host and **remote core session**, and attach through
its machine browser. Programs and files remain on the remote computer. Each viewer uses its
own local core configuration; this does not copy repositories or migrate processes.

## Attach to an existing terminal

In **Machines & terminals**, find a live terminal and click **Attach**. Check its machine,
session, and original directory. An address such as `devbox/t3` identifies a terminal on that
machine; the short ID or path alone may match terminals on other computers.

Attachment is interactive, so input goes to the existing program. Imported tabs are
terminal-only: they do not create a repository record and do not offer project launch,
split, editor, Quick Open, or Git review actions. Add the remote repository separately for
those supported project workflows. Closing an imported tab detaches, including when the
program is on this computer.

## Add a remote repository and launch agents

1. Configure and refresh the remote machine as above.
2. Under its connected machine group, click **Add repository on devbox** (using your machine's
   name).
3. Enter an existing Git working-tree path on that machine, such as `/srv/myapp`, and click
   **Add remote repository**. Use an absolute Unix path, not `~`, an SSH URL, or a local path.
   The repository must already exist; this action does not clone it.
4. The sidebar shows the repository with its machine name and discovers its existing linked
   worktrees. Identical paths on different machines remain separate projects. Adding a
   repository that is already in your list expands it and tells you so.
5. Select a worktree to create a remote terminal. **+**, split, and agent quick-launch actions
   create programs on that same machine even if your default local runtime is Local PTY.

The remote server chooses the shell and its environment. Your computer's Shell setting,
PATH import, and environment variables are not forwarded. Install/configure your
agent CLI and authenticate it on the remote machine before quick-launching it there.

Remote Quick Open, local editor launch, commit and push from **Review**, and remote GitHub PR lookup
are currently unavailable.
Use the remote terminal for file operations; use Git review for the supported diff workflow.

## Comment on changes

**Review** lists the changed files. The letter before each one is **M** (modified), **A**
(added), **D** (deleted) or **?** (new, not yet in git); hover over it to see the word. After
the name are the lines added and removed, with zeros left out. In a diff, each block of changes
is headed by the lines it covers in the new file, such as **Lines 15 to 22**, or says where
lines were removed.

Added lines start with + and deleted ones with −, which are not copied with the code. Long lines
wrap. To scroll them sideways instead, untick **Wrap lines** below the top of **Review**, or turn
off **Wrap long lines in Review** in **Settings**, under **Appearance**. The keyboard can't scroll them sideways, so turn
wrapping on to read long lines without a mouse.

The line at the top says what a local worktree is compared with, such as **Compared with
origin/main, 3 commits**: the list has everything that changed since the worktree left that branch.
The branch is your remote's default branch, or else the first that exists of origin/main,
origin/master, main and master. If there is none, it says **Uncommitted changes only**. Files are
listed under **Uncommitted** and **Committed**; a file with both kinds of changes is under
**Uncommitted**. The review refreshes when files change and after each commit.

Tick **Viewed** beside a file when you have read it; opening a file doesn't do that for you. The
top of **Review** counts them, such as **2 of 6 viewed**. If the file's changes are different later,
the tick goes away and the file says **Changed**. Committing a file as it is keeps the tick, and so
does restarting AgentPanel. A file whose diff can't be read shows no tick until it can.

A new text file over 1 MB in a local worktree is listed, but not shown. You can still comment on it
and tick **Viewed**. A file that was removed from git but is still in the folder is listed as
deleted, since a commit would delete it. Once its text there is different, it is listed as modified.

Open **Review**, select a changed file, then click a line, or **Comment on this file**, to
write a comment. Selecting text in the diff doesn't open the comment box.

The button at the top puts the worktree's comments that are not yet sent or resolved into an
agent's terminal and takes you there; press Enter to send them. They only go to an agent of this
worktree, never to a plain shell:

- With one agent, the button names it, such as **Send 2 to claude**, whichever tab is showing.
- With several, **Send 2 to agent** opens a menu of their tabs and what each agent is doing.
- With none, **Start claude to send** starts the first agent command from Settings in this worktree.
  The button shows **Starting claude…** until the agent is ready, or for about 10 seconds if
  AgentPanel can't tell. When it changes to **Send 2 to claude**, click it to send.

If the agent is waiting for an answer, AgentPanel asks before it pastes, because the comments could
end up in the agent's question. If neither the system nor the agent says that it still runs, as can
happen on Windows and in Herdr terminals, AgentPanel asks you. If the agent has quit or, in a
Local PTY terminal on macOS or Linux, does not accept pasted text as one piece yet, nothing is
pasted and your comments stay.

Comments stay in **Review** after you send them, marked **Sent**. That means they were put into the
terminal; AgentPanel can't tell whether you pressed Enter. On a sent comment:

- **Resolve** folds it away. Open **Resolved comment** to read it, and **Reopen** to bring it back.
- **Send again** sends only that comment. With several agents, you choose one, as above.

In **Review**:

- Save with **Add comment** or Ctrl+Enter (⌘Enter also works on macOS).
- Text you have not saved is kept as a draft for that line or file. It is still there after you
  click elsewhere, the diff refreshes, or AgentPanel restarts. **Draft** marks where it is;
  open that place again, or click **Edit** if the draft is listed by itself, to continue.
  **Cancel** deletes the draft; **Escape** closes the comment box and keeps it. Drafts are not
  sent; the line below the top of **Review** says how many there are, such as **1 draft not
  included**.
- **Edit** changes a saved comment. An unfinished edit is kept too and marked **Unsaved edit**;
  until you save it, the agent gets the saved text. **Cancel** discards the edit and keeps the
  comment; **Escape** keeps both. If you change the text of a sent comment, it counts as not sent.
- The cross deletes one comment. **Clear** deletes every saved comment for the worktree, also
  sent and resolved ones, with any unfinished edits to them, and always asks first. It keeps
  drafts of new comments.

Comments and drafts stay with their code. When lines are added or removed above it, they move
along, and the agent gets the line number at the time you send. If the code itself has changed, or
AgentPanel can't tell which of several equal lines it was, the comment is shown above the file's
diff with its original code, under **The code has changed since these comments**. **Other drafts**
there are those for which AgentPanel doesn't know that, such as a draft from an older version on a
line that the diff doesn't show. Comments on files that have no changes any more are at the end of
the list, under **No longer in this diff**. You can still edit and delete all of these. Comments
that are not yet sent or resolved are sent too, with a note that the code has changed since. If
AgentPanel can't read a file's diff when you send, its comments go with their saved line and code.

If the changes can't be read, **Review** shows what git reported. **No changes in this worktree.**
means that there are none, or that the folder is not a git repository. Before a local repository's
first commit, only files that are not yet in git are listed.

A diff stays on screen while it refreshes. If a refresh fails, the last one stays, with a
message, and an open comment is not interrupted.

Removing a worktree or its repository deletes its comments and drafts. The question says how many.
It also forgets which files were viewed.

## Commit and push

For a local git worktree, **Commit** at the end of **Review** lists every file with uncommitted
changes. That can include a file that the review doesn't show, because your change brings it back to
how it was in the branch you compare with. To commit:

1. Untick the files to leave out. Only ticked files are committed, each as it is on disk; what is
   staged of other files stays staged. If you haven't ticked **Viewed** for some of them, or they
   changed since, **Review** says how many, but you can still commit.
2. Type a message and click **Commit**. If git or a hook stops the commit, its text is shown and
   your message stays. The message and ticks are also kept when you close **Review** or go to
   another worktree, until AgentPanel quits.

Some files need care:

- One that was removed from git but is still in the folder is not ticked at first. If it is unchanged
  or ignored by git, it can't be committed here; commit it in a terminal.
- A git repository inside the worktree can't be committed here, also if git already has a link to it.
  A line below the files names it. A submodule that is listed in `.gitmodules` can be committed.
- On a disk that ignores capitals, as is usual on macOS and Windows, a file that was renamed with
  only other capitals is listed under both names. Tick both or neither; with one, nothing is
  committed.
- During a merge, git refuses to commit only some files, so finish the merge in a terminal.

**Push** appears when the branch has commits that its remote doesn't have, as far as is known on
this computer. It always asks first, and names the branch, the remote and the last commit, such as
**Push feat/search to origin?** and **This pushes 2 commits, up to 1a2b3c4.** If that is the default
branch, the question says that the push goes straight to it. If the push links the branch to the one
on the remote, it says that too: **From then on, this branch follows origin/feat/search.** If the
branch gets another commit before you answer, nothing is pushed, and you can push again. The branch
is pushed under its own name, even if it was started from another one such as origin/main, and no
other branches or tags are pushed. The remote is the one git is set to push the branch to, or else
origin. Afterwards there is a button for
the branch's open pull request, if the `gh` CLI finds one, or a reminder to open one.

AgentPanel never forces a push. If the remote has newer commits, ask the agent to bring them in, then
push again. If there is no remote, or no branch is checked out, **Review** says so instead. What the
last commit or push did, or why it failed, stays in view until the listed files, their content, the
branch or its commits change. What a hook wrote before it stopped the commit doesn't count.

Hooks get what AgentPanel itself was started with, plus the environment variables from **Settings**
and, on macOS, the PATH of your login shell if that is turned on. That is what a new local terminal
starts with. They don't get what your shell's own start-up files for terminals add, such as
`.zshrc` or `.bashrc`, so a tool that only those set up may not be found. During a push, messages
are in English. Nothing can ask for a password here: if git needs one, push from a terminal once, or
set up a credential helper or SSH agent.

There is no time limit. A hook or push that never ends keeps **Commit** and **Push** of that worktree
unavailable until you restart AgentPanel. AgentPanel doesn't merge branches.

## Review remote Git changes

1. Select a terminal belonging to an added remote project and open **Review**.
2. Select a changed file to inspect its patch. Review includes committed branch changes
   relative to the review base, plus working changes and untracked files, all in one list. It
   does not say what the base is.
3. Click **Refresh remote diff** after changes. Use **Refresh remote project** in the sidebar
   to rediscover worktrees and refresh status. Status also polls while AgentPanel is visible;
   remote files do not use your computer's local filesystem watcher.

Review uses refs already present on the remote host; it does not fetch from Git remotes.
A new repository without an initial commit can show status, but review diff requires that
first commit. Untracked line counts are unavailable until inspection; binary files show a
non-text notice, and symlink patches show the link target. If a query fails, the UI reports
unavailable data rather than claiming that the checkout is clean.

## Create a remote worktree

1. Expand the remote repository and click **New worktree**.
2. Enter a **new** branch name, such as `feature/search`, and choose **based on** from the
   branches already present on that remote repository.
3. Check the displayed destination and machine, then click **Create**. For `/srv/myapp`, this
   example creates `/srv/myapp-worktrees/feature-search` and opens a remote terminal there.

Spaces in the name become hyphens, as for local repositories. Existing branches and existing
destination directories, including empty ones, are refused; the reason is under **Details**.
Names that flatten to the same directory also collide: `feature/search` and `feature-search`
cannot use the same destination. Remote base selections are not remembered for next time.
Use trusted repositories: Git hooks are disabled for these checkout operations, but configured
checkout filters may run on the remote host.

If creation fails or times out, refresh the project and inspect remote state before trying
again. A branch, directory, or checkout may already have been created. AgentPanel does not
retry or roll back a potentially completed operation automatically.

## Remove a remote worktree

1. Save or move everything you want to keep, including ignored files such as local `.env`
   files or generated artifacts. Commit/stash as appropriate; an ordinary stash may omit
   untracked or ignored files.
2. Exit **all programs in that machine's selected Herdr session**, even programs in another
   checkout or a detached tab. Exit an agent and its parent shell; closing a tab only detaches.
   Use the machine browser to find and reattach detached programs. Programs on a different
   machine do not block removal.
3. Stop other editors/tools using the checkout, including other core sessions or app instances.
4. Point at the linked worktree in the sidebar and click the button at the end of its row, not
   the one on the repository's row.
5. Review the machine, the full path, and any notes and review comments that will be deleted.
   Choose **Cancel** to keep everything, or **Remove remote worktree** to remove the clean
   checkout. Its branch is retained.

AgentPanel rejects primary, detached, locked, or missing worktrees, and checkouts containing
modified, staged, untracked, or ignored files. A detached checkout needs a branch first so
its history remains referenced. File and program checks run again after confirmation. Ended
viewers and checkout notes are cleared only after successful removal.

Removal uses Git without force or recursive-deletion fallback. Checks coordinate this app's
new remote terminals and worktree operations, but cannot exclude independent clients or
unmanaged processes from editing the files. After any timeout or uncertain result, refresh
and inspect the checkout before retrying.

## Reconnect and troubleshoot

Saved remote tabs remain visible when a host is offline. Restore does not wait for remote
repository discovery before opening viewers on healthy hosts. Once connectivity returns,
refresh the machine/project as needed and use the terminal's **Reconnect** button. Reconnect
validates the saved runtime and program identity; it never starts a replacement or replays
an agent launch after a remote creation attempt.

| What you see | What to do |
| --- | --- |
| Executable not found | Use the installed executable's full path in Settings or the machine browser. Enter no arguments. |
| Machine absent from the browser | Check that the CLI's `HC_SESSION` and the browser's **Local core session** match, then refresh. |
| Needs login, disconnected, or stale inventory | Complete SSH/Herdr login in a normal terminal, restore connectivity, then refresh and reconnect. |
| Changed core/machine identity or saved terminal not found | Verify the selected endpoint and session. Refresh the browser to attach explicitly to a current program. To start a new program deliberately, close the old tab and select its added project worktree again. |
| Status not reported | The program has not reported activity to core. This is normal for ordinary shells; silence does not establish completion. |
| Worktrees/status/diff unavailable | Restore connectivity and refresh. Retained inventory may be stale; unavailable status does not mean clean. |
| Remote worktree removal blocked by programs | Attach to and exit every remaining program in that machine's selected session. Detached tabs still count. |
| Removal blocked by files or locks | Preserve the files first, or resolve the lock deliberately on the remote host. AgentPanel does not override these checks. |
| Creation/removal timeout or output/size limit | Refresh and inspect remote state before retrying a mutation. Large/slow repositories can exceed the prototype's command and display limits. |
| Quick-launch command missing remotely | Install/configure the CLI on the remote machine. Local PATH and environment variables do not apply. |

For a bug report, include the AgentPanel/core versions, OS, runtime type, action, and error
message. Redact credentials, private paths, and terminal output before sharing.
