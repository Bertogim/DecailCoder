// ---------------------------------------------------------------------------
// screen.js — motor de render: buffer de celdas + diff contra el frame anterior
//
// Todo lo que se ve pasa por aquí. Los componentes "dibujan" sobre este buffer
// (carácter + estilo por celda) y flush() escribe solo las diferencias.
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
   * @param {NodeJS.WriteStream} out salida (normalmente process.stdout)
   */
  constructor(out, opts = {}) {
    this.out = out
    this.use256 = opts.use256 ?? false
    this.width = 0
    this.height = 0
    this.cells = []   // fila -> array de {ch, key}
    this.prev = null  // fila -> string generado la vez anterior
    this.frames = 0
    this.pending = []
  }

  /** Inicia un frame nuevo. Crea/redimensiona el buffer si hace falta. */
  begin(width, height) {
    this.width = Math.max(0, width)
    this.height = Math.max(0, height)
    const w = this.width
    const h = this.height
    if (!this.cells.length || this.cells.length !== h || this.cells[0].length !== w) {
      this.cells = new Array(h)
      for (let y = 0; y < h; y++) this.cells[y] = new Array(w)
      this.prev = null // fuerza re-render completo
    }
    for (let y = 0; y < h; y++) {
      const row = this.cells[y]
      for (let x = 0; x < w; x++) row[x] = null
    }
    this.pending = []
  }

  /** Escribe un carácter con estilo en una celda. Devuelve ancho consumido. */
  put(x, y, ch, style) {
    if (y < 0 || y >= this.height || x < 0 || x >= this.width) return 0
    const cw = charWidth(ch.codePointAt(0))
    if (x + cw > this.width) {
      this.cells[y][x] = { ch: ' ', key: keyOf(style) }
      return 1
    }
    this.cells[y][x] = { ch, key: keyOf(style) }
    if (cw === 2) this.cells[y][x + 1] = { ch: '', key: keyOf(style) }
    return cw
  }

  /** Rellena un rectángulo con espacios del estilo dado (fondo incluido) */
  fill(x, y, w, h, style) {
    const key = keyOf(style)
    for (let row = y; row < y + h; row++) {
      if (row < 0 || row >= this.height) continue
      for (let col = x; col < x + w; col++) {
        if (col < 0 || col >= this.width) continue
        this.cells[row][col] = { ch: ' ', key }
      }
    }
  }

  /** Rellena TODA la pantalla con el estilo base (fondo global) */
  clear(style) {
    this.fill(0, 0, this.width, this.height, style)
  }

  /**
   * Escribe una cadena haciendo clip al ancho indicado.
   * @param {number} x
   * @param {number} y
   * @param {string} str texto sin ANSI
   * @param {object} style
   * @param {number} [maxWidth] por defecto hasta el final de la línea
   * @param {string} [ellipsis] si se trunca
   * @returns {number} columnas escritas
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
   * Escribe una lista de segmentos con estilo distinto.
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

  /** Dibuja un recuadro (borde) alrededor de un área */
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

  /** Convierte el buffer a líneas de texto plano (útil para tests) */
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

  /** Calcula las líneas a emitir y las guarda */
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
        if (cell && cell.ch === '') continue // celda de continuación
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

  /** Emite solo las diferencias respecto al frame anterior */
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

function keyOf(style) {
  if (!style) return ''
  return styleKey(style)
}