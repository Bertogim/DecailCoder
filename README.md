# decail

Terminal UI for coding agents. **Free, open and unattached**: zero
dependencies, zero calls to external services, own code from top to bottom.

Render engine with a cell buffer + diff, its own keyboard and mouse parser,
themes where **every element has its own color**, colored workspaces and
several chats in tabs.

```bash
node bin/deca.js                 # start
node bin/deca.js --theme=nord    # start with another theme
node bin/deca.js --256           # for terminals without truecolor
node scripts/test.js             # 113 interaction tests
node scripts/render-test.js --overlay=themes   # see one frame without a TTY
```

---

## What it looks like

```
 ▤ decail │  welcome  review tabbar  fix cursor +                              3 chats
 ───────────────────────────────────────────────────────────────────────────────────────────────────────
   ▸   decail 0.1.0 — type /help to see the shortcuts
   ● decail-1 ▸ build   21:02
   Welcome to decail.
   Layout:
   • your chat tabs up top (^t opens another, ALT+1…9 jump)
   • the multi-line input box at the bottom (⇧⏎ newlines)
   • ^g switches theme on the fly
   Type something to try it out.
 ╭─ you ────────────────────────────────────────────────────────────21:19 ─╮
 │ hi                                                                    │
 ╰──────────────────────────────────────────────────────────────────────╯
   ● decail-1 ▸ build   21:19
   Hello! I am decail, your agent TUI.
   ⚙ bash  npm test
     ▸ 2 passed, 1 failed (o to expand)
   I fix it in src/ui/inputbox.js:
   ┌ js ────────────────────────────────────────┐
   │ const cursorRow = by + 1 + (rows - 1)      │
   └────────────────────────────────────────────┘
 ● ready
 ╭──────────────────────────────────────────────────────────────────────────────╮
 │❯ Ask anything…                                                               │
 ╰──────────────────────────────────────────────────────────────────────────────╯
  decail/decail-1    ▸ build      ~/my/project    ·   decail   ·   ctx 2%   ·   1.4k tok
```

With text selected with the mouse, a notice appears **at the top right** of the
history (`✔ copied: 12 words`, or the error when it could not be copied):

```
   decail-1 ▸ build   21:02        │ ✔ copied: 12 words (OSC 52) │
   Top: workspaces + chat tabs, tinted with the workspace color
(even ones brighter, odd ones more muted).
Bottom: `provider/model`, the mode, and on the right path, workspace,
context and tokens. The two chips on the left are **buttons**: the model one
opens the picker and the mode one toggles `build`/`plan`.

---

## Controls

| key | what it does |
|---|---|
| `⏎` | send message (when typing a command it completes it first) |
| `CTRL+⏎` | **queued message**: it is sent when the AI ends everything |
| `⇧⏎` · `⌥⏎` | newline (the box wraps by words and grows up to 6 rows) |
| `CTRL+T` · `CTRL+N` | new chat |
| `CTRL+G` | theme picker **with preview** |
| `CTRL+W` | close the current chat |
| `CTRL+S` | session picker (every chat) |
| `CTRL+D` | AI model picker |
| `↑` `↓` | prompt history (or move the cursor through wrapped rows) |
| `1…9` | they only write in the box: the digits always go to the chat |
| `ALT+1…9` | go to tab n (it does not matter what you are typing) |
| `<` `>` | scroll the tab bar when they do not fit (or the wheel over it) |
| middle click | on a tab: it closes it (never the last one) |
| `CTRL+←` `CTRL+→` | previous / next tab (of the visible workspace) |
| `CTRL+SHIFT+← →` | switch workspace |
| `CTRL+L` | empty the chat |
| `⇞` `⇟` · wheel | scroll the history |
| `CTRL+↑` `CTRL+↓` | select message |
| `o` | expand/collapse the output of a tool |
| `esc` | interrupt the stream / close a dialog |
| `CTRL+C` (or `^q`) | exit |
| move the mouse | over a tab: it lightens · over an own message: it glows |
| move the mouse | over a button (chips, `<` `>` `+`, `⧉` `✓` `✗`, tabs): it is marked as selected |
| move the mouse | over a row of a dialog (or of the autocomplete popup): it is selected, as with the arrows (the theme and model pickers preview it) |
| hold | any button down: it glows while held (release = click) |
| click outside | of a dialog: it closes (as `esc`, the preview comes back) |
| click | on the top tab |
| click | on the workspace name (top left): workspace picker |
| right click | on a workspace of the `/workspace` picker: rename · color · close menu |
| click | on the `provider/model` chip: model picker |
| click | on the mode chip: toggles `build` / `plan` |
| click | on an own message: **revert · fork · copy** menu |
| drag | over the messages: **it only selects and copies** |
| drag | over the scroll bar on the right: it moves it |
| paste | works (bracketed paste) |

> `CTRL+J` does nothing anymore: the newline is `⇧⏎` (or `⌥⏎`).

### Workspace picker (`/workspace`)

The workspace name at the top left is the shortcut: **clicking on it opens this
same picker**. It lists the workspaces with their color, how many chats they
have and which one is the current one:

```
 ╭ workspaces ─────────────────────────────────── 3 ╮
 │  ❯ ■ decail              3 chats · current      │
 │    ■ api-gateway         1 chat                 │
 │    + new workspace       it will be named ws-3  │
 │   ↑↓ move   ⏎ switch   r rename   c color   x close   esc exit │
 ╰─────────────────────────────────────────────────╯
