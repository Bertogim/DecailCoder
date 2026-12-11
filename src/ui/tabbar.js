// ---------------------------------------------------------------------------
// tabbar.js — top bar: workspace name + chat tabs
//
// Every workspace has its own color (themes/*.js -> the `workspace` block).
// Tabs sit glued together, with no boxes nor symbols between them: what
// separates them is the tint change (even brighter, odd more muted).
//
// When there are more chats than fit, the bar SHRINKS them little by little
// (browser style, down to 4 characters of name per tab) and, if even that does
// not fit, it enters SCROLL MODE: the bar becomes a window around the active
// tab with < > buttons on the sides to move it (the mouse wheel over the bar
// works too) and the counter switches to "shown/total". There are NO numbers on
// the tabs at any point: a tab always shows its name. Moving the mouse over a
// tab lightens it.
// ---------------------------------------------------------------------------

import { truncate, strWidth } from '../core/text.js'
import { BOX, mixHex, readableOn } from '../core/ansi.js'

/**
 * Characters of name that a tab always shows, however tight things get: the
 * ultimate floor of the bar. Below that it does not shrink any more, it
 * scrolls.
 */
const MIN_TITLE = 4
/** Width of a tab at the floor: the title + 1 space of margin on each side */
const MIN_TAB = MIN_TITLE + 2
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

/**
 * Decides which tabs are drawn and with what width.
 * `offset` = first tab of the window (to scroll with < >): the window starts
 * EXACTLY there, so every press moves it one tab and it never snaps back.
 * `keepActive` = the visible tab has just changed: the window slides until the
 * active one is in view (the scroll of the user wins from then on).
 * Returns { shown:[{chat, title, w, active, indice}], hiddenLeft, hiddenRight, scroll, start, end }
 * (`scroll` = the bar scrolls: what does not fit is reached with < > / the wheel)
 */
