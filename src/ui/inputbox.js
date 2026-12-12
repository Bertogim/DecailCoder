// ---------------------------------------------------------------------------
// inputbox.js — multi-line input box + autocompletion popup
// ---------------------------------------------------------------------------

import { BOX } from '../core/ansi.js'
import { truncate, strWidth, wrapKeep } from '../core/text.js'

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
    // an [Image N] is not text: it paints with its own background (a chip),
    // so it is told apart from what you type
    const partes = row.text.split(/(\[Image \d+\])/g)
    let col = innerX
    for (const parte of partes) {
      if (!parte) continue
      if (/^\[Image \d+\]$/.test(parte)) {
        screen.fill(col, rowY, strWidth(parte), 1, { bg: t.buttonPrimary.bg })
        screen.text(col, rowY, parte, {
          fg: t.buttonPrimary.fg,
          bg: t.buttonPrimary.bg,
          bold: true,
        }, strWidth(parte))
      } else {
        screen.text(col, rowY, parte, { fg: t.input.fg, bg: t.input.bg }, innerW - (col - innerX))
      }
      col += strWidth(parte)
    }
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
 * ROWS the popup may occupy above the input box. It is the budget of the
 * window: a row whose description wraps spends more than one, so the count of
 * ITEMS that fit is only known when drawing (see `popup.fit`).
 */
export function popupRowBudget(layout) {
  const available = Math.max(3, (layout.status.y - 1) - (layout.messages.y + 1))
  return Math.min(8, available)
}

/**
 * Rows that fit in the popup window: the SAME count as when drawing it (the
 * wheel needs it to scroll the list, and the render is the only one who knows
 * how much room there is above the input box).
 */
export function popupVisibleRows(layout, total) {
  return Math.max(1, Math.min(total, popupRowBudget(layout)))
}

/**
 * Draws the autocompletion popup (`/` commands or `@` files).
 * It is a scrolling window: when there are more items than fit, it moves with
 * ↑↓, with the mouse wheel, and it shows ▴▾ indicators. The rectangle it ends
 * up occupying is kept in `popup.rect` (the wheel uses it to know whether it
 * is over the list or over the chat behind it).
 * A row is 1 + the rows its description needs: the text wraps instead of
 * getting cut, and its clickable zone covers all of them (`h`).
 *
 * @returns {Array<{index, x, y, w, h}>} clickable zones (for the mouse)
 */
export function renderPopup(screen, t, layout, popup) {
  if (!popup || !popup.items || !popup.items.length) return []

  const total = popup.items.length
  const boxW = Math.min(layout.width - 2, 66)
  const bx = 1

  // --- measure every row: 1 + the rows its description needs -----------------
  const labelShare = Math.floor(boxW * 0.4)
  const labelW = Math.min(
    labelShare,
    popup.items.reduce((m, it) => Math.max(m, strWidth(it.label || '')), 0),
  )
  const dx = 6 + labelW + 2
  const rightEdge = bx + boxW - 3
  const filas = popup.items.map((it) => {
    const etiquetaW = Math.min(strWidth(it.label || ''), labelShare)
    const dw = rightEdge - dx - 2
    const descLines = it.desc && dw > 4 ? wrapKeep(it.desc, dw) : []
    return { it, labelW: etiquetaW, descLines, h: Math.max(1, descLines.length) }
  })

  // --- the window: whole rows, from `top`, until the rows run out ------------
  // `popup.fit` = rows that fit, as measured the last time: the window moves
  // just enough to show the marked row, as the arrows do
  const avail = Math.max(1, popupRowBudget(layout))
  const sel = Math.min(Math.max(0, popup.index || 0), total - 1)
  const fitAntes = Math.max(1, popup.fit || avail)
  let top = Math.max(0, popup.scrollTop || 0)
  if (sel < top) top = sel
  if (sel > top + fitAntes - 1) top = sel - fitAntes + 1
  const ventana = (ini) => {
    const out = []
    let used = 0
    for (let i = ini; i < filas.length && used < avail; i++) {
      const h = filas[i].h
      if (used + h > avail && out.length) break
      out.push(i)
      used += h
    }
    return { vis: out, used }
  }
  let { vis, used } = ventana(top)
  // the marker never disappears: with the real counts now known, it sticks to
  // the edge it would lose (the same rule the wheel applies, but exact)
  if (vis.length && sel > vis[vis.length - 1]) {
    popup.index = vis[vis.length - 1]
  } else if (sel < top) {
    top = sel
    ;({ vis, used } = ventana(top))
  }
  popup.scrollTop = top
  // how many rows fit here: the wheel uses it to know where the list ends
  popup.fit = vis.length

  const boxH = used + 3 // border + rows + hint + border
  // just above the status row, without covering it
  const by = Math.max(layout.messages.y + 1, layout.status.y - boxH)
  popup.rect = { x: bx, y: by, w: boxW, h: boxH }

  const bg = t.palette.bg
  const border = { fg: t.palette.border, bg }

  screen.fill(bx, by, boxW, boxH, { bg })

  // --- top row with title and scroll markers ------------------------------
  const title = popup.title || (popup.kind === 'files' ? 'files' : 'commands')
  const marks = (top > 0 ? '▴' : '') + (top + vis.length < total ? '▾' : '')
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
  let rowY = by + 1
  for (const i of vis) {
    const { it, labelW: etiquetaW, descLines, h } = filas[i]
    const selected = i === popup.index
    const rowBg = selected ? t.palette.selectedBg : bg
    // the row paints whole, so the wrapped description keeps the tint
    if (selected) screen.fill(bx + 1, rowY, boxW - 2, h, { bg: t.palette.selectedBg })

    const marker = selected ? t.glyphs.pointer : ' '
    screen.text(bx + 2, rowY, marker + ' ', { fg: selected ? t.palette.selected : t.palette.itemDim, bg: rowBg }, 2)
    screen.text(bx + 4, rowY, it.label, { fg: selected ? t.palette.selected : t.palette.item, bg: rowBg, bold: selected }, etiquetaW)
    // the description starts on the same row and continues on the ones below
    for (let l = 0; l < descLines.length; l++) {
      screen.text(dx, rowY + l, descLines[l], {
        fg: selected ? t.palette.selected : t.palette.itemDim,
        bg: selected ? t.palette.selectedBg : bg,
      })
    }

    // the whole row is clickable
    zones.push({ index: i, x: bx + 1, y: rowY, w: boxW - 2, h })
    rowY += h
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
 * render would pull the window back to it anyway). Where the list ends comes
 * from what the drawing measured (`popup.fit`), never from the estimate.
 */
export function scrollPopup(popup, dir, rows) {
  if (!popup || !popup.items.length) return
  const total = popup.items.length
  const fit = Math.max(1, popup.fit || rows)
  const last = Math.max(0, total - fit)
  const top = Math.max(0, Math.min(popup.scrollTop || 0, last))
  const next = Math.max(0, Math.min(top + dir, last))
  if (next === top) return // there is no more list in that direction
  popup.scrollTop = next
  // the marker sticks to the edge it would lose: a list never loses it
  const index = Math.min(Math.max(0, popup.index || 0), total - 1)
  if (index < next) popup.index = next
  else if (index > next + fit - 1) popup.index = next + fit - 1
}

/** Moves the popup window to a specific position */
export function scrollPopupTo(popup, index) {
  if (popup && popup.items.length) popup.index = index
}