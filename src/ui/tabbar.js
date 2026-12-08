// ---------------------------------------------------------------------------
// tabbar.js — barra superior: nombre del workspace + pestañas de chats
//
// Cada workspace tiene un color propio (themes/*.js → bloque `workspace`).
// Las pestañas van pegadas, sin cajas ni símbolos entre ellas: lo que las
// delimita es el cambio de tinte (par más brillante, impar más apagada).
//
// Si hay más chats de los que caben, la barra entra en MODO COMPACTO: enseña
// una ventana alrededor del chat activo, con … a los lados, y el contador
// pasa a "visibles/total".
// ---------------------------------------------------------------------------

import { truncate, strWidth } from '../core/text.js'
import { BOX, mixHex } from '../core/ansi.js'

/** Ancho mínimo de una pestaña compacta (solo el número) */
const MIN_TAB = 3
/** Ancho mínimo de la pestaña activa en compacto: que se lea su título */
const ACTIVE_MIN = 12
/** Ancho máximo del título de una pestaña */
const MAX_TAB = 26
/** Marca de "hay más pestañas" */
const ELIPSIS = '…'

/**
 * Decide qué pestañas se dibujan y con qué ancho.
 * Devuelve { visibles:[{chat, titulo, w, activa, indice}], ocultosIzq, ocultosDer, compacto }
 */
export function planificar(chats, activoId, ancho) {
  // ancho deseado de cada una (título + 1 espacio de margen a cada lado)
  const deseadas = chats.map((chat, i) => {
    const num = i < 9 ? String(i + 1) : ''
    const original = num && strWidth(chat.title) + 3 <= MAX_TAB ? `${num}. ${chat.title}` : chat.title
    return {
      chat,
      original,
      titulo: truncate(original, MAX_TAB),
      w: strWidth(truncate(original, MAX_TAB)) + 2,
      activa: chat.id === activoId,
      indice: i,
    }
  })

  const totalDeseado = deseadas.reduce((s, t) => s + t.w, 0)
  if (totalDeseado <= ancho) {
    return { visibles: deseadas, ocultosIzq: 0, ocultosDer: 0, compacto: false }
  }

  // modo compacto: ventana alrededor de la activa. Las que no son la activa
  // enseñan solo su número; la activa se lleva todo el ancho sobrante.
  const anchoUtil = Math.max(MIN_TAB * 2, ancho - 4) // 4 = dos elipsis
  const activo = Math.max(0, deseadas.findIndex((t) => t.activa))

  // ancho que ocupa cada pestaña en compacto: las secundarias solo su número,
  // y la activa como poco ACTIVE_MIN para que se lea su título
  const anchoCompacto = (i) =>
    i === activo
      ? Math.min(anchoUtil, Math.max(ACTIVE_MIN, deseadas[i].w))
      : Math.max(MIN_TAB, strWidth(String(i + 1)) + 2)

  // la ventana crece desde la activa, turnando lados, mientras quepa. Así nos
  // aseguramos de no pasarnos de ancho (antes se contaba MIN_TAB fijo y las
  // pestañas de dos dígitos se salían de la pantalla).
  let izq = activo
  let der = activo
  let usados = anchoCompacto(activo)
  let turno = 0
  while (izq > 0 || der < deseadas.length - 1) {
    const primeroIzq = turno % 2 === 0
    turno++
    let metido = false
    for (const lado of [primeroIzq, !primeroIzq]) {
      if (lado && izq > 0 && usados + anchoCompacto(izq - 1) <= anchoUtil) {
        izq--
        usados += anchoCompacto(izq)
        metido = true
        break
      }
      if (!lado && der < deseadas.length - 1 && usados + anchoCompacto(der + 1) <= anchoUtil) {
        der++
        usados += anchoCompacto(der)
        metido = true
        break
      }
    }
    if (!metido) break
  }

  const visibles = []
  for (let i = izq; i <= der; i++) {
    const t = deseadas[i]
    if (!t.activa) {
      const num = String(i + 1)
      visibles.push({ ...t, titulo: num, w: Math.max(MIN_TAB, strWidth(num) + 2) })
      continue
    }
    // la activa se queda con el espacio que no han usado las demás
    const libre = anchoUtil - (usados - anchoCompacto(i))
    const w = Math.max(MIN_TAB, Math.min(MAX_TAB, libre))
    // en compacto todas las pestañas enseñan su número, incluida la activa,
    // así que no viene mal recordar cuál es (los títulos a partir del 9 no lo
    // llevan, porque 1…9 son los atajos de teclado)
    const original = i < 9 ? t.original : `${i + 1}. ${t.chat.title}`
    visibles.push({ ...t, titulo: truncate(original, w - 2), w })
  }

  return {
    visibles,
    ocultosIzq: izq,
    ocultosDer: deseadas.length - 1 - der,
    compacto: deseadas.length > visibles.length,
  }
}

/**
 * Dibuja la barra de pestañas.
 * @returns {Array<{chatId, x, w}>} zonas clicables (para el ratón)
 */
