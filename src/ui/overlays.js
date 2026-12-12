// ---------------------------------------------------------------------------
// overlays.js — floating dialogs: theme picker, help, commands, providers...
// Includes scroll when the list does not fit on screen.
//
// Nothing here is cut mid-sentence: the footer hint WRAPS to a second row and
// the description of a row continues on the rows below it, so the box grows
// instead of hiding what it has to say. The only thing that still gets an
// ellipsis is the title of a row, which is a single line by nature.
// ---------------------------------------------------------------------------

import { truncate, strWidth, wrapKeep, charWidth } from '../core/text.js'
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
  if (overlay.type === 'connect-actions') return ' ↑↓ move   ⏎ choose   esc cancel '
  if (overlay.type === 'agents') return ' ↑↓ move   ⏎ choose   esc close '
  if (overlay.type === 'think-variants') return ' ↑↓ move   ⏎ choose   esc close '
  if (overlay.type === 'connect') return ' ↑↓ move   ⏎ connect   d disconnect   esc close '
  if (overlay.type === 'models') {
    // buscando: lo que se puede hacer es elegir o limpiar la búsqueda
    if (String(overlay.query?.value || '')) return ' ↑↓ move   ⏎ choose   esc clear the search '
    return ' ↑↓ move   ⏎ unfold / choose   f fav   d def   esc close '
  }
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
 * The visible window of a text that does not fit: it FOLLOWS THE CURSOR, so
 * what is being typed is always seen. Before, the beginning was kept and the
 * end was cut with an ellipsis, and the cursor stayed out of sight: you could
 * not keep typing a long path because you did not see where you were.
 * @returns {{texto:string, cursorX:number}} the visible part and where the
 *   cursor falls inside it (in columns)
 */
