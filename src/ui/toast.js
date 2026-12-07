// ---------------------------------------------------------------------------
// toast.js — aviso flotante (copiado al portapapeles, errores, avisos)
// ---------------------------------------------------------------------------

import { strWidth, truncate } from '../core/text.js'
import { BOX } from '../core/ansi.js'

/**
 * Dibuja un toast pegado a la parte baja del área de mensajes.
 * @param {Screen} screen
 * @param {object} t tema
 * @param {object} rect {x,y,w,h} el área de mensajes
 * @param {object} toast {text, kind:'ok'|'err'|'warn'}
 */
export function renderToast(screen, t, rect, toast) {
  if (!toast) return
  const icon =
    toast.kind === 'err' ? t.glyphs.cross : toast.kind === 'warn' ? t.glyphs.dot : t.glyphs.check
  const color =
    toast.kind === 'err' ? t.toast.err : toast.kind === 'warn' ? t.toast.warn : t.toast.ok

  const body = truncate(`${icon} ${toast.text}`, rect.w - 6)
  const boxW = strWidth(body) + 4
  const bx = rect.x + 1
  const by = rect.y + rect.h - 2

  screen.fill(bx - 1, by - 1, boxW + 2, 3, { bg: t.toast.bg })
  screen.fill(bx, by, boxW, 1, { bg: t.toast.bg })
  screen.border(bx, by, boxW, 1, { fg: t.toast.border, bg: t.toast.bg }, 'rounded')
  screen.text(bx + 2, by, body, { fg: color, bg: t.toast.bg, bold: toast.kind === 'ok' }, boxW - 4)
}

export default renderToast