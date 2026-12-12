// ---------------------------------------------------------------------------
// messages.js — renders the history of a chat
//   · markdown (bold, code, lists, nested quotes, tables, ``` blocks with
//     syntax colors, headings by level...)
//   · user messages in a rounded box
//   · tool calls and diff
//   · scroll and side bar
// ---------------------------------------------------------------------------

import { wrapWords, truncate, strWidth, padRight, sliceByWidth } from '../core/text.js'
import { BOX, mixHex, lighten, buttonMood } from '../core/ansi.js'
import { fmtTime } from '../state/chat.js'
import { highlightLine } from './highlight.js'

/** Segment: [text, style] */
const S = (text, style) => [text, style]

/** Milliseconds as seconds with one decimal: 4400 -> "4.4" */
function fmtSegundos(ms) {
  const s = Number(ms || 0) / 1000
  return s >= 10 ? String(Math.round(s)) : String(Math.round(s * 10) / 10)
}

// ---------------------------------------------------------------------------
// Inline markdown
// ---------------------------------------------------------------------------

const INLINE_RE = /(\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`|~~[^~\n]+~~|!?\[[^\]\n]*\]\([^)\n]+\)|\[Image \d+\]|<(?:https?|ftp):\/\/[^>\s]+>)/g

/** The url dim, after a link or an image (with its title, if it has one) */
const urlSuffix = (t, baseStyle, url, titulo) => {
  const limpio = String(url || '').trim()
  const titu = String(titulo || '').trim()
  const texto = titu ? ` (${limpio} "${titu}")` : ` (${limpio})`
  return [S(texto, { ...baseStyle, fg: t.msgTool.meta })]
}

/** Converts text with inline markdown into styled segments */
export function mdInline(text, t, baseStyle, extra = {}) {
  const out = []
  const strong = { ...baseStyle, fg: t.msgAssistant.strong, bold: true }
  const em = { ...baseStyle, fg: t.msgAssistant.em, italic: true }
  const code = { ...baseStyle, fg: t.code.fg, bg: t.code.bg }
  const strike = { ...baseStyle, strike: true }
  const link = { ...baseStyle, fg: t.msgAssistant.em, underline: true }
  // an [Image N] is not text: it is the image you pasted, and it paints with
  // the background of a button so it stands out from the rest
  const imagen = { ...baseStyle, fg: t.buttonPrimary.fg, bg: t.buttonPrimary.bg, bold: true }

  let last = 0
  INLINE_RE.lastIndex = 0
  let m
  while ((m = INLINE_RE.exec(text))) {
    if (m.index > last) out.push(S(text.slice(last, m.index), baseStyle))
    const tok = m[0]
    // cuántos delimitadores quitar por cada lado: *** tres, ** y ~~ dos, y
    // uno para `código`, *cursiva* y _cursiva_
    const triple = tok.startsWith('***')
    const doble = !triple && (tok.startsWith('**') || tok.startsWith('__') || tok.startsWith('~~'))
    const inner = tok.slice(triple ? 3 : doble ? 2 : 1, triple ? -3 : doble ? -2 : -1)
    if (tok[0] === '`') out.push(S(inner, code))
    else if (tok.startsWith('~~')) out.push(S(inner, strike))
    // [Image N]: the pasted image, as a chip with its own background
    else if (/^\[Image \d+\]$/.test(tok)) out.push(S(tok, imagen))
    // ![alt](url "title"): an image is its alt text, with the url and the
    // title of it dim after (in a terminal they are read)
    else if (tok.startsWith('![')) {
      const mm = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/.exec(tok)
      out.push(S(mm[1] || 'image', em))
      out.push(...urlSuffix(t, baseStyle, mm[2], mm[3]))
    }
    // [text](url "title"): underlined text + the url (and the title) dim
    else if (tok[0] === '[') {
      const mm = /^\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/.exec(tok)
      out.push(S(mm[1] || mm[2], link))
      out.push(...urlSuffix(t, baseStyle, mm[2], mm[3]))
    }
    // <https://…>: an autolink, underlined
    else if (tok[0] === '<') out.push(S(tok.slice(1, -1), link))
    // ***bold italic***, **bold**, *italic* (and their __ versions)
    else if (triple) out.push(S(inner, { ...strong, italic: true }))
    else if (doble) out.push(S(inner, strong))
    else out.push(S(inner, em))
    last = m.index + tok.length
  }
  if (last < text.length) out.push(S(text.slice(last), baseStyle))
  if (extra.suffix) out.push(S(extra.suffix, extra.suffixStyle || baseStyle))
  return out
}

// ---------------------------------------------------------------------------
// Markdown blocks -> lines of segments
// ---------------------------------------------------------------------------

/** The rows of a code box: the top, the body (with syntax colors) and the
 * bottom. The three measure the SAME: the top used to come up two characters
 * short and the box was crooked. A line of code that does not fit WRAPS: it is
 * never cut with an ellipsis (the code has to be read whole). */
