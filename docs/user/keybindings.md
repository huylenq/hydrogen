# Keybindings

Customize keyboard shortcuts in **Settings → Keybindings** on web and desktop. That page lists every available command ID and default binding.

To free a default shortcut, choose **Unassign** from its row menu (**Reset to default** restores it).

> Note: `mod` means `Cmd` on macOS and `Ctrl` on Windows and Linux.

## Vim navigation

See [Using Vim navigation](./modal-keyboard.md) for a walkthrough,
examples, and troubleshooting.

Turn on **Vim navigation** in **Settings** → **Keybindings**. This preference
applies to the current web or desktop client. You can also toggle it with `mod+alt+v`.

In **Normal** mode, direct keys run common actions and `w`, `t`, and `f` open command
groups. `?` shows the shortcut reference. Reading a conversation with the keyboard is covered in
[Using modal keyboard navigation](./modal-keyboard.md).

| Keys                         | Action                                                                  |
| ---------------------------- | ----------------------------------------------------------------------- |
| `q` / `F` / `i` / `Q`        | Focus Flow bar / toggle Flow mode / composer / pending question         |
| `n` or `a` / `m` / `e` / `d` | New-thread chooser / model / reasoning effort / open and focus changes  |
| `A`                          | Start a new thread in the focused project                               |
| `r`                          | Rename the focused thread, or the open thread                           |
| `/` / `,`                    | Switch thread / keyboard settings                                       |
| `j` / `k` (or `Space`)       | Next/previous Flow card or sidebar item; next/previous reading block    |
| `gg` / `G`                   | First/last item; top/bottom of conversation                             |
| `Enter`                      | Open or toggle the reading cursor's item, else write; open focused item |
| `w w`                        | Alternate between the previous two navigation areas                     |
| `w s` / `w q` / `w Space`    | Toggle sidebar / Flow mode / right panel visibility                     |
| `w g`                        | Toggle the Flow overview, even while threads wait on you                |
| `w t` / `w m`                | Toggle terminal / maximize or restore open right panel                  |
| `t p` / `t s`                | Pin/unpin / settle/unsettle the open thread                             |
| `f f` / `f s`                | Find file / search project contents                                     |
| `g k`                        | Commit changes                                                          |
| `H` / `L`                    | Focus the area to the left/right, like `w h` / `w l`                    |
| `h` / `l`                    | Within Flow cards or panel tabs; collapse/expand in a conversation      |
| `w h` / `w l`                | Focus the area to the left/right                                        |
| `Esc`                        | Focus conversation, or return from Flow inspection                      |

`?` opens the complete shortcut reference. Help shows current toggle states, thread-action targets, and reasons for unavailable
commands. Panel labels identify the active area. In the right-panel tab strip, h/l or Left/Right arrow keys
select tabs and Enter enters their controls; `ctrl+shift+space` returns to the selected tab.
Pickers restore the control you left when dismissed. Enter on a model or reasoning effort from Normal mode stays in Normal mode.

Press `s`, type a duration such as `30s`, `15m`, `24h`, or `2d`, and press Enter to snooze the open thread.
A bare number means minutes. The duration field receives focus immediately; Escape cancels. If the thread is already
snoozed, `s` wakes it instead.
Snooze requires support from the connected environment.

`q` opens Flow and focuses its bar when visible; the Flow overview keeps the bar hidden.
`F` or `w q` toggles Flow mode; `w g` toggles the Flow overview. Prefixes have no typing
deadline. Escape dismisses help or cancels a sequence first, then focuses the main
content on the next press. When no threads wait on you, that next press returns an opened
session to the Flow overview. Escape closes an open picker first; otherwise it returns from text fields to navigation.

Press `Q` to expand and focus a question without answering it. Its numbered answers work
only while the expanded question has focus. Escape returns to conversation navigation.
The `?` reference keeps shortcuts active and stays visible until you close it with `?` or
Escape in Normal mode. Thread actions apply to the open thread; moving focus over another row does not change
the target.

Text fields and embedded editors keep their editing behavior. Terminals keep plain Escape;
use `ctrl+shift+space` to return to T3's Normal mode. Existing modified shortcuts, Tab
navigation, and mouse controls remain available. Native mobile does not offer this profile.