export function renderTabbar(screen, t, rect, store, extra = {}) {
  const { x, y, w } = rect
  const T = t.tabbar
  screen.fill(x, y, w, 1, { bg: T.bg })

  const chats = store.activeChats
  const ws = store.workspace || { name: 'sin ws', color: T.label }
  const accent = ws.color
  const zones = []

  let col = 1

  // --- nombre del workspace (sustituye a la etiqueta "chats") -------------
  const wsName = truncate(ws.name, 18)
  screen.text(col, y, t.glyphs.workspace + ' ', { fg: accent, bg: T.bg, bold: true }, 2)
  screen.text(col + 2, y, wsName, { fg: t.workspace.name, bg: T.bg, bold: true }, 18)
  // separador lateral, con un solo carácter de espacio a cada lado
  const trasNombre = col + 2 + strWidth(wsName)
  screen.text(trasNombre, y, ' ' + BOX.rounded.v + ' ', { fg: T.separator, bg: T.bg }, 3)
  col = trasNombre + 3

  // --- pestañas -----------------------------------------------------------
  // El ancho para las pestañas es lo que sobra tras el nombre del workspace y
  // lo que se dibuja a la derecha: elipsis, botón "+", contador. Como el
  // contador depende de cuántas pestañas se ven (y eso a su vez del ancho), se
  // recalcula hasta que quepa todo de verdad en la pantalla.
  const etiquetaContador = (p) => {
    const n = chats.length
    if (!n) return ''
    return p.compacto ? `${p.visibles.length}/${n} chats` : `${n} ${n === 1 ? 'chat' : 'chats'}`
  }

  let ancho = Math.max(MIN_TAB * 2, w - col)
  let plan = planificar(chats, store.activeId, ancho)
  let contador = etiquetaContador(plan)
  for (let i = 0; i < 8; i++) {
    const extras =
      (plan.ocultosIzq > 0 ? 2 : 0) +
      (plan.ocultosDer > 0 ? 2 : 0) +
      2 + // separación antes del "+" y el botón en sí
      strWidth(contador) +
      3 // margen del contador
    const nuevo = Math.max(MIN_TAB * 2, w - col - extras)
    if (nuevo === ancho) break // punto fijo: ya queda justo
    ancho = nuevo
    plan = planificar(chats, store.activeId, ancho)
    contador = etiquetaContador(plan)
  }
  // garantía final: si por las vueltas anteriores nos pasamos, recortamos una
  // vez más para que nada se salga de la pantalla
  {
    const extras =
      (plan.ocultosIzq > 0 ? 2 : 0) +
      (plan.ocultosDer > 0 ? 2 : 0) +
      2 +
      strWidth(contador) +
      3
    const justo = Math.max(MIN_TAB * 2, w - col - extras)
    if (justo < ancho) {
      ancho = justo
      plan = planificar(chats, store.activeId, ancho)
      contador = etiquetaContador(plan)
    }
  }

  // elipsis de la izquierda
  if (plan.ocultosIzq > 0) {
    screen.text(col, y, ELIPSIS + ' ', { fg: t.workspace.label, bg: T.bg }, 2)
    col += 2
  }

  for (const tab of plan.visibles) {
    const bg = tab.activa
      ? mixHex(accent, T.bg, t.workspace.activeDim)
      : tab.indice % 2 === 0
        ? mixHex(accent, T.bg, t.workspace.evenDim)
        : mixHex(accent, T.bg, t.workspace.oddDim)

    const style = tab.activa
      ? { fg: accent, bg, bold: true }
      : { fg: t.tab.fg, bg }

    const glyph =
      tab.chat.busy && !tab.activa && extra.spinnerFrame !== undefined
        ? t.glyphs.spinner[extra.spinnerFrame % t.glyphs.spinner.length] + ' '
        : ''

    zones.push({ chatId: tab.chat.id, x: col, w: tab.w })
    screen.fill(col, y, tab.w, 1, { bg })
    screen.text(col + 1, y, glyph + tab.titulo, glyph ? { fg: t.tabBusy.fg, bg, bold: true } : style, tab.w - 1)
    col += tab.w
  }

  // elipsis de la derecha
  if (plan.ocultosDer > 0) {
    screen.text(col, y, ' ' + ELIPSIS, { fg: t.workspace.label, bg: T.bg }, 2)
    col += 2
  }

  // --- botón "+" (con 1 carácter de separación de las pestañas) -------------
  col += 1
  screen.text(col, y, t.glyphs.plus, { fg: t.tabPlus.fg, bg: T.bg })
  zones.push({ chatId: '__new__', x: col, w: 1 })

  // --- contador a la derecha (discreto) -----------------------------------
  if (contador) {
    screen.text(w - strWidth(contador) - 2, y, contador, { fg: t.workspace.label, bg: T.bg }, strWidth(contador) + 1)
  }

  return zones
}

/** Línea separadora bajo las pestañas */
export function renderSeparator(screen, t, rect) {
  const { x, y, w } = rect
  screen.fill(x, y, w, 1, { bg: t.base.bg })
  screen.text(x, y, BOX.rounded.h.repeat(w), { fg: t.separator.fg, bg: t.base.bg }, w)
}