// ---------------------------------------------------------------------------
// ansi.js — secuencias de escape, colores y helpers de estilo
// ---------------------------------------------------------------------------

export const ESC = '\x1b['

/** Colores ANSI por nombre (xterm), útiles como fallback */
export const NAMED = {
  black: 0, red: 1, green: 2, yellow: 3, blue: 4,
  magenta: 5, cyan: 6, white: 7, gray: 8, grey: 8,
}

/** #rrggbb -> {r,g,b} */
export function hexToRgb(hex) {
  if (typeof hex !== 'string') return null
  let h = hex.trim()
  if (h.startsWith('#')) h = h.slice(1)
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
  if (h.length !== 6) return null
  const n = parseInt(h, 16)
  if (Number.isNaN(n)) return null
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

/** Color ANSI 256 desde hex (para terminales sin truecolor) */
export function hexTo256(hex) {
  const rgb = hexToRgb(hex)
  if (!rgb) return null
  const { r, g, b } = rgb
  if (r === g && g === b) {
    if (r < 8) return 16
    if (r > 248) return 231
    return Math.round(((r - 8) / 247) * 24) + 232
  }
  return 16 + 36 * Math.round((r / 255) * 5) + 6 * Math.round((g / 255) * 5) + Math.round((b / 255) * 5)
}

/** Construye el código SGR para un estilo plano {fg,bg,bold,...} */
export function styleToSgr(style, use256 = false) {
  if (!style) return ''
  const codes = []
  if (style.fg) {
    if (use256) codes.push(`38;5;${hexTo256(style.fg) ?? 7}`)
    else {
      const c = hexToRgb(style.fg)
      if (c) codes.push(`38;2;${c.r};${c.g};${c.b}`)
    }
  }
  if (style.bg) {
    if (use256) codes.push(`48;5;${hexTo256(style.bg) ?? 0}`)
    else {
      const c = hexToRgb(style.bg)
      if (c) codes.push(`48;2;${c.r};${c.g};${c.b}`)
    }
  }
  if (style.bold) codes.push('1')
  if (style.dim) codes.push('2')
  if (style.italic) codes.push('3')
  if (style.underline) codes.push('4')
  if (style.blink) codes.push('5')
  if (style.inverse) codes.push('7')
  if (style.strike) codes.push('9')
  return codes.length ? ESC + codes.join(';') + 'm' : ''
}

export const RESET = ESC + '0m'

/** {r,g,b} -> '#rrggbb' */
export function rgbToHex({ r, g, b }) {
  const h = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`
}

/**
 * Mezcla dos colores hexadecimales. t=0 -> a, t=1 -> b.
 * Sirve para aclarar u oscurecer un color de acento sobre un fondo.
 */
export function mixHex(a, b, t) {
  const ca = hexToRgb(a)
  const cb = hexToRgb(b)
  if (!ca) return b
  if (!cb) return a
  return rgbToHex({
    r: ca.r + (cb.r - ca.r) * t,
    g: ca.g + (cb.g - ca.g) * t,
    b: ca.b + (cb.b - ca.b) * t,
  })
}

/** Aclara un color (mezcla con blanco) */
export function lighten(hex, amount) {
  return mixHex(hex, '#ffffff', amount)
}

/** Oscurece un color (mezcla con negro) */
export function darken(hex, amount) {
  return mixHex(hex, '#000000', amount)
}

/** Secuencias de control de pantalla/tty */
export const ENTER_ALT = ESC + '?1049h'
export const EXIT_ALT = ESC + '?1049l'
export const HIDE_CURSOR = ESC + '?25l'
export const SHOW_CURSOR = ESC + '?25h'
export const MOUSE_ON = ESC + '?1000h' + ESC + '?1002h' + ESC + '?1006h'
export const MOUSE_OFF = ESC + '?1000l' + ESC + '?1002l' + ESC + '?1006l'
export const BRACKET_PASTE_ON = ESC + '?2004h'
export const BRACKET_PASTE_OFF = ESC + '?2004l'

// --- protocolo de teclado: permite distinguir ⇧⏎ de ⏎ -----------------------
// Mejora progresiva: los terminales que no lo soportan ignoran la secuencia y
// todo sigue funcionando igual (⇧⏎ seguirá enviando \r).
export const KITTY_KEYS_ON = ESC + '>1u' // kitty/ghostty/wezterm/foot
export const KITTY_KEYS_OFF = ESC + '<u'
export const MODIFY_OTHER_ON = ESC + '>4;2m' // xterm modifyOtherKeys
export const MODIFY_OTHER_OFF = ESC + '>4;0m'
export const KEYBOARD_ENHANCED_ON = KITTY_KEYS_ON + MODIFY_OTHER_ON
export const KEYBOARD_ENHANCED_OFF = MODIFY_OTHER_OFF + KITTY_KEYS_OFF

export function moveTo(row, col) {
  return ESC + (row + 1) + ';' + (col + 1) + 'H'
}

/** Limpia desde el cursor hasta el final de línea */
export const CLEAR_EOL = ESC + 'K'

/** Caracteres de caja, con y sin esquinas redondeadas */
export const BOX = {
  rounded: { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' },
  square: { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─', v: '│' },
  double: { tl: '╔', tr: '╗', bl: '╚', br: '╝', h: '═', v: '║' },
  heavy: { tl: '┏', tr: '┓', bl: '┗', br: '┛', h: '━', v: '┃' },
}