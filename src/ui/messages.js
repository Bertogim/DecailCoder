// ---------------------------------------------------------------------------
// messages.js — render del historial de un chat
//   · markdown ligero (negrita, código, listas, citas, bloques ```)
//   · mensajes de usuario en caja redondeada
//   · llamadas a herramientas y diff
//   · scroll y barra lateral
// ---------------------------------------------------------------------------

import { wrapWords, truncate, strWidth, padRight } from '../core/text.js'
import { BOX } from '../core/ansi.js'
import { fmtTime } from '../state/chat.js'

/** Segmento: [texto, estilo] */
const S = (text, style) => [text, style]

// ---------------------------------------------------------------------------
// Markdown inline
// ---------------------------------------------------------------------------

const INLINE_RE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`|~~[^~\n]+~~)/g

/** Convierte texto con markdown inline en segmentos con estilo */
export function mdInline(text, t, baseStyle, extra = {}) {
  const out = []
  const strong = { ...baseStyle, fg: t.msgAssistant.strong, bold: true }
  const em = { ...baseStyle, fg: t.msgAssistant.em, italic: true }
  const code = { ...baseStyle, fg: t.code.fg, bg: t.code.bg }
  const strike = { ...baseStyle, strike: true }

  let last = 0
  INLINE_RE.lastIndex = 0
  let m
  while ((m = INLINE_RE.exec(text))) {
    if (m.index > last) out.push(S(text.slice(last, m.index), baseStyle))
    const tok = m[0]
    const double = tok[0] === '*' || tok[0] === '_'
    const inner = tok.slice(double ? 2 : 1, double ? -2 : -1)
    if (tok.startsWith('**') || tok.startsWith('__')) out.push(S(inner, strong))
    else if (tok[0] === '`') out.push(S(inner, code))
    else if (tok.startsWith('~~')) out.push(S(inner, strike))
    else out.push(S(inner, em))
    last = m.index + tok.length
  }
  if (last < text.length) out.push(S(text.slice(last), baseStyle))
  if (extra.suffix) out.push(S(extra.suffix, extra.suffixStyle || baseStyle))
  return out
}

// ---------------------------------------------------------------------------
// Bloques markdown -> líneas de segmentos
// ---------------------------------------------------------------------------

/**
 * Convierte un texto (multi-línea) en líneas de segmentos ya envueltas.
 * @param {string} text
 * @param {object} t tema
 * @param {number} width ancho útil
 * @param {object} baseStyle estilo base del texto
 * @param {number} indent espacios a la izquierda
 * @returns {Array<Array<[string,object]>>}
 */