The toggle and return shortcuts can be customized by editing **Keyboard: Toggle Modal**
and **Keyboard: Normal** below. The navigation keys and sequences are fixed in this version.

## Composer controls

## Common composer shortcuts

| Action                      | Default         | Notes                                                                                                                                    |
| --------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Start / finish dictation    | `mod+shift+d`   | `Esc` discards. See [Voice input](./voice-input.md).                                                                                     |
| Opposite queue/steer action | `mod+Enter`     | Uses the non-default follow-up behavior while a turn runs.                                                                               |
| Start thread in background  | `mod+Alt+Enter` | Also `mod+Enter` in a new thread; opens a fresh draft immediately.                                                                       |
| Send and go to next thread  | `mod+Enter`     | In an idle thread; stays for a draft begun during a turn, queued messages, or background work. Add `Shift` if sending needs `mod+Enter`. |
| Send first queued message   | `Ctrl+Enter`    | Empty or unfocused composer on Windows/Linux, or once stopped; `mod+Shift+Enter` also works while typing. Steers, or starts a turn.      |
| Pick model                  | `mod+shift+m`   | `mod+shift+up/down` switches providers inside the picker.                                                                                |
| Pick host / environment     | `mod+shift+h`   | Bind **Composer: Cycle Host** to step without a menu.                                                                                    |
| Pick effort                 | `mod+shift+e`   | Use `ctrl+shift+,` to decrease effort or `ctrl+shift+.` to increase it without opening the picker. Use Control on Mac too.               |
| Pick permissions            | `mod+shift+a`   |                                                                                                                                          |
| Pick workspace mode         | `mod+shift+x`   | `mod+shift+l` reuses the previous worktree directly.                                                                                     |
| Pick Git branch             | `mod+shift+g`   |                                                                                                                                          |

Configure whether `Enter` sends or requires `mod+Enter` in **Settings → Chat → Send shortcut** (`Shift+Enter` always inserts a newline).

In the model picker, use `Left`/`Shift+Tab` to move to the provider list, `Right` to return to search or move into effort levels, and `Up`/`Down`/`Enter` to select.

## Copy pull request and thread references

- `mod+shift+c`: Copies the open PR's URL (or copies a thread chip link when no PR is open).
- `mod+shift+k`: Copies the open PR's `#number`.

Remap under **Copy Link or Thread** and **Copy Number** in **Settings → Keybindings**.

## Find

## Jump to a right-panel tab

On Mac, press `Ctrl+1` through `Ctrl+9` to select an open tab by its position from the left. You can use these shortcuts from either pane. A focused terminal keeps the keys. To change them, search for **Right Panel** in **Settings → Keybindings**.

## Resize the right panel

In Chat and Pull Requests, press `ctrl+alt+shift+h` to snap the right panel to half the current window width. If space is tight, Hydrogen leaves room for the main column. Use `ctrl+alt+h` to widen the panel or `ctrl+alt+l` to narrow it. Hold either key combination to keep resizing.

Hydrogen remembers the width just as it does when you drag the divider. With the panel open beside the main column, you can resize it from either side without moving focus, including while reading a browser page, HTML preview, or side chat. They leave a focused terminal, a maximized panel, or an overlay unchanged. To reassign them, search for **Right Panel** in **Settings → Keybindings**.

## Copy pull request references

- **Current thread** (`chat.find`, default `mod+f` outside terminals/previews): Searches all messages and plans in the thread (requires an up-to-date server). Use `Enter` / `Shift+Enter` to step through matches and `Esc` to close.
- **Diffs** (`mod+f` inside a diff or PR Code tab): Searches all loaded files in the diff, unfolding matching files. Not configurable. Very large uncommitted diffs only search files loaded so far.
- **PDF** (`preview.find`, default `mod+f`): Search the loaded document with the PDF pane focused. Press Esc to close Find.
- **Browser page** (`preview.find`, default `mod+f` in a desktop browser tab): Searches the open page. If a page handles `mod+f` itself, use the browser's **⋮** menu. Not supported in web clients or streamed browser tabs.

## Hardware keyboards on iPad and Android