function cajaCodigo(body, t, width, lang, indent) {
  const pad = ' '.repeat(indent)
  const inner = Math.max(4, width - indent - 4)
  const caption = lang ? ` ${lang} ` : ' code '
  // between the corners there is 1 + inner + 1: exactly what the body rows use
  const relleno = Math.max(0, inner + 2 - strWidth(caption))
  const borde = { ...t.code.bg ? { bg: t.code.bg } : {}, fg: t.code.border }
  const out = [[S(pad + BOX.rounded.tl + caption + BOX.rounded.h.repeat(relleno) + BOX.rounded.tr, borde)]]
  for (const codeLine of body) {
    // cada línea cabe en 1..n filas de la caja, partida por columnas
    for (const segsLinea of filasDeCodigo(codeLine, lang, t, inner)) {
      const segs = [S(pad, { bg: t.code.bg }), S(BOX.rounded.v, borde), S(' ', { bg: t.code.bg })]
      let usado = 0
      for (const [txt, st] of segsLinea) {
        segs.push(S(txt, { ...st, fg: st.fg || t.code.fg }))
        usado += strWidth(txt)
      }
      if (usado < inner) segs.push(S(' '.repeat(inner - usado), { bg: t.code.bg }))
      segs.push(S(' ', { bg: t.code.bg }), S(BOX.rounded.v, borde))
      out.push(segs)
    }
  }
  out.push([S(pad + BOX.rounded.bl + BOX.rounded.h.repeat(inner + 2) + BOX.rounded.br, borde)])
  return out
}

/** A line of code, resalted, partida en las filas de la caja (n rows of at
 * most `inner` columns, never cut with …) */
function filasDeCodigo(linea, lang, t, inner) {
  const filas = []
  let actual = []
  let usado = 0
  const cerrar = () => { filas.push(actual); actual = []; usado = 0 }
  for (const [txt, estilo] of highlightLine(linea, lang, t)) {
    let resto = txt
    while (resto) {
      const hueco = inner - usado
      if (hueco <= 0) { cerrar(); continue }
      const trozo = sliceByWidth(resto, hueco)
      actual.push([trozo, estilo])
      usado += strWidth(trozo)
      resto = resto.slice(trozo.length)
      if (usado >= inner) cerrar()
    }
  }
  if (actual.length || !filas.length) filas.push(actual)
  return filas
}

/** The color of a heading BY LEVEL: h1 is the one that stands out the most and
 * each level down matters less (all colors from the theme) */
function colorNivel(t, lvl) {
  const colores = [
    t.msgAssistant.title, // h1
    t.msgAssistant.title, // h2
    t.msgAssistant.strong, // h3
    t.msgAssistant.em,    // h4
    t.info.accent,        // h5
    t.base.dim,           // h6: the smallest
  ]
  return colores[Math.min(Math.max(0, lvl - 1), colores.length - 1)]
}

/**
 * Converts a (multi-line) text into wrapped lines of segments.
 * @param {string} text
 * @param {object} t theme
 * @param {number} width usable width
 * @param {object} baseStyle base text style
 * @param {number} indent spaces to the left
 * @returns {Array<Array<[string,object]>>}
 */
