// ---------------------------------------------------------------------------
// text.js — recorte, truncado y wrapping de texto para la terminal
// ---------------------------------------------------------------------------

import { strWidth, charWidth } from './wcwidth.js'

export { strWidth, charWidth }

/** Elimina secuencias ANSI de una cadena */
export function stripAnsi(str) {
  return str.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
}

/** Parte una cadena en trozos de ancho exacto o menor, sin romper grafemas */
export function sliceByWidth(str, maxWidth) {
  const out = []
  let w = 0
  for (const ch of str) {
    const cw = charWidth(ch.codePointAt(0))
    if (w + cw > maxWidth) break
    out.push(ch)
    w += cw
  }
  return out.join('')
}

/** Ancho de una cadena sobre el máximo pedido */
export function clampWidth(str, maxWidth) {
  return sliceByWidth(str, maxWidth)
}

/**
 * Trunca una cadena a maxWidth, añadiendo '…' si sobra.
 */
export function truncate(str, maxWidth, ellipsis = '…') {
  if (maxWidth <= 0) return ''
  if (strWidth(str) <= maxWidth) return str
  if (maxWidth === 1) return ellipsis
  return sliceByWidth(str, maxWidth - 1) + ellipsis
}

/**
 * Parte una línea respetando palabras (word wrap).
 * Devuelve un array de líneas visibles.
 */
export function wrapWords(str, maxWidth) {
  if (maxWidth <= 0) return ['']
  const words = String(str).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const lines = []
  let line = ''
  for (const word of words) {
    // Palabra más larga que la línea: partirla a lo bruto
    if (strWidth(word) > maxWidth) {
      if (line) {
        lines.push(line)
        line = ''
      }
      let rest = word
      while (strWidth(rest) > maxWidth) {
        lines.push(sliceByWidth(rest, maxWidth))
        rest = rest.slice(sliceByWidth(rest, maxWidth).length)
      }
      line = rest
      continue
    }
    const candidate = line ? line + ' ' + word : word
    if (strWidth(candidate) <= maxWidth) {
      line = candidate
    } else {
      lines.push(line)
      line = word
    }
  }
  if (line) lines.push(line)
  return lines
}

/**
 * Divide texto en líneas: respeta \n y wrapping de palabras.
 * `indentWidth` descuenta espacio del ancho útil.
 */
export function wrapText(str, maxWidth) {
  const result = []
  for (const raw of String(str).split('\n')) {
    if (raw === '') {
      result.push('')
      continue
    }
    for (const l of wrapWords(raw, maxWidth)) result.push(l)
  }
  return result
}

/** Repite una cadena n veces */
export function repeat(ch, n) {
  if (n <= 0) return ''
  return ch.repeat(n)
}

/** Rellena con espacios hasta llegar al ancho indicado (derecha) */
export function padRight(str, width) {
  const w = strWidth(str)
  if (w >= width) return str
  return str + ' '.repeat(width - w)
}

/** Rellena con espacios hasta llegar al ancho indicado (izquierda) */
export function padLeft(str, width) {
  const w = strWidth(str)
  if (w >= width) return str
  return ' '.repeat(width - w) + str
}

/** Centra una cadena en un ancho dado */
export function center(str, width) {
  const w = strWidth(str)
  if (w >= width) return str
  const left = Math.floor((width - w) / 2)
  return ' '.repeat(left) + str
}