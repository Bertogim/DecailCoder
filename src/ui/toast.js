// ---------------------------------------------------------------------------
// toast.js — aviso flotante ARRIBA A LA DERECHA (copiado, errores, avisos)
//
// Es un chip de una sola línea, sin borde, para que no se confunda con el
// panel de mensajes pendientes, que vive abajo a la izquierda.
// ---------------------------------------------------------------------------

import { strWidth, truncate } from '../core/text.js'

/**
 * Dibuja el toast pegado a la esquina superior derecha del área de mensajes.
 * @param {Screen} screen
 * @param {object} t tema
 * @param {object} rect {x,y,w,h} el área de mensajes
 * @param {object} toast {text, kind:'ok'|'err'|'warn'}
 */
export function renderToast(screen, t, rect, toast) {
  if (!toast) return

  const icon =
    toast.kind === 'err' ? t.glyphs.cross : toast.kind === 'warn' ? t.glyphs.dot : t.glyphs.check
  const color = toast.kind === 'err' ? t.toast.err : toast.kind === 'warn' ? t.toast.warn : t.toast.ok

  const body = `${icon} ${truncate(toast.text, rect.w - 6)}`
  const boxW = strWidth(body) + 2
  const bx = rect.x + rect.w - boxW - 1
  const by = rect.y + 1

  // fondo opaco para que se lea sobre lo que haya detrás
  screen.fill(bx, by, boxW, 1, { bg: t.toast.bg })
  screen.text(bx + 1, by, icon + ' ', { fg: color, bg: t.toast.bg, bold: true }, 2)
  screen.text(bx + 3, by, truncate(toast.text, Math.max(0, boxW - 4)), {
    fg: toast.kind === 'ok' ? t.toast.fg : color,
    bg: t.toast.bg,
    bold: toast.kind === 'ok',
  })
}

export default renderToast