export function mdBlocks(text, t, width, baseStyle, indent = 0) {
  const lines = []
  const pad = ' '.repeat(indent)
  const src = String(text).split('\n')
  let i = 0

  while (i < src.length) {
    const raw = src[i]

    // --- code block -------------------------------------------------------
    if (/^\s*```/.test(raw)) {
      const lang = raw.replace(/^\s*```/, '').trim()
      const body = []
      i++
      while (i < src.length && !/^\s*```/.test(src[i])) body.push(src[i++])
      i++ // cierra
      lines.push(...cajaCodigo(body, t, width, lang, indent))
      lines.push([])
      continue
    }

    // --- cabecera: cada nivel con su color, el 1 el que más destaca --------
    const h = /^(#{1,6})\s+(.*)$/.exec(raw)
    if (h) {
      const lvl = h[1].length
      const content = h[2]
      const style = { ...baseStyle, bold: true, fg: colorNivel(t, lvl) }
      const prefix = lvl <= 2 ? '' : '  '.repeat(lvl - 3)
      lines.push(...mdInlineWrapped(content, t, width, style, indent + prefix.length))
      lines.push([])
      i++
      continue
    }

    // --- cita (anidable: > > una cita dentro de otra) ---------------------
    if (/^\s*>/.test(raw)) {
      // cuántos > lleva la línea: cada uno es un nivel de sangrado
      const niveles = /^(\s*(?:>\s*)+)/.exec(raw)[1].split('>').length - 1
      const content = raw.replace(/^\s*(?:>\s*)+/, '')
      const estilo = { ...baseStyle, fg: t.base.dim, italic: true }
      // una barra por nivel, para que la anidación se vea
      const barras = '▌'.repeat(Math.max(1, niveles))
      const sangra = indent + niveles - 1
      for (const l of mdInlineWrapped(content, t, width - niveles + 1, estilo, sangra)) {
        l.splice(1, 0, S(barras + ' ', { fg: t.msgAssistant.bar }))
        lines.push(l)
      }
      i++
      continue
    }

    // --- lista (con indentado, casillas y continuación) --------------------
    const li = /^(\s*)([-*+])\s+(.*)$/.exec(raw)
    const ol = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(raw)
    if (li || ol) {
      // - [ ] / - [x]: a task list: the BOX is the marker (no bullet as well)
      const task = li ? /^\[([ xX])\]\s+(.*)$/.exec(li[3]) : null
      const marker = task
        ? (task[1].toLowerCase() === 'x' ? '☑' : '☐') + ' '
        : li
          ? t.glyphs.bullet + ' '
          : ol[2] + '. '
      const content = task ? task[2] : li ? li[3] : ol[3]
      // the indent of the nesting: the marker goes where the text would go
      const sangre = li ? li[1] : ol[1] || ''
      const hang = sangre.length + strWidth(marker)
      // a deeper-indented line that is not a new block continues the item
      const sigue = (linea) =>
        /^\s{2,}\S/.test(linea) &&
        !/^\s*([-*+]|\d+[.)])\s/.test(linea) &&
        !/^\s*>/.test(linea) &&
        !/^\s*(```|~~~)/.test(linea)
      let texto = content
      i++
      while (i < src.length && sigue(src[i])) {
        texto += ' ' + src[i].trim()
        i++
      }
      const wrapped = wrapWords(texto, Math.max(4, width - indent - hang))
      for (let k = 0; k < wrapped.length; k++) {
        const segs = [
          S(pad, baseStyle),
          S(sangre, baseStyle),
          S(k === 0 ? marker : ' '.repeat(hang), { ...baseStyle, fg: t.msgAssistant.title }),
        ]
        for (const [txt, st] of mdInline(wrapped[k], t, baseStyle)) segs.push(S(txt, st))
        lines.push(segs)
      }
      continue
    }

    // --- línea horizontal: --- *** ___ ------------------------------------
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(raw)) {
      lines.push([S(pad + '─'.repeat(Math.max(3, width - indent)), { fg: t.msgTool.meta })])
      i++
      continue
    }

    // --- bloque de código sangrado (4 espacios) ----------------------------
    if (/^ {4}\S/.test(raw)) {
      const cuerpo = []
      while (i < src.length && (/^ {4}/.test(src[i]) || (/^\s*$/.test(src[i]) && /^ {4}/.test(src[i + 1] || '')))) {
        cuerpo.push(src[i].slice(4))
        i++
      }
      // la misma caja que los bloques ``` (misma medida, mismos colores)
      lines.push(...cajaCodigo(cuerpo, t, width, '', indent))
      lines.push([])
      continue
    }

    // --- tabla: cabecera, alineación (:---  ---:  :---:) y filas ------------
    // una tabla empieza por una fila con | y sigue de una de separación (-|-)
    const celdas = (linea) => {
      let l = linea.trim()
      if (l.startsWith('|')) l = l.slice(1)
      if (l.endsWith('|')) l = l.slice(0, -1)
      return l.split('|').map((c) => c.trim())
    }
    const esFilaTabla = (linea) => linea.includes('|') && linea.trim().startsWith('|') && linea.trim().endsWith('|')
    if (esFilaTabla(raw) && esFilaTabla(src[i + 1] || '') && /^[\s|:-]+$/.test(src[i + 1] || '') && /-/.test(src[i + 1] || '')) {
      const cabeza = celdas(raw)
      const alin = celdas(src[i + 1]).map((c) => {
        const izq = c.startsWith(':')
        const der = c.endsWith(':')
        return izq && der ? 'centro' : der ? 'derecha' : 'izquierda'
      })
      i += 2
      const filas = []
      while (i < src.length && esFilaTabla(src[i])) filas.push(celdas(src[i++]))
      // el ancho de cada columna: lo que pide lo más largo (sin pasarse)
      const ncol = Math.max(cabeza.length, ...filas.map((f) => f.length))
      const anchos = []
      for (let c = 0; c < ncol; c++) {
        const largo = Math.max(
          strWidth(cabeza[c] || ''),
          ...filas.map((f) => strWidth(f[c] || '')),
        )
        anchos.push(Math.min(largo, Math.max(4, Math.floor((width - indent - (ncol + 1)) / ncol))))
      }
      const pintaFila = (celdas, estilo) => {
        // cada celda envuelve en las filas que necesite: nunca se corta con …
        // (y un <br> de la celda es un salto de línea, como en el HTML)
        const cols = []
        for (let c = 0; c < ncol; c++) {
          const texto = String(celdas[c] || '')
          const piezas = texto.split(/<br\s*\/?>/i)
          const lineas = []
          for (const pieza of piezas) {
            const partida = wrapWords(pieza, anchos[c])
            if (partida.length) lineas.push(...partida)
            else if (pieza === '' && piezas.length > 1) lineas.push('')
          }
          cols.push(lineas.length ? lineas : [''])
        }
        const altura = Math.max(...cols.map((l) => l.length))
        for (let fila = 0; fila < altura; fila++) {
          const segs = [S(pad, estilo)]
          let x = 0
          for (let c = 0; c < ncol; c++) {
            const linea = cols[c][fila] ?? ''
            const w = anchos[c]
            const hueco = w - strWidth(linea)
            const izq = alin[c] === 'derecha' ? hueco : alin[c] === 'centro' ? Math.floor(hueco / 2) : 0
            if (x > 0) { segs.push(S(' ', estilo)); x++ }
            segs.push(S(' '.repeat(izq) + linea + ' '.repeat(hueco - izq), estilo))
            x += w
          }
          lines.push(segs)
        }
      }
      const estiloCabeza = { ...baseStyle, bold: true, fg: t.msgAssistant.title }
      const estiloFila = { ...baseStyle, fg: t.toolOutput.fg }
      pintaFila(cabeza, estiloCabeza)
      // la raya de separación, del ancho de la tabla
      const total = anchos.reduce((a, w) => a + w, 0) + (ncol - 1)
      lines.push([S(pad + '─'.repeat(Math.max(3, total)), { fg: t.msgTool.meta })])
      for (const f of filas) pintaFila(f, estiloFila)
      lines.push([])
      continue
    }

    // --- paragraph --------------------------------------------------------
    if (raw.trim() === '') {
      lines.push([])
      i++
      continue
    }
    lines.push(...mdInlineWrapped(raw, t, width, baseStyle, indent))
    i++
  }

  return lines
}

/**
 * Wraps text with inline markdown. The indent applies to **all** lines, not
 * only the first: that way the text stays aligned where it started. The
 * styles are computed on the whole text BEFORE wrapping (see the body).
 * @param {string} raw text without indent
 * @param {number} width total width of the line
 * @param {number} indent indent repeated on every line
 */
