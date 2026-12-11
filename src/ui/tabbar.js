// ---------------------------------------------------------------------------
// tabbar.js — top bar: workspace name + chat tabs
//
// Every workspace has its own color (themes/*.js -> the `workspace` block).
// Tabs sit glued together, with no boxes nor symbols between them: what
// separates them is the tint change (even brighter, odd more muted).
//
// When there are more chats than fit, the bar enters COMPACT MODE: it shows a
// window around the active one, with < > buttons on the sides to scroll it
// (the mouse wheel over the bar works too), and the counter switches to
// "shown/total". Moving the mouse over a tab lightens it.
// ---------------------------------------------------------------------------

import { truncate, strWidth } from '../core/text.js'
import { BOX, mixHex, readableOn } from '../core/ansi.js'

/** Minimum width of a compact tab (just the number) */
const MIN_TAB = 3
/** Maximum width of a tab title */
const MAX_TAB = 26
/** Buttons that scroll the tab window */
const PREV = '<'
const NEXT = '>'
/** How much a tab (or a button) lightens on hover */
const HOVER_DIM = 0.35
/** How much EXTRA it lightens while it is held down (glow) */
const HOLD_DIM = 0.3
/** Backdrop of a held button (accent over the bar background) */
const HOLD_BG = 0.35
/** Held glyph: it glows on dark themes and deepens on light ones */
const heldFg = (bg, accent) => readableOn(bg, accent)

/** Width of a compact tab: number + margin */
const numW = (i) => Math.max(MIN_TAB, strWidth(String(i + 1)) + 2)

/**
 * Decides which tabs are drawn and with what width.
 * `offset` = first tab of the window (to scroll with < >).
 * Returns { shown:[{chat, title, w, active, indice}], hiddenLeft, hiddenRight, compacto, start, end }
 */
export function planTabs(chats, activoId, budget, offset = 0) {
  // desired width of each one (title + 1 space of margin on each side)
  const wanted = chats.map((chat, i) => {
    const num = i < 9 ? String(i + 1) : ''
    const original = num && strWidth(chat.title) + 3 <= MAX_TAB ? `${num}. ${chat.title}` : chat.title
    return {
      chat,
      original,
      title: truncate(original, MAX_TAB),
      w: strWidth(truncate(original, MAX_TAB)) + 2,
      active: chat.id === activoId,
      indice: i,
    }
  })

  const n = wanted.length
  const totalWanted = wanted.reduce((s, t) => s + t.w, 0)
  const activeIdx = wanted.findIndex((t) => t.active)
  if (totalWanted <= budget) {
    return { shown: wanted, hiddenLeft: 0, hiddenRight: 0, compacto: false, start: 0, end: n - 1 }
  }

  // compact mode: the window starts at `offset` and grows first to the right
  // and then to the left with whatever is left. The active one keeps the
  // remaining space.
  const usable = Math.max(MIN_TAB * 2, budget - 4) // 4 = the two buttons
  const crecer = (ini) => {
    let s = ini
    let e = s
    let used = numW(s)
    while (e < n - 1 && used + numW(e + 1) <= usable) {
      e++
      used += numW(e)
    }
    while (s > 0 && used + numW(s - 1) <= usable) {
      s--
      used += numW(s)
    }
    return { start: s, end: e, used }
  }

  let start = Math.max(0, Math.min(offset || 0, n - 1))
  let window = crecer(start)
  // the window tried to reach the active tab and it did not fit (very narrow
  // screen): it jumps to it, you always see which tab you are on. If the user
  // scrolled past it on purpose, it is not forced.
  if (activeIdx > window.end && start <= activeIdx) {
    start = activeIdx
    window = crecer(start)
  }
  const { end } = window
  const used = window.used

  const shown = []
  for (let i = window.start; i <= end; i++) {
    const t = wanted[i]
    if (i !== activeIdx) {
      const num = String(i + 1)
      shown.push({ ...t, title: num, w: numW(i) })
      continue
    }
    // the active one keeps the space the others did not use (it never goes
    // past the usable width: if it does not fit, the title is truncated)
    const spare = usable - (used - numW(i))
    const w = Math.max(MIN_TAB, Math.min(usable, Math.min(MAX_TAB, numW(i) + Math.max(0, spare))))
    // in compact mode every tab shows its number, the active one included, so
    // it does not hurt to remember which it is (titles from 9 on do not carry
    // it, because 1…9 are the keyboard shortcuts)
    const original = i < 9 ? t.original : `${i + 1}. ${t.chat.title}`
    shown.push({ ...t, title: truncate(original, w - 2), w })
  }

  return {
    shown,
    hiddenLeft: window.start,
    hiddenRight: n - 1 - window.end,
    compacto: true,
    start: window.start,
    end: window.end,
  }
}