export function mdBlocks(text, t, width, baseStyle, indent = 0) {
  const lines = []
  const pad = ' '.repeat(indent)
  const src = String(text).split('\n')
  let i = 0

  while (i < src.length) {
    const raw = src[i]

    // --- bloque de código ------------------------------------------------
    if (/^\s*```/.test(raw)) {
      const lang = raw.replace(/^\s*```/, '').trim()
      const body = []
      i++
      while (i < src.length && !/^\s*```/.test(src[i])) body.push(src[i++])
      i++ // cierra

      const inner = Math.max(4, width - indent - 4)
      const title = lang ? ` ${lang} ` : ' code '
      const top = BOX.rounded.tl + title + BOX.rounded.h.repeat(Math.max(0, inner - strWidth(title))) + BOX.rounded.tr
      lines.push([S(pad + top, { ...baseStyle, fg: t.code.border })])
      for (const codeLine of body) {
        const clipped = truncate(codeLine, inner - 2)
        lines.push([
          S(pad, baseStyle),
          S(BOX.rounded.v, { ...baseStyle, fg: t.code.border }),
          S(' ' + padRight(clipped, inner) + ' ', { ...baseStyle, fg: t.code.fg, bg: t.code.bg }),
          S(BOX.rounded.v, { ...baseStyle, fg: t.code.border }),
        ])
      }
      lines.push([S(pad + BOX.rounded.bl + BOX.rounded.h.repeat(inner + 2) + BOX.rounded.br, { ...baseStyle, fg: t.code.border })])
      lines.push([])
      continue
    }

    // --- cabecera --------------------------------------------------------
    const h = /^(#{1,6})\s+(.*)$/.exec(raw)
    if (h) {
      const lvl = h[1].length
      const content = h[2]
      const style = { ...baseStyle, bold: true, fg: lvl <= 2 ? t.msgAssistant.title : t.msgAssistant.strong }
      const prefix = lvl <= 2 ? '' : '  '.repeat(lvl - 3)
      lines.push(...mdInlineWrapped(content, t, width, style, indent + prefix.length))
      lines.push([])
      i++
      continue
    }

    // --- cita ------------------------------------------------------------
    if (/^\s*>\s?/.test(raw)) {
      const content = raw.replace(/^\s*>\s?/, '')
      const style = { ...baseStyle, fg: t.base.dim, italic: true }
      const barra = indent // la barra va justo tras la sangría del bloque
      for (const l of mdInlineWrapped(content, t, width, style, barra)) {
        l.splice(1, 0, S('▌ ', { fg: t.msgAssistant.bar }))
        lines.push(l)
      }
      i++
      continue
    }

    // --- lista -----------------------------------------------------------
    const li = /^(\s*)([-*+])\s+(.*)$/.exec(raw)
    const ol = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(raw)
    if (li || ol) {
      const marker = li ? t.glyphs.bullet + ' ' : ol[2] + '. '
      const content = li ? li[3] : ol[3]
      // la sangría colgante debe medir lo mismo que el marcador, para que la
      // continuación caiga justo bajo la primera palabra
      const hang = strWidth(marker)
      const wrapped = wrapWords(content, Math.max(4, width - indent - hang))
      for (let k = 0; k < wrapped.length; k++) {
        const segs = [S(pad + (k === 0 ? marker : ' '.repeat(hang)), { ...baseStyle, fg: t.msgAssistant.title })]
        for (const [txt, st] of mdInline(wrapped[k], t, baseStyle)) segs.push(S(txt, st))
        lines.push(segs)
      }
      i++
      continue
    }

    // --- tabla simple | a | b | -------------------------------------------
    if (raw.includes('|') && raw.trim().startsWith('|')) {
      const cells = raw.split('|').map((c) => c.trim()).filter(Boolean)
      const style = { ...baseStyle, fg: t.toolOutput.fg }
      const segs = [S(pad, baseStyle)]
      cells.forEach((c, idx) => {
        segs.push(S((idx ? ' ' : '') + truncate(c, Math.floor((width - indent) / cells.length)), style))
      })
      lines.push(segs)
      i++
      continue
    }

    // --- párrafo ---------------------------------------------------------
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
 * Envuelve texto con markdown inline. La sangría se aplica a **todas** las
 * líneas, no solo a la primera: así el texto continúa alineado donde empezó.
 * @param {string} raw texto sin sangría
 * @param {number} width ancho total de la línea
 * @param {number} indent sangría repetida en cada línea
 */
function mdInlineWrapped(raw, t, width, baseStyle, indent = 0) {
  const pad = ' '.repeat(indent)
  const avail = Math.max(4, width - indent)

  // cabe entera: una sola línea con la sangría delante
  if (strWidth(raw) <= avail) {
    return [[S(pad, baseStyle), ...mdInline(raw, t, baseStyle)]]
  }

  // se envuelve palabra a palabra, reconstruyendo los estilos por palabra
  const words = raw.split(/(\s+)/)
  const lines = []
  let cur = []
  let curW = 0
  let hueco = '' // espacios pendientes, solo se añaden si la palabra cabe

  const cerrar = () => {
    lines.push(cur)
    cur = []
    curW = 0
    hueco = ''
  }

  for (const word of words) {
    if (!word) continue
    if (word.trim() === '') {
      if (curW > 0) hueco += word
      continue
    }
    const w = strWidth(word)
    const sep = hueco ? strWidth(hueco) : 0
    if (curW > 0 && curW + sep + w > avail) cerrar()
    if (hueco) {
      cur.push(S(hueco, baseStyle))
      curW += strWidth(hueco)
      hueco = ''
    }
    for (const [txt, st] of mdInline(word, t, baseStyle)) cur.push(S(txt, st))
    curW += w
  }
  if (cur.length) lines.push(cur)
  if (!lines.length) lines.push([])

  // cada línea sale con su sangría
  return lines.map((l) => [S(pad, baseStyle), ...l])
}

// ---------------------------------------------------------------------------
// Mensajes -> líneas
// ---------------------------------------------------------------------------

function renderUserMessage(msg, t, width) {
  const inner = Math.max(8, width)
  const bodyW = inner - 4
  const text = msg.parts.map((p) => p.text).join('\n')
  const lines = mdBlocks(text, t, bodyW, { fg: t.msgUser.fg }, 0)
  const title = t.glyphs.user
  const time = fmtTime(msg.time)
  // ╭ + ─ + titulo + relleno + hora + espacio + ─ + ╯  == inner exactos
  const topFill = Math.max(0, inner - strWidth(title) - strWidth(time) - 5)
  const out = []
  out.push([
    S(BOX.rounded.tl + BOX.rounded.h, { fg: t.msgUser.border, bg: t.msgUser.bg }),
    S(title, { fg: t.msgUser.title, bg: t.msgUser.bg, bold: true }),
    S(BOX.rounded.h.repeat(topFill), { fg: t.msgUser.border, bg: t.msgUser.bg }),
    S(time, { fg: t.msgTool.meta, bg: t.msgUser.bg }),
    S(' ' + BOX.rounded.h, { fg: t.msgUser.border, bg: t.msgUser.bg }),
    S(BOX.rounded.tr, { fg: t.msgUser.border, bg: t.msgUser.bg }),
  ])
  for (const line of lines) {
    const segs = [
      S(BOX.rounded.v, { fg: t.msgUser.border, bg: t.msgUser.bg }),
      S(' ', { bg: t.msgUser.bg }),
    ]
    for (const [txt, st] of line) segs.push(S(txt, { ...st, bg: t.msgUser.bg }))
    const used = lineSegWidth(line)
    segs.push(S(' '.repeat(Math.max(0, bodyW - used)) + ' ', { bg: t.msgUser.bg }))
    segs.push(S(BOX.rounded.v, { fg: t.msgUser.border, bg: t.msgUser.bg }))
    out.push(segs)
  }
  out.push([
    S(BOX.rounded.bl + BOX.rounded.h.repeat(inner - 2) + BOX.rounded.br, { fg: t.msgUser.border, bg: t.msgUser.bg }),
  ])
  out.push([])
  return out
}

function lineSegWidth(segs) {
  let w = 0
  for (const [txt] of segs) w += strWidth(txt)
  return w
}

function renderAssistantMessage(msg, t, width, chat) {
  const base = { fg: t.msgAssistant.fg }
  // cada mensaje se dibuja con el agente y el modelo que tenía al generarse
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
        S(outLines.length > 1 ? `  (${outLines.length - 1} más · o para expandir)` : '', { fg: t.msgTool.meta, dim: true }),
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

/** Marca una línea como seleccionada (para el highlight) */
function markSelection(line, msgId) {
  return { segs: line, msgId }
}

// ---------------------------------------------------------------------------
// Construcción completa del buffer de líneas de un chat
// ---------------------------------------------------------------------------

export function buildChatLines(chat, t, width) {
  const out = []
  for (const msg of chat.messages) {
    if (msg.role === 'user') {
      for (const l of renderUserMessage(msg, t, width - 2)) out.push({ segs: l, msgId: msg.id })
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
 * Dibuja el área de mensajes con scroll, selección de texto y barra arrastrable.
 * @returns {{lines:Array, view:{x,y,w,h,start,end}, maxScroll:number}}
 */
export function renderMessages(screen, t, rect, chat) {
  const { x, y, w, h } = rect
  const textW = Math.max(10, w - 2 - 1) // 1 col de margen + 1 de scrollbar

  screen.fill(x, y, w, h, { bg: t.messages.bg })
  const view = { x: x + 1, y, w: textW, h, start: 0, end: 0 }
  if (!chat || !chat.messages.length) {
    const hint = '  ⌁ sin mensajes — escribe algo abajo para empezar'
    screen.text(x, y + Math.floor(h / 2), hint, { fg: t.base.dim }, textW)
    return { lines: [], view, maxScroll: 0 }
  }

  const all = buildChatLines(chat, t, textW)
  for (const line of all) {
    line.plain = line.segs.map((s) => s[0]).join('')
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

    // --- texto seleccionado con el ratón -----------------------------------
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

  // --- barra de scroll (toda la columna es clicable y arrastrable) ---------
  const sx = x + w - 1
  if (total > h) {
    const thumbH = Math.max(1, Math.round((h * h) / total))
    // scroll = 0 estamos AL FINAL del historial -> el pulgado va abajo
    const pos = Math.round(((maxScroll - chat.scroll) / maxScroll) * (h - thumbH))
    screen.fill(sx, y, 1, h, { bg: t.messages.scrollbar })
    screen.fill(sx, y + pos, 1, thumbH, { bg: t.messages.scrollbarThumb })
  }

  return { lines: all, view, maxScroll }
}

/** Normaliza una selección {a:{line,col}, b:{line,col}} a rangos ordenados */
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

/** Texto seleccionado de unas líneas ya construidas */
export function selectedText(lines, sel) {
  const s = normalizeSelection(sel)
  if (!s) return ''
  const out = []
  for (let i = s.startLine; i <= s.endLine; i++) {
    const line = lines[i]
    if (!line) continue
    const from = i === s.startLine ? s.startCol : 0
    const to = i === s.endLine ? Math.min(s.endCol, line.plain.length) : line.plain.length
    out.push(to > from ? line.plain.slice(from, to) : '')
  }
  return out.join('\n')
}

/** Mueve la selección de mensaje hacia arriba/abajo */
export function moveSelection(chat, dir) {
  if (!chat.messages.length) return
  const ids = chat.messages.map((m) => m.id)
  let idx = ids.indexOf(chat.selectedId)
  if (idx === -1) idx = ids.length - 1 // sin selección: empieza por el más reciente
  idx = Math.min(ids.length - 1, Math.max(0, idx + dir))
  chat.selectedId = ids[idx]
  chat.follow = false
}
// ---------------------------------------------------------------------------
// Cola de mensajes (pendientes de enviar cuando la IA acabe)
// ---------------------------------------------------------------------------

/**
 * Dibuja los mensajes PENDIENTES (en cola) como un panel abajo del historial,
 * para que no se mezclen con lo ya enviado. A diferencia de los avisos
 * (toasts), que van arriba a la derecha y son de una línea, esto es una caja
 * con lista numerada.
 * @param {Array<{text:string}>} queue
 */
export function renderQueued(screen, t, rect, queue, extra = {}) {
  if (!queue || !queue.length) return

  const visibles = queue.slice(-3) // como máximo 3, los más nuevos abajo
  const anchos = visibles.map((q) => strWidth(q.text))
  const boxW = Math.min(rect.w - 2, Math.max(16, Math.max(...anchos) + 10))
  const boxH = visibles.length + 2
  const bx = rect.x + 1
  // pegado abajo del área de mensajes
  const by = rect.y + rect.h - boxH

  const bg = t.status.bg
  const border = { fg: t.msgTool.run, bg }
  const titulo = ` pendientes (${queue.length}) `

  screen.fill(bx - 1, by - 1, boxW + 2, boxH + 1, { bg: t.base.bg })
  screen.fill(bx, by, boxW, boxH, { bg })

  screen.text(bx, by, BOX.rounded.tl + titulo + BOX.rounded.h.repeat(Math.max(0, boxW - 2 - strWidth(titulo))) + BOX.rounded.tr, border, boxW)
  for (let r = 0; r < visibles.length; r++) {
    const fila = by + 1 + r
    screen.text(bx, fila, BOX.rounded.v, border, 1)
    screen.text(bx + boxW - 1, fila, BOX.rounded.v, border, 1)
    // número de orden + flecha: nada de spinners, que parecen que se están
    // ejecutando cuando están esperando
    const orden = `${r + 1} ${t.glyphs.arrow} `
    screen.text(bx + 2, fila, orden, { fg: t.msgTool.run, bg, bold: true }, strWidth(orden))
    screen.text(bx + 2 + strWidth(orden), fila, truncate(visibles[r].text, boxW - 6 - strWidth(orden)), { fg: t.msgTool.args, bg }, Math.max(0, boxW - 4 - strWidth(orden)))
  }
  screen.text(bx, by + boxH - 1, BOX.rounded.bl + BOX.rounded.h.repeat(boxW - 2) + BOX.rounded.br, border, boxW)
}