- **iPad**: `Cmd+1`–`Cmd+9` open the first nine visible threads. Hold `Cmd` to see each thread's number; the numbers stay put until you let go, even if new activity reorders the list. `Cmd+K` opens the command palette (prefix with `>` for actions only); `Cmd+Shift+H` cycles host on a new thread. `Return` sends (`Shift+Return` for newline; `Cmd+Return` for opposite follow-up). Change Return behavior in **Settings → Keyboard**.
- **Android**: `Ctrl+1`–`Ctrl+9` open threads the same way, and holding `Ctrl` shows their numbers. Same composer Return behavior using `Ctrl` instead of `Cmd`. The on-screen keyboard's Return always inserts a newline.

## Edit the configuration file

Keybindings are stored on the environment's machine at `~/.t3/userdata/keybindings.json` as a JSON array:

```json
[
  { "key": "mod+g", "command": "terminal.toggle" },
  { "key": "mod+shift+g", "command": "terminal.new", "when": "terminalFocus" }
]
```

New default bindings are added on startup without overwriting customized commands. Invalid rules are ignored; an unparseable file falls back to defaults.

### Rule shape and key syntax

Each rule requires `key` and `command`, plus an optional `when` condition. Project scripts use `script.{id}.run` (e.g. `script.test.run`).

Join modifiers and keys with `+` (`mod`, `cmd`/`meta`, `ctrl`/`control`, `alt`/`option`, `shift`).

### When conditions

Available context keys: `terminalFocus`, `terminalOpen`, `previewFocus`, `previewOpen`, `rightPanelOpen`, `modelPickerOpen`, `usagePageOpen`, `composerFocus`, `draftThreadRoute`, `turnRunning`, `composerEmpty`, `editableFocus`, `isMac`, `isWeb`, `isDesktop`. Unknown keys evaluate to `false`.

Combine with `!`, `&&`, `||`, and parentheses:

```json
{ "key": "mod+j", "command": "terminal.toggle", "when": "terminalOpen && !terminalFocus" }
```

> Tip: `mod+1`–`mod+9` default to `isDesktop` so they don't hijack browser tabs. Remove that condition in Settings if you want thread jumps on web.

## Precedence

The last matching rule in `keybindings.json` wins, even across different commands. Place more specific rules after general ones.

## Commands with special behavior