```

- `⏎` switches to that workspace; the last element creates a new one (`ws-N`)
- **`r`** renames the selected one (an inline editor opens: type the name,
  `⏎` saves, `esc` cancels; the name is slugged like the rest and must be unique)
- **`c`** picks another color (the palette of workspaces); you come back to the
  picker on the same one
- **`x`** closes it: only when it has no chats and it is not the last one
- **right click** over a row opens the same three options as a menu (no need
  for the keyboard)
- `/workspace api-gateway` still works directly, without opening the picker,
  and `/workspace ap` **autocompletes** with the popup: a unique prefix of an
  existing workspace switches to it instead of creating a new one
  (`/workspace be` completes to `bertocola` when it exists)

### Session picker (`/sessions` or `CTRL+S`)

Lists **every** chat of every workspace, not only the ones of the open tab.
Each one says which workspace it belongs to and how many messages it has.

```
 ╭ sessions ───────────────────────────────── 5 ╮
 │  ❯ welcome           decail · 2 msg          │
 │    review tabbar     decail · 4 msg          │
 │    fix cursor        decail · 1 msg          │
 │    endpoint /v2/users api-gateway · 2 msg    │
 │    + new chat        in this workspace       │
 │   ↑↓ move   ⏎ open   x close   esc exit      │
 ╰──────────────────────────────────────────────╯
```

- `⏎` opens that chat; when it belongs to another workspace it switches too
- `x` closes the chat (it never leaves the app without one)
- the last element creates a new chat

### Pending messages: guides (`⏎`) and queue (`CTRL+⏎`)

While the AI is replying, what you type stays **above the history**, in two
notification windows, without mixing into what was already sent: **guides at the
top left** and **queue at the top right**. They are told apart by the glyph:

```
 ╭ guides (2) ──────────╮                              ╭ queue (2) ──────────── ⧉ ╮
 │ 1 ▸ fix the cursor    │                              │ 1 ◇ and the scroll       │
 │ 2 ▸ and the diff      │                              │ 2 ◇ clean it up          │
 ╰─ click = send now ────╯                              ╰─ click = send now · ⧉ mer╯
```

- **guide** (`▸`, with `⏎`): it goes out as soon as the AI lands a tool result,
  or when it ends the turn, whichever comes first. When there are several, they
  all go out **at once**. Guides are **never merged**.
- **queued** (`◇`, with `^⏎`): it waits for the AI to finish **everything** —
  never on a cancellation (`esc` releases nothing, only a real completion
  does)— and then it is sent **one by one**.

Actions (all clickable, and they light up under the mouse):

- **click on a row** (either window) = `send now`: it leaves the window and is
  sent right away.
- **⧉** (queue window only) turns on merge mode: you mark several queued rows
  and with **✓** they are joined into a single message (it will be sent as
  one); **✗** or `esc` cancel the selection.

### My messages: revert · fork · copy

Move the mouse over one of your boxes: it **glows**. Hold it down: it glows
brighter. With a **click** (no dragging) a menu with three actions opens:

```
 ╭ message ─────────────────────────────── 3 ╮
 │  ❯ revert      go back: drop this message and all after it
 │    fork        duplicate the conversation up to here
 │    copy        copy to clipboard
 ╰────────────────────────────────────────────╯
```

- **revert** — drops that message and everything that came after (to go back)
- **fork** — duplicates the conversation up to that point into a new tab
- **copy** — copies the message to the clipboard (notice at the top, framed)

When instead of clicking you **drag**, text is selected and copied, as always.
The box is only decoration: a selection that crosses one of your messages is
copied as **`you:`** followed by its text, never with the borders, the dashes
or the time.

### The input box wraps the text

When you type more than fits, the box **breaks cleanly between words** and
grows up to 6 rows (from there it scrolls). The text is not modified: a real
newline is still only what you type with `⇧⏎`. Words longer than the box are
split by characters as a last resort.

### Selecting and copying

Drag with the mouse over the history: on release the text is copied to the
clipboard and a notice appears **at the top right**, with a frame. When there
are several notices they stack and are all visible at once.

```
   decail-1 ▸ build   21:02        │ ✔ copied: 12 words (OSC 52) │
                                   │ ✖ could not copy — no xclip  │
