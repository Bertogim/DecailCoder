// ---------------------------------------------------------------------------
// status.js — status line (above the input) + bottom information bar
//
// The bottom bar has NO keyboard shortcuts: it shows
//   provider/model   ·   mode   ·   path   ·   theme   ·   context/tokens
// ---------------------------------------------------------------------------

import { strWidth } from '../core/text.js'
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
 * @param {object} state {provider, model, mode, modeColor, cwd, theme, context,
 *   tokens, right, hoverChip, heldChip} hoverChip/heldChip = 'model'|'mode'
 * @returns {Array<{id:'model'|'mode', x, y, w}>} clickable zones of the chips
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

  // --- environment data, well spaced --------------------------------------
  // they are added while they fit: on a narrow terminal they drop off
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

  return zones
}

/** Does it all fit in a single row? (in case there are two someday) */
export function footerFits(state, w, lines = 1) {
  const model = `${state.provider || 'decail'}/${state.model || '-'}`
  const need = chipWidth(model) + 1 + chipWidth(`▸ ${state.mode || 'build'}`) + 4
  return need <= w * lines
}