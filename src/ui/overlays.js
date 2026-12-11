// ---------------------------------------------------------------------------
// overlays.js — floating dialogs: theme picker, help, commands, agents
// Includes scroll when the list does not fit on screen.
// ---------------------------------------------------------------------------

import { truncate, strWidth, padRight } from '../core/text.js'
import { BOX, darken } from '../core/ansi.js'

/** Default dim of everything behind a dialog (a theme can lower it) */
const SCRIM = 0.62

/**
 * Dims EVERYTHING behind a dialog: background and letters go dark alike, so
 * the dialog is the only bright thing on screen. The cells are rewritten in
 * place (the render is by diff, so closing the dialog restores them).
 */
function scrim(screen, t) {
  const amount = t.palette.scrim ?? SCRIM
  for (let y = 0; y < screen.height; y++) {
    const row = screen.cells[y]
    if (!row) continue
    for (let x = 0; x < row.length; x++) {
      const cell = row[x]
      if (!cell) continue
      const [fg, bg, flags] = cell.key.split('|')
      row[x] = {
        ch: cell.ch,
        key: `${fg ? darken(fg, amount) : ''}|${bg ? darken(bg, amount) : ''}|${flags ?? ''}`,
      }
    }
  }
}

/**
 * Draws a centered overlay with an option list and scroll.
 * The overlay may carry `scrollTop` (topmost visible row); otherwise it is
 * computed to keep `index` in view.
 * @returns {Array<{index, x, y, w}>} clickable zone per row
 */
export function renderOverlay(screen, t, overlay, width, height) {
  if (!overlay) return []
  // everything behind the dialog goes dark: only the dialog stays bright
  scrim(screen, t)
  // renaming a workspace: a name editor, not a list
  if (overlay.type === 'ws-rename') return renderRename(screen, t, overlay, width, height)
  const all = overlay.items || []

  const boxW = Math.min(width - 4, Math.max(44, overlay.minWidth || 46))
  const maxRows = Math.max(3, height - 10)         // rows available for items
  const rows = Math.min(all.length, maxRows)
  const boxH = rows + 4
  const bx = Math.max(0, Math.floor((width - boxW) / 2))
  const by = Math.max(1, Math.floor((height - boxH) / 2))

  const p = t.palette
  const border = { fg: p.border, bg: p.bg }

  // background (the scrim already separates it from the rest)
  screen.fill(bx, by, boxW, boxH, { bg: p.bg })

  const title =
    overlay.type === 'themes'
      ? 'themes'
      : overlay.type === 'help'
        ? 'keyboard shortcuts'
        : overlay.type === 'commands'
          ? 'commands'
          : overlay.type === 'cd'
            ? 'folders'
            : overlay.type === 'models'
              ? 'models'
              : overlay.type === 'sessions'
                ? 'sessions'
                : overlay.type === 'workspaces'
                  ? 'workspaces'
                  : overlay.type === 'msg-actions'
                    ? 'message'
                    : overlay.type === 'agents'
                  ? 'agents'
                  : overlay.title || 'picker'

  // --- visible window (for the title indicators) ---------------------------
  const top = clampScroll(overlay, all.length, rows)
  overlay.scrollTop = top
  const bottom = top + rows

  // --- top row: ╭ title ─ path ─ n ▾ ╮ (exact width) -----------------------
  const path_ = overlay.path ? ` ${truncate(overlay.path, Math.floor(boxW * 0.5))} ` : ''
  const label = ` ${title}${path_} `
  const marks = (top > 0 ? '▴' : '') + (bottom < all.length ? '▾' : '')
  const count = ` ${all.length}${marks ? ' ' + marks : ''} `
  const fillW = Math.max(0, boxW - 2 - strWidth(label) - strWidth(count))
  screen.text(bx, by, BOX.rounded.tl + label + BOX.rounded.h.repeat(fillW) + count + BOX.rounded.tr, border, boxW)

  // --- sides -------------------------------------------------------------
  for (let row = by + 1; row < by + boxH - 1; row++) {
    screen.text(bx, row, BOX.rounded.v, border, 1)
    screen.text(bx + boxW - 1, row, BOX.rounded.v, border, 1)
  }

  // --- bottom row ---------------------------------------------------------
  screen.text(bx, by + boxH - 1, BOX.rounded.bl + BOX.rounded.h.repeat(boxW - 2) + BOX.rounded.br, border, boxW)

  const rightEdge = bx + boxW - 3
  for (let r = 0; r < rows; r++) {
    const i = top + r
    const it = all[i]
    const rowY = by + 1 + r
    const selected = i === overlay.index
    if (selected) screen.fill(bx + 1, rowY, boxW - 2, 1, { bg: p.selectedBg })
    const rowBg = selected ? p.selectedBg : p.bg
    const fg = selected ? p.selected : p.item
    const marker = selected ? t.glyphs.pointer : ' '
    screen.text(bx + 3, rowY, marker + ' ', { fg: selected ? p.selected : p.itemDim, bg: rowBg }, 2)
    // little square with the item color (a workspace, for instance)
    const etiquetaX = it.color ? bx + 7 : bx + 5
    if (it.color) screen.text(bx + 5, rowY, '■', { fg: it.color, bg: rowBg, bold: true }, 1)
    screen.text(etiquetaX, rowY, it.label, { fg, bg: rowBg, bold: selected }, Math.floor(boxW * 0.42))
    if (it.shortcut) {
      screen.text(rightEdge - strWidth(it.shortcut), rowY, it.shortcut, { fg: selected ? p.selected : p.shortcut, bg: rowBg })
    }
    if (it.desc) {
      const dx = bx + 6 + Math.floor(boxW * 0.42)
      const dw = (it.shortcut ? rightEdge - strWidth(it.shortcut) : rightEdge) - dx - 2
      if (dw > 4) screen.text(dx, rowY, truncate(it.desc, dw), { fg: selected ? p.selected : p.itemDim, bg: rowBg })
    }
  }

  // --- footer: key hints ---------------------------------------------------
  if (boxH > 3) {
    const hint =
      overlay.type === 'cd'
        ? ' ↑↓ move   ⏎ enter   esc close '
        : overlay.type === 'sessions'
          ? ' ↑↓ move   ⏎ open   x close   esc exit '
          : overlay.type === 'workspaces'
            ? ' ↑↓ move   ⏎ switch   r rename   c color   x close   esc exit '
            : overlay.type === 'msg-actions'
              ? ' ↑↓ move   ⏎ apply   esc cancel '
              : ' ↑↓ move   ⏎ select   esc close '
    screen.text(bx + 3, by + boxH - 2, hint, { fg: p.shortcut, bg: p.bg }, boxW - 6)
  }

  // --- clickable zones: the whole row of each item --------------------------
  const zones = []
  for (let r = 0; r < rows; r++) {
    zones.push({ index: top + r, x: bx + 1, y: by + 1 + r, w: boxW - 2 })
  }
  return zones
}

