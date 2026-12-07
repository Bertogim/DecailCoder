// ---------------------------------------------------------------------------
// status.js — línea de estado (sobre la caja) + barra inferior de información
//
// La barra inferior NO tiene atajos de teclado: muestra
//   proveedor/modelo   ·   modo   ·   ruta   ·   tema   ·   contexto/tokens
// ---------------------------------------------------------------------------

import { strWidth } from '../core/text.js'

/**
 * Línea de estado sobre la caja de entrada (solo spinner / actividad).
 */
export function renderStatus(screen, t, rect, state) {
  const { x, y, w } = rect
  const st = t.status
  screen.fill(x, y, w, 1, { bg: st.bg })

  const left = []
  if (state.streaming) {
    left.push([t.glyphs.spinner[state.spinner % t.glyphs.spinner.length] + ' ', { fg: st.spinner, bold: true }])
    left.push([state.label || 'trabajando…', { fg: st.accent }])
    left.push(['   ⌁ esc para interrumpir', { fg: st.warn, dim: true }])
  } else {
    left.push([t.glyphs.dot + ' ', { fg: st.ok }])
    left.push([state.label || 'listo', { fg: st.fg }])
  }
  let col = x + 1
  for (const [txt, style] of left) {
    screen.text(col, y, txt, style, w - col)
    col += strWidth(txt)
  }
}

/** Un "chip": rectángulo con etiqueta */
function chip(screen, x, y, label, t, style) {
  screen.text(x, y, ' ', style)
  screen.text(x + 1, y, label, style)
  screen.text(x + strWidth(label) + 1, y, ' ', style)
  return strWidth(label) + 3
}

function chipWidth(label) {
  return strWidth(label) + 3
}

/**
 * Barra inferior informativa.
 * @param {object} state {provider, model, mode, modeColor, cwd, theme, context, tokens, right}
 */
export function renderFooter(screen, t, rect, state = {}) {
  const { x, y, w, h } = rect
  screen.fill(x, y, w, h, { bg: t.footer.bg })

  const model = `${state.provider || 'decail'}/${state.model || '-'}`
  const mode = state.mode || 'build'
  const modeColor = state.modeColor || t.buttonToggle.onBg

  let col = x + 1

  // --- chip del modelo (botón primario) ----------------------------------
  col += chip(
    screen,
    col,
    y,
    model,
    t,
    { fg: t.buttonPrimary.fg, bg: t.buttonPrimary.bg },
  )

  // --- chip del modo (interruptor coloreado) ------------------------------
  col += 1
  col += chip(
    screen,
    col,
    y,
    `${t.glyphs.arrow} ${mode}`,
    t,
    { fg: t.buttonToggle.onFg, bg: modeColor },
  )

  // --- datos del entorno, bien espaciados ---------------------------------
  // se añaden mientras quepan: si la terminal es estrecha se van soltando
  const candidates = []
  if (state.cwd) candidates.push(state.cwd)
  if (state.theme) candidates.push(state.theme)
  if (state.workspace) candidates.push(state.workspace)
  if (state.context !== undefined && state.context !== null) candidates.push(`ctx ${state.context}%`)
  if (state.tokens) candidates.push(state.tokens)

  const room = w - col - 4
  if (candidates.length && room > 8) {
    const sep = '   ·   '
    const info = []
    let used = 0
    for (const item of candidates) {
      const cost = (info.length ? strWidth(sep) : 0) + strWidth(item)
      if (used + cost > room) break
      info.push(item)
      used += cost
    }
    if (info.length) {
      screen.text(col + 2, y, '   ' + info.join(sep), { fg: t.footer.key, bg: t.footer.bg }, room)
    }
  }
}

/** ¿Cabe todo en una sola fila? (por si en el futuro hay dos) */
export function footerFits(state, w, lines = 1) {
  const model = `${state.provider || 'decail'}/${state.model || '-'}`
  const need = chipWidth(model) + 1 + chipWidth(`▸ ${state.mode || 'build'}`) + 4
  return need <= w * lines
}