```

The order of attempts (`src/core/clipboard.js`) is:

1. system tools when present: `wl-copy`, `xclip`, `xsel`, `pbcopy`,
   `clip.exe` (WSL) or `termux-clipboard-set`
2. **OSC 52**: an escape sequence that writes to the terminal's own clipboard,
   with nothing to install (kitty, wezterm, alacritty, ghostty, iTerm, foot,
   Windows Terminal, tmux and modern gnome-terminal)
3. when none of the above is available it says so: it never fakes a success

Everything has a 1.5 s timeout, so `xclip`/`xsel` without `DISPLAY` do not hang
the app.

### Scroll bar

The last column of the message area is the bar: thumb up = old history, down =
new messages. It can be **clicked** to jump and **dragged** to move.

## Slash commands

```
/help                       keyboard shortcuts
/new  /close  /clear        tabs and history
/theme  /tema               theme picker
/workspace                  workspace picker (create or switch)
/workspace <name>           creates or switches to it directly
/cd                         browse to another folder (starts where you are)
/agent build   /agent plan  mode
/model <id>                 switches the shown model
/sessions                   picker with EVERY chat
/status  /exit
```

`/help` opens a dialog with **scroll** when the list does not fit on screen.

In the dialogs (`^g`, `/help`, `/cd`) `↑↓`, `⇞⇟` and the wheel move the list,
and **the rows are clickable** with the mouse: passing over one also selects
it (the theme and model pickers preview it, like the arrows). A dialog is
**modal**: everything behind it goes dark and a click outside closes it.

### `/cd` — folder browser

It opens the list where you are, with `../` to go up and the folders of the
directory (visible ones first, then hidden ones, sorted). Each one says how many
folders it contains.

```
 ╭ folders ~/my/project ───────────────────── 6 ╮
 │  ❯ ../                    go up one level      │
 │    bin/                   empty                │
 │    scripts/               empty                │
 │    src/                   4 folders            │
 │    themes/                empty                │
 │    .git/                  6 folders            │
 │   ↑↓ move   ⏎ enter   esc close               │
 ╰────────────────────────────────────────────────╯
