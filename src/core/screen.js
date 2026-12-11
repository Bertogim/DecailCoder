// ---------------------------------------------------------------------------
// screen.js — render engine: cell buffer + diff against the previous frame
//
// Everything visible goes through here. Components "draw" onto this buffer
// (character + style per cell) and flush() writes only the differences.
// ---------------------------------------------------------------------------

import { styleToSgr, RESET, moveTo, BOX } from './ansi.js'
import { strWidth, charWidth } from './wcwidth.js'
import { sliceByWidth } from './text.js'

const styleCache = new Map()

function styleKey(s) {
  return `${s.fg || ''}|${s.bg || ''}|${s.bold ? 1 : 0}${s.dim ? 1 : 0}${s.italic ? 1 : 0}${s.underline ? 1 : 0}${s.inverse ? 1 : 0}${s.strike ? 1 : 0}`
}

function keyToSgr(key, use256) {
  let seq = styleCache.get(key)
  if (seq === undefined) {
    const [fg, bg, rest] = key.split('|')
    const flags = rest.split('').map((c) => c === '1')
    seq = styleToSgr(
      {
        fg: fg || null,
        bg: bg || null,
        bold: flags[0],
        dim: flags[1],
        italic: flags[2],
        underline: flags[3],
        inverse: flags[4],
        strike: flags[5],
      },
      use256,
    )
    styleCache.set(key, seq)
  }
  return seq
}

export class Screen {
  /**
   * @param {NodeJS.WriteStream} out output (usually process.stdout)
   */
  constructor(out, opts = {}) {
    this.out = out
    this.use256 = opts.use256 ?? false
    this.width = 0
    this.height = 0
    this.cells = []   // row -> array of {ch, key}
    this.prev = null  // row -> string generated last time
    this.frames = 0
    this.pending = []
    // the background the screen was cleared with: what a style without one
    // paints over (SGR is additive: a chunk that only sets its color would
    // otherwise reset the background to the one of the terminal)
    this._fondo = ''
  }

  /** Starts a new frame. Creates/resizes the buffer when needed. */
  begin(width, height) {
    this.width = Math.max(0, width)
    this.height = Math.max(0, height)
    const w = this.width
    const h = this.height
    if (!this.cells.length || this.cells.length !== h || this.cells[0].length !== w) {
      this.cells = new Array(h)
      for (let y = 0; y < h; y++) this.cells[y] = new Array(w)
      this.prev = null // forces a full re-render
    }
    for (let y = 0; y < h; y++) {
      const row = this.cells[y]
      for (let x = 0; x < w; x++) row[x] = null
    }
    this.pending = []
  }

  /**
   * The background that is already painted at that point: the cell to the
   * left, or the one the screen was cleared with. A style without a
   * background means "whatever is behind", and that is decided here.
   */
  bgHeredado(x, y) {
    if (x > 0 && this.cells[y]) {
      const left = this.cells[y][x - 1]
      const bg = left?.key ? left.key.split('|')[1] : ''
      if (bg) return bg
    }
    return this._fondo
  }

  /** Writes a styled character into a cell. Returns the consumed width. */
  put(x, y, ch, style) {
    if (y < 0 || y >= this.height || x < 0 || x >= this.width) return 0
    const cw = charWidth(ch.codePointAt(0))
    if (x + cw > this.width) {
      this.cells[y][x] = { ch: ' ', key: keyOf(style, this, x, y) }
      return 1
    }
    const key = keyOf(style, this, x, y)
    this.cells[y][x] = { ch, key }
    if (cw === 2) this.cells[y][x + 1] = { ch: '', key }
    return cw
  }

  /** Fills a rectangle with spaces of the given style (background included) */
  fill(x, y, w, h, style) {
    const key = keyOf(style, this, x, y)
    for (let row = y; row < y + h; row++) {
      if (row < 0 || row >= this.height) continue
      for (let col = x; col < x + w; col++) {
        if (col < 0 || col >= this.width) continue
        this.cells[row][col] = { ch: ' ', key }
      }
    }
  }

  /** Fills the WHOLE screen with the base style (global background) */
  clear(style) {
    // the screen remembers its background: text without one paints over it
    this._fondo = style?.bg || ''
    this.fill(0, 0, this.width, this.height, style)
  }

