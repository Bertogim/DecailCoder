// ---------------------------------------------------------------------------
// overlays.js — diálogos flotantes: selector de tema, ayuda, comandos, agentes
// Incluye scroll cuando la lista no cabe en pantalla.
// ---------------------------------------------------------------------------

import { truncate, strWidth, padRight } from '../core/text.js'
import { BOX } from '../core/ansi.js'

/**
 * Dibuja un overlay centrado con lista de opciones y scroll.
 * El overlay puede llevar `scrollTop` (fila visible más arriba); si no, se
 * calcula para mantener `index` a la vista.
 * @returns {Array<{index, x, y, w}>} zonas clicables de cada fila
 */
export function renderOverlay(screen, t, overlay, width, height) {
  if (!overlay) return []
  const all = overlay.items || []

  const boxW = Math.min(width - 4, Math.max(44, overlay.minWidth || 46))
  const maxRows = Math.max(3, height - 10)         // filas disponibles para items
  const rows = Math.min(all.length, maxRows)
  const boxH = rows + 4
  const bx = Math.max(0, Math.floor((width - boxW) / 2))
  const by = Math.max(1, Math.floor((height - boxH) / 2))

  const p = t.palette
  const border = { fg: p.border, bg: p.bg }

  // sombra y fondo
  screen.fill(bx - 1, by - 1, boxW + 2, boxH + 2, { bg: t.base.bg })
  screen.fill(bx, by, boxW, boxH, { bg: p.bg })

  const title =
    overlay.type === 'themes'
      ? 'temas'
      : overlay.type === 'help'
        ? 'atajos de teclado'
        : overlay.type === 'commands'
          ? 'comandos'
          : overlay.type === 'cd'
            ? 'carpetas'
            : overlay.type === 'models'
              ? 'modelos'
              : overlay.type === 'sessions'
                ? 'sesiones'
                : overlay.type === 'workspaces'
                  ? 'workspaces'
                  : overlay.type === 'agents'
                  ? 'agentes'
                  : overlay.title || 'selector'

  // --- ventana visible (para los indicadores del título) -------------------
  const top = clampScroll(overlay, all.length, rows)
  overlay.scrollTop = top
  const bottom = top + rows

  // --- fila superior: ╭ título ─ ruta ─ n ▾ ╮ (ancho exacto) ---------------
  const ruta = overlay.path ? ` ${truncate(overlay.path, Math.floor(boxW * 0.5))} ` : ''
  const label = ` ${title}${ruta} `
  const marks = (top > 0 ? '▴' : '') + (bottom < all.length ? '▾' : '')
  const count = ` ${all.length}${marks ? ' ' + marks : ''} `
  const fillW = Math.max(0, boxW - 2 - strWidth(label) - strWidth(count))
  screen.text(bx, by, BOX.rounded.tl + label + BOX.rounded.h.repeat(fillW) + count + BOX.rounded.tr, border, boxW)

  // --- laterales ---------------------------------------------------------
  for (let row = by + 1; row < by + boxH - 1; row++) {
    screen.text(bx, row, BOX.rounded.v, border, 1)
    screen.text(bx + boxW - 1, row, BOX.rounded.v, border, 1)
  }

  // --- fila inferior ------------------------------------------------------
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
    // cuadradito con el color del elemento (workspace, por ejemplo)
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

  // --- pie: pista de teclas ------------------------------------------------
  if (boxH > 3) {
    const pista =
      overlay.type === 'cd'
        ? ' ↑↓ mover   ⏎ entrar   esc cerrar '
        : overlay.type === 'sessions'
          ? ' ↑↓ mover   ⏎ abrir   x cerrar   esc salir '
          : overlay.type === 'workspaces'
            ? ' ↑↓ mover   ⏎ cambiar   esc cerrar '
            : ' ↑↓ mover   ⏎ seleccionar   esc cerrar '
    screen.text(bx + 3, by + boxH - 2, pista, { fg: p.shortcut, bg: p.bg }, boxW - 6)
  }

  // --- zonas clicables: toda la fila de cada elemento -----------------------
  const zones = []
  for (let r = 0; r < rows; r++) {
    zones.push({ index: top + r, x: bx + 1, y: by + 1 + r, w: boxW - 2 })
  }
  return zones
}

/** Calcula el desplazamiento para que `index` quede visible */
function clampScroll(overlay, total, rows) {
  const index = Math.min(Math.max(0, overlay.index || 0), Math.max(0, total - 1))
  let top = overlay.scrollTop || 0
  if (index < top) top = index
  if (index > top + rows - 1) top = index - rows + 1
  return Math.max(0, Math.min(top, Math.max(0, total - rows)))
}

/** Mueve la selección de un overlay (el scroll se recalcula al dibujar) */
export function moveOverlay(overlay, dir) {
  const items = overlay.items || []
  if (!items.length) return
  overlay.index = (overlay.index + dir + items.length) % items.length
}

export default renderOverlay