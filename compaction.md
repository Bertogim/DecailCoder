# compaction.md — pending work

State: task 1 (the interrupted one) is **done**. Last commit `HEAD`,
**103/103 interaction tests pass** (`node scripts/test.js`).

The whole app (code, UI strings, README, tests) is in English. Keep it that way:
new strings go in English too.

---

## 1. DONE — "config buttons": holdable + perfectly clickable + hover-as-selected

Scope chosen by the user: **every button of the app** — bottom chips
(model / mode), the tab bar buttons (`<` `>` `+`), the pending window buttons
(`⧉` `✓` `✗`) and the tabs. All of them have, on top of working clicks:

- **hover** = marked as if it were selected (so it feels responsive)
- **hold** = glow while held (release = click on the chips)

How it is implemented (follow the same pattern for anything new):

- `src/app.js`: `this.hoverBtn` / `this.heldBtn` / `this.clickChip` on top of
  the existing `hoverTab` / `hoverMsgId` / `heldMsgId`. `hitButton(x, y)`
  (footer chips + pending buttons) and `hitTabbar(x, y)` (tabs + `<` `>` `+`).
  `onHover()` feeds `hoverBtn`; a left press sets `heldBtn` (the wheel does NOT
  press: it has no release) and, on the chips only, `clickChip`: the action
  fires on the release over the same chip (`chipClick()` → `openModelPicker()` /
  `toggleAgent()`), like the menu of the own message boxes.
- `src/ui/status.js`: `renderFooter()` now **returns the click zones**
  (`this.footerZones`, ids `model` / `mode`) and paints the hover/hold mood of
  each chip.
- `src/ui/tabbar.js`: `renderTabbar()` receives `heldTabId`; `<` `>` `+` have
  hover (the `+` did not have it) and hold, tabs glow brighter while held.
- `src/ui/messages.js`: `titleRow()` / `hintRow()` take a `mood`
  (0 normal · 1 hover · 2 held): `⧉` `✓` `✗` light up.
- `src/core/ansi.js`: `buttonMood(t, mood)` returns the theme-native style of
  each state (`button.hoverBg/hoverFg`, `palette.selectedBg/selected`), so the
  buttons look right on the light theme too; `luminance()` / `readableOn()` keep
  the held glyph readable over any backdrop.
- Tests in `scripts/test.js` (5 new): footer zones, chip hover/hold/click,
  wheel-does-not-press, `+` hover, tab hold, `<` `>` hold + keep scrolling,
  `⧉`/`✓`/`✗` hover.

---

## 2. Other pending items from the session

- Nothing else from the interrupted session. The backlog of `things.md`
  (workspace editing + autocomplete, middle click closes a tab, tab
  enumeration, resizable tabs) is **not** part of this task: it is still open
  if the user asks for it.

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