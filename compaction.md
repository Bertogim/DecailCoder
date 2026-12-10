# compaction.md — pending work

State: everything below is **not done**. Last commit `9d5f881`, tree clean,
**97/97 interaction tests pass** (`node scripts/test.js`).

The whole app (code, UI strings, README, tests) is in English. Keep it that way:
new strings go in English too.

---

## 1. INTERRUPTED — "config buttons": holdable + perfectly clickable + hover-as-selected

**This is the task to retake first.** It was interrupted right when I was about
to ask which buttons it covers, so the scope is still open. The last question
asked was:

> ¿A qué "botones de config" te refieres?
> 1. **The bottom chips: model and mode** *(recommended)* — the provider/model
>    chip and the build/plan chip of the bottom bar: hover = highlighted as if
>    selected, hold = pressed state, reliable click (model opens the picker,
>    mode toggles build/plan).
> 2. **Also the tab bar buttons (`<` `>` `+`)** — same treatment on top.
> 3. **Every button of the app** — bottom chips, `<` `>` `+`, the pending
>    window buttons (`⧉` `✓` `✗`) and the tabs: all with hover highlight, hold
>    state and reliable clicks.

**Ask the user which scope (1, 2 or 3) before writing code.**

### Current state (verified)

| element | clickable | hover highlight | hold state |
|---|---|---|---|
| tabs | yes | **yes** (lightens) | no |
| `<` `>` (tab window) | yes | **yes** | no |
| `+` (new tab) | yes | **no** | no |
| bottom chips (model / mode) | **NO — no click zones at all** | no | no |
| pending windows: `⧉` `✓` `✗` | yes | **no** | no |
| pending window rows | yes (`send now`) | no | no |
| own message boxes | yes (menu) | **yes** (glow) | **yes** (brighter glow) |
| overlay / popup rows | yes | no (they show the keyboard-selected row) | no |

### Implementation notes

- Mouse hover needs *any-motion*: already enabled (`ESC[?1003h` in
  `core/ansi.js`), and `keys.js` already reports `move` (no button) vs `drag`.
- Follow the pattern that already exists: `app.hoverTab` / `app.hoverMsgId` /
  `app.heldMsgId` + `onHover()` in `src/app.js`, and the `glow` parameter of
  `renderUserMessage` in `src/ui/messages.js` (level 1 = hover, 2 = held).
- The bottom bar is `layout.footer`; `renderFooter(screen, t, rect, state)` in
  `src/ui/status.js` draws the two chips with `chip()`. It returns nothing
  today: make it return click zones (like `renderTabbar` returns `tabZones`),
  store them (`this.footerZones`) and handle clicks in `onMouse` **before** the
  message-selection branch.
- Suggested actions: model chip → `openModelPicker()`, mode chip →
  `toggleAgent()`. Both exist already.
- Hold state: `heldMsgId`-style — set on mouse `down` over the button, clear on
  `up`, render a "pressed" style while set.
- New tests in `scripts/test.js` (footer zones, hover, hold, click) — the suite
  is the contract, keep it green and grow it.
- Update `README.md` (controls table + the footer description) when done.

---

## 2. Other pending items from the session

- Nothing else was requested and left unfinished. Everything before this task
  (tabs `<`/`>`, CTRL+T/CTRL+G, guide vs queue, merge, stacked notices, message
  menu revert/fork/copy, input word wrap, CTRL+J removal, English translation,
  footer chip colors, the two pending windows) is **committed and pushed**.

---

## 3. Known issues / small debt (not requested, worth keeping in mind)

- **Abort leaves sent-but-unanswered messages**: if the user hits `esc` while a
  turn runs, messages already flushed into the history stay unanswered until the
  next user action kicks `dispatchNext()` again. This is deliberate ("esc
  releases nothing"), but the UI never says they are still owed a reply.
- **Keyboard `esc` inside merge mode** cancels the merge, which is correct, but
  there is no visual hint that merge mode is armed beyond the checkboxes.
- **The demo chat now scrolls**: the first own-message box can start off-screen,
  so tests that click it must first scroll to the top of the history
  (`app.store.active.scroll = app.msgRender.maxScroll`). Any new test that
  targets a message box needs the same treatment.
- **Long English strings** in the simulated replies made the seeded demo chat
  taller; keep an eye on tests that assert on exact screen rows.
- `renderToast()` in `src/ui/toast.js` is only a compatibility wrapper nobody
  calls; `footerFits()` in `src/ui/status.js` is unused. Both are dead code.
- The `+` button falls off the tab bar before the counter on very narrow
  terminals (deliberate: the counter wins).