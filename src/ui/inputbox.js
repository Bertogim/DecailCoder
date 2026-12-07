// ---------------------------------------------------------------------------
// inputbox.js — caja de entrada multi-línea + popup de autocompletado
// ---------------------------------------------------------------------------

import { BOX } from '../core/ansi.js'
import { truncate, strWidth } from '../core/text.js'

/**
 * Dibuja la caja de entrada redondeada.
 * @param {Screen} screen
 * @param {object} t tema
 * @param {object} rect {x,y,w,h}
 * @param {TextBuffer} buf
 * @param {object} opts {focused, placeholder, popup, streaming}
 */
export function renderInput(screen, t, rect, buf, opts = {}) {
  const { x, y, w, h } = rect
  const focused = opts.focused !== false
  const borderColor = focused ? t.input.borderFocus : t.input.border

  // fondo bajo la caja (margen de 1 columna a los lados)
  screen.fill(x, y, w, h, { bg: t.base.bg })
  const bx = x + 1
  const by = y
  const bw = w - 2
  const bh = h

  const PREFIX = 2 // "❯ "
  const innerX = bx + 1 + PREFIX
  const innerW = bw - 2 - PREFIX

  screen.fill(bx, by, bw, bh, { bg: t.input.bg })
  screen.border(bx, by, bw, bh, { fg: borderColor, bg: t.input.bg }, 'rounded')

  // prefijo solo en la primera fila de contenido
  screen.text(bx + 1, by + 1, opts.prefix || t.glyphs.pointer + ' ', { fg: t.input.prefix, bg: t.input.bg }, PREFIX)

  const visibleRows = bh - 2
  for (let row = 0; row < visibleRows; row++) {
    const lineIdx = buf.cy - (visibleRows - 1) + row
    if (lineIdx < 0 || lineIdx >= buf.lineCount) continue
    const { text } = buf.visibleLine(lineIdx, innerW)
    if (!text) continue
    screen.text(innerX, by + 1 + row, text, { fg: t.input.fg, bg: t.input.bg }, innerW)
  }

  // placeholder
  if (buf.blank) {
    const ph = opts.placeholder || 'Ask anything…'
    screen.text(innerX, by + 1, ph, { fg: t.input.placeholder, bg: t.input.bg, italic: !focused }, innerW)
  }

  // cursor en forma de bloque (no se pinta con la caja vacía: tapa el placeholder)
  if (focused && !opts.streaming && !buf.blank) {
    const cursorRow = by + 1 + (visibleRows - 1)
    const cx = innerX + buf.cursorVisualX()
    if (cx < innerX + innerW) {
      const cur = buf.current
      const glyph = buf.cx < cur.length ? cur[buf.cx] : ' '
      screen.put(cx, cursorRow, glyph, { fg: t.input.bg, bg: t.input.cursor })
    }
  }
}

/**
 * Dibuja el popup de autocompletado (comandos `/` o ficheros `@`).
 * Es una ventana con scroll: si hay más elementos de los que caben, se
 * desplaza con ↑↓, con la rueda del ratón, y tiene indicadores ▴▾.
 *
 * @returns {Array<{index, x, y, w}>} zonas clicables (para el ratón)
 */
export function renderPopup(screen, t, layout, popup) {
  if (!popup || !popup.items || !popup.items.length) return []

  const total = popup.items.length
  // caben como máximo 8 filas, o lo que haya libre sobre la caja de entrada
  const disponibles = Math.max(3, (layout.status.y - 1) - (layout.messages.y + 1))
  const maxRows = Math.min(8, disponibles)
  const rows = Math.max(1, Math.min(total, maxRows))

  // la ventana sigue al elemento seleccionado
  let top = popup.scrollTop || 0
  const index = Math.min(Math.max(0, popup.index || 0), total - 1)
  if (index < top) top = index
  if (index > top + rows - 1) top = index - rows + 1
  top = Math.max(0, Math.min(top, Math.max(0, total - rows)))
  popup.scrollTop = top

  const boxW = Math.min(layout.width - 2, 66)
  const boxH = rows + 3 // borde + items + pista + borde
  const bx = 1
  // justo encima de la fila de estado, sin taparla
  const by = Math.max(layout.messages.y + 1, layout.status.y - boxH)

  const bg = t.palette.bg
  const border = { fg: t.palette.border, bg }

  screen.fill(bx, by, boxW, boxH, { bg })

  // --- fila superior con título y marcadores de scroll ---------------------
  const title = popup.title || (popup.kind === 'files' ? 'ficheros' : 'comandos')
  const marks = (top > 0 ? '▴' : '') + (top + rows < total ? '▾' : '')
  const count = ` ${total}${marks ? ' ' + marks : ''} `
  const label = ` ${title} `
  const fillW = Math.max(0, boxW - 2 - strWidth(label) - strWidth(count))
  screen.text(bx, by, BOX.rounded.tl + label + BOX.rounded.h.repeat(fillW) + count + BOX.rounded.tr, border, boxW)

  // --- laterales y pie ------------------------------------------------------
  for (let row = by + 1; row < by + boxH - 1; row++) {
    screen.text(bx, row, BOX.rounded.v, border, 1)
    screen.text(bx + boxW - 1, row, BOX.rounded.v, border, 1)
  }
  screen.text(bx, by + boxH - 1, BOX.rounded.bl + BOX.rounded.h.repeat(boxW - 2) + BOX.rounded.br, border, boxW)

  // --- elementos ------------------------------------------------------------
  const zones = []
  const labelW = Math.floor(boxW * 0.4)
  const rightEdge = bx + boxW - 3

  for (let r = 0; r < rows; r++) {
    const i = top + r
    const it = popup.items[i]
    const rowY = by + 1 + r
    const selected = i === popup.index
    const rowBg = selected ? t.palette.selectedBg : bg

    if (selected) screen.fill(bx + 1, rowY, boxW - 2, 1, { bg: t.palette.selectedBg })

    const marker = selected ? t.glyphs.pointer : ' '
    screen.text(bx + 2, rowY, marker + ' ', { fg: selected ? t.palette.selected : t.palette.itemDim, bg: rowBg }, 2)
    screen.text(bx + 4, rowY, it.label, { fg: selected ? t.palette.selected : t.palette.item, bg: rowBg, bold: selected }, labelW)
    if (it.desc) {
      const dx = bx + 6 + labelW
      const dw = rightEdge - dx - 2
      if (dw > 4) screen.text(dx, rowY, truncate(it.desc, dw), { fg: selected ? t.palette.selected : t.palette.itemDim, bg: rowBg })
    }

    // fila completa clicable
    zones.push({ index: i, x: bx + 1, y: rowY, w: boxW - 2 })
  }

  // --- pista de teclas -------------------------------------------------------
  {
    const hint = ' ⇥ completar   ↑↓ mover   esc cerrar '
    if (strWidth(hint) < boxW - 6) {
      screen.text(bx + 3, by + boxH - 2, hint, { fg: t.palette.shortcut, bg }, boxW - 6)
    }
  }

  return zones
}

/** Desplaza la selección del popup (la ventana se ajusta al dibujar) */
export function movePopup(popup, dir) {
  if (!popup || !popup.items.length) return
  const n = popup.items.length
  popup.index = (popup.index + dir + n) % n
}

/** Lleva la ventana del popup a una posición concreta */
export function scrollPopupTo(popup, index) {
  if (popup && popup.items.length) popup.index = index
}