/**
 * Draws the tab bar.
 * @param {object} extra {spinnerFrame, hoverTabId, heldTabId} hoverTabId = chatId
 *   under the mouse (or '__prev__' / '__next__' / '__new__' for the buttons);
 *   heldTabId = the one being held down (it glows brighter)
 * @returns {Array<{chatId, x, w}>} clickable zones (for the mouse)
 */
export function renderTabbar(screen, t, rect, store, extra = {}) {
  const { x, y, w } = rect
  const T = t.tabbar
  screen.fill(x, y, w, 1, { bg: T.bg })

  const chats = store.activeChats
  const ws = store.workspace || { name: 'no ws', color: T.label }
  const accent = ws.color
  const zones = []
  const hoverId = extra.hoverTabId || null
  const heldId = extra.heldTabId || null

  let col = 1

  // --- workspace name (replaces the "chats" label) -----------------------
  const wsName = truncate(ws.name, 18)
  screen.text(col, y, t.glyphs.workspace + ' ', { fg: accent, bg: T.bg, bold: true }, 2)
  screen.text(col + 2, y, wsName, { fg: t.workspace.name, bg: T.bg, bold: true }, 18)
  // side separator, with a single space character on each side
  const afterName = col + 2 + strWidth(wsName)
  screen.text(afterName, y, ' ' + BOX.rounded.v + ' ', { fg: T.separator, bg: T.bg }, 3)
  col = afterName + 3

  // --- tabs ---------------------------------------------------------------
  // The width for the tabs is whatever is left after the workspace name and
  // what is drawn on the right: < > buttons, "+" button, counter. Since the
  // counter depends on how many tabs are visible (and that on the width), it
  // is recomputed until everything truly fits on screen.
  const counterLabel = (p) => {
    const n = chats.length
    if (!n) return ''
    // it only shows shown/total when something is actually missing
    return p.compacto && p.shown.length < n
      ? `${p.shown.length}/${n} chats`
      : `${n} ${n === 1 ? 'chat' : 'chats'}`
  }

  let budget = Math.max(MIN_TAB * 2, w - col)
  let plan = planTabs(chats, store.activeId, budget, store.tabOffset || 0)
  let counter = counterLabel(plan)
  for (let i = 0; i < 8; i++) {
    const extras =
      (plan.hiddenLeft > 0 ? 2 : 0) +
      (plan.hiddenRight > 0 ? 2 : 0) +
      2 + // spacing before the "+" and the button itself
      strWidth(counter) +
      4 // margen del counter
    const candidate = Math.max(MIN_TAB * 2, w - col - extras)
    if (candidate === budget) break // fixed point: it already fits exactly
    budget = candidate
    plan = planTabs(chats, store.activeId, budget, store.tabOffset || 0)
    counter = counterLabel(plan)
  }
  // final guarantee: if the rounds above overflowed, trim once more so nothing
  // falls off the screen
  {
    const extras =
      (plan.hiddenLeft > 0 ? 2 : 0) +
      (plan.hiddenRight > 0 ? 2 : 0) +
      2 +
      strWidth(counter) +
      4
    const trimmed = Math.max(MIN_TAB * 2, w - col - extras)
    if (trimmed < budget) {
      budget = trimmed
      plan = planTabs(chats, store.activeId, budget, store.tabOffset || 0)
      counter = counterLabel(plan)
    }
  }

  // --- < button (there are hidden tabs on the left) ------------------------
  if (plan.start > 0) {
    const hovered = hoverId === '__prev__'
    const held = heldId === '__prev__'
    // held down: backdrop of accent and glow, like a pressed button
    const btnBg = held ? mixHex(T.bg, accent, HOLD_BG) : T.bg
    screen.text(
      col,
      y,
      PREV,
      { fg: held ? heldFg(btnBg, accent) : hovered ? accent : t.workspace.label, bg: btnBg, bold: hovered || held },
      1,
    )
    zones.push({ chatId: '__prev__', x: col, w: 1 })
    col += 2
  }

  for (const tab of plan.shown) {
    const baseDim = tab.active
      ? t.workspace.activeDim
      : tab.indice % 2 === 0
        ? t.workspace.evenDim
        : t.workspace.oddDim
    // when the mouse passes over it, the tab lightens a bit more; holding it
    // down lightens it even more (glow), as if it were selected
    const hovered = tab.chat.id === hoverId
    const held = tab.chat.id === heldId
    const dim = hovered ? Math.max(0.2, baseDim - HOVER_DIM) : baseDim
    const bg = mixHex(accent, T.bg, held ? Math.max(0.15, dim - HOLD_DIM) : dim)

    const style = tab.active
      ? { fg: held ? heldFg(bg, accent) : accent, bg, bold: true }
      : held
        ? { fg: heldFg(bg, accent), bg, bold: true }
        : hovered
          ? { fg: t.workspace.name, bg, bold: true }
          : { fg: t.tab.fg, bg }

    const glyph =
      tab.chat.busy && !tab.active && extra.spinnerFrame !== undefined
        ? t.glyphs.spinner[extra.spinnerFrame % t.glyphs.spinner.length] + ' '
        : ''

    zones.push({ chatId: tab.chat.id, x: col, w: tab.w })
    screen.fill(col, y, tab.w, 1, { bg })
    screen.text(col + 1, y, glyph + tab.title, glyph ? { fg: t.tabBusy.fg, bg, bold: true } : style, tab.w - 1)
    col += tab.w
  }

  // --- > button (there are tabs remaining on the right) --------------------
  if (plan.end < chats.length - 1) {
    const hovered = hoverId === '__next__'
    const held = heldId === '__next__'
    const btnBg = held ? mixHex(T.bg, accent, HOLD_BG) : T.bg
    screen.text(
      col,
      y,
      NEXT,
      { fg: held ? heldFg(btnBg, accent) : hovered ? accent : t.workspace.label, bg: btnBg, bold: hovered || held },
      1,
    )
    zones.push({ chatId: '__next__', x: col, w: 1 })
    col += 2
  }

  // --- counter on the right (discreet) -------------------------------------
  // on a very narrow screen the counter wins: it is drawn only if it does not
  // overlap the tabs, and the "+" falls off before it (CTRL+T opens a chat)
  const cntX = counter ? w - strWidth(counter) - 3 : -1
  const plusX = col + 1
  // the "+" also reacts to the mouse: hover = accent, held = pressed backdrop
  const plusHovered = hoverId === '__new__'
  const plusHeld = heldId === '__new__'
  const plusBg = plusHeld ? mixHex(T.bg, accent, HOLD_BG) : T.bg
  const plusStyle = {
    fg: plusHeld ? heldFg(plusBg, accent) : plusHovered ? accent : t.tabPlus.fg,
    bg: plusBg,
    bold: plusHovered || plusHeld,
  }
  const drawPlus = () => {
    if (plusHeld) screen.fill(plusX, y, 1, 1, { bg: mixHex(T.bg, accent, 0.35) })
    screen.text(plusX, y, t.glyphs.plus, plusStyle, 1)
  }
  if (counter && cntX >= plusX + 1) {
    drawPlus()
    zones.push({ chatId: '__new__', x: plusX, w: 1 })
    screen.text(cntX, y, counter, { fg: t.workspace.label, bg: T.bg }, strWidth(counter) + 1)
  } else if (counter && cntX >= col) {
    screen.text(cntX, y, counter, { fg: t.workspace.label, bg: T.bg }, strWidth(counter) + 1)
  } else {
    // no room for the counter: the "+" keeps whatever there is
    drawPlus()
    zones.push({ chatId: '__new__', x: plusX, w: 1 })
  }

  // the real window may have been adjusted: it is kept for the < > buttons
  store.tabOffset = plan.start

  return zones
}

/** Separator line under the tabs */
export function renderSeparator(screen, t, rect) {
  const { x, y, w } = rect
  screen.fill(x, y, w, 1, { bg: t.base.bg })
  screen.text(x, y, BOX.rounded.h.repeat(w), { fg: t.separator.fg, bg: t.base.bg }, w)
}