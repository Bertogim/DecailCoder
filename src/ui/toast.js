// ---------------------------------------------------------------------------
// toast.js — floating notices at the TOP (copied, errors, warnings)
//
// They all go above the message area, stacked: when several are pending they
// are all visible at once instead of eating each other. Each one is a single
// row chip with side borders, so it never looks like the pending panel, which
// lives at the bottom left.
// ---------------------------------------------------------------------------

import { strWidth, truncate } from '../core/text.js'

/** Draws a toast glued to the top right corner of the message area. */
function one(screen, t, rect, toast, by) {
  const icon =
    toast.kind === 'err' ? t.glyphs.cross : toast.kind === 'warn' ? t.glyphs.dot : t.glyphs.check
  const color = toast.kind === 'err' ? t.toast.err : toast.kind === 'warn' ? t.toast.warn : t.toast.ok

  const body = icon + ' ' + truncate(toast.text, rect.w - 8)
  const boxW = Math.min(rect.w - 2, strWidth(body) + 4)
  const bx = rect.x + rect.w - boxW - 1

  // opaque background so it reads over whatever is behind
  screen.fill(bx, by, boxW, 1, { bg: t.toast.bg })
  // frame: two vertical bars on the sides
  screen.text(bx, by, '│', { fg: t.toast.border, bg: t.toast.bg }, 1)
  screen.text(bx + boxW - 1, by, '│', { fg: t.toast.border, bg: t.toast.bg }, 1)
  screen.text(bx + 2, by, body, {
    fg: toast.kind === 'ok' ? t.toast.fg : color,
    bg: t.toast.bg,
    bold: toast.kind === 'ok',
  }, boxW - 4)
}

/**
 * Draws the stack of notices, oldest (top) to newest (bottom).
 * @param {Array<{text:string, kind:'ok'|'err'|'warn'}>} toasts
 */
export function renderToasts(screen, t, rect, toasts, top = 0) {
  if (!toasts || !toasts.length) return
  // `top` = rows to skip, so they stack under another top window
  const skip = Math.max(0, top)
  const max = Math.max(1, rect.h - 2 - skip)
  const shown = toasts.slice(-max)
  for (let i = 0; i < shown.length; i++) {
    one(screen, t, rect, shown[i], rect.y + 1 + skip + i)
  }
}

/** Compatibility: a single notice */
export function renderToast(screen, t, rect, toast) {
  renderToasts(screen, t, rect, toast ? [toast] : [])
}

export default renderToasts