function mdInlineWrapped(raw, t, width, baseStyle, indent = 0) {
  const pad = ' '.repeat(indent)
  const avail = Math.max(4, width - indent)

  // it fits whole: a single line with the indent in front
  if (strWidth(raw) <= avail) {
    return [[S(pad, baseStyle), ...mdInline(raw, t, baseStyle)]]
  }

  // each word carries the style of the segment it came from: a bold phrase
  // that falls on the line break keeps its bold on BOTH halves
  const piezas = []
  for (const [txt, st] of mdInline(raw, t, baseStyle)) {
    for (const tok of txt.split(/(\s+)/)) {
      if (tok) piezas.push([tok, st])
    }
  }

  const lines = []
  let cur = []
  let curW = 0
  let gap = [] // pending spaces: they only go in when the word fits

  const close = () => {
    lines.push(cur)
    cur = []
    curW = 0
    gap = []
  }

  for (const [tok, st] of piezas) {
    // a word longer than the whole line (a url) breaks by characters
    if (strWidth(tok) > avail) {
      if (cur.length) close()
      let resto = tok
      while (strWidth(resto) > avail) {
        const trozo = sliceByWidth(resto, avail)
        cur.push([trozo, st])
        curW += strWidth(trozo)
        resto = resto.slice(trozo.length)
        if (strWidth(resto) > avail) close()
      }
      if (resto) {
        cur.push([resto, st])
        curW += strWidth(resto)
      }
      continue
    }
    if (!tok.trim()) {
      if (curW > 0) gap.push([tok, st])
      continue
    }
    const w = strWidth(tok)
    const gapW = gap.reduce((a, [x]) => a + strWidth(x), 0)
    if (curW > 0 && curW + gapW + w > avail) close()
    if (gap.length) {
      for (const [gt, gs] of gap) cur.push([gt, gs])
      curW += gapW
      gap = []
    }
    cur.push([tok, st])
    curW += w
  }
  if (cur.length) lines.push(cur)
  if (!lines.length) lines.push([])

  // every line comes out with its indent
  return lines.map((l) => [S(pad, baseStyle), ...l])
}

// ---------------------------------------------------------------------------
// Messages -> lines
// ---------------------------------------------------------------------------

/**
 * Box of the user message. `glow`: 0 = normal, 1 = the mouse passes over it
 * (it lightens), 2 = it is being held down (bright).
 */
function renderUserMessage(msg, t, width, glow = 0) {
  const inner = Math.max(8, width)
  const bodyW = inner - 4
  const text = msg.parts.map((p) => p.text).join('\n')
  const title = t.glyphs.user
  const time = fmtTime(msg.time)

  // glow when the mouse passes over it or while the box is held
  const boxBg =
    glow >= 2 ? mixHex(t.msgUser.bg, '#ffffff', 0.14) : glow === 1 ? mixHex(t.msgUser.bg, '#ffffff', 0.07) : t.msgUser.bg
  const boxBorder =
    glow >= 2 ? lighten(t.msgUser.border, 0.55) : glow === 1 ? lighten(t.msgUser.border, 0.3) : t.msgUser.border

  // the body carries the background of the box: the glow reaches it too
  const lines = mdBlocks(text, t, bodyW, { fg: t.msgUser.fg, bg: boxBg }, 0)

  // Each line also carries what the CLIPBOARD gets: the box is decoration,
  // so copying a selection that crosses an own message must not bring the
  // borders along. `copy` = clean text, `copyFrom` = column (of the drawn
  // line) where that text starts.
  // ╭ + ─ + title + relleno + espacio + hora + espacio + ─ + ╯  == inner exactos
  const topFill = Math.max(0, inner - strWidth(title) - strWidth(time) - 6)
  const out = []
  out.push({
    segs: [
      S(BOX.rounded.tl + BOX.rounded.h, { fg: boxBorder, bg: boxBg }),
      S(title, { fg: t.msgUser.title, bg: boxBg, bold: true }),
      S(BOX.rounded.h.repeat(topFill), { fg: boxBorder, bg: boxBg }),
      // un espacio a cada lado de la hora: el reloj no pega contra el borde
      S(' ' + time, { fg: t.msgTool.meta, bg: boxBg }),
      S(' ' + BOX.rounded.h, { fg: boxBorder, bg: boxBg }),
      S(BOX.rounded.tr, { fg: boxBorder, bg: boxBg }),
    ],
    // the title row copies as "you:" and nothing else
    copy: 'you:',
    copyFrom: 0,
  })
  for (const line of lines) {
    const segs = [
      S(BOX.rounded.v, { fg: boxBorder, bg: boxBg }),
      S(' ', { bg: boxBg }),
    ]
    for (const [txt, st] of line) {
      // a segment that brings its own background (an [Image N] chip) keeps it:
      // the one of the box is only for what does not paint its own
      segs.push(S(txt, st.bg ? st : { ...st, bg: boxBg }))
    }
    const used = lineSegWidth(line)
    segs.push(S(' '.repeat(Math.max(0, bodyW - used)) + ' ', { bg: boxBg }))
    segs.push(S(BOX.rounded.v, { fg: boxBorder, bg: boxBg }))
    out.push({
      segs,
      // the content, without the border nor the padding (it starts after "│ ")
      copy: line.map(([txt]) => txt).join('').replace(/\s+$/, ''),
      copyFrom: 2,
    })
  }
  out.push({
    segs: [
      S(BOX.rounded.bl + BOX.rounded.h.repeat(inner - 2) + BOX.rounded.br, { fg: boxBorder, bg: boxBg }),
    ],
    // the bottom border copies as an empty line
    copy: '',
    copyFrom: 0,
  })
  out.push({ segs: [], copy: '', copyFrom: 0 })
  return out
}

function lineSegWidth(segs) {
  let w = 0
  for (const [txt] of segs) w += strWidth(txt)
  return w
}

