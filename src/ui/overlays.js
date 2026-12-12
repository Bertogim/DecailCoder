// ---------------------------------------------------------------------------
// overlays.js — floating dialogs: theme picker, help, commands, providers...
// Includes scroll when the list does not fit on screen.
//
// Nothing here is cut mid-sentence: the footer hint WRAPS to a second row and
// the description of a row continues on the rows below it, so the box grows
// instead of hiding what it has to say. The only thing that still gets an
// ellipsis is the title of a row, which is a single line by nature.
// ---------------------------------------------------------------------------

import { truncate, strWidth, wrapKeep } from '../core/text.js'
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

/** Footer hint of a dialog (what the keys do in it) */
function hintOf(overlay) {
  if (overlay.type === 'cd' && overlay.purpose === 'ws') return ' ↑↓ move   ⏎ enter   ⇥ choose   esc close '
  if (overlay.type === 'cd') return ' ↑↓ move   type the path   ⏎ enter   esc close '
  if (overlay.type === 'sessions') return ' ↑↓ move   ⏎ open   x close   esc exit '
  if (overlay.type === 'workspaces') return ' ↑↓ move   ⏎ switch   r rename   c color   p path   x close   esc exit '
  if (overlay.type === 'msg-actions') return ' ↑↓ move   ⏎ apply   esc cancel '
  if (overlay.type === 'agents') return ' ↑↓ move   ⏎ choose   esc close '
  if (overlay.type === 'connect') return ' ↑↓ move   ⏎ connect   d disconnect   esc close '
  if (overlay.type === 'models') return ' ↑↓ move   ⏎ unfold / choose   f fav   d def   esc close '
  if (overlay.type === 'default-models') return ' ↑↓ move   ⏎ choose   esc keep the current one '
  return ' ↑↓ move   ⏎ select   esc close '
}

/** Wraps a text into at most `max` rows of `w` columns (the rest, with …) */
function wrapTo(text, w, max = 2) {
  const lines = wrapKeep(String(text || ''), Math.max(4, w))
  if (lines.length <= max) return lines.length ? lines : ['']
  const out = lines.slice(0, max)
  out[max - 1] += '…'
  return out
}

/**
 * Rows of a card (TUI): título, cuerpo, cierre y una de aire. La tarjeta es
 * más alta que una fila, así que la lista se recorre scrollleando: es lo que
 * pide el menú de connect (una tarjeta por empresa, con su color).
 */
const CARD_H = 4

/**
 * Dibuja un diálogo cuyas filas son TARJETAS (`overlay.cards`): un recuadro
 * redondeado por elemento, con el nombre en el color de la empresa y el estado
 * debajo. Cada tarjeta ocupa CARD_H filas y su zona clicable cubre todas.
 * El scroll comparte reglas con la lista plana: `overlay.fit` guarda cuántas
 * tarjetas caben y `overlay.scrollTop` la primera que se ve.
 * @returns {Array<{index, x, y, w, h}>} zona clicable por elemento
 */
