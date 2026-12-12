# decail

Terminal UI for coding agents. **Free, open and unattached**: zero
dependencies, zero calls to external services, own code from top to bottom.

Render engine with a cell buffer + diff, its own keyboard and mouse parser,
themes where **every element has its own color**, colored workspaces and
several chats in tabs.

```bash
node bin/deca.js                 # start (the backend goes to the background)
node bin/deca.js --theme=nord    # start with another theme
node bin/deca.js --256           # for terminals without truecolor
node bin/deca.js backend stop    # stop the background backend
node bin/deca.js                 # /connect: talk to a real model (NVIDIA)
npm test                         # 150 TUI + 13 daemon + 16 db tests
node scripts/render-test.js --overlay=themes   # see one frame without a TTY
DECAIL_TEST_REAL_API=1 node scripts/test.js    # against the REAL api: it asks first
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
| `CTRL+K` | connect a real AI provider (API key) |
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
| right click | on a workspace of the `/workspace` picker: rename · color · path · close menu |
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
 │  ❯ ■ decail              ~/my/project · 3 chats · current   │
 │    ■ api-gateway         without a path yet · 1 chat        │
 │    + new workspace       choose its folder                  │
 │   ↑↓ move   ⏎ switch   r rename   c color   p path   x close  esc exit │
 ╰─────────────────────────────────────────────────╯
```

- `⏎` switches to that workspace; the last element **asks for its folder**
  (see `/cd` below) instead of inventing a `ws-N` name
- **`r`** renames the selected one (an inline editor opens: type the name,
  `⏎` saves, `esc` cancels; the name is slugged like the rest and must be unique)
- **`c`** picks another color (the palette of workspaces); you come back to the
  picker on the same one
- **`p`** (or *path* in the menu) chooses the **folder of the PC** the workspace
  stands for: the new name comes from the last segment of the path
  (`~/my/project` → `project`), and if it is taken it gets a suffix (`project-2`).
  The name can still be changed afterwards with `r`: the path is the label of the
  workspace, the name is its display name
- **`x`** closes it: only when it has no chats and it is not the last one
- **right click** over a row opens the same options as a menu (no need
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

### Pasting (⌃V)

`⇧⏎` needs the keyboard protocol, and with it on the terminal **reports ⌃V to
the app instead of pasting**. So decail does the pasting itself: ⌃V and ⌃⇧V read
the system clipboard (`wl-paste`, `xclip -o`, `xsel`, `pbpaste`, `powershell` on
Windows) and put it where it belongs:

- with a dialog open that has a field (the API key of `/connect`, the name of a
  workspace, the path line of `/cd`), it goes THERE
- with nothing open, in the chat box, as always

A paste that arrives from the terminal itself (the middle mouse button, or the
shortcut in terminals that keep it) goes to the same place: it never lands in
the chat box while you are typing an API key.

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
folders it contains. Above the list there is a **path line**: it fills itself in
as you walk and it can also be typed or pasted.

```
 ╭ folders ~/my/project ───────────────────── 6 ╮
 │  path: ~/my/project/src                          │
 │  ❯ ../                    go up one level        │
 │    bin/                   empty                  │
 │    scripts/               empty                  │
 │    src/                   4 folders              │
 │    themes/                empty                  │
 │    .git/                  6 folders              │
 │   ↑↓ move   type the path   ⏎ enter   esc close   │
 ╰─────────────────────────────────────────────────╯
```

- `⏎` (or a click) enters the folder and refreshes the list, so you can keep
  going down: the path line follows the folder you are pointing at
- **typing** puts the cursor in the path line (the first character replaces the
  whole path, it is a path field): `⏎` goes to what it says — `~/…` and relative
  paths work — and it warns you when the folder does not exist
- a **click on the path line** drops the cursor there to edit it, and `esc`
  leaves it (a second `esc` closes the browser)
- when the browser is choosing the **path of a workspace** the hint says
  `↑↓ move   ⏎ enter   ⇥ choose`: walking around does not move the folder of the
  app, it only moves the point of the browser, and `⇥` chooses the one it is on
- `esc` closes the browser; when you end up somewhere else it says so in the
  chat and changes the path shown in the bottom bar

### Theme picker (`^g`)

The result is seen **before** choosing:

- `↑↓` and `⇞⇟` **preview** the theme across the whole interface as you move
- `⏎` leaves the one you are viewing in place
- `esc` goes back to the theme you had before opening the picker

---

## Workspaces

Every workspace has a **name**, a **color** (assigned in order from
`WORKSPACE_COLORS` in `src/state/store.js`) and a **path**: the folder of the PC
it stands for. The path is chosen when the workspace is created (or later with
`p` / *path* in the picker) and the name comes from the last segment of that
path; the folder of the app (`store.cwd`) is independent: it only changes with
`/cd`. A workspace with no path yet says so in the picker.

The tab bar only shows the chats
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
widths stay varied and the short names keep whole). There are no jumps, no
padding and no numbers: a tab is never wider than its name needs and never
shows less than **4 characters** of it. Only when not even that fits the bar
**scrolls**: it becomes a window that moves with **`<`** and **`>`** (or the
mouse wheel over the bar), and the active tab takes the leftover of the window,
so it always shows more of its name. The window starts EXACTLY where you leave
it: it never snaps back to the active tab — when the active one is out of view
the counter says which one it is (`6/23 chats · #11`). Moving the mouse over a
tab lightens it a bit more, so you see which one you are pointing at; holding
it down makes it glow, as with every other button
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

