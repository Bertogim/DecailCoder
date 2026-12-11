// ---------------------------------------------------------------------------
// text.js — clipping, truncation and text wrapping for the terminal
// ---------------------------------------------------------------------------

import { strWidth, charWidth } from './wcwidth.js'

export { strWidth, charWidth }

/** Removes ANSI sequences from a string */
export function stripAnsi(str) {
  return str.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
}

/** Splits a string into chunks of exact width or less, without breaking graphemes */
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

/** Width of a string against the requested maximum */
export function clampWidth(str, maxWidth) {
  return sliceByWidth(str, maxWidth)
}

/**
 * Truncates a string to maxWidth, appending '…' when there is extra text.
 */
export function truncate(str, maxWidth, ellipsis = '…') {
  if (maxWidth <= 0) return ''
  if (strWidth(str) <= maxWidth) return str
  if (maxWidth === 1) return ellipsis
  return sliceByWidth(str, maxWidth - 1) + ellipsis
}

/**
 * Wraps keeping the spaces of the original: the separators between words are
 * NOT normalized (the hints of the dialogs breathe with their double spaces),
 * unlike wrapWords. The spaces at the edges of the text (and at a break) are
 * dropped: the drawing puts its own margins. A word that does not fit in a
 * line by itself (a path, a key) breaks by characters, as wrapWords does.
 */
export function wrapKeep(str, maxWidth) {
  const w = Math.max(1, maxWidth)
  const out = []
  let line = ''
  // each token carries the spaces that follow it, so nothing is normalized
  for (const tok of String(str).match(/\S+\s*/g) || []) {
    const word = tok.trimEnd()
    if (strWidth(word) > w) {
      if (line) {
        out.push(line.trimEnd())
        line = ''
      }
      let resto = word
      while (strWidth(resto) > w) {
        const trozo = sliceByWidth(resto, w)
        out.push(trozo)
        resto = resto.slice(trozo.length)
      }
      line = resto + ' '
      continue
    }
    if (line && strWidth(line) + strWidth(word) > w) {
      out.push(line.trimEnd())
      line = word + ' '
    } else {
      line += tok
    }
  }
  out.push(line.trimEnd())
  return out.some((l) => l.trim()) ? out : ['']
}

/**
 * Splits a line respecting words (word wrap).
 * Returns an array of visible lines.
 */
export function wrapWords(str, maxWidth) {
  if (maxWidth <= 0) return ['']
  const words = String(str).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const lines = []
  let line = ''
  for (const word of words) {
    // Word longer than the line: split it the hard way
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
 * Splits text into lines: respects \n and word wrapping.
 * `indentWidth` subtracts space from the usable width.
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

/** Repeats a string n times */
export function repeat(ch, n) {
  if (n <= 0) return ''
  return ch.repeat(n)
}

/** Pads with spaces up to the given width (right) */
export function padRight(str, width) {
  const w = strWidth(str)
  if (w >= width) return str
  return str + ' '.repeat(width - w)
}

/** Pads with spaces up to the given width (left) */
export function padLeft(str, width) {
  const w = strWidth(str)
  if (w >= width) return str
  return ' '.repeat(width - w) + str
}

/** Centers a string inside a given width */
export function center(str, width) {
  const w = strWidth(str)
  if (w >= width) return str
  const left = Math.floor((width - w) / 2)
  return ' '.repeat(left) + str
}