function renderAssistantMessage(msg, t, width, chat) {
  const base = { fg: t.msgAssistant.fg }
  // every message is drawn with the agent and model it had when generated
  const agent = msg.agent || chat?.agent || 'build'
  const model = msg.model || chat?.model || 'decail-1'
  const out = []
  const head = [
    S('  ', base),
    S(model, { fg: t.msgAssistant.title, bold: true }),
    S(' ' + t.glyphs.arrow + ' ' + agent, { fg: agent === 'plan' ? t.info.plan : t.info.accent }),
    S('   ' + fmtTime(msg.time), { fg: t.msgTool.meta }),
  ]
  out.push(head)

  for (const part of msg.parts) {
    if (part.type === 'text') {
      for (const line of mdBlocks(part.text, t, width - 2, base, 2)) {
        out.push(line)
      }
    } else if (part.type === 'reason') {
      // el pensamiento del modelo: se ve al pedirlo (clic en "Thinking..." de
      // la barra de estado), greyed out, con su cabecera y lo que tardó
      if (!part.open) continue
      const estilo = { fg: t.base.dim, italic: true, dim: true }
      if (part.ms) {
        // acabado: cuánto tardó, con su símbolo (no un guión)
        out.push([S('  ', base), S('● ', { fg: t.msgAssistant.em, bold: true }), S('Thought', estilo), S(' ● ', { fg: t.msgAssistant.em }), S(`${fmtSegundos(part.ms)} seconds`, estilo)])
      } else {
        out.push([S('  ', base), S('⠋ ', { fg: t.msgAssistant.em, bold: true }), S('Thinking…', estilo)])
      }
      for (const line of mdBlocks(part.text || '', t, width - 6, estilo, 6)) {
        out.push([S('     ', base), ...line.map(([txt, st]) => S(txt, st))])
      }
    } else if (part.type === 'tool') {
      out.push(...renderTool(part, t, width, base))
    } else if (part.type === 'diff') {
      out.push(...renderDiff(part, t, width, base))
    } else if (part.type === 'system') {
      out.push([
        S('  ', base),
        S(t.glyphs.arrow + ' ', { fg: part.level === 'error' ? t.msgTool.err : t.msgTool.run }),
        ...mdInline(part.text, t, { fg: t.msgTool.args }),
      ])
    }
  }
  out.push([])
  return out.map((l) => ({ segs: l, msgId: msg.id }))
}

function renderTool(part, t, width, base) {
  const out = []
  const statusIcon =
    part.status === 'ok'
      ? { ch: t.glyphs.check, st: t.msgTool.ok }
      : part.status === 'error'
        ? { ch: t.glyphs.cross, st: t.msgTool.err }
        : part.status === 'running'
          ? { ch: t.glyphs.dot, st: t.msgTool.run }
          : { ch: '○', st: t.msgTool.meta }

  const title = [
    S('  ', base),
    S('⚙ ', { fg: t.msgTool.icon }),
    S(part.name + ' ', { fg: t.msgTool.name, bold: true }),
    S(truncate(part.title, Math.max(4, width - strWidth(part.name) - 12)), { fg: t.msgTool.args }),
  ]
  const metaBits = []
  if (part.status !== 'pending') metaBits.push(`${statusIcon.ch}`)
  if (part.exitCode !== undefined) metaBits.push(`exit ${part.exitCode}`)
  if (part.meta) metaBits.push(part.meta)
  if (metaBits.length) title.push(S('  ' + metaBits.join(' · '), { fg: part.status === 'error' ? t.msgTool.err : t.msgTool.meta }))
  out.push(title)

  if (part.output) {
    const inner = Math.max(6, width - 6)
    const outLines = String(part.output).split('\n').slice(0, 200)
    const style = { fg: t.toolOutput.fg, bg: t.toolOutput.bg }
    const border = { fg: t.toolOutput.border, bg: t.toolOutput.bg }
    if (part.expanded) {
      out.push([
        S('    ', base),
        S(BOX.rounded.tl + BOX.rounded.h.repeat(inner) + BOX.rounded.tr, border),
      ])
      for (const l of outLines) {
        out.push([
          S('    ', base),
          S(BOX.rounded.v, border),
          S(' ' + padRight(truncate(l, inner - 2), inner) + ' ', style),
          S(BOX.rounded.v, border),
        ])
      }
      out.push([
        S('    ', base),
        S(BOX.rounded.bl + BOX.rounded.h.repeat(inner) + BOX.rounded.br, border),
      ])
    } else {
      const preview = truncate(outLines[0] || '', inner - 12)
      out.push([
        S('    ' + t.glyphs.arrow + ' ', { fg: t.msgTool.meta }),
        S(preview, { fg: t.msgTool.meta, dim: true }),
        S(outLines.length > 1 ? `  (${outLines.length - 1} more · o to expand)` : '', { fg: t.msgTool.meta, dim: true }),
      ])
    }
  }
  return out
}

function renderDiff(part, t, width, base) {
  const out = []
  out.push([
    S('  ', base),
    S('⇄ ', { fg: t.diff.hunk }),
    S(part.file, { fg: t.msgTool.name, bold: true }),
    S(`  +${part.added} `, { fg: t.diff.add }),
    S(`-${part.removed}`, { fg: t.diff.del }),
  ])
  for (const l of part.lines.slice(0, 60)) {
    const mark = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '
    const style =
      l.type === 'add'
        ? { fg: t.diff.add, bg: t.diff.addBg }
        : l.type === 'del'
          ? { fg: t.diff.del, bg: t.diff.delBg }
          : { fg: t.diff.meta }
    out.push([S('    ', base), S(mark, style), S(' ' + truncate(l.text, width - 6), style)])
  }
  return out
}