## Frontend / backend

The app is split in two halves that ONLY talk through events. The backend
knows nothing about terminals and the terminal frontend knows nothing about
AI turns:

```
 TUI (src/app.js) ──▶ BackendClient (src/backend/client.js) ──socket──▶ daemon
        ◀── events ─────────        (mirror)                   (src/backend/server.js)
                                                                       │
                                                       Backend (src/backend/index.js)
                                                             │           └──▶ store
                                                             └──▶ engine (src/ai/)
```

- **`src/backend/index.js`** — the backend. It owns the state (`store`) and
  everything that has to do with the AI: sending messages, guides, the queue,
  interrupting a turn, the token estimate, closing/forking/reverting chats and
  the demo chats. It never imports the terminal: no ANSI, no keys, no screens.
  It publishes what happens as **events**:

  | event | meaning |
  |---|---|
  | `{type:'change', reason}` | something in the state changed: repaint / push |
  | `{type:'notice', text, kind}` | a transient message for the user (a toast in the TUI) |
  | `{type:'turn', phase:'start'\|'end', chatId}` | a reply turn starts or ends |

- **`src/app.js`** — the terminal frontend. Render loop, keyboard, mouse,
  dialogs, clipboard, toasts. It subscribes with `backend.on(fn)` and turns
  every key into a backend call (`send`, `enqueue`, `sendPending`,
  `interrupt`, `closeChat`, `fork`, `revert`, `clearChat`…). Notice of the
  backend → toast of the TUI; the state is read to paint.

Both halves work in the same process (the tests do exactly that) or in
separate ones: the transport is the only difference.

## The backend in the background

The backend can also run **as a service**, so it outlives the frontend:

```bash
node bin/deca.js backend start     # starts it detached, if there is none
node bin/deca.js                  # starts the TUI: it attaches to that backend
node bin/deca.js backend status   # is it up? who answers?
node bin/deca.js backend stop     # it goes away
```

Starting the terminal is enough: the frontend starts the backend in the
background by itself if there is none. `^C` closes **this frontend** and
nothing else: the backend keeps the state in memory (no disk yet) and the
turns in course keep going. Opening `deca.js` again attaches to that very
same state.

The pieces:

- **`src/backend/server.js`** — the daemon. One `Backend` served over a UNIX
  socket (`~/.decail/decail.sock`, override with `DECAIL_SOCKET`), with the
  log in `~/.decail/decail.log`. It takes over a socket file left behind by a
  daemon that was killed without cleaning up, and refuses to start when
  another live one already owns it.
- **`src/backend/protocol.js`** — what travels: newline-delimited JSON
  (`hello`, `call`, `store`, `chat`, `set`, `shutdown` → `hello`, `res`, `ev`,
  `snapshot`). The store is serialized; dates are revived on the other side.