function renderCards(screen, t, overlay, width, height) {
  const all = overlay.items || []
  const p = t.palette
  const boxW = Math.min(width - 4, Math.max(46, overlay.minWidth || 56))

  const hintLines = wrapTo(hintOf(overlay), boxW - 6)
  const maxRows = Math.max(3, height - 10) // filas disponibles para tarjetas
  const avail = Math.max(CARD_H, maxRows - (hintLines.length - 1))
  const fit = Math.max(1, Math.min(all.length, Math.floor(avail / CARD_H)))

  const sel = Math.min(Math.max(0, overlay.index || 0), Math.max(0, all.length - 1))
  const last = Math.max(0, all.length - fit)
  let top = Math.max(0, Math.min(overlay.scrollTop || 0, last))
  if (sel < top) top = sel
  if (sel > top + fit - 1) top = sel - fit + 1
  // cuántas caben y desde dónde: la rueda y el hover lo leen
  overlay.fit = fit
  overlay.scrollTop = top

  // 1 título + las tarjetas + el hint + 1 de aire + 1 de cierre
  const boxH = 1 + fit * CARD_H + hintLines.length + 2
  const bx = Math.max(0, Math.floor((width - boxW) / 2))
  const by = Math.max(1, Math.floor((height - boxH) / 2))
  overlay.rect = { x: bx, y: by, w: boxW, h: boxH }

  screen.fill(bx, by, boxW, boxH, { bg: p.bg })

  // --- fila de título: ╭ connect a provider ──────── n ▾ ╮ ------------------
  const title = overlay.type === 'connect' ? 'connect a provider' : overlay.title || 'picker'
  const marks = (top > 0 ? '▴' : '') + (top + fit < all.length ? '▾' : '')
  const count = ` ${all.length}${marks ? ' ' + marks : ''} `
  const label = ` ${title} `
  const fillW = Math.max(0, boxW - 2 - strWidth(label) - strWidth(count))
  screen.text(
    bx, by,
    BOX.rounded.tl + label + BOX.rounded.h.repeat(fillW) + count + BOX.rounded.tr,
    { fg: p.border, bg: p.bg }, boxW,
  )

  // --- las tarjetas --------------------------------------------------------
  const zones = []
  for (let k = 0; k < fit; k++) {
    const i = top + k
    const it = all[i]
    if (!it) continue
    const cy = by + 1 + k * CARD_H
    const selected = i === overlay.index
    // el color de la empresa va en el nombre y en el borde de la tarjeta
    const marca = it.color || p.title
    const borde = { fg: selected ? marca : p.border, bg: p.bg }

    // título: ╭ ❯ NVIDIA NIM ───────── connected · 24 models ✓ ╮
    const marker = selected ? t.glyphs.pointer : ' '
    const nombre = ` ${marker} ${it.label || ''} `
    // a la derecha: el estado (y el ✓ de las conectadas)
    const estado = String(it.estado || '')
    const lado = ` ${estado}${it.shortcut ? ' ' + it.shortcut : ''} `
    const relleno = Math.max(0, boxW - 2 - strWidth(nombre) - strWidth(lado))
    // el borde IZQUIERDO lleva el color de la empresa: es su marca en la lista
    const bordeMarca = { fg: marca, bg: p.bg, bold: true }
    screen.text(bx, cy, BOX.rounded.tl, bordeMarca, 1)
    screen.text(
      bx + 1, cy,
      nombre + BOX.rounded.h.repeat(relleno) + lado + BOX.rounded.tr,
      borde, boxW - 1,
    )
    // el nombre se pinta encima del borde, en su color
    screen.text(bx + 2, cy, nombre, {
      fg: selected ? p.selected : marca,
      bg: selected ? p.selectedBg : p.bg,
      bold: true,
    }, strWidth(nombre))

    // cuerpo: │ build.nvidia.com · ⏎ connect │
    const inner = Math.max(4, boxW - 4)
    const desc = truncate(it.desc || '', inner)
    screen.text(bx, cy + 1, BOX.rounded.v, bordeMarca, 1)
    screen.text(bx + 2, cy + 1, desc, {
      fg: selected ? p.selected : p.itemDim,
      bg: selected ? p.selectedBg : p.bg,
    }, inner)
    screen.text(bx + boxW - 1, cy + 1, BOX.rounded.v, borde, 1)

    // cierre: ╰──────────────────────────────────────╯
    screen.text(bx, cy + 2, BOX.rounded.bl, bordeMarca, 1)
    screen.text(bx + 1, cy + 2, BOX.rounded.h.repeat(boxW - 2) + BOX.rounded.br, borde, boxW - 1)

    // la tarjeta entera es clicable (la fila de aire incluida)
    zones.push({ index: i, x: bx + 1, y: cy, w: boxW - 2, h: CARD_H })
  }

  // --- footer: key hints (envueltos, nunca cortados) -----------------------
  for (let l = 0; l < hintLines.length; l++) {
    screen.text(bx + 3, by + boxH - 2 - (hintLines.length - 1 - l), hintLines[l], {
      fg: p.shortcut,
      bg: p.bg,
    }, boxW - 6)
  }
  return zones
}

/**
 * Draws a centered overlay with an option list and scroll.
 * The overlay may carry `scrollTop` (topmost visible row); otherwise it is
 * computed to keep `index` in view.
 * A row is 1 + the rows its description needs: the text wraps instead of
 * getting cut, and its clickable zone covers all of them (`h`).
 * @returns {Array<{index, x, y, w, h}>} clickable zone per item
 */
