// ---------------------------------------------------------------------------
// status.js — status line (above the input) + bottom information bar
//
// The bottom bar has NO keyboard shortcuts: it shows
//   provider/model   ·   mode   ·   path   ·   theme   ·   context/tokens
// ---------------------------------------------------------------------------

import { strWidth, truncate } from '../core/text.js'
import { buttonMood } from '../core/ansi.js'

/**
 * Status line above the input box (just spinner / activity).
 */
export function renderStatus(screen, t, rect, state) {
  const { x, y, w } = rect
  const st = t.status
  screen.fill(x, y, w, 1, { bg: st.bg })

  const left = []
  if (state.streaming) {
    left.push([t.glyphs.spinner[state.spinner % t.glyphs.spinner.length] + ' ', { fg: st.spinner, bold: true }])
    left.push([state.label || 'working…', { fg: st.accent }])
    left.push(['   ⌁ esc to interrupt', { fg: st.warn, dim: true }])
  } else {
    left.push([state.label || 'ready', { fg: st.fg }])
  }
  let col = x + 1
  for (const [txt, style] of left) {
    screen.text(col, y, txt, style, w - col)
    col += strWidth(txt)
  }
}

/**
 * A "chip": rectangle with a label.
 * `mood`: 0 = normal, 1 = the mouse passes over it (marked as selected),
 * 2 = it is being held down (it glows). The theme decides the colors
 * (`button.hoverBg/hoverFg`, `palette.selectedBg/selected`).
 */
function chip(screen, x, y, label, t, style, mood = 0) {
  const m = buttonMood(t, mood)
  const st = m
    ? { fg: m.fg || style.fg, bg: m.bg || style.bg, bold: true }
    : style
  if (m && m.bg) screen.fill(x, y, strWidth(label) + 3, 1, { bg: m.bg })
  screen.text(x, y, ' ', st)
  screen.text(x + 1, y, label, st)
  screen.text(x + strWidth(label) + 1, y, ' ', st)
  return strWidth(label) + 3
}

function chipWidth(label) {
  return strWidth(label) + 3
}

/**
 * Bottom information bar.
 * @param {object} state {provider, model, mode, modeColor, think, cwd, uso,
 *   hoverChip, heldChip} hoverChip/heldChip = 'model'|'mode'|'think'.
 *   `think` is the level of thinking of the model in use, and it only appears
 *   when the model actually thinks: nothing is forced on one that does not.
 *   (the workspace does NOT go here: it is already in the tab bar, up there)
 * @returns {Array<{id:'model'|'mode'|'think', x, y, w}>} clickable zones
 */
export function renderFooter(screen, t, rect, state = {}) {
  const { x, y, w, h } = rect
  screen.fill(x, y, w, h, { bg: t.footer.bg })

  const model = `${state.provider || 'decail'}/${state.model || '-'}`
  const mode = state.mode || 'build'
  const modeColor = state.modeColor || t.buttonToggle.onBg
  const hover = state.hoverChip || null
  const held = state.heldChip || null
  const moodOf = (id) => (held === id ? 2 : hover === id ? 1 : 0)
  const zones = []

  let col = x + 1

  // --- chips: the color goes in the TEXT, the background stays untouched --
  // (the bar background is left as it is: no fill behind the chips)
  const modelX = col
  col += chip(
    screen,
    col,
    y,
    model,
    t,
    { fg: t.buttonPrimary.bg, bg: t.footer.bg },
    moodOf('model'),
  )
  zones.push({ id: 'model', x: modelX, y, w: strWidth(model) + 3 })

  // --- mode chip (colored toggle) ----------------------------------------
  col += 1
  const modeX = col
  col += chip(
    screen,
    col,
    y,
    `${t.glyphs.arrow} ${mode}`,
    t,
    { fg: modeColor, bg: t.footer.bg },
    moodOf('mode'),
  )
  zones.push({ id: 'mode', x: modeX, y, w: strWidth(`${t.glyphs.arrow} ${mode}`) + 3 })

  // --- think chip: only for a model that THINKS ----------------------------
  // none = off; low/medium/high = how much it thinks before answering
  if (state.think) {
    col += 1
    const thinkX = col
    const nivel = String(state.think)
    const etiqueta = `${t.glyphs.dot} think ${nivel}`
    col += chip(screen, col, y, etiqueta, t, { fg: t.info.mode, bg: t.footer.bg }, moodOf('think'))
    zones.push({ id: 'think', x: thinkX, y, w: strWidth(etiqueta) + 3 })
  }
  // the path and the context used (234K/1M) are ALWAYS there: on a narrow
  // terminal the PATH is the one that shortens, never the usage
  const sep = '   ·   '
  const uso = String(state.uso || '')
  let ruta = String(state.cwd || '')
  const sitio = w - col - 2
  let pieza = ruta
  if (uso) pieza = ruta ? `${ruta}${sep}${uso}` : uso
  if (strWidth(pieza) > sitio && uso) {
    // no cabe entero: la ruta se recorta hasta que el uso quepa
    const paraRuta = sitio - strWidth(sep) - strWidth(uso)
    ruta = paraRuta >= 4 ? truncate(ruta, paraRuta) : ''
    pieza = ruta ? `${ruta}${sep}${uso}` : uso
  } else if (strWidth(pieza) > sitio) {
    ruta = truncate(ruta, Math.max(0, sitio))
    pieza = ruta
  }
  if (pieza) {
    const xPieza = x + w - 1 - strWidth(pieza)
    // la ruta es un BOTÓN: un clic abre /cd. Con el ratón encima se pinta como
    // un enlace, para que se vea que se puede pulsar
    const modo = state.hoverChip === 'cwd' || state.heldChip === 'cwd'
    if (ruta) {
      screen.text(xPieza, y, ruta, { fg: modo ? t.buttonPrimary.bg : t.footer.key, bg: t.footer.bg }, strWidth(ruta))
      const resto = pieza.slice(strWidth(ruta))
      if (resto) {
        screen.text(xPieza + strWidth(ruta), y, resto, { fg: t.footer.key, bg: t.footer.bg }, strWidth(resto))
      }
      zones.push({ id: 'cwd', x: xPieza, y, w: strWidth(ruta) })
    } else {
      screen.text(xPieza, y, pieza, { fg: t.footer.key, bg: t.footer.bg }, sitio)
    }
  }

  return zones
}

/** Does it all fit in a single row? (in case there are two someday) */
export function footerFits(state, w, lines = 1) {
  const model = `${state.provider || 'decail'}/${state.model || '-'}`
  const need = chipWidth(model) + 1 + chipWidth(`▸ ${state.mode || 'build'}`) + 4
  return need <= w * lines
}