- **`src/backend/client.js`** — the frontend side. It exposes **exactly** what
  the App already uses from the backend, so the TUI does not change: it keeps a
  mirror of the state, paints from it and forwards every data mutation
  (`store.provider = ...`, `chat.agent = ...`, `activate`, `setTheme`, …),
  with an optimistic local apply first and the snapshot of the daemon
  confirming a moment later. **View state never travels**: scroll, selection,
  the open dialog and expanded tools stay in the frontend and survive every
  snapshot.
- **`src/backend/daemon.js`** — start / stop / status (spawn detached, ask it
  to go away, who answers).

If the daemon dies with a TUI open, the frontend says so once and keeps
trying to come back every second; when it is up again it re-attaches with one
notice. A web frontend later only needs the same protocol on the other end of
the socket (or an HTTP/WS transport in front of it): the events and the calls
are already the whole API.

`store.overlay` (the open dialog) is the only piece of UI state still living
inside the store: moving it out of there is a later, independent step.

## Talking to a real model (/connect)

Everything above answers with the **simulated engine** (`src/ai/fake.js`), which
needs no key and no network. `/connect` (`^k`) plugs a **real** provider in
without touching anything else:

```
 ╭ connect a provider ─────────────────────────── 5 ╮
 │  ❯ NVIDIA NIM             needs an API key       │
 │    Google Gemini          coming soon            │
 │    OpenRouter             coming soon            │
 │    Groq                   coming soon            │
 │    Together AI            coming soon            │
 │   ↑↓ move   ⏎ connect   d disconnect   esc close │
 ╰──────────────────────────────────────────────────╯
```

`⏎` (or a click) on **NVIDIA NIM** asks for its **API key** (masked while you
type it, paste included):

```
 ╭ NVIDIA NIM api key ──────────────────────────────╮
 │                                                 │
 │  api key: ••••••••••••••••••••••••              │
 │ get a key at build.nvidia.com — it is saved in… │
 │   ⏎ connect   esc cancel                        │
 ╰─────────────────────────────────────────────────╯
```

`⏎` **validates the key against the API itself** (asking it for its models: if
it answers, it works) and, with that same answer, **detects the models the key
can see**, which are then what the `/model` picker (`^d`) offers. The first
detected model is selected and the footer starts showing `nvidia/<model>`:
from then on every message goes over the network and the answer streams in,
chunk by chunk, exactly like the simulated one. `esc` interrupts it.

- a key that does not work is **not saved**: nothing is left behind
- `d` over a connected provider (or `/disconnect`) forgets its key and goes
  back to the local engine
- the keys live in the **vault** of the data folder (`keys.vault`), encrypted
  with AES-256-GCM and a key that only exists on this machine (`vault.key`,
  mode 600). There is no OS keychain in a terminal without dependencies, but a
  backup, a sync or a stray `cat` does not read them in the clear. The daemon
  reads the same vault, so a key typed in one frontend works for the next one
  without traveling over the socket
- with the backend in the background the turns keep running if the TUI goes
  away, and the file is read again on every turn: no restart needed

No tools yet: what travels is the history of the chat (system, assistant and
user messages), and the answer comes back as text. `src/ai/engine.js` is the
router that decides who answers (real provider with a key → the network; no
key → the simulated engine), and `src/ai/providers.js` holds the catalog, the
keys and the HTTP client: adding a provider is adding its URLs there.

## Where everything is kept (the database of the machine)

Nothing lives in the repo and nothing lives in RAM only: decail keeps its data
in the folder the **operating system** gives to applications, so it survives
reinstalls and it backs up with the rest of your data:

```
Linux    ~/.local/share/DecailCode          ($XDG_DATA_HOME moves it)
macOS    ~/Library/Application Support/DecailCode
Windows  %APPDATA%\DecailCode
```

`DECAIL_HOME=<folder>` overrides it (tests, or whoever wants it elsewhere).
Inside:

```
state.json     the SNAPSHOT: the whole state, written atomically (tmp+rename)
events.jsonl   what happened after it, one JSON per line, append-only
keys.vault     the API keys, encrypted (AES-256-GCM)
vault.key      the key of the vault: 32 bytes, mode 600, never leaves the machine
config.json    PLACEHOLDER for models and agents: written, NOT read yet
decail.sock    the socket of the daemon (DECAIL_SOCKET moves it)
decail.log     what the daemon prints
```

