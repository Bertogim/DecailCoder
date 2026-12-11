// ---------------------------------------------------------------------------
// inputbox.js — multi-line input box + autocompletion popup
// ---------------------------------------------------------------------------

import { BOX } from '../core/ansi.js'
import { truncate, strWidth } from '../core/text.js'

/**
 * Draws the rounded input box.
 * The text soft-wraps by words: the box grows to fill its rows and the cursor
 * is drawn on the wrapped row it belongs to.
 * @param {Screen} screen
 * @param {object} t theme
 * @param {object} rect {x,y,w,h}
 * @param {TextBuffer} buf
 * @param {object} opts {focused, placeholder, streaming}
 */
export function renderInput(screen, t, rect, buf, opts = {}) {
  const { x, y, w, h } = rect
  const focused = opts.focused !== false
  const borderColor = focused ? t.input.borderFocus : t.input.border

  // the box takes the WHOLE width: no side margins
  const bx = x
  const by = y
  const bw = w
  const bh = h

  const PREFIX = 2 // "❯ "
  const innerX = bx + 1 + PREFIX
  const innerW = bw - 2 - PREFIX

  screen.fill(bx, by, bw, bh, { bg: t.input.bg })
  screen.border(bx, by, bw, bh, { fg: borderColor, bg: t.input.bg }, 'rounded')

  // prefix only on the first content row
  screen.text(bx + 1, by + 1, opts.prefix || t.glyphs.pointer + ' ', { fg: t.input.prefix, bg: t.input.bg }, PREFIX)

  const visibleRows = bh - 2
  buf.viewWidth = innerW

  // visual rows (word wrap) and the cursor position within them
  const rows = buf.rows(innerW)
  const curRow = focused ? buf.cursorRow(innerW) : -1
  if (curRow < buf.scrollY) buf.scrollY = curRow
  if (curRow > buf.scrollY + visibleRows - 1) buf.scrollY = curRow - visibleRows + 1
  if (buf.scrollY < 0) buf.scrollY = 0

  for (let r = 0; r < visibleRows; r++) {
    const idx = buf.scrollY + r
    const row = rows[idx]
    const rowY = by + 1 + r
    if (!row || !row.text) continue
    screen.text(innerX, rowY, row.text, { fg: t.input.fg, bg: t.input.bg }, innerW)
  }

  // placeholder
  if (buf.blank) {
    const ph = opts.placeholder || 'Ask anything…'
    screen.text(innerX, by + 1, ph, { fg: t.input.placeholder, bg: t.input.bg, italic: !focused }, innerW)
  }

  // block cursor (not drawn when the box is empty: it would cover the placeholder)
  if (focused && !opts.streaming && !buf.blank) {
    const visRow = curRow - buf.scrollY
    const cx = innerX + buf.cursorX(innerW)
    if (cx < innerX + innerW) {
      const cur = buf.current
      const glyph = buf.cx < cur.length ? cur[buf.cx] : ' '
      screen.put(cx, by + 1 + visRow, glyph, { fg: t.input.bg, bg: t.input.cursor })
    }
  }
}

/**
 * Rows that fit in the popup window: the SAME count as when drawing it (the
 * wheel needs it to scroll the list, and the render is the only one who knows
 * how much room there is above the input box).
 */
export function popupVisibleRows(layout, total) {
  const available = Math.max(3, (layout.status.y - 1) - (layout.messages.y + 1))
  const maxRows = Math.min(8, available)
  return Math.max(1, Math.min(total, maxRows))
}

/**
 * Draws the autocompletion popup (`/` commands or `@` files).
 * It is a scrolling window: when there are more items than fit, it moves with
 * ↑↓, with the mouse wheel, and it shows ▴▾ indicators. The rectangle it ends
 * up occupying is kept in `popup.rect` (the wheel uses it to know whether it
 * is over the list or over the chat behind it).
 *
 * @returns {Array<{index, x, y, w}>} clickable zones (for the mouse)
 */
