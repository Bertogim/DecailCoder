// ---------------------------------------------------------------------------
// tabbar.js — barra superior: nombre del workspace + pestañas de chats
//
// Cada workspace tiene un color propio (themes/*.js → bloque `workspace`).
// Las pestañas se tiñen con ese color alternando brillo: par = más brillante,
// impar = más apagado. Así se distinguen los chats de un vistazo.
// ---------------------------------------------------------------------------

import { truncate, strWidth, padRight } from '../core/text.js'
import { BOX, mixHex } from '../core/ansi.js'
import { fmtTime } from '../state/chat.js'

/**
 * Dibuja la barra de pestañas.
 * @returns {Array<{chatId, x, w}>} zonas clicables (para el ratón)
 */
export function renderTabbar(screen, t, rect, store, extra = {}) {
  const { x, y, w } = rect
  const T = t.tabbar
  screen.fill(x, y, w, 1, { bg: T.bg })

  const chats = store.activeChats
  const ws = store.workspace || { name: 'sin ws', color: T.label }
  const accent = ws.color
  const zones = []

  let col = 1

  // --- nombre del workspace (sustituye a la etiqueta "chats") -------------
  const wsName = truncate(ws.name, 18)
  screen.text(col, y, t.glyphs.workspace + ' ', { fg: accent, bg: T.bg, bold: true }, 2)
  screen.text(col + 2, y, wsName, { fg: t.workspace.name, bg: T.bg, bold: true }, 18)
  screen.text(col + 2 + strWidth(wsName), y, ' ' + BOX.rounded.v + ' ', { fg: T.separator, bg: T.bg }, 3)
  col += strWidth(wsName) + 6

  // --- pestañas -----------------------------------------------------------
  for (let i = 0; i < chats.length; i++) {
    const chat = chats[i]
    const active = chat.id === store.activeId
    const running = chat.busy && !active
    const num = i < 9 ? String(i + 1) : ''

    // par = más brillante, impar = más apagado (sobre el color del workspace)
    const bg = active
      ? mixHex(accent, t.tabActive.bg, 0.1)
      : i % 2 === 0
        ? mixHex(accent, T.bg, t.workspace.evenDim)
        : mixHex(accent, T.bg, t.workspace.oddDim)

    const fg = active ? t.tabActive.fg : t.tab.fg
    const style = { fg, bg, bold: active }

    const maxW = Math.max(5, Math.min(26, w - col - 6))
    const rawTitle = num && strWidth(chat.title) + 3 <= maxW ? `${num}. ${chat.title}` : chat.title
    const title = truncate(rawTitle, maxW)
    const tabW = strWidth(title) + 2

    const glyph = running && extra.spinnerFrame !== undefined
      ? t.glyphs.spinner[extra.spinnerFrame % t.glyphs.spinner.length] + ' '
      : ''

    zones.push({ chatId: chat.id, x: col, w: tabW })

    screen.text(col, y, BOX.rounded.tl, { fg: bg, bg: T.bg })
    screen.fill(col + 1, y, tabW - 2, 1, { bg })
    screen.text(col + 1, y, glyph + title, glyph ? { fg: t.tabBusy.fg, bg, bold: true } : style)
    screen.text(col + tabW - 1, y, BOX.rounded.tr, { fg: bg, bg: T.bg })

    col += tabW
    if (i < chats.length - 1) {
      screen.text(col, y, ' ', { bg: T.bg }, 1)
      col += 1
    }
  }

  // --- botón "+" ----------------------------------------------------------
  col += 1
  screen.text(col, y, t.glyphs.plus, { fg: t.tabPlus.fg, bg: T.bg })
  zones.push({ chatId: '__new__', x: col, w: 1 })

  // --- contador a la derecha (discreto) -----------------------------------
  if (chats.length) {
    const label = `${chats.length} ${chats.length === 1 ? 'chat' : 'chats'}`
    screen.text(w - strWidth(label) - 2, y, label, { fg: t.workspace.label, bg: T.bg }, strWidth(label) + 1)
  }

  return zones
}

/** Línea separadora bajo las pestañas */
export function renderSeparator(screen, t, rect) {
  const { x, y, w } = rect
  screen.fill(x, y, w, 1, { bg: t.base.bg })
  screen.text(x, y, BOX.rounded.h.repeat(w), { fg: t.separator.fg, bg: t.base.bg }, w)
}