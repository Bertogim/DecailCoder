// ---------------------------------------------------------------------------
// tabbar.js — barra superior: nombre del workspace + pestañas de chats
//
// Cada workspace tiene un color propio (themes/*.js → bloque `workspace`).
// Las pestañas van pegadas, sin cajas ni símbolos entre ellas: lo que las
// delimita es el cambio de tinte (par más brillante, impar más apagada).
// ---------------------------------------------------------------------------

import { truncate, strWidth } from '../core/text.js'
import { BOX, mixHex } from '../core/ansi.js'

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
  // separador lateral, con un solo carácter de espacio a cada lado
  const trasNombre = col + 2 + strWidth(wsName)
  screen.text(trasNombre, y, ' ' + BOX.rounded.v + ' ', { fg: T.separator, bg: T.bg }, 3)
  col = trasNombre + 3

  // --- pestañas -----------------------------------------------------------
  // Fondo suave: un tinte del color del workspace sobre el fondo de la barra
  // (nunca un bloque saturado). Sin cajas ni símbolos entre ellas.
  for (let i = 0; i < chats.length; i++) {
    const chat = chats[i]
    const active = chat.id === store.activeId
    const running = chat.busy && !active
    const num = i < 9 ? String(i + 1) : ''

    const dim = active
      ? t.workspace.activeDim
      : i % 2 === 0
        ? t.workspace.evenDim
        : t.workspace.oddDim
    const bg = mixHex(accent, T.bg, dim)

    const style = active
      ? { fg: accent, bg, bold: true }
      : { fg: t.tab.fg, bg }

    const maxW = Math.max(5, Math.min(26, w - col - 6))
    const rawTitle = num && strWidth(chat.title) + 3 <= maxW ? `${num}. ${chat.title}` : chat.title
    const title = truncate(rawTitle, maxW)
    const tabW = strWidth(title) + 2 // 1 espacio de margen a cada lado

    const glyph = running && extra.spinnerFrame !== undefined
      ? t.glyphs.spinner[extra.spinnerFrame % t.glyphs.spinner.length] + ' '
      : ''

    zones.push({ chatId: chat.id, x: col, w: tabW })

    screen.fill(col, y, tabW, 1, { bg })
    screen.text(col + 1, y, glyph + title, glyph ? { fg: t.tabBusy.fg, bg, bold: true } : style, tabW - 1)

    col += tabW
  }

  // --- botón "+" (con 1 carácter de separación de las pestañas) -------------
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