function renderSystemMessage(msg, t, width) {
  const levelStyle =
    msg.parts[0].level === 'error'
      ? { fg: t.msgTool.err, bold: true }
      : { fg: t.msgTool.run }
  const lines = mdBlocks(msg.parts[0].text, t, width - 4, { fg: t.msgTool.args }, 2)
  return lines.map((l) => ({
    segs: [S('  ', { fg: t.base.fg }), S(t.glyphs.arrow + ' ', levelStyle), ...l.map(([txt, st]) => S(txt, st))],
    msgId: msg.id,
  }))
}

/** Marks a line as selected (for the highlight) */
function markSelection(line, msgId) {
  return { segs: line, msgId }
}

// ---------------------------------------------------------------------------
// Full construction of the line buffer of a chat
// ---------------------------------------------------------------------------

/**
 * @param {object} [glow] {msgId, level} recuadro de usuario que brilla (0-2)
 */
export function buildChatLines(chat, t, width, glow = null) {
  const out = []
  for (const msg of chat.messages) {
    if (msg.role === 'user') {
      const level = glow && glow.msgId === msg.id ? glow.level : 0
      const inner = Math.max(8, width - 2)
      const startIdx = out.length
      for (const l of renderUserMessage(msg, t, width - 2, level)) {
        out.push({ segs: l.segs, copy: l.copy, copyFrom: l.copyFrom, msgId: msg.id })
      }
      // box area (columns relative to the start of the drawn line)
      for (let i = startIdx; i < out.length; i++) out[i].box = { x0: 0, x1: inner - 1 }
    } else if (msg.role === 'assistant') {
      for (const l of renderAssistantMessage(msg, t, width, chat)) out.push(l)
    } else {
      for (const l of renderSystemMessage(msg, t, width)) out.push(l)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Pintado en pantalla
// ---------------------------------------------------------------------------

/**
 * Draws the message area with scroll, text selection and a draggable bar.
 * @param {object} [extra] {hoverMsgId, heldMsgId} user box under the mouse
 *   (hover) or held down (held, it glows brighter)
 * @returns {{lines:Array, view:{x,y,w,h,start,end}, maxScroll:number, boxes:Map}}
 */
export function renderMessages(screen, t, rect, chat, extra = {}) {
  const { x, y, w, h } = rect
  const textW = Math.max(10, w - 2 - 1) // 1 col de margen + 1 de scrollbar

  screen.fill(x, y, w, h, { bg: t.messages.bg })
  const view = { x: x + 1, y, w: textW, h, start: 0, end: 0 }
  if (!chat || !chat.messages.length) {
    const hint = '  ⌁ no messages — type something below to start'
    screen.text(x, y + Math.floor(h / 2), hint, { fg: t.base.dim }, textW)
    return { lines: [], view, maxScroll: 0, boxes: new Map() }
  }

  // user box under the mouse: 2 = held (bright), 1 = hover
  const glowId = extra.heldMsgId || extra.hoverMsgId || null
  const glow = glowId ? { msgId: glowId, level: extra.heldMsgId ? 2 : 1 } : null

  const all = buildChatLines(chat, t, textW, glow)
  for (const line of all) {
    line.plain = line.segs.map((s) => s[0]).join('')
  }

  // boxes of the user messages: for the mouse (glow and click)
  const boxes = new Map()
  for (let i = 0; i < all.length; i++) {
    if (!all[i].box) continue
    const id = all[i].msgId
    const prev = boxes.get(id)
    if (prev) prev.end = i
    else boxes.set(id, { start: i, end: i, x0: all[i].box.x0, x1: all[i].box.x1 })
  }

  const total = all.length
  const maxScroll = Math.max(0, total - h)
  chat.scroll = Math.min(Math.max(0, chat.scroll), maxScroll)
  const end = total - chat.scroll
  const start = Math.max(0, end - h)
  view.start = start
  view.end = end

  const visible = all.slice(start, end)
  const sel = normalizeSelection(chat.selection)

  for (let i = 0; i < visible.length; i++) {
    const line = visible[i]
    const rowY = y + i
    const abs = start + i
    const selectedMsg = line.msgId && line.msgId === chat.selectedId

    if (selectedMsg) screen.fill(x, rowY, textW, 1, { bg: t.selection.bg })

    let col = x + 1
    for (const [txt, st] of line.segs) {
      const style = selectedMsg && !st.bg ? { ...st, bg: t.selection.bg } : st
      screen.text(col, rowY, txt, style, textW - (col - x) + 1)
      col += strWidth(txt)
    }
    if (selectedMsg && col < x + 1 + textW) {
      screen.fill(col, rowY, x + 1 + textW - col, 1, { bg: t.selection.bg })
    }

    // --- text selected with the mouse --------------------------------------
    if (sel && abs >= sel.startLine && abs <= sel.endLine) {
      const from = abs === sel.startLine ? sel.startCol : 0
      const to = abs === sel.endLine ? Math.min(sel.endCol, line.plain.length) : line.plain.length
      if (to > from) {
        screen.text(
          view.x + from,
          rowY,
          line.plain.slice(from, to),
          { fg: t.selection.fg, bg: t.selection.bg },
          to - from,
        )
      }
    }
  }

  // --- scroll bar (the whole column is clickable and draggable) ------------
  const sx = x + w - 1
  if (total > h) {
    const thumbH = Math.max(1, Math.round((h * h) / total))
    // scroll = 0 we are AT THE END of the history -> the thumb goes down
    const pos = Math.round(((maxScroll - chat.scroll) / maxScroll) * (h - thumbH))
    screen.fill(sx, y, 1, h, { bg: t.messages.scrollbar })
    screen.fill(sx, y + pos, 1, thumbH, { bg: t.messages.scrollbarThumb })
  }

  return { lines: all, view, maxScroll, boxes }
}

/** Normalizes a selection {a:{line,col}, b:{line,col}} into ordered ranges */
export function normalizeSelection(sel) {
  if (!sel || !sel.a || !sel.b) return null
  const a = sel.a
  const b = sel.b
  if (a.line === b.line && a.col === b.col) return null
  if (a.line < b.line || (a.line === b.line && a.col <= b.col)) {
    return { startLine: a.line, startCol: a.col, endLine: b.line, endCol: b.col }
  }
  return { startLine: b.line, startCol: b.col, endLine: a.line, endCol: a.col }
}

/** Selected text from already built lines */
export function selectedText(lines, sel) {
  const s = normalizeSelection(sel)
  if (!s) return ''
  const out = []
  for (let i = s.startLine; i <= s.endLine; i++) {
    const line = lines[i]
    if (!line) continue
    // an own message box copies WITHOUT its box: "you:" and the text
    const text = line.copy ?? line.plain
    const base = line.copyFrom || 0
    const from = i === s.startLine ? Math.max(0, s.startCol - base) : 0
    const to = i === s.endLine ? Math.min(Math.max(0, s.endCol - base), text.length) : text.length
    out.push(to > from ? text.slice(from, to) : '')
  }
  return out.join('\n')
}

/** Moves the message selection up/down */
export function moveSelection(chat, dir) {
  if (!chat.messages.length) return
  const ids = chat.messages.map((m) => m.id)
  let idx = ids.indexOf(chat.selectedId)
  if (idx === -1) idx = ids.length - 1 // no selection: start at the newest
  idx = Math.min(ids.length - 1, Math.max(0, idx + dir))
  chat.selectedId = ids[idx]
  chat.follow = false
}
// ---------------------------------------------------------------------------
// Pending messages, in two notification windows at the top of the history:
//
//   · guides (▸)  → top LEFT  · they all go out at once, with any tool result
//                   or when the AI ends the turn. They are never merged.
//   · queued (◇)  → top RIGHT · they wait for the AI to finish EVERYTHING and
//                   then go out ONE BY ONE. Only these can be merged (⧉/✓).
//
// A click on a row is "send now" (it goes out right away). Interrupting (esc)
// releases neither: only a real completion does.
// ---------------------------------------------------------------------------

/** Maximum rows every window shows */
const MAX_PENDING = 4

/** Height (rows) of a window with n visible items: title + rows + hint */
function windowH(n) {
  return n + 3
}

/** Common frame: opaque background, border and side bars */
function frame(screen, t, bx, by, boxW, boxH, color) {
  const bg = t.status.bg
  const border = { fg: color, bg }
  screen.fill(bx - 1, by - 1, boxW + 2, boxH + 1, { bg: t.base.bg })
  screen.fill(bx, by, boxW, boxH, { bg })
  return { bg, border }
}

/**
 * Style of a button of the windows in each mouse state (theme-native, so it
 * looks the same on dark and light themes). mood: 0 = normal, 1 = hover,
 * 2 = held.
 */
function buttonStyle(t, color, mood) {
  const m = buttonMood(t, mood)
  if (!m) return null
  return {
    fg: m.fg || lighten(color, 0.2),
    bg: m.bg || t.status.bg,
    bold: true,
  }
}

/**
 * Title row, with an optional action button (⧉ / ✓) at its right end.
 * `mood`: 0 = normal, 1 = the mouse is over it (marked as selected),
 * 2 = held down (it glows).
 */
function titleRow(screen, t, bx, by, boxW, title, action, color, mood = 0) {
  const bg = t.status.bg
  const border = { fg: color, bg }
  const labelW = Math.max(0, boxW - 2 - strWidth(title) - strWidth(action))
  screen.text(
    bx,
    by,
    BOX.rounded.tl + title + BOX.rounded.h.repeat(labelW) + action + BOX.rounded.tr,
    border,
    boxW,
  )
  const ax = bx + 1 + strWidth(title) + labelW
  const st = buttonStyle(t, color, mood)
  if (st) screen.text(ax, by, action, st, strWidth(action))
  return { x: ax, y: by, w: strWidth(action) }
}

/**
 * Bottom row: a hint written over the closing border (✗ when merging).
 * `mood`: 0 = normal, 1 = the mouse is over it (marked as selected),
 * 2 = held down (it glows).
 */
function hintRow(screen, t, bx, by, boxW, hint, cancel, color, mood = 0) {
  const bg = t.status.bg
  const border = { fg: color, bg }
  screen.text(bx, by, BOX.rounded.bl + BOX.rounded.h.repeat(boxW - 2) + BOX.rounded.br, border, boxW)
  let zone = null
  if (cancel) {
    const st = buttonStyle(t, t.msgTool.err, mood)
    screen.text(bx + 1, by, '✗', st || { fg: t.msgTool.err, bg, bold: true }, 1)
    zone = { kind: 'cancel', x: bx + 1, y: by, w: 1 }
  }
  screen.text(bx + 2, by, hint, { fg: t.msgTool.meta, bg, dim: true }, Math.max(0, boxW - 3))
  return zone
}

/** Window width for a set of items: enough for number + glyph + text */
function boxWidthFor(rect, shown, extra, maxW) {
  const widths = shown.map((p) => strWidth(p.text))
  const cap = Math.max(10, Math.min(maxW || rect.w - 2, rect.w - 2))
  return Math.min(cap, Math.max(extra, Math.max(...widths, 0) + extra))
}

/**
 * Guides window, at the TOP LEFT of the message area. Never mergeable.
 * @returns {Array<{kind:string, index?:number, x, y, w}>} clickable zones
 */
export function renderGuides(screen, t, rect, guides, maxW) {
  if (!guides || !guides.length) return []
  const shown = guides.slice(-MAX_PENDING)
  const firstIdx = guides.length - shown.length
  const boxW = boxWidthFor(rect, shown, 16, maxW)
  const boxH = windowH(shown.length)
  const bx = rect.x + 1
  const by = rect.y + 1
  const { bg, border } = frame(screen, t, bx, by, boxW, boxH, t.status.accent)
  const zones = []

  titleRow(screen, t, bx, by, boxW, ` guides (${guides.length}) `, ' ', t.status.accent)

  for (let r = 0; r < shown.length; r++) {
    const row = by + 1 + r
    screen.text(bx, row, BOX.rounded.v, border, 1)
    screen.text(bx + boxW - 1, row, BOX.rounded.v, border, 1)
    const order = `${firstIdx + r + 1} ▸ `
    screen.text(bx + 2, row, order, { fg: t.status.accent, bg, bold: true }, strWidth(order))
    const tx = bx + 2 + strWidth(order)
    const tw = Math.max(0, boxW - (tx - bx) - 2)
    screen.text(tx, row, truncate(shown[r].text, tw), { fg: t.msgTool.args, bg }, tw)
    zones.push({ kind: 'send-guide', index: firstIdx + r, x: bx + 1, y: row, w: boxW - 2 })
  }

  hintRow(screen, t, bx, by + boxH - 1, boxW, ' click = send now ', false, t.status.accent)
  return zones
}

/**
 * Queued window, at the TOP RIGHT of the message area. The only mergeable one.
 * @param {object} [opts] {mergeMode, mergeSel, hoverKind, heldKind} — the button
 *   of the window the mouse is over ('merge' | 'confirm' | 'cancel') or holding
 * @returns {Array<{kind:string, index?:number, x, y, w}>} clickable zones
 */
export function renderQueued(screen, t, rect, queued, opts = {}, maxW) {
  if (!queued || !queued.length) return []
  const mergeMode = !!opts.mergeMode
  const sel = opts.mergeSel || new Set()
  const hoverKind = opts.hoverKind || null
  const heldKind = opts.heldKind || null
  const shown = queued.slice(-MAX_PENDING)
  const firstIdx = queued.length - shown.length
  const boxW = boxWidthFor(rect, shown, mergeMode ? 24 : 18, maxW)
  const boxH = windowH(shown.length)
  const bx = rect.x + rect.w - boxW - 1
  const by = rect.y + 1
  const { bg, border } = frame(screen, t, bx, by, boxW, boxH, t.msgTool.run)
  const zones = []

  // the button of the title is ⧉ (arm the merge) or ✓ (confirm it)
  const btnKind = mergeMode ? 'confirm' : 'merge'
  const action = titleRow(
    screen, t, bx, by, boxW, ` queue (${queued.length}) `,
    mergeMode ? ' ✓ ' : ' ⧉ ', t.msgTool.run,
    heldKind === btnKind ? 2 : hoverKind === btnKind ? 1 : 0,
  )
  zones.push({
    kind: btnKind,
    x: action.x, y: action.y, w: action.w,
  })

  for (let r = 0; r < shown.length; r++) {
    const row = by + 1 + r
    const idx = firstIdx + r
    const picked = sel.has(idx)
    screen.text(bx, row, BOX.rounded.v, border, 1)
    screen.text(bx + boxW - 1, row, BOX.rounded.v, border, 1)
    // order number + glyph: no spinners, they look like they are running
    // when they are just waiting
    const order = `${mergeMode ? (picked ? '☑' : '☐') + ' ' : ''}${idx + 1} ◇ `
    screen.text(bx + 2, row, order, { fg: t.msgTool.run, bg, bold: true }, strWidth(order))
    const tx = bx + 2 + strWidth(order)
    const tw = Math.max(0, boxW - (tx - bx) - 2)
    screen.text(tx, row, truncate(shown[r].text, tw), { fg: t.msgTool.args, bg }, tw)
    zones.push({ kind: 'send-queued', index: idx, x: bx + 1, y: row, w: boxW - 2 })
  }

  const hint = mergeMode ? ' merge selected · esc cancel ' : ' click = send now · ⧉ merge '
  const cancel = hintRow(
    screen, t, bx, by + boxH - 1, boxW, hint, mergeMode, t.msgTool.run,
    heldKind === 'cancel' ? 2 : hoverKind === 'cancel' ? 1 : 0,
  )
  if (cancel) zones.push(cancel)

  return zones
}

/** Height the queued window will take (so the toasts can stack under it) */
export function queuedWindowHeight(queued) {
  if (!queued || !queued.length) return 0
  return windowH(Math.min(queued.length, MAX_PENDING))
}

/**
 * Draws both pending windows of the active chat. When there are guides AND
 * queued messages, each window gets half the width so they never overlap.
 * @param {object} [opts] {mergeMode, mergeSel, hoverKind, heldKind} — passed to
 *   the queue window: its buttons (⧉ ✓ ✗) react to the mouse
 * @returns {Array<{kind:string, index?:number, x, y, w}>} clickable zones
 */
export function renderPendingWindows(screen, t, rect, guides, queued, opts = {}) {
  const both = guides.length && queued.length
  const maxW = both ? Math.floor((rect.w - 4) / 2) : rect.w - 2
  return [
    ...renderGuides(screen, t, rect, guides, maxW),
    ...renderQueued(screen, t, rect, queued, opts, maxW),
  ]
}
