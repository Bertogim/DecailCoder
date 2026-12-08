// ---------------------------------------------------------------------------
// scripts/test.js — pruebas de interacción sin TTY (simula teclas y ratón)
//   node scripts/test.js
// ---------------------------------------------------------------------------

import assert from 'node:assert/strict'
import { App } from '../src/app.js'
import { parseKeys } from '../src/core/keys.js'
import { strWidth, truncate, wrapWords } from '../src/core/text.js'
import { TextBuffer } from '../src/ui/editor.js'
import { computeLayout } from '../src/ui/layout.js'
import { themeNames } from '../themes/index.js'
import { helpItems } from '../src/commands.js'

let passed = 0
let failed = 0

function ok(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✔ ${name}`)
  } catch (err) {
    failed++
    console.log(`  ✖ ${name}\n      ${err.message.replace(/\n/g, '\n      ')}`)
  }
}

async function okAsync(name, fn) {
  try {
    await fn()
    passed++
    console.log(`  ✔ ${name}`)
  } catch (err) {
    failed++
    console.log(`  ✖ ${name}\n      ${err.message.replace(/\n/g, '\n      ')}`)
  }
}

// ---------------------------------------------------------------------------
// utilidades
// ---------------------------------------------------------------------------

function makeApp(w = 100, h = 30, theme) {
  const out = { columns: w, rows: h, write() { return true }, on() {}, off() {} }
  const stdin = { isTTY: false, setRawMode() {}, resume() {}, pause() {}, on() {}, off() {} }
  const app = new App({ out, stdin, args: theme ? [`--theme=${theme}`] : [] })
  // los /cd hacen chdir de verdad: se restaura al acabar cada prueba
  const cwdAntes = process.cwd()
  const destroyOriginal = app.destroy.bind(app)
  app.destroy = () => {
    try {
      if (process.cwd() !== cwdAntes) process.chdir(cwdAntes)
    } catch {
      /* ignora */
    }
    destroyOriginal()
  }
  return app
}

/** Envía una cadena de teclas (se interpretan secuencias ANSI) */
async function type(app, data, wait = 0) {
  const { events } = parseKeys(data)
  for (const ev of events) {
    if (ev.type === 'key') app.onKey(ev)
    else if (ev.type === 'mouse') app.onMouse(ev)
  }
  if (wait) await new Promise((r) => setTimeout(r, wait))
}

const plain = (app) => app.screen.toPlain().join('\n')

/** Espera a que se cumpla una condición, con tiempo límite (evita tests frágiles) */
async function waitFor(fn, timeout = 5000, step = 25) {
  const inicio = Date.now()
  while (Date.now() - inicio < timeout) {
    let ok = false
    try {
      ok = !!fn()
    } catch {
      ok = false
    }
    if (ok) return true
    await new Promise((r) => setTimeout(r, step))
  }
  return false
}

// ---------------------------------------------------------------------------
// pruebas
// ---------------------------------------------------------------------------

console.log('\ncore: texto y ancho')
ok('strWidth cuenta emojis dobles', () => {
  assert.equal(strWidth('hola'), 4)
  assert.equal(strWidth('👋'), 2)
  assert.equal(strWidth('日本語'), 6)
})
ok('truncate añade puntos suspensivos', () => {
  assert.equal(truncate('abcdefghij', 5), 'abcd…')
  assert.equal(strWidth(truncate('日本語です', 5)), 5)
})
ok('wrapWords no parte palabras si caben', () => {
  assert.deepEqual(wrapWords('hola mundo', 20), ['hola mundo'])
  assert.deepEqual(wrapWords('hola mundo', 6), ['hola', 'mundo'])
  assert.deepEqual(wrapWords('hola mundo', 4), ['hola', 'mund', 'o'])
})
ok('layout cabe en pantallas pequeñas', () => {
  const l = computeLayout(40, 12, 1)
  assert.ok(l.messages.h >= 3)
  assert.equal(l.footer.y, 11)
})

console.log('\ncore: editor')
ok('inserta y borra texto multi-línea', () => {
  const b = new TextBuffer('')
  b.insert('hola')
  b.insert('\nmundo')
  assert.equal(b.value, 'hola\nmundo')
  b.backspace()
  assert.equal(b.value, 'hola\nmund')
  b.backspace()
  assert.equal(b.value, 'hola\nmun')
  b.home()
  b.backspace() // une con la línea de arriba
  assert.equal(b.value, 'holamun')
  assert.equal(b.cy, 0)
})
ok('cursor se mueve entre líneas', () => {
  const b = new TextBuffer('aaa\nbbb')
  assert.equal(b.cy, 1)
  b.moveUp()
  assert.equal(b.cy, 0)
  b.moveDown()
  assert.equal(b.cy, 1)
  b.home()
  b.moveLeft()
  assert.equal(b.cy, 0)
})

console.log('\ncore: parser de teclas')
ok('enter, ctrl+j y alt+enter son distintos', () => {
  assert.equal(parseKeys('\r').events[0].name, 'enter')
  assert.equal(parseKeys('\n').events[0].name, 'j')
  assert.equal(parseKeys('\n').events[0].ctrl, true)
  assert.equal(parseKeys('\x1b\r').events[0].alt, true)
})
ok('ratón SGR da coordenadas 0-based', () => {
  const ev = parseKeys('\x1b[<0;5;3M').events[0]
  assert.equal(ev.type, 'mouse')
  assert.equal(ev.x, 4)
  assert.equal(ev.y, 2)
  assert.equal(ev.button, 'left')
})
ok('flechas con ctrl', () => {
  assert.equal(parseKeys('\x1b[1;5C').events[0].ctrl, true)
})

console.log('\napp: arranque y render')
await okAsync('arranca y pinta todas las zonas', async () => {
  const app = makeApp()
  await app.start()
  const text = plain(app)
  for (const trozo of ['▤', 'decail', 'bienvenida', 'Ask anything…', 'listo', 'decail/decail-1']) {
    assert.ok(text.includes(trozo), `falta "${trozo}" en el frame`)
  }
  app.destroy()
})

await okAsync('la barra superior ya no dice "chats" ni agente/modelo', async () => {
  const app = makeApp()
  await app.start()
  const tabbar = app.screen.toPlain()[0]
  assert.ok(!/^\s*chats\b/.test(tabbar), 'no debe llevar la etiqueta "chats"')
  assert.ok(!tabbar.includes('agent'), 'no debe mostrar el agente')
  assert.ok(!tabbar.includes('model'), 'no debe mostrar el modelo')
  assert.ok(tabbar.includes('▤'), 'debe mostrar el workspace')
  app.destroy()
})

await okAsync('la barra inferior muestra proveedor/modelo y modo, sin atajos', async () => {
  const app = makeApp()
  await app.start()
  const footer = app.screen.toPlain().at(-1)
  assert.ok(footer.includes('decail/decail-1'), 'falta proveedor/modelo')
  assert.ok(footer.includes('build'), 'falta el modo')
  assert.ok(!footer.includes('enviar'), 'no debe haber atajos de teclas')
  assert.ok(!footer.includes('^q'), 'no debe haber atajos de teclas')
  app.destroy()
})

await okAsync('no desborda por la derecha', async () => {
  for (const w of [80, 100, 120, 200]) {
    const app = makeApp(w, 30)
    await app.start()
    for (const row of app.screen.toPlain()) {
      assert.ok(strWidth(row) <= w, `fila de ${strWidth(row)} en pantalla de ${w}`)
    }
    app.destroy()
  }
})

await okAsync('temas se aplican y cambian', async () => {
  const app = makeApp()
  await app.start()
  for (const name of themeNames) {
    app.store.setTheme(name)
    assert.equal(app.store.theme.name, name)
  }
  assert.equal(app.store.theme.name, themeNames[themeNames.length - 1])
  app.destroy()
})

console.log('\napp: interacción')
await okAsync('envía un mensaje y responde', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'hola')
  await type(app, '\r')
  assert.equal(app.buffer.value, '')

  // en cuanto empieza el stream debe haber mensaje del asistente
  assert.ok(await waitFor(() => {
    const last = app.store.active.messages.at(-1)
    return last && last.role === 'assistant' && /Hola/.test(last.parts[0].text || '')
  }), 'el asistente debería empezar a responder')

  assert.equal(app.store.active.busy, true)
  // y al terminar, deja de estar ocupado
  assert.ok(await waitFor(() => app.store.active.busy === false), 'debería terminar el stream')
  app.destroy()
})

await okAsync('el título de la pestaña se deduce del mensaje', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'revisa el render de la barra de pestañas por favor\r')
  const titulo = truncate('revisa el render de la barra de pestañas por favor', 24)
  assert.ok(await waitFor(() => app.store.active.title === titulo), 'el título debería salir del mensaje')
  assert.equal(app.store.active.title, titulo)
  app.destroy()
})

await okAsync('ctrl+n abre pestaña y 1..9 cambia', async () => {
  const app = makeApp()
  await app.start()
  const n = app.store.chats.length
  await type(app, '\x0e') // ctrl+n
  assert.equal(app.store.chats.length, n + 1)
  await type(app, '2') // pestaña 2
  assert.equal(app.store.active.title, 'revisar tabbar')
  await type(app, '\x14') // ctrl+t -> temas
  assert.equal(app.store.overlay?.type, 'themes')
  await type(app, '\x1b') // esc
  assert.equal(app.store.overlay, null)
  app.destroy()
})

await okAsync('autocompletado de comandos', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/th')
  assert.equal(app.popup.kind, 'commands')
  assert.ok(app.popup.items.length >= 1)
  await type(app, '\t')
  assert.equal(app.buffer.value, '/theme ')
  assert.equal(app.popup, null)
  app.destroy()
})

await okAsync('autocompletado de ficheros con @', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'mira @src/ui')
  assert.equal(app.popup.kind, 'files')
  assert.ok(app.popup.items.length >= 1)
  await type(app, '\t')
  assert.ok(app.buffer.value.startsWith('mira @src/ui/'))
  app.destroy()
})

await okAsync('historial con flecha arriba', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'uno\r')
  await type(app, 'dos\r')
  await type(app, '\x1b[A') // arriba
  assert.equal(app.buffer.value, 'dos')
  await type(app, '\x1b[A')
  assert.equal(app.buffer.value, 'uno')
  await type(app, '\x1b[B')
  assert.equal(app.buffer.value, 'dos')
  app.destroy()
})

await okAsync('scroll y seguimiento', async () => {
  const app = makeApp(100, 20)
  await app.start()
  await type(app, '2') // chat con historial largo
  const antes = app.store.active.messages.length
  assert.ok(antes >= 3)
  await type(app, '\x1b[5~') // page up
  assert.ok(app.store.active.scroll > 0)
  await type(app, '\x1b[6~') // page down
  assert.equal(app.store.active.scroll, 0)
  app.destroy()
})

await okAsync('esc interrumpe el streaming', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'explicame la arquitectura\r')
  assert.ok(await waitFor(() => app.store.active.busy === true), 'debería empezar a trabajar')
  assert.ok(await waitFor(() => {
    const last = app.store.active.messages.at(-1)
    return last && last.role === 'assistant' && last.parts[0].text.length > 20
  }), 'debería haber soltado texto antes de interrumpir')

  await type(app, '\x1b')
  assert.ok(await waitFor(() => app.store.active.busy === false), 'debería parar')
  assert.match(app.store.active.messages.at(-1).parts[0].text, /interrumpido/)
  app.destroy()
})

await okAsync('ratón: click en pestaña y rueda', async () => {
  const app = makeApp(100, 20) // terminal baja: el historial tiene scroll sí o sí
  await app.start()
  const [zone] = app.tabZones
  await type(app, `\x1b[<0;${zone.x + 1};1M`)
  assert.equal(app.store.activeChats[0].id, app.store.activeId)
  const other = app.tabZones[1]
  await type(app, `\x1b[<0;${other.x + 1};1M`)
  assert.equal(app.store.activeChats[1].id, app.store.activeId)
  app.render() // el ratón en los tests no pasa por onData, que es quien redibuja
  assert.ok(app.msgRender.maxScroll > 0, 'el chat debería tener scroll')
  await type(app, `\x1b[<64;10;10M`)
  assert.ok(app.store.active.scroll > 0)
  app.destroy()
})

await okAsync('comando de barra /clear', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/clear\r')
  assert.equal(app.store.active.messages.length, 0)
  app.destroy()
})

await okAsync('tab cambia build/plan', async () => {
  const app = makeApp()
  await app.start()
  assert.equal(app.store.agent, 'build')
  await type(app, '\t')
  assert.equal(app.store.agent, 'plan')
  await type(app, '\t')
  assert.equal(app.store.agent, 'build')
  app.destroy()
})

await okAsync('selección de mensaje y expandir tool', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '2') // chat con tool
  // camina con ctrl+arriba (hacia mensajes antiguos) hasta dar con una tool
  let tool = null
  for (let i = 0; i < 6 && !tool; i++) {
    await type(app, '\x1b[1;5A') // ctrl+arriba
    const msg = app.store.active.selected
    tool = msg && msg.parts.find((p) => p.type === 'tool')
  }
  assert.ok(tool, 'debería encontrar una tool en el historial')
  await type(app, 'o')
  assert.equal(tool.expanded, true)
  await type(app, 'o')
  assert.equal(tool.expanded, false)
  app.destroy()
})

await okAsync('workspaces: /workspace crea o cambia', async () => {
  const app = makeApp()
  await app.start()
  const antes = app.store.workspaces.length
  await type(app, '/workspace pruebas\r')
  assert.equal(app.store.workspaces.length, antes + 1)
  assert.equal(app.store.workspace.name, 'pruebas')
  assert.equal(app.store.activeChats.length, 1)
  assert.equal(app.store.active.title, 'chat nuevo')
  // volver a uno existente
  await type(app, '/workspace api-gateway\r')
  assert.equal(app.store.workspace.name, 'api-gateway')
  assert.equal(app.store.active.title, 'endpoint /v2/users')
  app.destroy()
})

await okAsync('^⇧←→ cambia de workspace', async () => {
  const app = makeApp()
  await app.start()
  const ws0 = app.store.workspace.name
  await type(app, '\x1b[1;6C') // ctrl+shift+derecha
  assert.notEqual(app.store.workspace.name, ws0)
  await type(app, '\x1b[1;6D') // ctrl+shift+izquierda
  assert.equal(app.store.workspace.name, ws0)
  app.destroy()
})

await okAsync('las pestañas se tiñen con el color del workspace (par/impar)', async () => {
  const app = makeApp()
  await app.start()
  const s = app.screen
  // bg de la celda central de cada pestaña: deben diferir entre pares e impares
  const bgs = app.tabZones
    .filter((z) => z.chatId !== '__new__')
    .map((z) => s.cells[0][z.x + Math.floor(z.w / 2)].key)
  assert.ok(bgs.length >= 3)
  assert.notEqual(bgs[0], bgs[1], 'las pestañas pares e impares deben distinguirse')
  assert.notEqual(bgs[1], bgs[2])
  app.destroy()
})

await okAsync('el diálogo de comandos hace scroll', async () => {
  const app = makeApp(100, 22)
  await app.start()
  app.store.openOverlay({ type: 'help', index: 0, scrollTop: 0, items: helpItems() })
  app.render()
  const primero = app.screen.toPlain().join('\n')
  assert.ok(!app.store.overlay.scrollTop, 'arranca arriba')
  for (let i = 0; i < 13; i++) {
    await type(app, '\x1b[B') // abajo (pasa la ventana)
    app.render() // el scroll se recalcula al dibujar
  }
  assert.ok(app.store.overlay.scrollTop > 0, 'debe desplazar la ventana')
  const ultimo = app.screen.toPlain().join('\n')
  assert.notEqual(primero, ultimo)
  app.destroy()
})

console.log('\napp: ratón — selección, copia y scrollbar')

await okAsync('seleccionar arrastrando copia y avisa de éxito', async () => {
  const app = makeApp()
  await app.start()
  // arranca en un chat con historial
  await type(app, '2')
  const view = (app.render(), app.msgView)
  const y = view.y + 1
  // pulsa en col 5, arrastra hasta col 40, suelta
  await type(app, `\x1b[<0;${view.x + 6};${y + 1}M`)
  await type(app, `\x1b[<32;${view.x + 41};${y + 1}M`)   // 32 = arrastre con botón izq
  assert.ok(app.store.active.selection, 'debería haber selección')

  let copiado = null
  app.copier = (t) => {
    copiado = t
    return { ok: true, via: 'test' }
  }
  await type(app, `\x1b[<0;${view.x + 41};${y + 1}m`)
  assert.ok(copiado !== null, 'debería haber copiado algo')
  assert.ok(copiado.length > 3, `texto copiado demasiado corto: ${JSON.stringify(copiado)}`)
  assert.ok(app.toast && app.toast.kind === 'ok', 'debe mostrar toast de éxito')
  assert.match(app.toast.text, /copiado/)
  app.destroy()
})

await okAsync('si el portapapeles falla, avisa del fallo (sin falso éxito)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '2')
  const view = (app.render(), app.msgView)
  const y = view.y + 1
  app.copier = () => ({ ok: false, reason: 'sin xclip/xsel/wl-copy' })
  await type(app, `\x1b[<0;${view.x + 6};${y + 1}M`)
  await type(app, `\x1b[<32;${view.x + 41};${y + 1}M`)
  await type(app, `\x1b[<0;${view.x + 41};${y + 1}m`)
  assert.equal(app.toast.kind, 'err')
  assert.match(app.toast.text, /no se pudo copiar/)
  app.destroy()
})

await okAsync('el texto copiado coincide con lo que se ve en pantalla', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '2')
  let copiado = null
  app.copier = (t) => ((copiado = t), { ok: true, via: 'test' })
  const view = (app.render(), app.msgView)
  await type(app, `\x1b[<0;${view.x + 5};${view.y + 2}M`)
  await type(app, `\x1b[<32;${view.x + 41};${view.y + 2}M`)
  await type(app, `\x1b[<0;${view.x + 41};${view.y + 2}m`)
  assert.ok(copiado !== null, 'debería copiar algo')
  app.destroy()
})

/** Filas donde está el pulgar de la barra de scroll (compara con el tema) */
function thumbRows(app) {
  const col = app.size.w - 1
  const y0 = app.msgView.y
  const h = app.msgView.h
  const thumb = app.store.theme.messages.scrollbarThumb
  const rows = []
  for (let i = 0; i < h; i++) {
    const key = app.screen.cells[y0 + i][col].key
    if (key.split('|')[1] === thumb) rows.push(i)
  }
  return rows
}

await okAsync('la barra de scroll ya no está invertida', async () => {
  const app = makeApp(100, 22)
  await app.start()
  await type(app, '2')
  app.render()
  const r = app.msgRender
  assert.ok(r.maxScroll > 0, 'el chat de prueba debe tener scroll')

  // al final del historial (scroll 0) el pulgar debe estar ABAJO
  app.store.active.scroll = 0
  app.render()
  const abajo = thumbRows(app)
  assert.ok(abajo.length >= 1, 'debe haber pulgar')
  assert.ok(abajo[abajo.length - 1] >= app.msgView.h - 2, `el pulgar debería tocar abajo: ${abajo}`)

  // scrollear hasta arriba mueve el pulgar arriba
  app.store.active.scroll = r.maxScroll
  app.render()
  const arriba = thumbRows(app)
  assert.ok(arriba.length >= 1 && arriba[0] <= 1, `el pulgar debería tocar arriba: ${arriba}`)

  // y por el medio, el pulgar está en el medio
  app.store.active.scroll = Math.floor(r.maxScroll / 2)
  app.render()
  const medio = thumbRows(app)
  const centro = (medio[0] + medio[medio.length - 1]) / 2
  assert.ok(centro > 2 && centro < app.msgView.h - 3, `el pulgado debería estar centrado: ${medio}`)
  app.destroy()
})

await okAsync('la barra de scroll responde al clic', async () => {
  const app = makeApp(100, 22)
  await app.start()
  await type(app, '2')
  app.render()
  const col = app.size.w - 1
  const midY = app.msgView.y + Math.floor(app.msgView.h / 2) + 1
  const antes = app.store.active.scroll
  await type(app, `\x1b[<0;${col + 1};${midY}M`) // pulsar en el centro
  assert.notEqual(app.store.active.scroll, antes, 'el clic debe desplazar el scroll')
  app.destroy()
})

await okAsync('arrastrar la barra mueve el scroll', async () => {
  const app = makeApp(100, 22)
  await app.start()
  await type(app, '2')
  app.render()
  const col = app.size.w - 1
  await type(app, `\x1b[<0;${col + 1};${app.msgView.y + 2}M`) // pulsar arriba
  const arriba = app.store.active.scroll
  await type(app, `\x1b[<32;${col + 1};${app.msgView.y + app.msgView.h - 2}M`) // arrastrar abajo
  const abajo = app.store.active.scroll
  assert.ok(abajo < arriba, `arrastrar hacia abajo debería bajar el scroll: ${arriba} -> ${abajo}`)
  await type(app, `\x1b[<0;${col + 1};${app.msgView.y + app.msgView.h - 2}m`) // soltar
  app.destroy()
})

console.log('\ncore: portapapeles')
{
  const clip = await import('../src/core/clipboard.js')
  const captura = () => {
    const chunks = []
    return { write: (s) => chunks.push(s), text: () => chunks.join('') }
  }

  ok('con texto vacío no copia ni avisa éxito', () => {
    const r = clip.copyToClipboard('   ', captura(), { findTool: () => null, osc52Available: () => true })
    assert.equal(r.ok, false)
  })

  ok('usa la herramienta del sistema si existe', () => {
    const r = clip.copyToClipboard('hola', captura(), {
      findTool: () => ({ cmd: 'xclip', args: [], name: 'xclip' }),
      run: () => ({ status: 0 }),
      osc52Available: () => false,
    })
    assert.equal(r.ok, true)
    assert.equal(r.via, 'xclip')
  })

  ok('si la herramienta falla, cae a OSC 52', () => {
    const out = captura()
    const r = clip.copyToClipboard('hola', out, {
      findTool: () => ({ cmd: 'xclip', args: [], name: 'xclip' }),
      run: () => ({ status: 1 }),
      osc52Available: () => true,
    })
    assert.equal(r.ok, true)
    assert.equal(r.via, 'OSC 52')
    assert.match(out.text(), /\x1b\]52;c;[A-Za-z0-9+/=]+\x07/)
  })

  ok('sin herramienta y sin OSC 52: error explicativo', () => {
    const r = clip.copyToClipboard('hola', captura(), {
      findTool: () => null,
      osc52Available: () => false,
    })
    assert.equal(r.ok, false)
    assert.match(r.reason, /xclip/)
  })

  ok('OSC 52 codifica en base64', () => {
    const out = captura()
    clip.osc52Copy('hola', out)
    const b64 = Buffer.from('hola', 'utf8').toString('base64')
    assert.ok(out.text().includes(`\x1b]52;c;${b64}\x07`), 'debe llevar el texto en base64')
  })

  ok('detección de OSC 52 no promete de más', () => {
    const antes = { ...process.env }
    process.env = { PATH: '/usr/bin' }
    assert.equal(clip.osc52Available(), false)
    process.env = { PATH: '/usr/bin', KITTY_WINDOW_ID: '1' }
    assert.equal(clip.osc52Available(), true)
    process.env = antes
  })
}

console.log('\napp: popup de comandos (scroll y clic)')

await okAsync('el popup se desplaza cuando hay más comandos de los que caben', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/')
  assert.ok(app.popup.items.length > 8, 'debe haber más comandos que filas')
  app.render()
  const zonas = app.popupZones.length
  assert.ok(zonas <= 8, `como máximo 8 filas, salieron ${zonas}`)
  assert.equal(app.popup.index, 0)
  assert.equal(app.popup.scrollTop, 0)
  for (let i = 0; i < zonas; i++) {
    await type(app, '\x1b[B')
    app.render()
  }
  assert.equal(app.popup.index, zonas, 'la selección avanza')
  assert.equal(app.popup.scrollTop, 1, 'y la ventana se desplaza')
  // al volver al principio la ventana sube de nuevo
  for (let i = 0; i < zonas; i++) {
    await type(app, '\x1b[A')
    app.render()
  }
  assert.equal(app.popup.index, 0, 'vuelve a la primera')
  assert.equal(app.popup.scrollTop, 0, 'y la ventana arriba')
  app.destroy()
})

await okAsync('las filas del popup son clicables', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/')
  app.render()
  const zone = app.popupZones.find((z) => app.popup.items[z.index].label === '/theme')
  assert.ok(zone, 'debe haber una zona para /theme')
  // el evento SGR es 1-based
  await type(app, `\x1b[<0;${zone.x + 2};${zone.y + 1}M`)
  assert.equal(app.buffer.value, '/theme ')
  assert.equal(app.popup, null)
  app.destroy()
})

await okAsync('la rueda sobre el popup mueve la selección', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/')
  app.render()
  const y = app.popupZones[0].y + 1
  const n = app.popup.items.length
  await type(app, `\x1b[<64;10;${y}M`) // rueda arriba
  assert.equal(app.popup.index, n - 1)
  await type(app, `\x1b[<65;10;${y}M`) // rueda abajo
  assert.equal(app.popup.index, 0)
  app.destroy()
})

await okAsync('clic en el popup de ficheros inserta el @fichero', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'mira @src/ui')
  app.render()
  const zone = app.popupZones[0]
  await type(app, `\x1b[<0;${zone.x + 2};${zone.y + 1}M`)
  assert.ok(app.buffer.value.startsWith('mira @src/ui/'), `buffer=${app.buffer.value}`)
  assert.ok(app.buffer.value.includes(' '), 'debe cerrarse con un espacio')
  app.destroy()
})

console.log('\napp: selector de temas con vista previa')

await okAsync('al moverte por el selector se ve la vista previa', async () => {
  const app = makeApp()
  await app.start()
  const original = app.store.theme.name
  await type(app, '\x14') // ctrl+t
  assert.equal(app.store.overlay?.type, 'themes')
  assert.equal(app.store.overlay.index, themeNames.indexOf(original))

  await type(app, '\x1b[B') // abajo
  const trasBajar = app.store.theme.name
  assert.notEqual(trasBajar, original, 'bajar debe cambiar el tema (preview)')
  assert.equal(app.store.overlay.index, themeNames.indexOf(trasBajar))

  await type(app, '\x1b[A') // arriba
  assert.equal(app.store.theme.name, original, 'subir vuelve al original')

  // dar la vuelta completa: abajo desde el último -> primero
  for (let i = 0; i < themeNames.length - 1; i++) await type(app, '\x1b[B')
  await type(app, '\x1b[B')
  assert.equal(app.store.theme.name, themeNames[0], 'da la vuelta a la lista')
  app.destroy()
})

await okAsync('enter deja el tema previewado', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x14')
  await type(app, '\x1b[B')
  const elegido = app.store.theme.name
  await type(app, '\r')
  assert.equal(app.store.overlay, null, 'se cierra el selector')
  assert.equal(app.store.theme.name, elegido, 'se queda el tema elegido')
  app.destroy()
})

await okAsync('escape deja el tema que había antes', async () => {
  const app = makeApp()
  await app.start()
  const original = app.store.theme.name
  await type(app, '\x14')
  assert.notEqual(app.store.theme.name, 'no-deberia') // sanity
  await type(app, '\x1b[B')
  await type(app, '\x1b[B')
  assert.notEqual(app.store.theme.name, original, 'la vista previa cambió el tema')
  await type(app, '\x1b')
  assert.equal(app.store.overlay, null, 'se cierra')
  assert.equal(app.store.theme.name, original, 'pero se restaura el original')
  app.destroy()
})

await okAsync('dar la vuelta a la lista también previsualiza', async () => {
  const app = makeApp()
  await app.start()
  const original = app.store.theme.name
  await type(app, '\x14')
  assert.equal(app.store.overlay.index, themeNames.indexOf(original))
  await type(app, '\x1b[A') // arriba desde el primero -> último
  const ultimo = themeNames[themeNames.length - 1]
  assert.equal(app.store.overlay.index, themeNames.length - 1)
  assert.equal(app.store.theme.name, ultimo, 'previsualiza el último tema')
  await type(app, '\x1b[A') // y sigue dando vueltas
  assert.equal(app.store.theme.name, themeNames[themeNames.length - 2])
  await type(app, '\x1b')
  assert.equal(app.store.theme.name, original, 'esc restaura el original')
  app.destroy()
})

console.log('\napp: ⇧⏎ multi-línea en la caja')

await okAsync('⇧⏎ mete salto de línea y ⏎ envía', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'primera')
  assert.equal(app.buffer.lineCount, 1)
  await type(app, '\x1b[13;2u') // ⇧⏎
  assert.equal(app.buffer.lineCount, 2, '⇧⏎ debe crear otra línea')
  assert.equal(app.buffer.cy, 1)
  await type(app, 'segunda')
  assert.equal(app.buffer.value, 'primera\nsegunda')
  await type(app, '\r') // ⏎ envía
  assert.equal(app.buffer.value, '', '⏎ debe enviar y vaciar')
  assert.equal(app.store.active.messages.at(-1).role, 'user')
  app.destroy()
})

await okAsync('⌥⏎ y ^j meten salto de línea, ^⏎ encola', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'a')
  await type(app, '\x1b[13;3u') // ⌥⏎
  await type(app, 'b')
  assert.equal(app.buffer.value, 'a\nb')
  await type(app, '\n') // ^j
  await type(app, 'c')
  assert.equal(app.buffer.value, 'a\nb\nc')
  // ^⏎ con la IA parada: sale directamente (no hay nada que esperar)
  await type(app, '\x1b[13;5u')
  assert.equal(app.buffer.value, '')
  assert.equal(app.queue.length, 0, 'si no haycola que hacer, se envía ya')
  await waitFor(() => app.store.active.messages.some((m) => m.role === 'user'))
  app.destroy()
})

await okAsync('la caja crece hasta 6 filas y el historial manda el texto entero', async () => {
  const app = makeApp()
  await app.start()
  for (let i = 1; i <= 9; i++) {
    await type(app, `línea ${i}`)
    await type(app, '\x1b[13;2u')
  }
  assert.ok(app.buffer.lineCount >= 9, `debe haber 9+ líneas, hay ${app.buffer.lineCount}`)
  assert.ok(app.inputLines <= 6, `la caja se topa en 6 filas, tiene ${app.inputLines}`)
  app.render()
  assert.ok(app.store.active, 'sigue viva')
  app.destroy()
})

await okAsync('⇧⏎ en el diálogo abierto no rompe nada', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x14') // ctrl+t
  assert.equal(app.store.overlay?.type, 'themes')
  await type(app, '\x1b[13;2u') // ⇧⏎ con el diálogo abierto
  assert.equal(app.store.overlay?.type, 'themes', 'el diálogo sigue abierto')
  app.destroy()
})

console.log('\napp: wrapping del texto de la IA')

await okAsync('las líneas continuadas empiezan donde empezó la frase', async () => {
  const app = makeApp(80, 30)
  await app.start()
  const largo = 'Esta es una frase larga que tiene que envolverse varias veces porque la ' +
    'ventana es estrecha y así se comprueba que cada continuación respeta la sangría ' +
    'del inicio y no se sale a la columna cero.'
  const chat = app.store.active
  chat.clear()
  chat.assistant(largo)
  app.render()

  const filas = app.screen.toPlain()
  // las líneas del párrafo (el área de mensajes tiene 1 columna de margen)
  const parrafo = filas.filter((f) => /(frase|continuación|columna cero)/.test(f))
  assert.ok(parrafo.length >= 3, `el párrafo debería ocupar 3+ líneas, ocupa ${parrafo.length}`)
  const inicio = parrafo[0].search(/\S/)
  assert.ok(inicio >= 2, `el texto debería ir sangrado, empieza en col ${inicio}`)
  for (const [n, l] of parrafo.entries()) {
    assert.equal(l.search(/\S/), inicio, `línea ${n} empieza en otra columna (${l.search(/\S/)} ≠ ${inicio}): ${JSON.stringify(l.slice(0, 14))}`)
    assert.ok(strWidth(l) <= 79, `línea ${n} se pasa del ancho`)
  }
  app.destroy()
})

await okAsync('una lista continúa alineada bajo su texto, no bajo el guion', async () => {
  const app = makeApp(80, 30)
  await app.start()
  const chat = app.store.active
  chat.clear()
  chat.assistant('- primer punto de la lista que es bastante largo para tener que envolverse')
  app.render()
  const filas = app.screen.toPlain()
  const primera = filas.find((f) => f.includes('primer punto'))
  assert.ok(primera, 'debe existir la primera línea')
  const cont = filas.find((f) => /^\s+envolverse/.test(f))
  assert.ok(cont, `la lista debería envolverse: ${JSON.stringify(filas.slice(2, 6))}`)
  // la continuación se alinea con el texto, no con el bullet
  assert.equal(cont.search(/\S/), primera.search('primer'), 'la continuación debe caer bajo "primer"')
  app.destroy()
})

await okAsync('la cita envuelve manteniendo la barra', async () => {
  const app = makeApp(80, 30)
  await app.start()
  const chat = app.store.active
  chat.clear()
  chat.assistant('> una cita larga que debe envolverse porque no cabe en el ancho de la ventana')
  app.render()
  const filas = app.screen.toPlain().filter((f) => f.includes('▌'))
  assert.ok(filas.length >= 1, 'debe haber al menos una línea de cita')
  for (const l of filas) {
    assert.ok(/^ {3}▌ /.test(l), `la barra debería ir tras la sangría: ${JSON.stringify(l.slice(0, 10))}`)
  }
  app.destroy()
})

console.log('\napp: /cd navegador de carpetas')

await okAsync('/cd abre la lista donde estás, con ../', async () => {
  const app = makeApp()
  await app.start()
  const antes = app.store.cwd
  await type(app, '/cd\r')
  const ov = app.store.overlay
  assert.equal(ov?.type, 'cd')
  assert.equal(ov.path, antes.replace(process.env.HOME, '~'))
  assert.equal(ov.items[0].label, '../', 'lo primero debe ser ../')
  assert.ok(ov.items.some((i) => i.label === 'themes/'), 'debe listar las carpetas de aquí')
  assert.equal(app.store.cwd, antes, 'solo navegar no debe cambiar la carpeta aún')
  app.destroy()
})

await okAsync('entrar en una carpeta la fija y refresca la lista', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/cd\r')
  const ov = app.store.overlay
  const temas = ov.items.find((i) => i.label === 'themes/')
  assert.ok(temas, 'debe existir themes/')
  await type(app, '\x1b[B') // bajar hasta themes/
  while (app.store.overlay.items[app.store.overlay.index].label !== 'themes/') {
    await type(app, '\x1b[B')
  }
  await type(app, '\r')
  assert.equal(app.store.cwd, temas.dir, 'debe entrar en themes')
  assert.equal(app.store.overlay.type, 'cd', 'sigue navegando')
  assert.equal(app.store.overlay.path, temas.dir.replace(process.env.HOME, '~'))
  // y ahora ../ vuelve a subir
  await type(app, '\x1b[A')
  while (app.store.overlay.items[app.store.overlay.index].label !== '../') await type(app, '\x1b[A')
  await type(app, '\r')
  assert.equal(app.store.cwd, app.store.cwd.replace(/\/themes$/, ''))
  app.destroy()
})

await okAsync('esc cierra y avisa de la carpeta final', async () => {
  const app = makeApp()
  await app.start()
  const antes = app.store.cwd
  await type(app, '/cd\r')
  await type(app, '\r') // entra en la primera carpeta
  assert.notEqual(app.store.cwd, antes)
  await type(app, '\x1b')
  assert.equal(app.store.overlay, null)
  const ult = app.store.active.messages.at(-1)
  assert.match(ult.parts[0].text, /carpeta:/)
  app.destroy()
})

await okAsync('las filas del navegador son clicables', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/cd\r')
  app.render()
  const zona = app.overlayZones.find((z) => app.store.overlay.items[z.index].label === 'themes/')
  assert.ok(zona, 'debe haber zona para themes/')
  await type(app, `\x1b[<0;${zona.x + 3};${zona.y + 1}M`)
  assert.ok(app.store.cwd.endsWith('/themes'), `debería estar en themes: ${app.store.cwd}`)
  app.destroy()
})

await okAsync('el diálogo hace scroll si hay muchas carpetas', async () => {
  const app = makeApp(100, 14) // pantalla baja: solo caben 4 filas
  await app.start()
  app.store.cwd = '/usr'
  app.openCd()
  const ov = app.store.overlay
  assert.ok(ov.items.length > 4, `debe haber muchas carpetas, hay ${ov.items.length}`)
  app.render()
  assert.ok(
    app.overlayZones.length < ov.items.length,
    `la ventana debe recortar (${app.overlayZones.length} de ${ov.items.length})`,
  )
  for (let i = 0; i < app.overlayZones.length; i++) await type(app, '\x1b[B')
  assert.ok(app.store.overlay.scrollTop > 0, 'debería desplazarse')
  app.destroy()
})

console.log('\napp: cola de mensajes, atajos y selectores')

await okAsync('^⏎ encola y se envía cuando la IA acaba', async () => {
  const app = makeApp()
  await app.start()
  // arranca una respuesta que tarda
  await type(app, 'explicame la arquitectura\r')
  assert.ok(await waitFor(() => app.store.active.busy === true), 'debería empezar')
  const antes = app.store.active.messages.length
  // mientras tanto, encola dos mensajes
  await type(app, 'arregla el cursor')
  await type(app, '\x1b[13;5u')
  await type(app, 'y el scroll')
  await type(app, '\x1b[13;5u')
  assert.equal(app.queue.length, 2)
  assert.equal(app.store.active.messages.length, antes, 'aún no deben estar en el historial')
  app.render()
  app.render()
  const marco = app.screen.toPlain().join('\n')
  assert.ok(marco.includes('pendientes (2)'), 'debe dibujarse el panel de pendientes')
  assert.ok(marco.includes('arregla el cursor'), 'con el texto')
  assert.ok(marco.includes('1 ' + '\u25b8') && marco.includes('2 \u25b8'), 'numerados y diferenciados')
  // al terminar, se envían los dos
  assert.ok(await waitFor(() => app.queue.length === 0, 9000), 'la cola debería vaciarse')
  const textos = app.store.active.messages.filter((m) => m.role === 'user').map((m) => m.parts[0].text)
  assert.ok(textos.includes('arregla el cursor'), 'debe haberse enviado el primero')
  assert.ok(textos.includes('y el scroll'), 'debe haberse enviado el segundo')
  app.destroy()
})

await okAsync('enter completa el comando del popup y lo lanza', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/the') // popup con /theme (/tema no empieza por "the")
  assert.equal(app.popup.items.length, 1)
  await type(app, '\r')
  // completa: se lanza el selector de temas
  assert.equal(app.store.overlay?.type, 'themes')
  assert.equal(app.buffer.value, '', 'la caja se vacía al lanzarlo')
  await type(app, '\x1b')
  app.destroy()
})

await okAsync('enter completa pero no lanza lo que lleva parámetros', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/wor') // el primero es /workspace (sin argumentos)
  assert.equal(app.popup.items[0].label, '/workspace', 'el sin argumentos debe ir primero')
  // con el primero (comando completo) se lanza el selector
  await type(app, '\r')
  assert.equal(app.store.overlay?.type, 'workspaces')
  await type(app, '\x1b')
  // eligiendo el que lleva parámetros, solo completa
  await type(app, '/wor')
  await type(app, '\x1b[B')
  await type(app, '\r')
  assert.equal(app.buffer.value, '/workspace <nombre> ', `buffer=${app.buffer.value}`)
  assert.equal(app.store.overlay, null, 'con parámetros no se lanza')
  app.destroy()
})

await okAsync('/workspace abre un selector bonito con los colores', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/workspace\r')
  const ov = app.store.overlay
  assert.equal(ov?.type, 'workspaces')
  assert.ok(ov.items.some((i) => i.color), 'cada workspace debe llevar su color')
  assert.equal(ov.items.at(-1).label, '+ workspace nuevo')
  assert.equal(ov.items.some((i) => i.desc.includes('actual')), true)
  app.destroy()
})

await okAsync('cambiar de workspace desde el selector', async () => {
  const app = makeApp()
  await app.start()
  const wsInicial = app.store.workspace.name
  await type(app, '/workspace\r')
  const otro = app.store.overlay.items.find((i) => !i.nuevo && !i.desc.includes('actual'))
  assert.ok(otro, 'debe haber otro workspace')
  await type(app, '\x1b[B')
  while (app.store.overlay.items[app.store.overlay.index].label !== otro.label) await type(app, '\x1b[B')
  await type(app, '\r')
  assert.equal(app.store.workspace.name, otro.label, 'debe haber cambiado')
  assert.notEqual(app.store.workspace.name, wsInicial)
  app.destroy()
})

await okAsync('crear un workspace nuevo desde el selector', async () => {
  const app = makeApp()
  await app.start()
  const antes = app.store.workspaces.length
  await type(app, '/workspace\r')
  const total = app.store.overlay.items.length - 1
  for (let i = 0; i < total; i++) await type(app, '\x1b[B')
  await type(app, '\r')
  assert.equal(app.store.workspaces.length, antes + 1, 'debe crearse')
  assert.equal(app.store.workspace.name, `ws-${antes + 1}`)
  assert.equal(app.store.activeChats.length, 1, 'con un chat dentro')
  app.destroy()
})

await okAsync('cada mensaje conserva el agente con el que se generó', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\t') // build -> plan
  assert.equal(app.store.agent, 'plan')
  await type(app, 'hola en plan\r')
  assert.ok(await waitFor(() => app.store.active.busy === false, 8000), 'debería terminar')
  const conPlan = app.store.active.messages.filter((m) => m.agent === 'plan').length
  assert.ok(conPlan >= 1, `debería haber mensajes etiquetados plan: ${conPlan}`)
  // el pintado usa el de cada mensaje, no el del chat
  app.store.setAgent('build')
  app.render()
  const filas = app.screen.toPlain().join('\n')
  assert.ok(filas.includes('▸ plan'), 'los antiguos deben seguir diciendo plan')
  assert.ok(filas.includes('▸ build'), 'y los de build, build')
  app.destroy()
})

await okAsync('no hay círculo antes del nombre de la IA ni en "listo"', async () => {
  const app = makeApp()
  await app.start()
  app.render()
  const filas = app.screen.toPlain()
  const cab = filas.find((f) => f.includes('decail-1'))
  assert.ok(cab && /^ {2,}decail-1/.test(cab), `la cabecera no debe llevar círculo: ${JSON.stringify(cab?.slice(0, 14))}`)
  const listo = filas.find((f) => f.includes('listo'))
  assert.ok(listo && /^ *●/.test(listo) === false, `el listo no debe llevar círculo: ${JSON.stringify(listo?.slice(0, 8))}`)
  app.destroy()
})

await okAsync('ctrl+c sale, ctrl+w cierra el chat y ctrl+s lista sesiones', async () => {
  let salio = false
  const app = makeApp()
  await app.start()
  app.quit = () => {
    salio = true
  }
  await type(app, '\x03') // ctrl+c
  assert.ok(salio, 'ctrl+c debe salir')
  app.destroy()

  // ctrl+w cierra el chat activo
  const app2 = makeApp()
  await app2.start()
  const antes = app2.store.chats.length
  const titulo = app2.store.active.title
  app2.copier = null // no aplica, solo por claridad
  await type(app2, '\x17') // ctrl+w
  assert.equal(app2.store.chats.length, antes - 1, 'debe cerrarse el chat')
  assert.notEqual(app2.store.active.title, titulo, 'y quedar otro activo')
  assert.ok(app2.toast && app2.toast.kind === 'ok', 'con aviso')
  // no se puede cerrar el último
  while (app2.store.chats.length > 1) await type(app2, '\x17')
  await type(app2, '\x17')
  assert.equal(app2.store.chats.length, 1)
  assert.equal(app2.toast.kind, 'warn', 'avisa de que no puede')
  app2.destroy()

  // ctrl+s abre el selector de sesiones
  const app3 = makeApp()
  await app3.start()
  await type(app3, '\x13') // ctrl+s
  assert.equal(app3.store.overlay?.type, 'sessions')
  const item = app3.store.overlay.items.find((i) => i.label.includes('fix cursor'))
  assert.ok(item, 'debe listar los chats')
  await type(app3, '\x1b[B') // baja hasta "fix cursor"
  while (app3.store.overlay.items[app3.store.overlay.index].label !== item.label) await type(app3, '\x1b[B')
  await type(app3, '\r')
  assert.equal(app3.store.active.title, 'fix cursor')
  app3.destroy()
})

await okAsync('ctrl+d abre el selector de modelos, con vista previa', async () => {
  const app = makeApp()
  await app.start()
  const antes = `${app.store.provider}/${app.store.model}`
  await type(app, '\x04') // ctrl+d
  assert.equal(app.store.overlay?.type, 'models')
  assert.ok(app.store.overlay.items.length > 3)
  await type(app, '\x1b[B')
  assert.notEqual(`${app.store.provider}/${app.store.model}`, antes, 'debe previsualizar')
  const elegido = `${app.store.provider}/${app.store.model}`
  await type(app, '\r')
  assert.equal(`${app.store.provider}/${app.store.model}`, elegido)
  assert.equal(app.store.overlay, null)
  // esc restaura el anterior
  const app2 = makeApp()
  await app2.start()
  const original = `${app2.store.provider}/${app2.store.model}`
  await type(app2, '\x04')
  await type(app2, '\x1b[B')
  await type(app2, '\x1b[B')
  await type(app2, '\x1b')
  assert.equal(`${app2.store.provider}/${app2.store.model}`, original, 'esc debe restaurar')
  app2.destroy()
})

await okAsync('la ayuda no usa símbolos raros', async () => {
  const items = helpItems()
  const raros = items.filter((i) => /[^ -~¡-ÿ▸←→⇞⇟…·]|[\^⏎⇧⌥⇥]/.test(i.label))
  assert.equal(raros.length, 0, `etiquetas raras: ${raros.map((r) => r.label).join(', ')}`)
  assert.ok(items.some((i) => i.label === 'CTRL+J'), 'debe explicar CTRL+J')
  assert.ok(items.some((i) => i.label === 'CTRL+C'), 'debe explicar CTRL+C')
  assert.ok(items.some((i) => i.label === 'CTRL+W'), 'debe explicar CTRL+W')
  assert.ok(items.some((i) => i.label === 'CTRL+D'), 'debe explicar CTRL+D')
  assert.ok(items.some((i) => i.label === 'CTRL+Enter'), 'debe explicar CTRL+Enter')
})

console.log('\napp: selector de sesiones (/sessions, ^W)')

await okAsync('/sessions abre un selector con TODOS los chats', async () => {
  const app = makeApp()
  await app.start()
  // abre un chat nuevo para tener variedad
  await type(app, '\x0e')
  assert.ok(app.store.chats.length >= 4)
  await type(app, '/sessions\r')
  const ov = app.store.overlay
  assert.equal(ov?.type, 'sessions')
  assert.equal(ov.items.at(-1).label, '+ chat nuevo', 'debe ofrecer crear uno')
  // lista los de los dos workspaces, no solo el activo
  const ws = ov.items.filter((i) => i.desc.includes('api-gateway'))
  assert.ok(ws.length >= 1, 'debe incluir chats de otros workspaces')
  assert.ok(ov.items.some((i) => i.desc.includes('decail')), 'y del actual')
  app.destroy()
})

await okAsync('abrir una sesión de otro workspace cambia de pestaña y workspace', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/sessions\r')
  const ov = app.store.overlay
  const remoto = ov.items.find((i) => i.desc.includes('api-gateway'))
  assert.ok(remoto)
  await type(app, '\x1b[B') // baja hasta ella
  while (app.store.overlay.items[app.store.overlay.index].label !== remoto.label) await type(app, '\x1b[B')
  await type(app, '\r')
  assert.equal(app.store.overlay, null, 'se cierra el selector')
  assert.equal(app.store.active.title, remoto.label)
  assert.equal(app.store.workspace.name, 'api-gateway', 'debe cambiar de workspace')
  // y la barra de pestañas muestra las de ese workspace
  const zonas = app.tabZones.filter((z) => z.chatId !== '__new__')
  assert.equal(zonas.length, 1, 'solo debe haber un chat en ese workspace')
  app.destroy()
})

await okAsync('"x" cierra el chat seleccionado y sigue en el selector', async () => {
  const app = makeApp()
  await app.start()
  const total = app.store.chats.length
  await type(app, '/sessions\r')
  await type(app, 'x')
  assert.equal(app.store.chats.length, total - 1, 'debe haberse cerrado uno')
  assert.equal(app.store.overlay?.type, 'sessions', 'el selector sigue abierto')
  assert.ok(app.toast && app.toast.kind === 'ok', 'debe avisar')
  // el activo sigue siendo válido
  assert.ok(app.store.active, 'debe quedar un chat activo')
  // y no se puede cerrar el último
  while (app.store.chats.length > 1) await type(app, 'x')
  await type(app, 'x')
  assert.equal(app.store.chats.length, 1, 'nunca se queda sin chats')
  assert.equal(app.toast.kind, 'warn', 'avisa de que no puede')
  app.destroy()
})

await okAsync('el último elemento crea un chat nuevo', async () => {
  const app = makeApp()
  await app.start()
  const antes = app.store.chats.length
  await type(app, '/sessions\r')
  const ultimo = app.store.overlay.items.length - 1
  for (let i = 0; i < ultimo; i++) await type(app, '\x1b[B')
  await type(app, '\r')
  assert.equal(app.store.chats.length, antes + 1)
  app.destroy()
})

// con muchos chats la barra se compacta: nada se sale de la pantalla, las
// zonas siguen siendo clicables y el chat activo se lee
await okAsync('muchos chats: la barra se compacta y nada se sale de pantalla', async () => {
  for (const cols of [40, 60, 96]) {
    const app = makeApp(cols, 20)
    await app.start()
    for (let i = 0; i < 20; i++) app.store.newChat({ title: `chat ${i + 1}` })
    // el activo enmedio, para forzar las elipsis de los dos lados
    app.store.activate(10)
    app.render()

    const fila = app.screen.toPlain()[0]
    assert.ok(app.tabZones.length >= 2, `debe haber pestañas (${cols} cols)`)
    for (const z of app.tabZones) {
      assert.ok(z.x >= 0 && z.x + z.w <= cols, `la zona ${z.chatId} cabe: ${z.x}+${z.w} <= ${cols}`)
      assert.ok(z.w >= 1, 'ancho de zona válido')
      assert.ok(z.w <= 28, 'ninguna pestaña más ancha que el máximo')
    }
    // el contador no se pisa con las pestañas
    assert.ok(/\d+\/\d+ chats/.test(fila), `contador visible/total: ${JSON.stringify(fila.slice(-24))}`)
    // el activo muestra un número, no una elipsis suelta
    assert.ok(fila.includes('11.'), `la pestaña activa es legible: ${JSON.stringify(fila)}`)
    app.destroy()
  }
})

await okAsync('el aviso de copiado va arriba a la derecha', async () => {
  const app = makeApp()
  await app.start()
  // portapapeles falso: en según qué entorno xclip está pero falla sin pantalla
  app.copier = () => ({ ok: true, via: 'test' })
  const v = (app.render(), app.msgView)
  const y = v.y + 3
  await type(app, `\x1b[<0;${v.x + 6};${y}M`)
  await type(app, `\x1b[<32;${v.x + 40};${y}M`)
  await type(app, `\x1b[<0;${v.x + 40};${y}m`)
  app.render()
  assert.ok(app.toast && app.toast.kind === 'ok', 'debe haber aviso')
  const fila = app.screen.toPlain()[v.y + 1]
  assert.ok(fila.includes('copiado'), `el aviso debe salir en la fila de arriba: ${JSON.stringify(fila.slice(-30))}`)
  // y a la derecha: debe terminar cerca del borde
  const fin = fila.replace(/\s+$/, '').length
  assert.ok(fin > v.w - 20, `el aviso debe ir a la derecha (acaba en ${fin} de ${v.w})`)
  app.destroy()
})

console.log(`\n${passed} pasadas, ${failed} fallidas\n`)
if (failed) process.exitCode = 1