/**
 * Dialog to rename a workspace: the current name in a line with a cursor
 * block (⏎ saves, esc cancels). No clickable rows: everything is typing.
 * @returns {[]} never any clickable zone
 */
function renderRename(screen, t, overlay, width, height) {
  const p = t.palette
  const boxW = Math.min(width - 4, Math.max(44, 48))
  const boxH = 6
  const bx = Math.max(0, Math.floor((width - boxW) / 2))
  const by = Math.max(1, Math.floor((height - boxH) / 2))
  const border = { fg: p.border, bg: p.bg }

  // background (the scrim already separates it from the rest)
  screen.fill(bx, by, boxW, boxH, { bg: p.bg })

  // title
  const title = ' rename workspace '
  screen.text(bx, by, BOX.rounded.tl + title + BOX.rounded.h.repeat(boxW - 2 - strWidth(title)) + BOX.rounded.tr, border, boxW)
  for (let row = by + 1; row < by + boxH - 1; row++) {
    screen.text(bx, row, BOX.rounded.v, border, 1)
    screen.text(bx + boxW - 1, row, BOX.rounded.v, border, 1)
  }
  screen.text(bx, by + boxH - 1, BOX.rounded.bl + BOX.rounded.h.repeat(boxW - 2) + BOX.rounded.br, border, boxW)

  // the name: label + text + a cursor block where you are typing
  const input = overlay.input
  const value = String(input?.value || '')
  const label = ' name: '
  const innerW = boxW - 4 - strWidth(label)
  const view = truncate(value, innerW)
  screen.text(bx + 2, by + 2, label, { fg: p.itemDim, bg: p.bg }, strWidth(label))
  screen.text(bx + 2 + strWidth(label), by + 2, view, { fg: p.item, bg: p.bg }, innerW)
  const cx = Math.min(innerW, input ? input.cx : 0)
  screen.text(bx + 2 + strWidth(label) + cx, by + 2, ' ', { fg: p.selectedBg, bg: p.selected, bold: true }, 1)

  // hint
  screen.text(bx + 3, by + boxH - 2, ' ⏎ save   esc cancel ', { fg: p.shortcut, bg: p.bg }, boxW - 6)
  return []
}

/** Computes the scroll so that `index` stays visible */
function clampScroll(overlay, total, rows) {
  const index = Math.min(Math.max(0, overlay.index || 0), Math.max(0, total - 1))
  let top = overlay.scrollTop || 0
  if (index < top) top = index
  if (index > top + rows - 1) top = index - rows + 1
  return Math.max(0, Math.min(top, Math.max(0, total - rows)))
}

/** Moves the selection of an overlay (scroll is recomputed when drawing) */
export function moveOverlay(overlay, dir) {
  const items = overlay.items || []
  if (!items.length) return
  overlay.index = (overlay.index + dir + items.length) % items.length
}

export default renderOverlay