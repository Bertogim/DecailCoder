// ---------------------------------------------------------------------------
// keys.js — input parser: keyboard (raw mode) + mouse (SGR)
// ---------------------------------------------------------------------------

/** Friendly names for keys */
const KEY_ALIASES = {
  '\t': 'tab',
  '\x7f': 'backspace',
  '\x08': 'backspace',
  '\x1b': 'escape',
  ' ': 'space',
  '\x00': 'ctrl+space',
}

/** Codes that arrive in CSI-u format (enhanced keyboard protocol) */
const CP_KEY_NAMES = {
  9: 'tab',
  13: 'enter',
  27: 'escape',
  8: 'backspace',
  127: 'backspace',
  32: 'space',
}

const CSI_KEY_NAMES = {
  A: 'up',
  B: 'down',
  C: 'right',
  D: 'left',
  E: 'kpbegin',
  F: 'end',
  H: 'home',
  Z: 'shift+tab',
}

/** Converts the xterm numeric modifier (1+flags) into flags */
function modFromNumber(n) {
  const v = Math.max(0, (n || 1) - 1)
  return {
    shift: (v & 1) !== 0,
    alt: (v & 2) !== 0,
    ctrl: (v & 4) !== 0,
    meta: (v & 8) !== 0,
  }
}

/**
 * Interprets an ANSI fragment and returns {events, rest}
 * @param {string} data pending text
 * @returns {{events: Array, rest: string}}
 */