export function renderPopup(screen, t, layout, popup) {
  if (!popup || !popup.items || !popup.items.length) return []

  const total = popup.items.length
  const rows = popupVisibleRows(layout, total)

  // the window follows the selected item
  let top = popup.scrollTop || 0
  const index = Math.min(Math.max(0, popup.index || 0), total - 1)
  if (index < top) top = index
  if (index > top + rows - 1) top = index - rows + 1
  top = Math.max(0, Math.min(top, Math.max(0, total - rows)))
  popup.scrollTop = top

  const boxW = Math.min(layout.width - 2, 66)
  const boxH = rows + 3 // border + items + hint + border
  const bx = 1
  // just above the status row, without covering it
  const by = Math.max(layout.messages.y + 1, layout.status.y - boxH)
  popup.rect = { x: bx, y: by, w: boxW, h: boxH }

  const bg = t.palette.bg
  const border = { fg: t.palette.border, bg }

  screen.fill(bx, by, boxW, boxH, { bg })

  // --- top row with title and scroll markers ------------------------------
  const title = popup.title || (popup.kind === 'files' ? 'files' : 'commands')
  const marks = (top > 0 ? '▴' : '') + (top + rows < total ? '▾' : '')
  const count = ` ${total}${marks ? ' ' + marks : ''} `
  const label = ` ${title} `
  const fillW = Math.max(0, boxW - 2 - strWidth(label) - strWidth(count))
  screen.text(bx, by, BOX.rounded.tl + label + BOX.rounded.h.repeat(fillW) + count + BOX.rounded.tr, border, boxW)

  // --- sides and bottom ----------------------------------------------------
  for (let row = by + 1; row < by + boxH - 1; row++) {
    screen.text(bx, row, BOX.rounded.v, border, 1)
    screen.text(bx + boxW - 1, row, BOX.rounded.v, border, 1)
  }
  screen.text(bx, by + boxH - 1, BOX.rounded.bl + BOX.rounded.h.repeat(boxW - 2) + BOX.rounded.br, border, boxW)

  // --- items ----------------------------------------------------------------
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

    // the whole row is clickable
    zones.push({ index: i, x: bx + 1, y: rowY, w: boxW - 2 })
  }

  // --- key hint -------------------------------------------------------------
  {
    const hint = ' ⇥ complete   ↑↓ move   esc close '
    if (strWidth(hint) < boxW - 6) {
      screen.text(bx + 3, by + boxH - 2, hint, { fg: t.palette.shortcut, bg }, boxW - 6)
    }
  }

  return zones
}

/** Moves the popup selection (the window adjusts when drawing) */
export function movePopup(popup, dir) {
  if (!popup || !popup.items.length) return
  const n = popup.items.length
  popup.index = (popup.index + dir + n) % n
}

/**
 * Scrolls the popup window (the wheel): the LIST moves, the selection stays
 * where it is. Only when the scroll would take the marked row out of sight
 * does it stick to the edge: a list never lets its marker disappear (and the
 * render would pull the window back to it anyway).
 * @param {number} rows rows that fit (see popupVisibleRows)
 */
export function scrollPopup(popup, dir, rows) {
  if (!popup || !popup.items.length) return
  const total = popup.items.length
  const last = Math.max(0, total - rows)
  const top = Math.max(0, Math.min(popup.scrollTop || 0, last))
  const next = Math.max(0, Math.min(top + dir, last))
  if (next === top) return // there is no more list in that direction
  popup.scrollTop = next
  const index = Math.min(Math.max(0, popup.index || 0), total - 1)
  if (index < next) popup.index = next
  else if (index > next + rows - 1) popup.index = next + rows - 1
}

/** Moves the popup window to a specific position */
export function scrollPopupTo(popup, index) {
  if (popup && popup.items.length) popup.index = index
}