export function planTabs(chats, activoId, budget, offset = 0, keepActive = false) {
  // desired width of each one (title + 1 space of margin on each side).
  // The titles carry no enumeration anywhere: numbers were tried as a last
  // resort and 4 characters of the name say more, so they are gone.
  const wanted = chats.map((chat, i) => {
    const title = truncate(chat.title, MAX_TAB)
    return {
      chat,
      original: chat.title,
      title,
      w: strWidth(title) + 2,
      active: chat.id === activoId,
      indice: i,
    }
  })

  const n = wanted.length
  const totalWanted = wanted.reduce((s, t) => s + t.w, 0)
  const activeIdx = wanted.findIndex((t) => t.active)
  if (totalWanted <= budget) {
    return { shown: wanted, hiddenLeft: 0, hiddenRight: 0, scroll: false, start: 0, end: n - 1 }
  }

  // --- gradual shrink (browser style) ---------------------------------------
  // Each tab starts at its NATURAL width (its name + margins, capped at
  // MAX_TAB). When they do not all fit, they give up proportionally: the long
  // names lose more than the short ones (so the widths stay varied and the
  // short names keep whole), never padded with empty width and never below
  // MIN_TAB. Only when not even MIN_TAB per tab fits the bar starts scrolling,
  // so it never jumps from "everything fits" to a moving window.
  const widths = wanted.map((t) =>
    Math.min(t.w, Math.max(MIN_TAB, Math.round((t.w * budget) / totalWanted))),
  )
  let total = widths.reduce((sum, w) => sum + w, 0)
  // the mins may not have been enough: the widest keeps giving up one column
  // at a time (little by little) until everything fits
  while (total > budget) {
    let wide = 0
    for (let i = 1; i < widths.length; i++) if (widths[i] > widths[wide]) wide = i
    if (widths[wide] <= MIN_TAB) break // nobody can give up more
    widths[wide]--
    total--
  }
  if (total <= budget) {
    const shown = wanted.map((t, i) => ({
      ...t,
      w: widths[i],
      title: truncate(t.title, Math.max(1, widths[i] - 2)),
    }))
    return { shown, hiddenLeft: 0, hiddenRight: 0, scroll: false, start: 0, end: n - 1 }
  }

  // --- scroll mode: the bar becomes a window, scrollable with < > ------------
  // No numbers: at the floor every tab keeps MIN_TITLE characters of its name
  // and the ones that do not fit are reached by scrolling. The window starts
  // EXACTLY at `offset` and only grows to the right: every press of < > moves
  // it one tab and it NEVER snaps back to the active one (when the active tab
  // is not in view the counter says which one it is).
  // width of a tab at the floor: never wider than its name needs (a 2-letter
  // title is not padded just to reach MIN_TAB)
  const minW = (t) => Math.min(t.w, MIN_TAB)
  const usable = Math.max(MIN_TAB, budget - 4) // 4 = the two buttons
  const ventana = (ini) => {
    let s = Math.max(0, Math.min(ini, n - 1))
    let e = s
    let u = minW(wanted[s])
    while (e < n - 1 && u + minW(wanted[e + 1]) <= usable) {
      e++
      u += minW(wanted[e])
    }
    return { start: s, end: e, used: u }
  }

  let win = ventana(offset || 0)
  if (keepActive) {
    // the visible tab has just changed: make sure it is in the window even on
    // a very narrow screen, and with room to spare pull in the tabs before it,
    // so switching tabs also shows their context. From then on the scroll is
    // the user's (tabAuto in the store): < > move it one tab at a time.
    if (activeIdx > win.end) {
      const size = win.end - win.start + 1
      win = ventana(activeIdx - size + 1)
    }
    while (win.start > 0 && win.used + minW(wanted[win.start - 1]) <= usable) {
      win.start--
      win.used += minW(wanted[win.start])
    }
  }
  const { start, end, used } = win

  const shown = []
  for (let i = start; i <= end; i++) {
    const t = wanted[i]
    const floor = minW(t)
    if (i !== activeIdx) {
      shown.push({ ...t, title: truncate(t.title, Math.max(1, floor - 2)), w: floor })
      continue
    }
    // the active one takes whatever the window has left over: more letters of
    // its name (it is the one you are looking at), but never past what it
    // needs and never below the floor
    const need = Math.min(MAX_TAB, t.w)
    const spare = Math.max(floor, usable - (used - floor))
    const w = Math.max(floor, Math.min(need, spare))
    shown.push({ ...t, title: truncate(t.title, Math.max(1, w - 2)), w })
  }

  return {
    shown,
    hiddenLeft: start,
    hiddenRight: n - 1 - end,
    scroll: true,
    start,
    end,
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

  // --- workspace name (replaces the "chats" label): it is a BUTTON, it opens
  // the workspace picker, so it also reacts to the mouse like the rest
  const wsName = truncate(ws.name, 18)
  const wsHovered = hoverId === '__ws__'
  const wsHeld = heldId === '__ws__'
  const wsBg = wsHeld ? mixHex(T.bg, accent, HOLD_BG) : T.bg
  const wsW = strWidth(wsName) + 2
  if (wsHeld) screen.fill(col, y, wsW, 1, { bg: wsBg })
  const wsFg = wsHeld ? heldFg(wsBg, accent) : wsHovered ? accent : t.workspace.name
  screen.text(col, y, t.glyphs.workspace + ' ', { fg: accent, bg: wsBg, bold: true }, 2)
  screen.text(col + 2, y, wsName, { fg: wsFg, bg: wsBg, bold: true }, 18)
  zones.push({ chatId: '__ws__', x: col, w: wsW })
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
    if (!p.scroll || p.shown.length >= n) return `${n} ${n === 1 ? 'chat' : 'chats'}`
    // when the active one is not in the window (the user scrolled away), the
    // counter says which one it is: nothing snaps back to it
    const activeOut = !p.shown.some((t) => t.active)
    const idx = chats.findIndex((c) => c.id === store.activeId)
    const tag = activeOut && idx >= 0 ? ` · #${idx + 1}` : ''
    return `${p.shown.length}/${n} chats${tag}`
  }

  let budget = Math.max(MIN_TAB * 2, w - col)
  let plan = planTabs(chats, store.activeId, budget, store.tabOffset || 0, store.tabAuto)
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
    plan = planTabs(chats, store.activeId, budget, store.tabOffset || 0, store.tabAuto)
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
      plan = planTabs(chats, store.activeId, budget, store.tabOffset || 0, store.tabAuto)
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