  /**
   * Writes a string clipped to the given width.
   * @param {number} x
   * @param {number} y
   * @param {string} str text without ANSI
   * @param {object} style
   * @param {number} [maxWidth] defaults to the end of the line
   * @param {string} [ellipsis] when truncating
   * @returns {number} columns written
   */
  text(x, y, str, style, maxWidth = this.width - x, ellipsis = '') {
    if (y < 0 || y >= this.height) return 0
    if (maxWidth <= 0) return 0
    const s = String(str ?? '')
    let visible = strWidth(s)
    let src = s
    if (visible > maxWidth) {
      src = sliceByWidth(s, maxWidth - strWidth(ellipsis)) + ellipsis
      visible = strWidth(src)
    }
    let col = x
    for (const ch of src) {
      const cw = charWidth(ch.codePointAt(0))
      if (col + cw > x + maxWidth) break
      col += this.put(col, y, ch, style)
    }
    return col - x
  }

  /**
   * Writes a list of differently styled segments.
   * @param {Array<[string, object]>} segments
   */
  segments(x, y, segments, maxWidth) {
    let col = x
    for (const [text, style] of segments) {
      if (col >= x + maxWidth) break
      col += this.text(col, y, text, style, x + maxWidth - col)
    }
    return col - x
  }

  /** Draws a border box around an area */
  border(x, y, w, h, style, kind = 'rounded') {
    if (w < 2 || h < 2) return
    const b = BOX[kind]
    this.text(x, y, b.tl + b.h.repeat(w - 2) + b.tr, style, w)
    for (let row = y + 1; row < y + h - 1; row++) {
      this.text(x, row, b.v, style, 1)
      this.text(x + w - 1, row, b.v, style, 1)
    }
    this.text(x, y + h - 1, b.bl + b.h.repeat(w - 2) + b.br, style, w)
  }

  /** Converts the buffer to plain text lines (useful for tests) */
  toPlain() {
    const rows = []
    for (let y = 0; y < this.height; y++) {
      let line = ''
      for (let x = 0; x < this.width; x++) {
        const cell = this.cells[y][x]
        line += cell ? cell.ch || ' ' : ' '
      }
      rows.push(line.replace(/\s+$/, ''))
    }
    return rows
  }

  /** Computes the lines to emit and stores them */
  render() {
    this.frames++
    const lines = []
    for (let y = 0; y < this.height; y++) {
      let out = ''
      let curKey = null
      let chunk = ''
      const flush = () => {
        if (curKey !== null && chunk) out += keyToSgr(curKey, this.use256) + chunk
      }
      for (let x = 0; x < this.width; x++) {
        const cell = this.cells[y][x]
        const key = cell ? cell.key : ''
        const ch = cell ? cell.ch || ' ' : ' '
        if (cell && cell.ch === '') continue // continuation cell
        if (key !== curKey) {
          flush()
          curKey = key
          chunk = ch
        } else {
          chunk += ch
        }
      }
      flush()
      lines.push(out)
    }
    this.rows = lines
    return lines
  }

  /** Emits only the differences against the previous frame */
  flush() {
    this.render()
    const out = []
    for (let y = 0; y < this.height; y++) {
      const line = this.rows[y]
      const prev = this.prev ? this.prev[y] : null
      if (line === prev) continue
      out.push(moveTo(y, 0) + line + RESET)
    }
    this.prev = this.rows
    if (out.length) {
      this.out.write(out.join(''))
    }
    return out.length
  }
}

/**
 * The key of a cell. A style WITHOUT a background does not mean "the one of
 * the terminal": it means "whatever is painted behind", and that is what
 * `bgHeredado` answers. Without it, the reset that every SGR carries now
 * (see styleToSgr) would leave the text on the background of the terminal
 * (lighter, or of another color), and the scrim of the dialogs could not dim
 * it either: the text stayed "highlighted" over the dimmed background.
 */
function keyOf(style, screen, x, y) {
  if (!style) return ''
  const bg = style.bg || (screen ? screen.bgHeredado(x, y) : '')
  if (bg === style.bg) return styleKey(style)
  return styleKey({ ...style, bg })
}
