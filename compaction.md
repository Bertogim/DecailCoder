# compaction.md — pending work

State: task 1 AND the whole `things.md` backlog are **done**. Tree clean at
`HEAD`, **113/113 interaction tests pass** (`node scripts/test.js`).

The whole app (code, UI strings, README, tests) is in English. Keep it that way:
new strings go in English too.

---

## 1. DONE — "config buttons": holdable + perfectly clickable + hover-as-selected

Every button of the app (bottom chips, `<` `>` `+`, `⧉` `✓` `✗`, tabs) has:
hover = marked as selected, hold = glow, reliable click. Colors come from the
theme blocks `button.hoverBg/hoverFg` + `palette.selectedBg/selected`
(`buttonMood()` in `src/core/ansi.js`), so dark and light themes both work.

## 2. DONE — the `things.md` backlog

- **Workspaces editable** (`/workspace`): `r` rename (inline editor in
  `overlays.js` type `ws-rename`), `c` color (palette picker `ws-colors`),
  `x` close (only empty, never the last one); the same three options with a
  **right click** as a menu (`ws-actions`). `store.js` gained `slug()`,
  `findWorkspace()`, `renameWorkspace()`, `setWorkspaceColor()`,
  `deleteWorkspace()`.
- **`/workspace be` autocompletes**: the popup suggests the workspaces that
  contain the partial (`updatePopup()`, kind `ws-names`) and a unique prefix
  switches instead of creating. `commandFor()` in `app.js` decides whether a
  completed command runs (a label with `<placeholder>` still waits for its
  argument).
- **Middle click on a tab closes it** (`closeChatById`, never the last one;
  its pending messages go out with it).
- **No more `1.` enumeration** in the tab titles: the numbers only appear in
  compact mode, where they are the clickable label. The digits `1…9` always
  write in the box: the jump is `ALT+1…9`.
- **Tabs shrink like a browser**: `planTabs()` starts each tab at the width of
  its name (capped at `MAX_TAB`) and gives up proportionally when they do not
  fit (minimum `MIN_TITLE` = 6): varied widths, short names keep whole, no
  padding to fill the bar. Only when not even the minimum fits does the bar go
  compact. Reported mid-session ("before shrinking it jumped to compact all at
  once"): fixed with this continuum (it used to jump from fits to numbers).
- **`<` `>` scroll freely**: the compact window starts EXACTLY at `tabOffset`
  and never snaps back to the active tab. `store.tabAuto` keeps the "follow the
  visible tab" behavior only until the user scrolls (`scrollTabs` turns it off),
  and `planTabs(..., keepActive)` slides the window ONCE when the visible tab
  changes on a very narrow screen. When the active tab is out of view the
  counter says `shown/total · #n`.
- **guides/queue verified** (the semantics of `things.md` were already right):
  guides all go out at once with a tool result or at the end of the turn
  (`flushHints`), queued ones one by one (`onTurnEnd`), nothing goes out on
  `esc`, only the queue merges. New test: several guides at once.
- **`CTRL+⏎` fix**: the app negotiates xterm `modifyOtherKeys` (`ESC[>4;2m`)
  but the parser did not understand its form `CSI 27;mod;code~`, so on those
  terminals the modifier was lost and it looked like a plain `⏎` (guide).
  `keys.js` now reads it: `CTRL+⏎` queues in both protocols (test with both).

---

## 3. Known issues / small debt (not requested, worth keeping in mind)

- **Abort leaves sent-but-unanswered messages**: if the user hits `esc` while a
  turn runs, messages already flushed into the history stay unanswered until
  the next user action kicks `dispatchNext()` again. This is deliberate ("esc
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
- Some terminals cannot tell `CTRL+⏎` from `⏎` at all (they send a plain `\r`
  when the keyboard protocol is refused): there the message is a guide and
  nothing can be done from the app.