export function parseKeys(data) {
  const events = []
  let i = 0
  const s = data

  while (i < s.length) {
    const ch = s[i]

    // --- escape sequences -------------------------------------------
    if (ch === '\x1b') {
      // Bracketed paste: \x1b[200~ ... \x1b[201~  (checked before CSI)
      if (s.startsWith('\x1b[200~', i)) {
        const end = s.indexOf('\x1b[201~', i)
        if (end === -1) break
        events.push({ type: 'paste', text: s.slice(i + 6, end) })
        i = end + 6
        continue
      }
      // ESC + [ ... CSI sequence (mouse, special keys)
      if (s[i + 1] === '[') {
        const m = /^\x1b\[([\x3c-\x3f]?)([0-9;:?]*)([A-Za-z~^])/.exec(s.slice(i))
        if (m) {
          const [full, prefix, params, final] = m
          const ev = interpretCSI(prefix, params, final)
          if (ev) events.push(ev)
          i += full.length
          continue
        }
        // incomplete sequence: wait for more data
        if (/^\x1b\[[\x3c-\x3f0-9;]*$/.test(s.slice(i))) break
        // junk CSI sequence, skip it
        i += 2
        continue
      }
      // ESC + O + letter (SS3, function / keypad keys)
      if (s[i + 1] === 'O') {
        const letter = s[i + 2]
        if (letter) {
          const name = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end' }[letter]
          events.push({ type: 'key', name: name || 'f-key', raw: s.slice(i, i + 3) })
          i += 3
          continue
        }
        break
      }
      // ESC + ] ... OSC (window title, clipboard) -> consume up to BEL or ST
      if (s[i + 1] === ']') {
        const end = s.indexOf('\x07', i)
        const st = s.indexOf('\x1b\\', i)
        const stop = end === -1 ? st : st === -1 ? end : Math.min(end, st)
        if (stop === -1) break
        i = stop + (s[stop] === '\x07' ? 1 : 2)
        continue
      }
      // Bracketed paste (in case it arrives in another shape)
      if (s[i + 1] === '\x1b' && s[i + 2] === '[' && s.slice(i + 3, i + 7) === '200~') {
        const end = s.indexOf('\x1b[201~', i)
        if (end === -1) break
        events.push({ type: 'paste', text: s.slice(i + 6, end) })
        i = end + 6
        continue
      }
      // Alt + character
      if (s[i + 1]) {
        const base = s[i + 1]
        if (base === '\r' || base === '\n') {
          events.push({ type: 'key', name: 'enter', alt: true, raw: s.slice(i, i + 2) })
        } else {
          events.push({ type: 'key', name: KEY_ALIASES[base] || base, alt: true, raw: s.slice(i, i + 2) })
        }
        i += 2
        continue
      }
      events.push({ type: 'key', name: 'escape', raw: '\x1b' })
      i += 1
      continue
    }

    // --- Enter: \r = enter · \n = ctrl+j (line feed) -------------------
    if (ch === '\r') {
      events.push({ type: 'key', name: 'enter', raw: ch })
      i += 1
      continue
    }
    if (ch === '\n') {
      events.push({ type: 'key', name: 'j', ctrl: true, raw: ch })
      i += 1
      continue
    }

    // --- control keys that do NOT carry a fake modifier ----------------
    if (ch === '\t') {
      events.push({ type: 'key', name: 'tab', raw: ch })
      i += 1
      continue
    }
    if (ch === '\x7f' || ch === '\x08') {
      events.push({ type: 'key', name: 'backspace', raw: ch })
      i += 1
      continue
    }
    if (ch === ' ') {
      events.push({ type: 'key', name: 'space', raw: ch })
      i += 1
      continue
    }

    // --- ctrl + something ----------------------------------------------
    if (ch === '\x03') {
      events.push({ type: 'key', name: 'c', ctrl: true, raw: ch })
      i += 1
      continue
    }
    if (ch === '\x04') {
      events.push({ type: 'key', name: 'd', ctrl: true, raw: ch })
      i += 1
      continue
    }
    if (ch === '\x1a') {
      events.push({ type: 'key', name: 'z', ctrl: true, raw: ch })
      i += 1
      continue
    }
    if (ch === '\x00') {
      events.push({ type: 'key', name: 'space', ctrl: true, raw: ch })
      i += 1
      continue
    }

    // --- regular character ---------------------------------------------
    if (ch < ' ') {
      events.push({ type: 'key', name: String.fromCharCode(ch.charCodeAt(0) + 96), ctrl: true, raw: ch })
      i += 1
      continue
    }

    // group runs of printable characters to avoid event spam
    let j = i
    while (j < s.length && s[j] >= ' ' && s[j] !== '\x1b') j++
    const run = s.slice(i, j)
    events.push({ type: 'key', name: 'text', text: run, raw: run })
    i = j
  }

  return { events, rest: s.slice(i) }
}

function interpretCSI(prefix, params, final) {
  // --- SGR mouse: \x1b[<b;x;yM|m ---------------------------------------
  if (prefix === '<') {
    const [b, x, y] = params.split(';').map((n) => parseInt(n, 10))
    if (Number.isNaN(b) || Number.isNaN(x) || Number.isNaN(y)) return null
    const isMotion = (b & 32) !== 0
    const isWheel = (b & 64) !== 0
    // which button: modifiers (shift 4, alt 8, ctrl 16) and the wheel (64) are
    // stripped, but the motion bit (32) is kept to know it is a drag
    const buttonBits = b & ~(4 | 8 | 16 | 64)
    let button
    if (isWheel) {
      button = (b & 1) === 0 ? 'wheelUp' : 'wheelDown'
    } else {
      button = ['left', 'middle', 'right', 'none'][buttonBits & 3] ?? `btn${buttonBits}`
    }
    // SGR: 'M' = pressed, 'm' = released; bit 32 means motion.
    // With no button pressed (bits & 3 === 3) motion is 'move' (hover), with
    // a button it is 'drag'.
    const hasButton = (buttonBits & 3) !== 3
    const action = isMotion ? (hasButton ? 'drag' : 'move') : final === 'm' ? 'up' : 'down'
    return {
      type: 'mouse',
      button,
      action,
      x: x - 1,
      y: y - 1,
      ctrl: (b & 16) !== 0,
      shift: (b & 4) !== 0,
      alt: (b & 8) !== 0,
    }
  }

  // --- regular keys with modifiers -------------------------------------
  // kitty may send "code:shiftedCode;modifiers" -> we keep the base code
  // and the real modifier
  const partes = params.split(';')
  const main = parseInt(partes[0].split(':')[0], 10)
  const mod = partes[1] !== undefined ? modFromNumber(parseInt(partes[1], 10)) : { shift: false, alt: false, ctrl: false, meta: false }

  // Keys like \x1b[1;5C (mod + arrow) or \x1b[5~ (page)
  let name = null
  if (final === '~') {
    // xterm modifyOtherKeys (the app asks for it with ESC[>4;2m): special keys
    // arrive as CSI 27 ; modifier ; code ~ ("\x1b[27;5;13~" = ctrl+enter). Without
    // this the modifier is lost and ctrl+enter looks like a plain enter.
    if (main === 27 && partes.length >= 3) {
      const code = parseInt(partes[2].split(':')[0], 10)
      const name27 = CP_KEY_NAMES[code] || (code >= 33 ? String.fromCodePoint(code) : null)
      if (name27) return { type: 'key', name: name27, ...mod, raw: params + final }
      return { type: 'unknown', raw: params + final }
    }
    const tildeKeys = {
      1: 'home', 2: 'insert', 3: 'delete', 4: 'end', 5: 'pageup', 6: 'pagedown',
      7: 'home', 8: 'end', 11: 'f1', 12: 'f2', 13: 'f3', 14: 'f4', 15: 'f5',
      17: 'f6', 18: 'f7', 19: 'f8', 20: 'f9', 21: 'f10', 23: 'f11', 24: 'f12',
    }
    name = tildeKeys[main]
  } else if (CSI_KEY_NAMES[final]) {
    name = CSI_KEY_NAMES[final]
  }

  // --- CSI-u: CSI <codepoint> ; <modifiers> u ----------------------------
  // Sent by kitty/ghostty/wezterm/foot (protocol >1u) and xterm with
  // modifyOtherKeys. It is the only way to know ⇧⏎ was pressed instead of ⏎.
  if (final === 'u') {
    const name = CP_KEY_NAMES[main] || (main >= 33 ? String.fromCodePoint(main) : null)
    if (!name) return { type: 'unknown', raw: params + final }
    return { type: 'key', name, ...mod, raw: params + final }
  }

  if (!name) return { type: 'unknown', raw: params + final }
  return { type: 'key', name, ...mod, raw: params + final }
}

/** Is it a printable text event? */
export function isText(ev) {
  return ev.type === 'key' && ev.name === 'text'
}