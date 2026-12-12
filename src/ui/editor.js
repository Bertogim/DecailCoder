// ---------------------------------------------------------------------------
// editor.js — multi-line text buffer with cursor and visual wrapping.
//
// The text wraps cleanly BY WORDS when drawing: if a word does not fit whole on
// the row, the break happens at the last possible space; only when there is no
// space at all is it cut by characters. The real buffer content never changes
// (a \n is still only what you type with ⇧⏎).
// ---------------------------------------------------------------------------

import { charWidth } from '../core/text.js'

export class TextBuffer {
  constructor(initial = '') {
    this.lines = String(initial).split('\n')
    this.cy = this.lines.length - 1
    this.cx = 0
    this.scrollY = 0 // first visible row of the box
    this.viewWidth = 0 // real usable width (set by the box when drawing)
    this._wrapW = -1
    this._wrap = null
  }

  /** Full text */
  get value() {
    return this.lines.join('\n')
  }

  set value(text) {
    const lines = String(text).split('\n')
    this.lines = lines
    this.cy = lines.length - 1
    // the cursor goes to the end: after recalling from history you keep typing
    this.cx = Array.from(lines[this.cy]).length
    this._wrap = null
  }

  /** Number of lines */
  get lineCount() {
    return this.lines.length
  }

  /** Current line as an array of code points */
  get current() {
    return Array.from(this.lines[this.cy])
  }

  /** Is it empty (or only spaces)? */
  get blank() {
    return this.value.trim() === ''
  }

  /**
   * Replaces a whole line (the autocompletion popup inserts with this).
   * The wrap cache is dropped: writing `lines[i]` directly would leave the
   * box painting the text of the previous render.
   */
  setLine(index, text) {
    if (index < 0 || index >= this.lines.length) return
    this.lines[index] = text
    this._wrap = null
  }