export function renderOverlay(screen, t, overlay, width, height) {
  if (!overlay) return []
  // everything behind the dialog goes dark: only the dialog stays bright
  scrim(screen, t)
  // renaming a workspace or pasting an API key: a line, not a list
  if (overlay.type === 'ws-rename' || overlay.type === 'connect-key') {
    return renderRename(screen, t, overlay, width, height)
  }
  // rows as cards (the provider menu): one card per company, with its color
  if (overlay.cards) return renderCards(screen, t, overlay, width, height)
  const all = overlay.items || []

  const boxW = Math.min(width - 4, Math.max(44, overlay.minWidth || 46))
  // the folder browser has an editable path line above the list
  const lineaRuta = overlay.type === 'cd' && !!overlay.input

  // --- rows available: the box grows when the hint takes a second one --------
  const hintLines = wrapTo(hintOf(overlay), boxW - 6)
  const maxRows = Math.max(3, height - 10)         // rows available for items
  const avail = Math.max(1, maxRows - (hintLines.length - 1))

  // --- measure every row: 1 + the rows its description needs -----------------
  // the description starts after the LONGEST label of the list (never past its
  // share of the box): short labels do not waste the room of the text. A dialog
  // with long labels (the model ids) can ask for a bigger share.
  const labelShare = Math.floor(boxW * (overlay.labelShare ?? 0.42))
  const labelW = Math.min(
    labelShare,
    all.reduce((m, it) => Math.max(m, strWidth(it.label || '')), 0),
  )
  const dx = 6 + labelW + 2 // (from bx) where the description starts
  const rightEdge = boxW - 3
  const filas = all.map((it) => {
    const etiquetaW = Math.min(strWidth(it.label || ''), labelShare)
    // el hueco del atajo se reserva SIEMPRE: que aparezca o desaparezca un ✓
    // no puede cambiar cuántas filas ocupa la descripción (la caja no salta)
    const dw = rightEdge - dx - 2 - 2
    const descLines = it.desc && dw > 4 ? wrapKeep(it.desc, dw) : []
    return { it, labelW: etiquetaW, descLines, h: Math.max(1, descLines.length) }
  })

  const bx = Math.max(0, Math.floor((width - boxW) / 2))
  const filaIni = by0 => by0 + (lineaRuta ? 2 : 1)

  // --- the window: whole rows, from `top`, until the rows run out ------------
  // `overlay.fit` = rows that fit, as measured the last time: the window moves
  // just enough to show the marked row, as the arrows do
  const sel = Math.min(Math.max(0, overlay.index || 0), Math.max(0, all.length - 1))
  const fitAntes = Math.max(1, overlay.fit || avail)
  // el scroll se ajusta a la lista que hay AHORA: un grupo que se cierra no
  // puede dejar la ventana colgando más allá del final
  const ultimo = Math.max(0, all.length - fitAntes)
  let top = Math.max(0, Math.min(overlay.scrollTop || 0, ultimo))
  if (sel < top) top = sel
  if (sel > top + fitAntes - 1) top = sel - fitAntes + 1
  const ventana = (ini) => {
    const out = []
    let used = 0
    for (let i = ini; i < filas.length && used < avail; i++) {
      const h = filas[i].h
      // a row never shows half of itself: it enters whole or it waits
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
    overlay.index = vis[vis.length - 1]
  } else if (sel < top) {
    top = sel
    ;({ vis, used } = ventana(top))
  }
  // how many rows fit here: the wheel uses it to know where the list ends
  overlay.fit = vis.length

  // 1 title + the rows + the hint + 1 of air + 1 bottom (+ the path line)
  const boxH = used + hintLines.length + 3 + (lineaRuta ? 1 : 0)
  const by = Math.max(1, Math.floor((height - boxH) / 2))
  overlay.scrollTop = top
  // the rectangle it ends up occupying (the wheel uses it to know whether it
  // is over the dialog or over the dimmed background behind it)
  overlay.rect = { x: bx, y: by, w: boxW, h: boxH }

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
            ? overlay.title || 'folders'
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
                  : overlay.type === 'connect'
                    ? 'connect a provider'
                    : overlay.type === 'default-models'
                      ? overlay.title || 'which model'
                      : overlay.title || 'picker'

  // --- top row: ╭ title ─ path ─ n ▾ ╮ (exact width) -----------------------
  const path_ = overlay.path ? ` ${truncate(overlay.path, Math.floor(boxW * 0.5))} ` : ''
  const label = ` ${title}${path_} `
  const marks = (top > 0 ? '▴' : '') + (top + vis.length < all.length ? '▾' : '')
  const count = ` ${all.length}${marks ? ' ' + marks : ''} `
  const fillW = Math.max(0, boxW - 2 - strWidth(label) - strWidth(count))
  screen.text(bx, by, BOX.rounded.tl + label + BOX.rounded.h.repeat(fillW) + count + BOX.rounded.tr, border, boxW)

  // --- editable path line (only the folder browser) ------------------------
  // it follows navigation (that is how it fills in by itself) and it can also
  // be typed or pasted: ⏎ goes to whatever it says
  if (lineaRuta) {
    const etiqueta = ' path: '
    const innerR = Math.max(4, boxW - 4 - strWidth(etiqueta))
    const valor = String(overlay.input.value || '')
    screen.text(bx + 2, by + 1, etiqueta, { fg: p.item, bg: p.bg }, strWidth(etiqueta))
    // el valor se pinta con el color de SIEMPRE: el de la selección es para
    // cuando lleva su fondo puesto, y aquí el fondo es el normal (se veía negro)
    screen.text(
      bx + 2 + strWidth(etiqueta), by + 1, truncate(valor, innerR),
      { fg: p.item, bg: p.bg, bold: !!overlay.edit }, innerR,
    )
    if (overlay.edit) {
      const cx = Math.min(innerR, overlay.input.cx || 0)
      // cursor block: the color of the theme's selection, not the other way
      screen.text(
        bx + 2 + strWidth(etiqueta) + cx, by + 1, ' ',
        { fg: p.selected, bg: p.selectedBg, bold: true }, 1,
      )
    }
  }

  // --- sides and bottom ----------------------------------------------------
  // (the bottom comes last: it depends on the height, which the rows decide)
  for (let row = by + 1; row < by + boxH - 1; row++) {
    screen.text(bx, row, BOX.rounded.v, border, 1)
    screen.text(bx + boxW - 1, row, BOX.rounded.v, border, 1)
  }
  screen.text(bx, by + boxH - 1, BOX.rounded.bl + BOX.rounded.h.repeat(boxW - 2) + BOX.rounded.br, border, boxW)

  // --- the rows: the title, and the description wrapping under it ----------
  const zones = []
  let rowY = filaIni(by)
  for (const i of vis) {
    const { it, labelW, descLines, h } = filas[i]
    const selected = i === overlay.index
    const rowBg = selected ? p.selectedBg : p.bg
    const fg = selected ? p.selected : p.item
    // the row paints whole, so the wrapped description keeps the tint
    if (selected) screen.fill(bx + 1, rowY, boxW - 2, h, { bg: p.selectedBg })
    // árbol: las filas de los hijos van un nivel dentro, y las cabeceras de
    // grupo llevan su marca de desplegado (▸ / ▾) en lugar de la flecha
    const indent = (it.depth || 0) * 2
    const marker = it.group ? (it.open ? '▾' : '▸') : selected ? t.glyphs.pointer : ' '
    const markerFg = selected ? p.selected : it.group ? it.color || p.itemDim : p.itemDim
    screen.text(bx + 3 + indent, rowY, marker + ' ',
      { fg: markerFg, bg: rowBg, bold: !!it.group }, 2)
    // little square with the item color (a workspace, for instance): a full
    // square on a group header, a small dot on a child row
    if (it.color) {
      screen.text(bx + 5 + indent, rowY, it.group ? '■' : '•',
        { fg: it.color, bg: rowBg, bold: !!it.group }, 1)
    }
    screen.text(bx + (it.color ? 7 : 5) + indent, rowY, it.label,
      { fg, bg: rowBg, bold: selected || !!it.group }, labelW)
    if (it.shortcut) {
      screen.text(bx + rightEdge - strWidth(it.shortcut), rowY, it.shortcut, {
        fg: selected ? p.selected : p.shortcut,
        bg: rowBg,
      })
    }
    // the description starts on the same row and continues on the ones below
    for (let l = 0; l < descLines.length; l++) {
      screen.text(bx + dx, rowY + l, descLines[l], {
        fg: selected ? p.selected : p.itemDim,
        bg: selected ? p.selectedBg : p.bg,
      })
    }
    zones.push({ index: i, x: bx + 1, y: rowY, w: boxW - 2, h })
    rowY += h
  }

  // --- footer: key hints (wrapped, never cut) --------------------------------
  for (let l = 0; l < hintLines.length; l++) {
    screen.text(bx + 3, by + boxH - 2 - (hintLines.length - 1 - l), hintLines[l], {
      fg: p.shortcut,
      bg: p.bg,
    }, boxW - 6)
  }

  // and the path line: a click on it drops the cursor there to edit it
  if (lineaRuta) zones.push({ ruta: true, x: bx + 1, y: by + 1, w: boxW - 2 })
  return zones
}

/**
 * A one-line prompt: rename a workspace ('ws-rename') or paste the API key of
 * a provider ('connect-key'). The value goes in a line with a cursor block
 * (⏎ accepts, esc cancels); the key is masked with bullets so a shoulder
 * surfer reads nothing. No clickable rows: everything is typing.
 * @returns {[]} never any clickable zone
 */
function renderRename(screen, t, overlay, width, height) {
  const key = overlay.type === 'connect-key'
  const p = t.palette
  const boxW = Math.min(width - 4, Math.max(44, 48))
  const bx = Math.max(0, Math.floor((width - boxW) / 2))

  // the value line + the hint, which WRAPS (a long path breaks by characters)
  const hintLines = key ? wrapTo(overlay.hint || 'paste the key and press enter', boxW - 4, 4) : []
  const boxH = 5 + hintLines.length
  const by = Math.max(1, Math.floor((height - boxH) / 2))
  const border = { fg: p.border, bg: p.bg }
  overlay.rect = { x: bx, y: by, w: boxW, h: boxH }

  // background (the scrim already separates it from the rest)
  screen.fill(bx, by, boxW, boxH, { bg: p.bg })

  // title
  const title = key ? ` ${overlay.title || 'provider'} api key ` : ' rename workspace '
  screen.text(bx, by, BOX.rounded.tl + title + BOX.rounded.h.repeat(boxW - 2 - strWidth(title)) + BOX.rounded.tr, border, boxW)
  for (let row = by + 1; row < by + boxH - 1; row++) {
    screen.text(bx, row, BOX.rounded.v, border, 1)
    screen.text(bx + boxW - 1, row, BOX.rounded.v, border, 1)
  }
  screen.text(bx, by + boxH - 1, BOX.rounded.bl + BOX.rounded.h.repeat(boxW - 2) + BOX.rounded.br, border, boxW)

  // the value: label + text + a cursor block where you are typing
  const input = overlay.input
  const raw = String(input?.value || '')
  const value = key ? '•'.repeat(Array.from(raw).length) : raw
  const label = key ? ' api key: ' : ' name: '
  const innerW = boxW - 4 - strWidth(label)
  const view = truncate(value, innerW)
  screen.text(bx + 2, by + 2, label, { fg: p.item, bg: p.bg }, strWidth(label))
  screen.text(bx + 2 + strWidth(label), by + 2, view, { fg: p.item, bg: p.bg }, innerW)
  const cx = Math.min(innerW, input ? input.cx : 0)
  // cursor block: the selection color of the theme, with the glyph on top
  screen.text(bx + 2 + strWidth(label) + cx, by + 2, ' ', { fg: p.selected, bg: p.selectedBg, bold: true }, 1)

  // what follows: where the key comes from (it never says it in the clear)
  for (let l = 0; l < hintLines.length; l++) {
    screen.text(bx + 2, by + 3 + l, hintLines[l], { fg: p.shortcut, bg: p.bg }, boxW - 4)
  }

  // hint
  screen.text(
    bx + 3, by + boxH - 2, key ? ' ⏎ connect   esc cancel ' : ' ⏎ save   esc cancel ',
    { fg: p.shortcut, bg: p.bg }, boxW - 6,
  )
  return []
}

/**
 * Rows that fit in the window of a dialog: the SAME count as when drawing it
 * (the wheel needs it to walk the list). It is an estimate: a row whose
 * description wraps is worth more than one line. The drawing keeps the REAL
 * count in `overlay.fit`, which is what the wheel uses to know where the list
 * ends (the last window is always a full one, so the box does not shrink).
 */
export function overlayVisibleRows(overlay, height) {
  const all = overlay.items || []
  const maxRows = Math.max(3, height - 10) // rows available for items
  return Math.min(all.length, maxRows)
}

/**
 * Scrolls the window of a dialog (the wheel): the LIST moves, the selection
 * stays where it is unless the scroll would hide it (then it sticks to the
 * edge, as the arrows would: a list never loses its marker).
 * @returns {boolean} true when the window moved (nothing left: false, and
 *   the wheel CLOSES the dialog instead of escaping to the chat behind)
 */
export function scrollOverlay(overlay, dir, height) {
  if (!overlay || !(overlay.items || []).length) return false
  const all = overlay.items
  // where the list ends: with the last window full (what the drawing measured)
  const fit = Math.max(1, overlay.fit || overlayVisibleRows(overlay, height))
  const last = Math.max(0, all.length - fit)
  const top = Math.max(0, Math.min(overlay.scrollTop || 0, last))
  const next = Math.max(0, Math.min(top + dir, last))
  if (next === top) return false // there is no more list in that direction
  overlay.scrollTop = next
  // the marker sticks to the edge it would lose: a list never loses it
  const index = Math.min(Math.max(0, overlay.index || 0), all.length - 1)
  if (index < next) overlay.index = next
  else if (index > next + fit - 1) overlay.index = next + fit - 1
  return true
}

/** Moves the selection of an overlay (scroll is recomputed when drawing) */
export function moveOverlay(overlay, dir) {
  const items = overlay.items || []
  if (!items.length) return
  overlay.index = (overlay.index + dir + items.length) % items.length
}

export default renderOverlay