- `thread.stop` (`Escape`): Interrupts the running turn when no dialog, menu, Find bar, or text input (except an empty composer) has focus.
- `thread.popout` (desktop only) opens the thread in its own window or returns it to the main window. Enable **Settings → Labs → Thread pop-out windows** and assign a shortcut to use it.
- `thread.regenerateTitle`: Regenerates the focused thread's title (unbound by default).
- `thread.previousTurn` / `thread.nextTurn` (unbound by default): Jumps to the previous or next prompt in the open thread, like the minimap arrows.
- `thread.toggleRead` (unbound by default): Marks the focused thread's latest result read or unread.
- `chat.citeSelection`: Cites the text selected in an assistant message, like clicking **Cite** (unbound by default).
- `thread.undo` (`mod+z`): Undoes recent sidebar actions (unpin, settle, snooze, archive, discard draft) within 5 seconds, including consecutive actions of the same kind.
- `navigation.back` (`mod+[`) / `navigation.forward` (`mod+]`): Moves through visited pages.
- On desktop, `Ctrl+Tab` (`thread.next`) and `Ctrl+Shift+Tab` (`thread.previous`) cycle through the sidebar in the same order as `mod+1` through `mod+9`. Browsers reserve these shortcuts for tabs.
- To switch by visit history, assign shortcuts to `thread.recent.next` and `thread.recent.previous` in **Settings → Keybindings**. With a Ctrl shortcut, hold Ctrl to see the list, press Tab to move, then release Ctrl to open the selected thread. Press Escape to cancel.
- `chat.new` / `chat.newLocal` / `chat.newWithoutProject` (`mod+alt+n`): Start new threads using your [new-thread defaults](./thread-sidebar.md#start-a-thread) or [without a project](./thread-sidebar.md#start-without-a-project).

## Reserved and platform shortcuts

`thread.undo` (`mod+z` by default) reverses the actions shown in the notice at the
bottom of the sidebar, such as unpin, settle, snooze, archive, or discarding a
draft. Consecutive
actions of the same kind undo together. The notice remains available for five
seconds after the latest action. Right after an action, the shortcut works even
in a text field such as the composer. Once you type or press another key, the
field gets its own undo back. Terminals always keep their native shortcut.

`navigation.back` (`mod+[` by default) and `navigation.forward` (`mod+]`) move
through the pages you have visited, like a browser's back and forward buttons.

`chat.new` may ask you to choose a project when there is more than one.
`chat.newLocal` skips that chooser. Both use your
[new-thread defaults](./thread-sidebar.md#start-a-thread). `chat.newWithoutProject`
(`mod+alt+n`) starts a thread [without a project](./thread-sidebar.md#start-without-a-project).

`flow.toggle` toggles Flow mode, which replaces the chat title bar with the Flow bar. It has no default
shortcut; in Vim Normal mode use `F` or `w q`, or bind it yourself. Enabling Flow hides the left
sidebar if it is open. Important sessions lead both the waiting queue and the right-side
working bench. Within each priority, waiting sessions go oldest first and working
sessions go newest-created first. Use `t f` in Vim Normal mode to flag or unflag a session.

With Flow on, `mod+1` through `mod+9` follow the waiting queue from left to right, even when you reopen the sidebar or hold the overview open. Hold the modifier to see the numbers on the cards. If a position has no waiting session, the corresponding sidebar shortcut still works. Turn Flow off to use sidebar order for every number.

The Flow overview shows a preview of each running session when nothing waits on you.
`flow.overview.toggle` (`w g` in Vim Normal mode, otherwise bind it yourself) holds the
overview open even while threads wait, with waiting threads first. While it is held, Flow
doesn't enter waiting threads on its own. Opening a session or toggling it again resumes the
queue; with threads waiting, only `w g` brings the overview back.

The Flow bar is hidden in the overview and returns when you open a session.
The overview uses `h`/`l` within a row and
`j`/`k` between rows. At the left edge, `h` moves to the sidebar. The other grid edges keep
focus on the current preview.

While Flow mode is active, sending a message, finishing the current thread's approval
or input requests, or settling, snoozing, or archiving it advances to an important
session needing attention first, otherwise the oldest available ordinary waiting session.
Starting a plan implementation advances too.
The next destination is marked **Next**. If nothing else needs attention, an open
session returns to the Flow overview. New activity never switches threads by itself. Typing or navigating
while an action is pending cancels its jump; leaving Flow mode turns auto-jump off.

## Reserved shortcuts

In the desktop app, `mod+w` closes the focused terminal or the active right-panel
tab. When nothing remains to close, it does nothing; it never closes the window. In a browser, `mod+w`
closes the browser tab; rebind `rightPanel.close` and `terminal.close` to an available
shortcut such as `alt+w`.

`mod+shift+t` reopens the last closed tab across the app, including files,
diffs, pull requests, browsers, and devices, in the order you closed them.
A browser opens in a fresh session without its old page history. Incognito tabs
can reopen until you reload or quit the app. This shortcut does not undo deleted work.
Browsers also use it to reopen browser tabs; choose another binding in Settings
if the browser takes it first.

Many defaults include `!terminalFocus` so they do not intercept terminal input.
Keep that condition when remapping them if you want the same behavior.
`sidebar.toggle` never takes a Ctrl chord from a focused terminal, so tmux's `Ctrl+B`
prefix reaches it. On macOS, `Cmd+B` still toggles the sidebar there.

- `mod+w` (desktop) closes the focused terminal, the selected range of right-panel tabs, or the active tab if there is no range. On web, browsers intercept `mod+w`. Rebind `rightPanel.close` and `terminal.close` to a shortcut such as `alt+w`.
- `mod+shift+t`: Reopens the last closed panel tab (files, diffs, PRs, browsers, devices) in order. Browser tabs reopen as fresh sessions. Rebind on web if your browser intercepts it.
- Keep `!terminalFocus` when remapping shortcuts that shouldn't intercept terminal input. `sidebar.toggle` ignores `Ctrl+B` inside terminals so `tmux` keeps its prefix (`Cmd+B` still works on macOS).

## Desktop quit shortcut

`Cmd+Q` (macOS) or `Ctrl+Q` (Windows/Linux) defaults to **Hold** mode: hold for 1.2 seconds or press twice within 500 ms. Change this in **Settings → General → Confirmations → Quit shortcut** to **Direct** or **Double press**. Quitting from the application menu always exits immediately.