```

- `⏎` (or a click) enters the folder and refreshes the list, so you can keep
  going down
- `esc` closes the browser; when you end up somewhere else it says so in the
  chat and changes the path shown in the bottom bar

### Theme picker (`^g`)

The result is seen **before** choosing:

- `↑↓` and `⇞⇟` **preview** the theme across the whole interface as you move
- `⏎` leaves the one you are viewing in place
- `esc` goes back to the theme you had before opening the picker

---

## Workspaces

Every workspace has a name and a color (assigned in order from
`WORKSPACE_COLORS` in `src/state/store.js`). The tab bar only shows the chats
of the active workspace, and tints them with a **soft shade** of that color
(never a saturated block):

- active → `mixHex(color, background, workspace.activeDim)` and colored bold text
- even → `mixHex(color, background, workspace.evenDim)` → a bit more intense
- odd → `mixHex(color, background, workspace.oddDim)` → more muted

The tabs go **glued, with no boxes nor symbols** between them: what separates
them is the tint change. To adjust the intensity edit
`workspace.activeDim / evenDim / oddDim` in `themes/*.js`
(`0` = pure color, `1` = background color).

When they do not all fit, the bar **shrinks them like a browser, little by
little**: each tab starts at the width of its name (never past `MAX_TAB`) and
gives up proportionally, so the long names lose more than the short ones (the
widths stay varied and the short names keep whole) down to a minimum of 6
columns. There are no jumps and no padding: a tab is never wider than its name
needs. Only when not even that fits the bar enters compact mode: the tabs show
their number and the bar becomes a window that scrolls with **`<`** and **`>`**
(or the mouse wheel over the bar). The window starts EXACTLY where you leave it:
it never snaps back to the active tab — when the active one is out of view the
counter says which one it is (`6/23 chats · #11`). Moving the mouse over a tab
lightens it a bit more, so you see which one you are pointing at; holding it
down makes it glow, as with every other button
(chips, `<` `>` `+`, `⧉` `✓` `✗`).

---

## Style files (colors)

The themes are plain JavaScript in `themes/`. Every block corresponds to an
interface element: change `bg` (background), `fg` (text), or add
`bold`, `dim`, `italic`, `underline`, `inverse`.

```js
// themes/decail.js
tabActive: {          // open tab
  bg: '#4f8ef7',       // background (mixed with the workspace color)
  fg: '#0d1017',       // text
  label: '#0d1017',
},
button: {             // generic button
  bg: '#1c2230',       // ← your background color
  fg: '#a8b3c5',
  border: '#2b3448',
},
buttonPrimary: {      // "provider/model" chip of the bottom bar
  bg: '#4f8ef7',
  fg: '#0d1017',
},
buttonToggle: {       // mode chip (build / plan)
  onBg: '#7ee0b8',
  onFg: '#0d1017',
},
workspace: {          // workspace name and tab brightness
  label: '#5b6478',
  name: '#c8d0e0',
  evenDim: 0.62,
  oddDim: 0.82,
},
```

### Every available block

| block | element |
|---|---|
| `base` | global background and text |
| `tabbar` | top bar (background, separator) |
| `tab` | inactive tab |
| `tabActive` | active tab |
| `tabPlus` | `+` new chat button |
| `tabBusy` | stream indicator on a background tab |
| `workspace` | workspace name, counter label, even/odd brightness |
| `separator` | line under the tabs |
| `messages` | message area and scroll bar |
| `msgUser` | user message box (border, background, title, time) |
| `msgAssistant` | assistant message (bar, title, model, bold, italic) |
| `msgTool` | tool header (icon, name, args, ok, err, run, meta) |
| `toolOutput` | expanded tool output |
| `diff` | added / removed / context lines |
| `code` | code blocks |
| `status` | status line (spinner, ready, notices) |
| `input` | input box (border, focus, background, text, placeholder, cursor, prefix) |
| `actions` | background of the action row |
| `button` / `buttonPrimary` / `buttonToggle` | chips of the bottom bar |
| `footer` | bottom bar (background, environment texts) |
| `palette` | floating dialogs (themes, help, commands) |
| `selection` | selected message and text selected with the mouse |
| `toast` | floating copy notice (background, border, ok, err, warn) |
| `glyphs` | icons: spinner, bullet, arrow, check, cross, dot, plus, pointer, workspace… |

### Adding a theme

1. Create `themes/my-theme.js` by copying `themes/decail.js` and changing colors.
2. Register the theme in `themes/index.js`:
   ```js
   import myTheme from './my-theme.js'
   export const themes = [decail, myTheme, nord, ...]
   ```
3. `node bin/deca.js --theme=my-theme` (or `^g` on the fly).

Included themes: `decail`, `nord`, `dracula`, `gruvbox`, `light`.

---

## Structure

```
bin/deca.js            startup and arguments
src/app.js             main loop, keyboard, mouse, orchestration
src/core/screen.js     cell buffer + diff (it only paints what changes)
src/core/keys.js       keyboard parser, SGR mouse and bracketed paste
src/core/ansi.js       escape sequences, colors, box characters
src/core/wcwidth.js    visual width (emoji, CJK, combining marks)
src/core/text.js       truncation, wrapping, alignment
src/core/clipboard.js  clipboard: system tools + OSC 52
src/ui/layout.js       rectangle of every screen area
src/ui/tabbar.js       workspace bar + tabs
src/ui/messages.js     history: markdown, tools, diffs, scroll
src/ui/inputbox.js     input box and autocompletion popups
src/ui/editor.js       multi-line text buffer with cursor
src/ui/status.js       status line and bottom information bar
src/ui/overlays.js     dialogs with scroll (themes, help, commands)
src/ui/toast.js        floating notice (copied / error)
src/state/*            workspaces, chats, messages and observable store
src/commands.js        slash commands
src/ai/fake.js         simulated reply engine (streaming, tools, diffs)
themes/                colors per element
scripts/               tests and debugging
```

## Plugging in a real model

`src/ai/fake.js` exposes a single function that consumes the chat state:

```js
await runTurn(chat, userText, { emit, setStatus }, token)
```

To use a real API you only have to rewrite that file: create messages with
`chat.assistant(parts)`, keep adding text to `part.text` and call `ctx.emit()`
after every chunk. `token.aborted` tells you the user pressed `esc`.
The rest of the UI (scroll, spinner, render) already works on its own.

## Notes

- No npm dependencies. Just Node ≥ 18.
- The render is by diff: when nothing changes, nothing is written to the terminal.
- When the terminal measures less than 40×12, it says so instead of breaking.
- `⇧⏎` works by enabling the keyboard protocol on startup
  (`ESC[>1u` from kitty/ghostty/wezterm/foot + xterm `modifyOtherKeys`) and
  restoring it on exit. It is progressive enhancement: terminals without support
  ignore the sequence and nothing changes (`⌥⏎` still works as a newline there).
- hover (tabs that lighten, boxes that glow, buttons marked as selected) uses
  the *any-motion* mouse mode (`ESC[?1003h`): on very old terminals the motion
  events simply never arrive and everything else keeps working.
- every button (chips, `<` `>` `+`, `⧉` `✓` `✗`, tabs) has three states:
  normal, hover (marked as selected) and held (glow). The colors come from the
  theme blocks `button.hoverBg/hoverFg` and `palette.selectedBg/selected`.