function ventanaTexto(texto, cx, ancho) {
  const cps = Array.from(texto)
  if (strWidth(texto) <= ancho) {
    return { texto, cursorX: strWidth(cps.slice(0, cx).join('')) }
  }
  // the window ends a couple of characters after the cursor and grows backwards
  let ini = Math.max(0, cx)
  let fin = Math.min(cps.length, cx + 2)
  let w = strWidth(cps.slice(ini, fin).join(''))
  while (ini > 0 && w + charWidth(cps[ini - 1].codePointAt(0)) <= ancho) {
    ini--
    w += charWidth(cps[ini].codePointAt(0))
  }
  while (fin < cps.length && w + charWidth(cps[fin].codePointAt(0)) <= ancho) {
    w += charWidth(cps[fin].codePointAt(0))
    fin++
  }

  return {
    texto: cps.slice(ini, fin).join(''),
    cursorX: strWidth(cps.slice(ini, Math.min(cx, fin)).join('')),
  }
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
  const all = overlay.items || []

  const boxW = Math.min(width - 4, Math.max(44, overlay.minWidth || 46))
  // the folder browser has an editable path line above the list
  const lineaRuta = overlay.type === 'cd' && !!overlay.input
  // search bar (/models): a line at the top, like the path one
  const lineaBuscar = overlay.type === 'models' && !!overlay.query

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
  const filaIni = by0 => by0 + (lineaRuta || lineaBuscar ? 2 : 1)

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
  const boxH = used + hintLines.length + 3 + (lineaRuta || lineaBuscar ? 1 : 0)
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
                  : overlay.type === 'think-variants'
                    ? `how much ${overlay.model || 'the model'} thinks`
                  : overlay.type === 'connect'
                    ? 'connect a provider'
                    : overlay.type === 'connect-actions'
                      ? 'this provider'
                        : overlay.title || 'picker'

  // --- top row: ╭ title ─ path ─ n ▾ ╮ (exact width) -----------------------
  const path_ = overlay.path ? ` ${truncate(overlay.path, Math.floor(boxW * 0.5))} ` : ''
  const label = ` ${title}${path_} `
  const marks = (top > 0 ? '▴' : '') + (top + vis.length < all.length ? '▾' : '')
  const count = ` ${all.length}${marks ? ' ' + marks : ''} `
  const fillW = Math.max(0, boxW - 2 - strWidth(label) - strWidth(count))
  screen.text(bx, by, BOX.rounded.tl + label + BOX.rounded.h.repeat(fillW) + count + BOX.rounded.tr, border, boxW)

  // --- search bar (/models): what you type filters the list -----------------
  // same style as the path line: the value in the color of ALWAYS (the one of
  // the selection is for when it carries its background, and here it does not)
  if (lineaBuscar) {
    const etiqueta = ' search: '
    const innerR = Math.max(4, boxW - 4 - strWidth(etiqueta))
    const valor = String(overlay.query.value || '')
    screen.text(bx + 2, by + 1, etiqueta, { fg: valor ? p.item : p.itemDim, bg: p.bg }, strWidth(etiqueta))
    screen.text(
      bx + 2 + strWidth(etiqueta), by + 1,
      valor ? truncate(valor, innerR) : 'type to search',
      { fg: valor ? p.item : p.itemDim, bg: p.bg, bold: !!overlay.qEdit }, innerR,
    )
    // block cursor: only with something written (over the placeholder it would
    // cover the first letter, and the placeholder is not yours to erase)
    if (overlay.qEdit && valor) {
      const cx = Math.min(innerR, overlay.query.cx || 0)
      // cursor block: the color of the theme's selection, with its background
      screen.text(
        bx + 2 + strWidth(etiqueta) + cx, by + 1, ' ',
        { fg: p.selected, bg: p.selectedBg, bold: true }, 1,
      )
    }
  }

  // --- editable path line (only the folder browser) ------------------------
  // it follows navigation (that is how it fills in by itself) and it can also
  // be typed or pasted: ⏎ goes to whatever it says
  if (lineaRuta) {
    const etiqueta = ' path: '
    // choosing a folder (a workspace) has a BUTTON at the top: without it the
    // path is only chosen with ⇥, which nobody discovers
    const btn = overlay.purpose === 'ws' ? ` ${t.glyphs.check} choose ` : ''
    const btnW = strWidth(btn)
    const innerR = Math.max(4, boxW - 4 - strWidth(etiqueta) - (btnW ? btnW + 1 : 0))
    const valor = String(overlay.input.value || '')
    // la ventana visible sigue al cursor: una ruta larga se lee por donde
    // estás escribiendo, no se corta con … y te deja a ciegas
    const vista = ventanaTexto(valor, overlay.edit ? overlay.input.cx || 0 : Array.from(valor).length, innerR)
    screen.text(bx + 2, by + 1, etiqueta, { fg: p.item, bg: p.bg }, strWidth(etiqueta))
    // el valor se pinta con el color de SIEMPRE: el de la selección es para
    // cuando lleva su fondo puesto, y aquí el fondo es el normal (se veía negro)
    screen.text(
      bx + 2 + strWidth(etiqueta), by + 1, vista.texto,
      { fg: p.item, bg: p.bg, bold: !!overlay.edit }, innerR,
    )
    if (overlay.edit) {
      // cursor block: the color of the theme's selection, not the other way
      screen.text(
        bx + 2 + strWidth(etiqueta) + vista.cursorX, by + 1, ' ',
        { fg: p.selected, bg: p.selectedBg, bold: true }, 1,
      )
    }
    // the button: of ANOTHER color (the color of the primary button), to the
    // right of the path line
    if (btn) {
      screen.fill(bx + boxW - 2 - btnW, by + 1, btnW, 1, { bg: t.buttonPrimary.bg })
      screen.text(bx + boxW - 2 - btnW, by + 1, btn, { fg: t.buttonPrimary.fg, bg: t.buttonPrimary.bg, bold: true }, btnW)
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
  // the search bar goes FIRST: it is above the list, not below it
  if (lineaBuscar) zones.push({ buscar: true, x: bx + 1, y: by + 1, w: boxW - 2 })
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
    // square on a group header or on a row that wears its color with pride
    // (/connect: one per company), a small dot on a child row
    if (it.color) {
      const grande = it.group || it.swatch
      screen.text(bx + 5 + indent, rowY, grande ? '■' : '•',
        { fg: it.color, bg: rowBg, bold: grande }, 1)
    }
    screen.text(bx + (it.color ? 7 : 5) + indent, rowY, it.label,
      { fg, bg: rowBg, bold: selected || !!it.group }, labelW)
    // what goes on the right of the row, from left to right: the plain marks
    // (the ✓ of the model in use, the ◆ of the default), the YELLOW ★ of a
    // favorite (it is the one you chose on purpose: it is painted warm), and
    // the bright V of a model that SEES (which reads "visión" when marked)
    const marcas = String(it.shortcut || '')
    const otras = marcas.replace('★', '').trim()
    const estrella = marcas.includes('★') ? '★' : ''
    const vision = it.vision ? (selected ? ' visión' : ' V') : ''
    const cachos = []
    if (otras) cachos.push({ txt: otras, fg: selected ? p.selected : p.shortcut })
    if (estrella) cachos.push({ txt: estrella, fg: selected ? p.selected : t.msgAssistant.em, bold: true })
    if (vision) cachos.push({ txt: vision, fg: selected ? p.selected : t.info.accent, bold: true })
    // se pintan de derecha a izquierda, con un aire entre cada una
    let xDer = bx + rightEdge
    for (let k = cachos.length - 1; k >= 0; k--) {
      const c = cachos[k]
      const w = strWidth(c.txt)
      xDer -= w
      screen.text(xDer, rowY, c.txt, { fg: c.fg, bg: rowBg, bold: !!c.bold }, w)
      xDer -= 1
    }
    if (vision) {
      // (la V ya se pintó arriba, con las demás marcas)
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

  // and the path line: a click on it drops the cursor there to edit it. The
  // "choose" button (choosing a folder) is its own zone: it APPLIES the path
  if (lineaRuta) {
    const btnW = overlay.purpose === 'ws' ? strWidth(` ${t.glyphs.check} choose `) : 0
    if (btnW) zones.push({ elegir: true, x: bx + boxW - 2 - btnW, y: by + 1, w: btnW })
    zones.push({ ruta: true, x: bx + 1, y: by + 1, w: boxW - 2 - btnW })
  }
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