  /** Inserts text (it may contain \n) at the cursor */
  insert(text) {
    if (!text) return
    const chunks = text.split('\n')
    const cur = this.current
    const before = cur.slice(0, this.cx).join('')
    const after = cur.slice(this.cx).join('')
    if (chunks.length === 1) {
      this.lines[this.cy] = before + text + after
      this.cx += Array.from(text).length
    } else {
      const rest = this.lines.slice(this.cy + 1)
      this.lines = this.lines.slice(0, this.cy)
      const newLines = []
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i]
        newLines.push(i === 0 ? before + c : c)
      }
      newLines[newLines.length - 1] = newLines[newLines.length - 1] + after
      this.lines.push(...newLines, ...rest)
      this.cy += chunks.length - 1
      this.cx = Array.from(chunks[chunks.length - 1]).length
    }
    this._wrap = null
  }

  /** Deletes backwards */
  backspace() {
    if (this.cx > 0) {
      const cur = this.current
      // an [Image N] is ONE piece: erasing inside it erases it whole
      const texto = cur.join('')
      const marca = /\[Image \d+\]/g
      let m
      while ((m = marca.exec(texto))) {
        const fin = m.index + m[0].length
        if (this.cx > m.index && this.cx <= fin) {
          this.lines[this.cy] = texto.slice(0, m.index) + texto.slice(fin)
          this.cx = m.index
          this._wrap = null
          return
        }
      }
      cur.splice(this.cx - 1, 1)
      this.lines[this.cy] = cur.join('')
      this.cx -= 1
      this._wrap = null
      return
    }
    if (this.cy > 0) {
      const prev = this.lines[this.cy - 1]
      const cur = this.lines[this.cy]
      this.cx = Array.from(prev).length
      this.lines.splice(this.cy - 1, 2, prev + cur)
      this.cy -= 1
      this._wrap = null
    }
  }

  /** Delete (delete key) */
  del() {
    const cur = this.current
    if (this.cx < cur.length) {
      // an [Image N] is ONE piece: erasing inside it erases it whole
      const texto = cur.join('')
      const marca = /\[Image \d+\]/g
      let m
      while ((m = marca.exec(texto))) {
        const fin = m.index + m[0].length
        if (this.cx >= m.index && this.cx < fin) {
          this.lines[this.cy] = texto.slice(0, m.index) + texto.slice(fin)
          this.cx = m.index
          this._wrap = null
          return
        }
      }
      cur.splice(this.cx, 1)
      this.lines[this.cy] = cur.join('')
      this._wrap = null
      return
    }
    if (this.cy < this.lines.length - 1) {
      const next = this.lines[this.cy + 1]
      this.lines.splice(this.cy, 2, this.lines[this.cy] + next)
      this._wrap = null
    }
  }

  moveLeft() {
    if (this.cx > 0) this.cx -= 1
    else if (this.cy > 0) {
      this.cy -= 1
      this.cx = Array.from(this.lines[this.cy]).length
    }
  }

  moveRight() {
    if (this.cx < this.current.length) this.cx += 1
    else if (this.cy < this.lines.length - 1) {
      this.cy += 1
      this.cx = 0
    }
  }

  /**
   * Moves up one VISUAL ROW (when the line is wrapped, it moves inside it).
   * @returns {boolean} true when it moved
   */
  moveUp() {
    if (this.viewWidth) {
      const rows = this.rows(this.viewWidth)
      const row = this.cursorRow(this.viewWidth)
      if (row <= 0) return false
      const from = rows[row]
      const to = rows[row - 1]
      const col = this.cx - from.start
      this.cy = to.line
      this.cx = Math.min(to.start + col, to.end)
      this._clampCx()
      return true
    }
    if (this.cy === 0) return false
    this.cy -= 1
    this.cx = Math.min(this.cx, this.current.length)
    return true
  }

  /**
   * Moves down one VISUAL ROW (when the line is wrapped, it moves inside it).
   * @returns {boolean} true when it moved
   */
  moveDown() {
    if (this.viewWidth) {
      const rows = this.rows(this.viewWidth)
      const row = this.cursorRow(this.viewWidth)
      if (row >= rows.length - 1) return false
      const from = rows[row]
      const to = rows[row + 1]
      const col = this.cx - from.start
      this.cy = to.line
      this.cx = Math.min(to.start + col, to.end)
      this._clampCx()
      return true
    }
    if (this.cy >= this.lines.length - 1) return false
    this.cy += 1
    this.cx = Math.min(this.cx, this.current.length)
    return true
  }

  /** Can it move up a visual row? (if not, ↑ pulls the history) */
  canUp() {
    if (this.viewWidth) return this.cursorRow(this.viewWidth) > 0
    return this.cy > 0
  }

  /** Can it move down a visual row? (if not, ↓ pulls the history) */
  canDown() {
    if (this.viewWidth) return this.cursorRow(this.viewWidth) < this.rows(this.viewWidth).length - 1
    return this.cy < this.lines.length - 1
  }

  home() {
    this.cx = 0
  }

  end() {
    this.cx = this.current.length
  }

  _clampCx() {
    this.cx = Math.min(this.cx, this.current.length)
  }

  // --- visual wrapping -----------------------------------------------------

  /**
   * Visible rows of the buffer for a given width (cached by width).
   * Each row: {line, start, end, text} (start/end are code point columns
   * inside the logical line).
   */
  rows(width) {
    const w = Math.max(4, Math.floor(width))
    if (this._wrap && this._wrapW === w) return this._wrap
    const out = []
    for (let li = 0; li < this.lines.length; li++) {
      const cps = Array.from(this.lines[li])
      if (!cps.length) {
        out.push({ line: li, start: 0, end: 0, text: '' })
        continue
      }
      let i = 0
      while (i < cps.length) {
        let wAcc = 0
        let end = i
        let lastSpace = -1
        while (end < cps.length) {
          const cw = charWidth(cps[end].codePointAt(0))
          if (wAcc + cw > w) break
          if (cps[end] === ' ') lastSpace = end
          wAcc += cw
          end++
        }
        // text left over: break at the last space (clean break between
        // words); when there is none, cut by characters
        let brk = end
        if (brk < cps.length && lastSpace > i) brk = lastSpace + 1
        if (brk <= i) brk = Math.min(i + 1, cps.length)
        out.push({ line: li, start: i, end: brk, text: cps.slice(i, brk).join('') })
        i = brk
      }
    }
    this._wrap = out
    this._wrapW = w
    return out
  }

  /** The visual row the cursor is on */
  cursorRow(width) {
    const rows = this.rows(width)
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      if (r.line !== this.cy) continue
      if (this.cx >= r.start && this.cx < r.end) return i
    }
    // at the end of the line: the last row of that line
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].line === this.cy) return i
    return 0
  }

  /** Visual width of the current row text that sits before the cursor */
  cursorX(width) {
    const rows = this.rows(width)
    const r = rows[this.cursorRow(width)]
    const cps = Array.from(this.lines[this.cy])
    let w = 0
    for (let i = r.start; i < this.cx && i < cps.length; i++) w += charWidth(cps[i].codePointAt(0))
    return w
  }
}