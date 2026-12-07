// ---------------------------------------------------------------------------
// editor.js — buffer de texto multi-línea con cursor (núcleo de la caja de
// entrada). Sin dependencias, puro JavaScript.
// ---------------------------------------------------------------------------

export class TextBuffer {
  constructor(initial = '') {
    this.lines = String(initial).split('\n')
    this.cy = this.lines.length - 1
    this.cx = 0
    this.scrollX = 0
  }

  /** Texto completo */
  get value() {
    return this.lines.join('\n')
  }

  set value(text) {
    const lines = String(text).split('\n')
    this.lines = lines
    this.cy = lines.length - 1
    this.cx = 0
  }

  /** Número de líneas */
  get lineCount() {
    return this.lines.length
  }

  /** Línea actual como array de code points */
  get current() {
    return Array.from(this.lines[this.cy])
  }

  /** ¿Está vacío (o solo espacios)? */
  get blank() {
    return this.value.trim() === ''
  }

  /** Inserta texto (puede contener \n) en el cursor */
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
  }

  /** Borra hacia atrás */
  backspace() {
    if (this.cx > 0) {
      const cur = this.current
      cur.splice(this.cx - 1, 1)
      this.lines[this.cy] = cur.join('')
      this.cx -= 1
      return
    }
    if (this.cy > 0) {
      const prev = this.lines[this.cy - 1]
      const cur = this.lines[this.cy]
      this.cx = Array.from(prev).length
      this.lines.splice(this.cy - 1, 2, prev + cur)
      this.cy -= 1
    }
  }

  /** Suprimir (delete) */
  del() {
    const cur = this.current
    if (this.cx < cur.length) {
      cur.splice(this.cx, 1)
      this.lines[this.cy] = cur.join('')
      return
    }
    if (this.cy < this.lines.length - 1) {
      const next = this.lines[this.cy + 1]
      this.lines.splice(this.cy, 2, this.lines[this.cy] + next)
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

  moveUp() {
    if (this.cy === 0) return false
    this.cy -= 1
    this.cx = Math.min(this.cx, this.current.length)
    return true
  }

  moveDown() {
    if (this.cy >= this.lines.length - 1) return false
    this.cy += 1
    this.cx = Math.min(this.cx, this.current.length)
    return true
  }

  home() {
    this.cx = 0
  }

  end() {
    this.cx = this.current.length
  }

  /** Ajusta el scroll horizontal para que el cursor sea visible */
  syncScroll(innerWidth) {
    const pos = strWidth(this.current.slice(0, this.cx).join(''))
    if (pos < this.scrollX) this.scrollX = Math.max(0, pos - 2)
    if (pos >= this.scrollX + innerWidth) this.scrollX = Math.max(0, pos - innerWidth + 2)
  }

  /** Fragmento visible de la línea actual */
  visibleLine(row, innerWidth) {
    const src = Array.from(this.lines[row] || '')
    let out = ''
    let w = 0
    let skipped = 0
    for (let i = 0; i < src.length; i++) {
      const cw = charW(src[i])
      if (skipped < this.scrollX) {
        skipped += cw
        continue
      }
      if (w + cw > innerWidth) break
      out += src[i]
      w += cw
    }
    return { text: out, width: w }
  }

  /** Posición X (ancho) del cursor dentro de la línea visible */
  cursorVisualX() {
    return Math.max(0, strWidth(this.current.slice(0, this.cx).join('')) - this.scrollX)
  }
}

// --- pequeñas utilidades locales (evitan ciclos de import) ---------------
function charW(ch) {
  const cp = ch.codePointAt(0)
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0
  return isWide(cp) ? 2 : 1
}

const WIDE_RANGES = [
  [0x1100, 0x115f], [0x2e80, 0x303e], [0x3041, 0x33ff], [0x3400, 0x4dbf],
  [0x4e00, 0x9fff], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe6f],
  [0xff00, 0xff60], [0x1f300, 0x1f64f], [0x1f680, 0x1f6ff], [0x1f900, 0x1f9ff],
  [0x20000, 0x3fffd],
]

function isWide(cp) {
  for (const [a, b] of WIDE_RANGES) if (cp >= a && cp <= b) return true
  return false
}

function strWidth(s) {
  let w = 0
  for (const ch of s) w += charW(ch)
  return w
}