No dependencies and no SQLite (Node ≥ 18 does not carry one): what it is is a
**log-structured store**, which is the shape a chat history actually has. A
streamed answer is appended as its chunks (small lines); every so often the log
folds into a new snapshot and starts over, so reading is sequential and
appending is O(1) — 10 GB of chat text is 10 GB of lines. Every line carries the
schema version (`v`), so a decail of the future can read what an older one
wrote and **migrate** it: the store is made to be updated, not rewritten.

Opening decail is **replaying what the last session left**: the chats, their
messages, the workspaces and the settings come back. A chat that was in the
middle of an answer keeps its half-written text, and what had been accepted and
never answered comes back in the pending panel, to send it again. A turn does
not pretend to still be running: the process that was answering it is gone
(`busy` comes back `false`).

## Agents (/agent)

An agent is a **mode of working** (what it may touch), not a model (who
answers). `/agent` opens a picker like the workspace one, with a row per agent
and the current one marked:

```
 ╭ agents ───────────────────────────────────────── 2 ╮
 │  ❯ build   reads and writes: applies the        ✓  │
 │            changes                                 │
 │    plan    read only: proposes before touching     │
 │            anything                                │
 ╰───────────────────────────────────────────────────╯
```

`⏎` (or a click) puts it in charge; `tab` / `⇧tab` keep cycling through the
whole catalog, and `/agent build` (or `plan`) switches directly. The catalog is
`src/agents.js`: adding an agent is adding a line, and the `config.json` of the
data folder is already written with that shape for the day the file becomes the
source (today it is a placeholder: nothing reads it).

## Plugging in a real model (the engine seam)

`src/ai/fake.js` is the simulated engine and `src/ai/engine.js` the router the
backend is built with by default (it answers with the simulated one until
/connect brings a real one in). A harness of your own only needs the same shape:

```js
{ runTurn(chat, userText, ctx, token), Token }
```

- `chat` — the chat to stream into (`chat.user`, `chat.assistant`, `chat.system`)
- `ctx.emit()` — call it after every chunk; `ctx.setStatus(text, kind)` for the status line
- `token.aborted` — true when a frontend interrupted the turn

and it is handed to the backend at construction time:

```js
import { Backend } from './src/backend/index.js'
import { App } from './src/app.js'

const backend = new Backend({ engine: myHarness })
const app = new App({ backend })     // the same TUI, another engine
```

Everything else (guides, queue, tabs, render) keeps working untouched.

## Structure

```
bin/deca.js            startup and arguments (backend start|stop|status)
src/backend/index.js   BACKEND: state, turns, engine seam, events (no terminal)
src/backend/server.js  the daemon: the backend LISTENING on a UNIX socket
src/backend/client.js  the frontend side: mirror + calls over the socket
src/backend/protocol.js what travels (newline JSON) + store serializer
src/backend/daemon.js  lifecycle: start / stop / status of the daemon
src/backend/db.js      the DATABASE: snapshot + append-only log + vault of keys
src/app.js             FRONTEND (TUI): main loop, keyboard, mouse, rendering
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
src/ui/overlays.js     dialogs with scroll (themes, help, commands, providers)
src/ui/toast.js        floating notice (copied / error)
src/state/*            workspaces, chats, messages and observable store
src/state/paths.js     the data folder of the machine (per system, overridable)
src/state/config.js    the placeholder of models and agents (not read yet)
src/agents.js          the catalog of agents (build, plan...) of /agent
src/commands.js        slash commands of the terminal frontend
src/ai/fake.js         simulated reply engine (streaming, tools, diffs)
src/ai/engine.js       router: who answers each turn (real or simulated)
src/ai/providers.js    provider catalog, API keys and the HTTP clients
themes/                colors per element
scripts/               tests and debugging
```

## Notes

- No npm dependencies. Just Node ≥ 18.
- The data (chats, keys, socket) lives in the folder of the system
  (`~/.local/share/DecailCode` on Linux), not in the repo: `DECAIL_HOME` moves it.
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