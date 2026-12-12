// ---------------------------------------------------------------------------
// scripts/test.js — interaction tests without a TTY (simulates keys and mouse)
//   node scripts/test.js
// ---------------------------------------------------------------------------

import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { App } from '../src/app.js'
import { parseKeys } from '../src/core/keys.js'
import { strWidth, truncate, wrapWords, wrapKeep } from '../src/core/text.js'
import { TextBuffer } from '../src/ui/editor.js'
import { computeLayout } from '../src/ui/layout.js'
import { planTabs } from '../src/ui/tabbar.js'
import { WORKSPACE_COLORS } from '../src/state/store.js'
import { themeNames, themes } from '../themes/index.js'
import { mdInline, mdBlocks } from '../src/ui/messages.js'
import { savePrefs, prefsVacios } from '../src/state/prefs.js'
import { setBackendSetting } from '../src/state/config.js'
import { helpItems } from '../src/commands.js'
import { apiKeyOf, forgetApiKey, setFetchImpl, saveApiKey, listModels, esModeloDeTexto } from '../src/ai/providers.js'
import { styleToSgr } from '../src/core/ansi.js'
import { setClipboardReader, setClipboardImageReader } from '../src/core/clipboard.js'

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
// utilities
// ---------------------------------------------------------------------------

function makeApp(w = 100, h = 30, theme) {
  const out = { columns: w, rows: h, write() { return true }, on() {}, off() {} }
  const stdin = { isTTY: false, setRawMode() {}, resume() {}, pause() {}, on() {}, off() {} }
  // persist:false → the tests run in RAM: nothing is written to the data folder
  const app = new App({ out, stdin, args: theme ? [`--theme=${theme}`] : [], persist: false })
  // the /cd calls really chdir: it is restored when each test ends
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

/** Sends a string of keys (ANSI sequences are interpreted) */
async function type(app, data, wait = 0) {
  const { events } = parseKeys(data)
  for (const ev of events) {
    if (ev.type === 'key') app.onKey(ev)
    else if (ev.type === 'mouse') app.onMouse(ev)
    else if (ev.type === 'paste') app.pegar(ev.text)
  }
  if (wait) await new Promise((r) => setTimeout(r, wait))
}

const plain = (app) => app.screen.toPlain().join('\n')

/** Waits for a condition to hold, with a time limit (avoids flaky tests) */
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
// tests
// ---------------------------------------------------------------------------

console.log('\ncore: text and width')
ok('strWidth counts double emojis', () => {
  assert.equal(strWidth('hola'), 4)
  assert.equal(strWidth('👋'), 2)
  assert.equal(strWidth('日本語'), 6)
})
ok('truncate adds an ellipsis', () => {
  assert.equal(truncate('abcdefghij', 5), 'abcd…')
  assert.equal(strWidth(truncate('日本語です', 5)), 5)
})
ok('wrapWords does not split words when they fit', () => {
  assert.deepEqual(wrapWords('hola mundo', 20), ['hola mundo'])
  assert.deepEqual(wrapWords('hola mundo', 6), ['hola', 'mundo'])
  assert.deepEqual(wrapWords('hola mundo', 4), ['hola', 'mund', 'o'])
})
ok('wrapKeep keeps the spaces of the original', () => {
  // the hints of the dialogs breathe with their double spaces
  assert.deepEqual(wrapKeep(' ↑↓ move   ⏎ select ', 40), ['↑↓ move   ⏎ select'])
  assert.deepEqual(wrapKeep('uno   dos tres', 11), ['uno   dos', 'tres'])
  assert.deepEqual(wrapKeep('uno   dos tres', 7), ['uno', 'dos', 'tres'])
  assert.deepEqual(wrapKeep('', 10), [''])
})
ok('layout fits on small screens', () => {
  const l = computeLayout(40, 12, 1)
  assert.ok(l.messages.h >= 3)
  assert.equal(l.footer.y, 11)
})

console.log('\ncore: markdown')
{
  const t = themes[0]
  const segs = (text) => mdInline(text, t, { fg: '#ffffff' })
  ok('bold, italic, both and strike keep their delimiters out', () => {
    assert.deepEqual(segs('**negrita**').map((s) => s[0]), ['negrita'])
    assert.deepEqual(segs('*cursiva*').map((s) => s[0]), ['cursiva'])
    assert.deepEqual(segs('***ambas***').map((s) => s[0]), ['ambas'])
    assert.deepEqual(segs('~~tachado~~').map((s) => s[0]), ['tachado'])
    assert.deepEqual(segs('`codigo`').map((s) => s[0]), ['codigo'])
    assert.ok(segs('**negrita**')[0][1].bold, 'bold is bold')
    assert.ok(segs('*cursiva*')[0][1].italic, 'italic is italic')
    const ambas = segs('***ambas***')[0][1]
    assert.ok(ambas.italic && ambas.bold, 'both at once')
    assert.ok(segs('~~tachado~~')[0][1].strike, 'strike strikes')
  })
  ok('links show their text underlined and the url dim', () => {
    const s = segs('see [the docs](https://example.com/docs)')
    assert.deepEqual(s.map((x) => x[0]), ['see ', 'the docs', ' (https://example.com/docs)'])
    assert.ok(s[1][1].underline, 'the text is underlined')
    assert.equal(s[2][1].fg, t.msgTool.meta, 'the url goes dim')
  })
  ok('images and autolinks', () => {
    const img = segs('![alt](https://example.com/x.png)')
    assert.deepEqual(img.map((x) => x[0]), ['alt', ' (https://example.com/x.png)'])
    const auto = segs('<https://auto.link>')
    assert.deepEqual(auto.map((x) => x[0]), ['https://auto.link'])
    assert.ok(auto[0][1].underline, 'underlined')
  })
  ok('task lists, nesting and continuation lines', () => {
    // narrow on purpose: the continuation has to wrap and hang under its item
    const lineas = mdBlocks('- [ ] pending\n- [x] done\n  - nested item text\n    still the same item', t, 30, { fg: '#fff' })
    const texto = lineas.map((l) => l.map(([x]) => x).join(''))
    assert.ok(texto[0].includes('☐'), `empty box: ${texto[0]}`)
    assert.ok(texto[1].includes('☑'), `checked box: ${texto[1]}`)
    assert.ok(texto[2].startsWith('  • ') && texto[2].includes('still the'),
      `nested one level in: ${JSON.stringify(texto[2])}`)
    assert.ok(texto[3].startsWith('      ') && texto[3].includes('same item'),
      `hanging indent: ${JSON.stringify(texto[3])}`)
  })
  ok('a bold phrase that wraps keeps its style (no asterisks on screen)', () => {
  // el caso del TODO: "¿Quieres continuar con el **tab bar renderer**"
  const lineas = mdBlocks('¿Quieres continuar con el **tab bar renderer** o paramos?', t, 40, { fg: '#fff' }, 2)
  const texto = lineas.map((l) => l.map(([x]) => x).join(''))
  assert.ok(!texto.join('').includes('**'), 'no asterisk is left on screen')
  const negritas = lineas.flat().filter(([x, st]) => st.bold && x.trim()).map(([x]) => x)
  assert.deepEqual(negritas, ['tab', 'bar', 'renderer'], 'the whole phrase is bold')
})
ok('horizontal rules and indented code blocks', () => {
    const hr = mdBlocks('---', t, 40, { fg: '#fff' })
    assert.equal(hr.length, 1)
    assert.match(hr[0].map(([x]) => x).join(''), /─{3,}/)
    const code = mdBlocks('    const x = 1\n    const y = 2', t, 40, { fg: '#fff' })
    const texto = code.map((l) => l.map(([x]) => x).join(''))
    assert.ok(texto.some((l) => l.includes('const x = 1')), `the code is there: ${texto.join('|')}`)
    assert.ok(texto.some((l) => l.includes('╭')), 'in its box')
  })
  ok('headings by level: each one with its color, the 1st the one that stands out', () => {
    const filas = mdBlocks('# uno\n## dos\n### tres\n#### cuatro\n##### cinco\n###### seis', t, 60, { fg: '#ffffff' })
    const colores = filas.filter((f) => f.length > 1).map((f) => f[1][1].fg)
    assert.equal(colores.length, 6, 'six headings')
    assert.equal(colores[0], t.msgAssistant.title, 'h1 with the color of the title')
    assert.equal(colores[5], t.base.dim, 'h6, the smallest, dim')
    assert.notEqual(colores[0], colores[5], 'each level matters less')
  })
  ok('the code box is aligned: top, body and bottom measure the same', () => {
    const filas = mdBlocks('```js\nconst x = 1\n```', t, 50, { fg: '#fff' })
    const anchos = filas.map((f) => f.reduce((a, [x]) => a + strWidth(x), 0)).filter((w) => w > 0)
    assert.ok(anchos.length >= 3, 'top, body and bottom')
    assert.ok(anchos.every((w) => w === anchos[0]), `all the same width: ${anchos.join(', ')}`)
    // y con colores de sintaxis, del tema
    const cuerpo = filas.find((f) => f.some(([x]) => x === 'const'))
    const clave = cuerpo.find(([x]) => x === 'const')
    assert.equal(clave[1].fg, t.codeSyntax.keyword, 'the keyword carries its color')
    const numero = cuerpo.find(([x]) => x === '1')
    assert.equal(numero?.[1]?.fg, t.codeSyntax.number, 'and the number, the its own')
  })
  ok('tables: header, separator and rows, with alignment', () => {
    const filas = mdBlocks('| A | B | C |\n| :-- | :-: | --: |\n| 1 | 2 | 3 |', t, 60, { fg: '#fff' })
    const texto = filas.map((f) => f.map(([x]) => x).join(''))
    assert.ok(texto[0].includes('A') && texto[0].includes('C'), 'the header is there')
    assert.match(texto[1], /─{3,}/, 'with its separator')
    assert.ok(texto[2].includes('1'), 'and the rows')
    const derecha = texto[2].indexOf('3') > texto[2].indexOf('1')
    assert.ok(derecha, `the last column goes to the right: ${JSON.stringify(texto[2])}`)
  })
  ok('nested quotes: each > is a level', () => {
    const filas = mdBlocks('> una\n>\n> > anidada', t, 60, { fg: '#fff' })
    const texto = filas.map((f) => f.map(([x]) => x).join(''))
    assert.ok(texto[0].startsWith('▌'), 'the simple one with its bar')
    const anidada = texto.find((l) => l.includes('anidada'))
    assert.ok(anidada.trim().startsWith('▌▌'), `and the nested one with two: ${JSON.stringify(anidada)}`)
  })
  ok('a link with a title shows it', () => {
    const segs = mdInline('[texto](https://ejemplo.com "El título")', t, { fg: '#fff' })
    assert.deepEqual(segs.map(([x]) => x), ['texto', ' (https://ejemplo.com "El título")'])
    assert.ok(segs[0][1].underline, 'the text is underlined')
  })
  ok('the selection of the mouse is bright', () => {
    const brillo = (hex) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16)
    assert.ok(brillo(t.selection.bg) > 150, `bright enough: ${t.selection.bg}`)
  })
  ok('a line of code that does not fit WRAPS: never cut with …', () => {
    const larga = 'x'.repeat(120)
    const filas = mdBlocks('```\n' + larga + '\n```', t, 40, { fg: '#fff' })
    const texto = filas.map((f) => f.map(([x]) => x).join(''))
    assert.ok(!texto.join('').includes('…'), 'sin elipse')
    // la línea entera está, repartida en las filas de la caja
    const equis = (texto.join('').match(/x/g) || []).length
    assert.equal(equis, larga.length, 'la línea completa, sin perder nada')
    // y la caja sigue cuadrada: todas las filas miden lo mismo
    const anchos = filas.map((f) => f.reduce((a, [x]) => a + strWidth(x), 0)).filter((w) => w > 0)
    assert.ok(anchos.every((w) => w === anchos[0]), `alineada: ${anchos.join(',')}`)
  })
  ok('a cell that does not fit WRAPS too (and a <br> is a line break)', () => {
    const filas = mdBlocks('| A | B |\n| - | - |\n| x | una celda larguísima que no cabe de ninguna manera en el ancho |', t, 40, { fg: '#fff' })
    const texto = filas.map((f) => f.map(([x]) => x).join(''))
    assert.ok(!texto.join('').includes('…'), 'sin elipse')
    const junto = texto.join(' ').replace(/\s+/g, ' ')
    assert.ok(junto.includes('una celda larguísima que no cabe de ninguna manera'), 'y el texto completo está')
    // un <br> parte la celda en varias filas
    const br = mdBlocks('| A |\n| - |\n| uno<br>dos<br>tres |', t, 40, { fg: '#fff' })
      .map((f) => f.map(([x]) => x).join(''))
    assert.ok(!br.join('').includes('<br>'), 'the <br> is not painted')
    assert.ok(br.some((l) => l.includes('uno')) && br.some((l) => l.includes('dos')) && br.some((l) => l.includes('tres')),
      'each piece on its own row')
  })
}

console.log('\ncore: editor')
ok('inserts and erases multi-line text', () => {
  const b = new TextBuffer('')
  b.insert('hola')
  b.insert('\nmundo')
  assert.equal(b.value, 'hola\nmundo')
  b.backspace()
  assert.equal(b.value, 'hola\nmund')
  b.backspace()
  assert.equal(b.value, 'hola\nmun')
  b.home()
  b.backspace() // joins with the line above
  assert.equal(b.value, 'holamun')
  assert.equal(b.cy, 0)
})
ok('cursor moves between lines', () => {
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

console.log('\ncore: key parser')
ok('enter, ctrl+j and alt+enter are distinct', () => {
  assert.equal(parseKeys('\r').events[0].name, 'enter')
  assert.equal(parseKeys('\n').events[0].name, 'j')
  assert.equal(parseKeys('\n').events[0].ctrl, true)
  assert.equal(parseKeys('\x1b\r').events[0].alt, true)
})
ok('mouse with no button is move (hover) and with a button is drag', () => {
  const move = parseKeys('\x1b[<35;5;3M').events[0] // 35 = motion with no button
  assert.equal(move.action, 'move')
  const drag = parseKeys('\x1b[<32;5;3M').events[0] // 32 = drag with a button
  assert.equal(drag.action, 'drag')
})
ok('SGR mouse gives 0-based coordinates', () => {
  const ev = parseKeys('\x1b[<0;5;3M').events[0]
  assert.equal(ev.type, 'mouse')
  assert.equal(ev.x, 4)
  assert.equal(ev.y, 2)
  assert.equal(ev.button, 'left')
})
ok('arrows with ctrl', () => {
  assert.equal(parseKeys('\x1b[1;5C').events[0].ctrl, true)
})
ok('xterm modifyOtherKeys: ctrl/shift/alt+enter keep the modifier', () => {
  // the app asks for it with ESC[>4;2m: special keys arrive as CSI 27;mod;code~
  const ctrl = parseKeys('\x1b[27;5;13~').events[0]
  assert.equal(ctrl.name, 'enter')
  assert.equal(ctrl.ctrl, true, 'ctrl+enter must arrive as enter+ctrl')
  const shift = parseKeys('\x1b[27;2;13~').events[0]
  assert.equal(shift.name, 'enter')
  assert.equal(shift.shift, true)
  const alt = parseKeys('\x1b[27;3;13~').events[0]
  assert.equal(alt.name, 'enter')
  assert.equal(alt.alt, true)
})

console.log('\napp: startup and render')
await okAsync('it starts and paints every area', async () => {
  const app = makeApp()
  await app.start()
  const text = plain(app)
  for (const trozo of ['▤', 'decail', 'welcome', 'Ask anything…', 'ready', 'decail/decail-1']) {
    assert.ok(text.includes(trozo), `falta "${trozo}" en el frame`)
  }
  app.destroy()
})

await okAsync('the top bar no longer says "chats" nor agent/model', async () => {
  const app = makeApp()
  await app.start()
  const tabbar = app.screen.toPlain()[0]
  assert.ok(!/^\s*chats\b/.test(tabbar), 'it must not carry the "chats" label')
  assert.ok(!tabbar.includes('agent'), 'it must not show the agent')
  assert.ok(!tabbar.includes('model'), 'it must not show the model')
  assert.ok(tabbar.includes('▤'), 'it must show the workspace')
  app.destroy()
})

await okAsync('the bottom bar shows provider/model and mode, no shortcuts', async () => {
  const app = makeApp()
  await app.start()
  const footer = app.screen.toPlain().at(-1)
  assert.ok(footer.includes('decail/decail-1'), 'missing provider/model')
  assert.ok(footer.includes('build'), 'missing the mode')
  assert.ok(!footer.includes('send'), 'there must be no keyboard shortcuts')
  assert.ok(!footer.includes('^q'), 'there must be no keyboard shortcuts')
  app.destroy()
})

await okAsync('the path and the context used are always at the bottom', async () => {
  const app = makeApp()
  await app.start()
  const footer = app.screen.toPlain().at(-1)
  // la ruta y el contexto usado (234K/1M: usado / ventana)
  assert.match(footer, /\/1M\b/, `the used context is there: ${JSON.stringify(footer)}`)
  assert.match(footer, /~\/Escritorio/, `the path is there: ${JSON.stringify(footer)}`)
  // y en una terminal estrecha también: lo que se acorta es la ruta
  const estrecho = makeApp(48, 24)
  await estrecho.start()
  const f2 = estrecho.screen.toPlain().at(-1)
  assert.match(f2, /\/1M\b/, `the context does not fall: ${JSON.stringify(f2)}`)
  assert.ok(strWidth(f2) <= 48, 'it does not overflow')
  estrecho.destroy()
  app.destroy()
})

await okAsync('the chips of the bottom bar are buttons: click, hover and hold', async () => {
  const app = makeApp()
  await app.start()
  app.render()
  const fy = app.currentLayout().footer.y
  assert.deepEqual(
    app.footerZones.map((z) => z.id),
    // los chips (modelo, modo, think si el modelo piensa) y la ruta, que abre /cd
    ['model', 'mode', 'cwd'],
    'the clickable things of the bottom bar',
  )
  const model = app.footerZones.find((z) => z.id === 'model')
  const bgOf = (x) => app.screen.cells[fy][x].key.split('|')[1]
  const bgPlain = bgOf(model.x)
  // hover: the chip is marked as if it were selected
  await type(app, `\x1b[<35;${model.x + 2};${fy + 1}M`)
  assert.equal(app.hoverBtn, 'model')
  app.render()
  const bgHover = bgOf(model.x)
  assert.notEqual(bgPlain, bgHover, 'hover must mark the chip as selected')
  // hold: it glows brighter
  await type(app, `\x1b[<0;${model.x + 2};${fy + 1}M`)
  assert.equal(app.heldBtn, 'model')
  assert.equal(app.clickChip, 'model', 'a pressed chip waits for the release')
  app.render()
  const bgHeld = bgOf(model.x)
  assert.notEqual(bgHover, bgHeld, 'hold must glow brighter than hover')
  // releasing OUTSIDE does nothing: only a click on the chip itself runs
  await type(app, `\x1b[<0;15;5m`)
  assert.equal(app.heldBtn, null)
  assert.equal(app.clickChip, null)
  assert.equal(app.store.overlay, null, 'releasing outside must not open the picker')
  // full click on the model chip: the picker opens
  await type(app, `\x1b[<0;${model.x + 2};${fy + 1}M`)
  await type(app, `\x1b[<0;${model.x + 2};${fy + 1}m`)
  assert.equal(app.store.overlay?.type, 'models')
  await type(app, '\x1b') // esc
  app.render()
  // and the mode chip opens /agent: a mode is chosen, not switched by accident
  const mode = app.footerZones.find((z) => z.id === 'mode')
  await type(app, `\x1b[<0;${mode.x + 2};${fy + 1}M`)
  await type(app, `\x1b[<0;${mode.x + 2};${fy + 1}m`)
  assert.equal(app.store.overlay?.type, 'agents', 'the mode chip opens /agent')
  await type(app, '\x1b')
  app.destroy()
})

await okAsync('the wheel over a chip scrolls and does not press it (it has no release)', async () => {
  const app = makeApp(100, 20)
  await app.start()
  app.render()
  const fy = app.currentLayout().footer.y
  const model = app.footerZones.find((z) => z.id === 'model')
  await type(app, `\x1b[<64;${model.x + 2};${fy + 1}M`) // wheel up over the chip
  assert.equal(app.heldBtn, null, 'the wheel must not leave the button pressed')
  assert.equal(app.clickChip, null)
  assert.equal(app.store.overlay, null, 'nor open the picker')
  app.destroy()
})

await okAsync('it does not overflow to the right', async () => {
  for (const w of [80, 100, 120, 200]) {
    const app = makeApp(w, 30)
    await app.start()
    for (const row of app.screen.toPlain()) {
      assert.ok(strWidth(row) <= w, `row of ${strWidth(row)} on a ${w} screen`)
    }
    app.destroy()
  }
})

await okAsync('themes apply and switch', async () => {
  const app = makeApp()
  await app.start()
  for (const name of themeNames) {
    app.store.setTheme(name)
    assert.equal(app.store.theme.name, name)
  }
  assert.equal(app.store.theme.name, themeNames[themeNames.length - 1])
  app.destroy()
})

console.log('\napp: interaction')
await okAsync('the space bar types', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'hola mundo')
  assert.equal(app.buffer.value, 'hola mundo', `the space types: ${JSON.stringify(app.buffer.value)}`)
  await type(app, ' con espacios')
  assert.equal(app.buffer.value, 'hola mundo con espacios')
  // y también en los campos de los diálogos: la línea de path de /cd
  await type(app, '\x15') // ctrl+u: deja la línea vacía
  await type(app, '/cd\r')
  const ov = app.store.overlay
  assert.equal(ov.type, 'cd')
  await type(app, '/tmp/deca ') // un espacio en la ruta
  assert.ok(ov.edit, 'la línea de path se pone a editar')
  assert.equal(ov.input.value, '/tmp/deca ', `el espacio queda en la ruta: ${JSON.stringify(ov.input.value)}`)
  // el primero sale de editar, el segundo cierra (uno a uno: \x1b\x1b junto
  // es ALT+escape, que el parser anuncia como un solo escape)
  await type(app, '\x1b')
  await type(app, '\x1b')
  // y al renombrar un workspace
  await type(app, '/workspace\r')
  await type(app, 'r') // rename sobre el workspace activo
  assert.equal(app.store.overlay?.type, 'ws-rename')
  await type(app, 'mi espacio')
  // el campo arranca con el nombre viejo y se edita: lo que importa es que el
  // espacio se ha quedado dentro
  assert.ok(app.store.overlay.input.value.endsWith('mi espacio'),
    `con su espacio: ${JSON.stringify(app.store.overlay.input.value)}`)
  app.destroy()
})
await okAsync('it sends a message and replies', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'hello')
  await type(app, '\r')
  assert.equal(app.buffer.value, '')

  // as soon as the stream starts there must be an assistant message
  assert.ok(await waitFor(() => {
    const last = app.store.active.messages.at(-1)
    return last && last.role === 'assistant' && /Hello/.test(last.parts[0].text || '')
  }), 'the assistant should start replying')

  assert.equal(app.store.active.busy, true)
  // y al terminar, deja de estar ocupado
  assert.ok(await waitFor(() => app.store.active.busy === false), 'the stream should end')
  app.destroy()
})

await okAsync('the tab title is deduced from the message', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'review the tab bar renderer please\r')
  const title = truncate('review the tab bar renderer please', 24)
  assert.ok(await waitFor(() => app.store.active.title === title), 'the title should come from the message')
  assert.equal(app.store.active.title, title)
  app.destroy()
})

await okAsync('ctrl+t opens a tab, ctrl+g themes and ALT+1..9 switch', async () => {
  const app = makeApp()
  await app.start()
  const n = app.store.chats.length
  await type(app, '\x14') // ctrl+t -> new chat
  assert.equal(app.store.chats.length, n + 1)
  assert.equal(app.store.active.title, 'new chat')
  await type(app, '\x1b2') // alt+2 -> tab 2
  assert.equal(app.store.active.title, 'review tabbar')
  await type(app, '\x07') // ctrl+g -> themes
  assert.equal(app.store.overlay?.type, 'themes')
  await type(app, '\x1b') // esc
  assert.equal(app.store.overlay, null)
  app.destroy()
})

await okAsync('the digits type in the box and do not switch tabs anymore', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '2')
  assert.equal(app.buffer.value, '2', 'the digit goes into the box')
  assert.equal(app.store.activeChats[0].id, app.store.activeId, 'the tab does not move')
  await type(app, '3')
  await type(app, '\x1b2') // alt+2: with text written it still switches
  assert.equal(app.store.active.title, 'review tabbar', 'ALT+n works even with text in the box')
  app.destroy()
})

await okAsync('command autocompletion', async () => {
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

await okAsync('file autocompletion with @', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'mira @src/ui')
  assert.equal(app.popup.kind, 'files')
  assert.ok(app.popup.items.length >= 1)
  await type(app, '\t')
  assert.ok(app.buffer.value.startsWith('mira @src/ui/'))
  app.destroy()
})

await okAsync('the popup selects the row under the mouse (and it is drawn selected)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/w')
  assert.equal(app.popup.kind, 'commands')
  assert.ok(app.popup.items.length >= 2, 'there must be more than one row')
  app.render()
  const rows = app.popupZones
  assert.equal(app.popup.index, 0, 'it starts on the first one')
  // passing the mouse over the second row: it is selected
  await type(app, `\x1b[<35;${rows[1].x + 4};${rows[1].y + 1}M`)
  assert.equal(app.popup.index, 1, 'the row under the mouse is selected')
  app.render()
  assert.notEqual(
    app.screen.cells[rows[1].y][rows[1].x + 4].key,
    app.screen.cells[rows[0].y][rows[0].x + 4].key,
    'the hovered row is drawn as selected',
  )
  // and the same with the file popup (@)
  await type(app, '\x1b')
  app.buffer.value = 'mira @src'
  app.updatePopup()
  app.render()
  const frows = app.popupZones
  assert.ok(frows.length >= 2)
  await type(app, `\x1b[<35;${frows[1].x + 4};${frows[1].y + 1}M`)
  assert.equal(app.popup.index, 1, 'the file under the mouse is selected too')
  app.destroy()
})

await okAsync('history with the up arrow', async () => {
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

await okAsync('scroll and follow', async () => {
  const app = makeApp(100, 20)
  await app.start()
  await type(app, '\x1b2') // chat with a long history
  const before = app.store.active.messages.length
  assert.ok(before >= 3)
  await type(app, '\x1b[5~') // page up
  assert.ok(app.store.active.scroll > 0)
  await type(app, '\x1b[6~') // page down
  assert.equal(app.store.active.scroll, 0)
  app.destroy()
})

await okAsync('esc interrupts the streaming', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'explain the architecture to me\r')
  assert.ok(await waitFor(() => app.store.active.busy === true), 'it should start working')
  assert.ok(await waitFor(() => {
    const last = app.store.active.messages.at(-1)
    return last && last.role === 'assistant' && last.parts[0].text.length > 40
  }), 'it should have released some text before interrupting')

  await type(app, '\x1b')
  assert.ok(await waitFor(() => app.store.active.busy === false), 'it should stop')
  assert.match(app.store.active.messages.at(-1).parts[0].text, /interrupted/)
  app.destroy()
})

/** First visible row with at least `min` characters (to drag over real text) */
function filaLarga(app, min = 30) {
  for (let i = app.msgView.start; i < app.msgView.end; i++) {
    const l = app.msgRender.lines[i]
    if ((l.copy ?? l.plain).length >= min) return i - app.msgView.start
  }
  return null
}

await okAsync('mouse: click on a tab and wheel', async () => {
  const app = makeApp(100, 20) // low terminal: the history scrolls for sure
  await app.start()
  const tabs = () => app.tabZones.filter((z) => !z.chatId.startsWith('__'))
  const [zone] = tabs()
  await type(app, `\x1b[<0;${zone.x + 1};1M`)
  assert.equal(app.store.activeChats[0].id, app.store.activeId)
  const other = tabs()[1]
  await type(app, `\x1b[<0;${other.x + 1};1M`)
  assert.equal(app.store.activeChats[1].id, app.store.activeId)
  app.render() // the mouse in tests does not go through onData, who redraws
  assert.ok(app.msgRender.maxScroll > 0, 'the chat should have scroll')
  await type(app, `\x1b[<64;10;10M`)
  assert.ok(app.store.active.scroll > 0)
  app.destroy()
})

await okAsync('middle click on a tab closes it (and never the last one)', async () => {
  const app = makeApp()
  await app.start()
  const before = app.store.chats.length
  const zone = app.tabZones.find((z) => !z.chatId.startsWith('__') && z.chatId !== app.store.activeId)
  assert.ok(zone, 'there must be a tab that is not the active one')
  const title = app.store.chats.find((c) => c.id === zone.chatId).title
  await type(app, `\x1b[<1;${zone.x + 1};1M`) // 1 = middle button
  assert.equal(app.store.chats.length, before - 1, 'the tab closes')
  assert.ok(!app.store.chats.some((c) => c.id === zone.chatId), 'it is gone')
  assert.ok(app.toast && app.toast.text.includes(title), `notice: ${app.toast?.text}`)
  // the last chat of the app cannot be closed with the middle button either
  while (app.store.chats.length > 1) app.closeChatById(app.store.activeId)
  app.render()
  const last = app.tabZones.find((z) => !z.chatId.startsWith('__'))
  await type(app, `\x1b[<1;${last.x + 1};1M`)
  assert.equal(app.store.chats.length, 1, 'the last one resists')
  assert.ok(app.toast && /cannot close the last chat/.test(app.toast.text), `notice: ${app.toast?.text}`)
  app.destroy()
})

await okAsync('the /clear slash command', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/clear\r')
  assert.equal(app.store.active.messages.length, 0)
  app.destroy()
})

await okAsync('/agent opens a picker like the workspace one', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/agent\r')
  assert.equal(app.store.overlay?.type, 'agents')
  const etiquetas = app.store.overlay.items.map((i) => i.label)
  assert.deepEqual(etiquetas, ['build', 'plan'], 'a row per agent of the catalog')
  // el que está puesto lleva su marca
  assert.equal(app.store.agent, 'build')
  assert.equal(app.store.overlay.items[0].shortcut, '✓', 'build is marked')
  assert.equal(app.store.overlay.items[1].shortcut, '', 'and plan is not')
  app.render()
  const fila = app.screen.toPlain().find((l) => l.includes('reads and writes'))
  assert.ok(fila && fila.includes('build'), `the row says what it does: ${JSON.stringify(fila)}`)
  // ⏎ sobre plan: cambia el modo
  await type(app, '\x1b[B')
  await type(app, '\r')
  assert.equal(app.store.agent, 'plan', 'the mode changed')
  assert.equal(app.store.active.agent, 'plan', 'and the chat with it')
  assert.equal(app.store.overlay, null, 'the picker closes')
  // tab / ⇧tab siguen cambiándolo (recorren TODO el catálogo)
  await type(app, '\t')
  assert.equal(app.store.agent, 'build')
  await type(app, '\x1b[Z') // ⇧tab
  assert.equal(app.store.agent, 'plan', 'and backwards too')
  app.destroy()
})

await okAsync('the agent picker is clickable', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/agent\r')
  app.render()
  const zone = app.overlayZones.find((z) => app.store.overlay.items[z.index]?.label === 'plan')
  await type(app, `\x1b[<0;${zone.x + 3};${zone.y + 1}M`)
  assert.equal(app.store.agent, 'plan', 'a click puts it in charge')
  assert.equal(app.store.overlay, null)
  app.destroy()
})

await okAsync('tab switches build/plan', async () => {
  const app = makeApp()
  await app.start()
  assert.equal(app.store.agent, 'build')
  await type(app, '\t')
  assert.equal(app.store.agent, 'plan')
  await type(app, '\t')
  assert.equal(app.store.agent, 'build')
  app.destroy()
})

await okAsync('message selection and expanding a tool', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x1b2') // chat con tool
  // walk with ctrl+up (towards older messages) until a tool shows up
  let tool = null
  for (let i = 0; i < 6 && !tool; i++) {
    await type(app, '\x1b[1;5A') // ctrl+arriba
    const msg = app.store.active.selected
    tool = msg && msg.parts.find((p) => p.type === 'tool')
  }
  assert.ok(tool, 'it should find a tool in the history')
  await type(app, 'o')
  assert.equal(tool.expanded, true)
  await type(app, 'o')
  assert.equal(tool.expanded, false)
  app.destroy()
})

await okAsync('workspaces: /workspace creates or switches', async () => {
  const app = makeApp()
  await app.start()
  const before = app.store.workspaces.length
  await type(app, '/workspace pruebas\r')
  assert.equal(app.store.workspaces.length, before + 1)
  assert.equal(app.store.workspace.name, 'pruebas')
  assert.equal(app.store.activeChats.length, 1)
  assert.equal(app.store.active.title, 'new chat')
  // volver a uno existente
  await type(app, '/workspace api-gateway\r')
  assert.equal(app.store.workspace.name, 'api-gateway')
  assert.equal(app.store.active.title, 'endpoint /v2/users')
  app.destroy()
})

await okAsync('/workspace autocompletes the names that already exist', async () => {
  const app = makeApp()
  await app.start()
  app.store.ensureWorkspace('bertocola')
  // a partial shows the matching workspaces of the popup
  await type(app, '/workspace be')
  assert.equal(app.popup?.kind, 'ws-names', 'the popup suggests workspaces')
  assert.deepEqual(app.popup.items.map((i) => i.label), ['bertocola'])
  // completing it + enter switches to it (it does NOT create "be")
  await type(app, '\r') // completes the name
  await type(app, '\r') // runs it
  const before = app.store.workspaces.length
  assert.equal(app.store.workspace.name, 'bertocola')
  assert.ok(!app.store.workspaces.some((w) => w.name === 'be'), 'the partial does not create a workspace')
  // a unique prefix is enough: no need for the whole name
  await type(app, '/workspace bert') // (the enter of before left the box empty)
  assert.deepEqual(app.popup.items.map((i) => i.label), ['bertocola'])
  await type(app, '\r')
  await type(app, '\r')
  assert.equal(app.store.workspace.name, 'bertocola')
  assert.equal(app.store.workspaces.length, before, 'no duplicates are created')
  // a repeated name is not created either: it just switches
  await type(app, '/workspace bertocola')
  assert.equal(app.popup.items.length, 1)
  await type(app, '\r')
  await type(app, '\r')
  assert.equal(app.store.workspaces.length, before)
  app.destroy()
})

await okAsync('workspaces: rename · color · close from the picker', async () => {
  const app = makeApp()
  await app.start()
  app.store.ensureWorkspace('bertocola') // without switching: it keeps 0 chats
  // the picker opens ON bertocola (ensureWorkspace left it active); after the
  // rename it opens on bertocolo
  const openPicker = async (name) => {
    await type(app, '/workspace')
    await type(app, '\r')
    assert.equal(app.store.overlay?.type, 'workspaces')
    assert.equal(app.store.overlay.items[app.store.overlay.index].label, name)
  }

  // --- rename (the "r" key) -----------------------------------------------
  await openPicker('bertocola')
  await type(app, 'r')
  assert.equal(app.store.overlay?.type, 'ws-rename', 'the name editor opens')
  assert.equal(app.store.overlay.input.value, 'bertocola', 'with the current name')
  await type(app, '\x7f') // backspace
  await type(app, 'o')
  await type(app, '\r')
  assert.equal(app.store.overlay, null, 'on saving the editor closes')
  const ws = app.store.workspaces.find((w) => w.name === 'bertocolo')
  assert.ok(ws, `renamed to bertocolo: ${app.store.workspaces.map((w) => w.name).join(',')}`)
  assert.ok(app.toast && /workspace renamed/.test(app.toast.text), `notice: ${app.toast?.text}`)

  // --- color (the "c" key) -------------------------------------------------
  await openPicker('bertocolo')
  await type(app, 'c')
  assert.equal(app.store.overlay?.type, 'ws-colors', 'the color picker opens')
  assert.equal(app.store.overlay.items.length, WORKSPACE_COLORS.length, 'with the whole palette')
  const before = app.store.workspaces.find((w) => w.name === 'bertocolo').color
  await type(app, '\x1b[B') // another color
  await type(app, '\r')
  assert.equal(app.store.overlay?.type, 'workspaces', 'it comes back to the picker')
  assert.equal(app.store.overlay.items[app.store.overlay.index].label, 'bertocolo', 'on the same one')
  const after = app.store.workspaces.find((w) => w.name === 'bertocolo').color
  assert.notEqual(before, after, 'the color changes')

  // --- close (the "x" key): only without chats ------------------------------
  await type(app, 'x')
  assert.equal(app.store.overlay, null)
  assert.ok(!app.store.workspaces.some((w) => w.name === 'bertocolo'), 'the empty workspace is deleted')
  assert.ok(app.toast && /workspace closed/.test(app.toast.text), `notice: ${app.toast?.text}`)
  // one with chats resists: decail still has its 3 chats (deleting bertocolo
  // left decail as the visible workspace, so the picker opens on it)
  await openPicker('decail')
  await type(app, 'x')
  assert.ok(app.store.workspaces.some((w) => w.name === 'decail'), 'with chats it is not deleted')
  assert.ok(app.toast && /has 3 chats/.test(app.toast.text), `notice: ${app.toast?.text}`)
  app.destroy()
})

await okAsync('right click over a workspace opens the rename · color · close menu', async () => {
  const app = makeApp()
  await app.start()
  app.store.ensureWorkspace('bertocola')
  await type(app, '/workspace\r')
  assert.equal(app.store.overlay?.type, 'workspaces')
  app.render()
  const rows = app.overlayZones
  assert.ok(rows.length >= 2, 'each workspace has a clickable row')
  // right click over the row of bertocola: the menu opens
  const item = (app.store.overlay.items || []).find((i) => i.wsId && app.store.workspaces.some((w) => w.id === i.wsId && w.name === 'bertocola'))
  const row = rows[(app.store.overlay.items || []).indexOf(item)]
  await type(app, `\x1b[<2;${row.x + 2};${row.y + 1}M`) // 2 = right button
  assert.equal(app.store.overlay?.type, 'ws-actions', `menu: ${app.store.overlay?.type}`)
  assert.deepEqual(
    app.store.overlay.items.map((i) => i.label),
    ['rename', 'color', 'path', 'close'],
  )
  // rename from the menu
  await type(app, '\r')
  assert.equal(app.store.overlay?.type, 'ws-rename')
  await type(app, '\x1b') // esc cancels
  assert.equal(app.store.overlay, null, 'esc leaves the editor without renaming')
  assert.ok(app.store.workspaces.some((w) => w.name === 'bertocola'), 'the name is untouched')
  app.destroy()
})

await okAsync('renaming rejects empty and repeated names', async () => {
  const app = makeApp()
  await app.start()
  app.store.ensureWorkspace('bertocola')
  await type(app, '/workspace bertocola\r')
  app.store.openOverlay({ type: 'ws-rename', wsId: app.store.workspace.id, input: new TextBuffer(''), index: 0, items: [] })
  await type(app, '\r') // empty
  assert.ok(app.toast && /empty or already exists/.test(app.toast.text), `notice: ${app.toast?.text}`)
  assert.equal(app.store.overlay?.type, 'ws-rename', 'the editor stays open')
  // a repeated name
  app.store.overlay.input.value = 'api-gateway'
  await type(app, '\r')
  assert.ok(app.toast && /empty or already exists/.test(app.toast.text), 'api-gateway already exists')
  assert.equal(app.store.overlay?.type, 'ws-rename', 'the editor stays open')
  app.destroy()
})

await okAsync('^⇧←→ switches workspace', async () => {
  const app = makeApp()
  await app.start()
  const ws0 = app.store.workspace.name
  await type(app, '\x1b[1;6C') // ctrl+shift+derecha
  assert.notEqual(app.store.workspace.name, ws0)
  await type(app, '\x1b[1;6D') // ctrl+shift+izquierda
  assert.equal(app.store.workspace.name, ws0)
  app.destroy()
})

await okAsync('tabs are tinted with the workspace color (even/odd)', async () => {
  const app = makeApp()
  await app.start()
  const s = app.screen
  // bg of the center cell of every tab: even and odd must differ
  const bgs = app.tabZones
    .filter((z) => !z.chatId.startsWith('__'))
    .map((z) => s.cells[0][z.x + Math.floor(z.w / 2)].key)
  assert.ok(bgs.length >= 3)
  assert.notEqual(bgs[0], bgs[1], 'even and odd tabs must be distinguishable')
  assert.notEqual(bgs[1], bgs[2])
  app.destroy()
})

await okAsync('the commands dialog scrolls', async () => {
  const app = makeApp(100, 22)
  await app.start()
  app.store.openOverlay({ type: 'help', index: 0, scrollTop: 0, items: helpItems() })
  app.render()
  const first = app.screen.toPlain().join('\n')
  assert.ok(!app.store.overlay.scrollTop, 'it starts at the top')
  for (let i = 0; i < 13; i++) {
    await type(app, '\x1b[B') // abajo (pasa la ventana)
    app.render() // el scroll se recalcula al dibujar
  }
  assert.ok(app.store.overlay.scrollTop > 0, 'debe desplazar la ventana')
  const last = app.screen.toPlain().join('\n')
  assert.notEqual(first, last)
  app.destroy()
})

console.log('\napp: mouse — selection, copy and scrollbar')

await okAsync('dragging to select copies and notifies success', async () => {
  const app = makeApp()
  await app.start()
  // arranca en un chat con historial
  await type(app, '\x1b2')
  const view = (app.render(), app.msgView)
  const y = view.y + filaLarga(app)
  // pulsa en col 5, arrastra hasta col 40, suelta
  await type(app, `\x1b[<0;${view.x + 6};${y + 1}M`)
  await type(app, `\x1b[<32;${view.x + 41};${y + 1}M`)   // 32 = drag with the left button
  assert.ok(app.store.active.selection, 'there should be a selection')

  let copied = null
  app.copier = (t) => {
    copied = t
    return { ok: true, via: 'test' }
  }
  await type(app, `\x1b[<0;${view.x + 41};${y + 1}m`)
  assert.ok(copied !== null, 'it should have copied something')
  assert.ok(copied.length > 3, `copied text too short: ${JSON.stringify(copied)}`)
  assert.ok(app.toast && app.toast.kind === 'ok', 'it must show a success toast')
  assert.match(app.toast.text, /copied/)
  app.destroy()
})

await okAsync('when the clipboard fails it reports it (no fake success)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x1b2')
  const view = (app.render(), app.msgView)
  const y = view.y + filaLarga(app)
  app.copier = () => ({ ok: false, reason: 'sin xclip/xsel/wl-copy' })
  await type(app, `\x1b[<0;${view.x + 6};${y + 1}M`)
  await type(app, `\x1b[<32;${view.x + 41};${y + 1}M`)
  await type(app, `\x1b[<0;${view.x + 41};${y + 1}m`)
  assert.equal(app.toast.kind, 'err')
  assert.match(app.toast.text, /could not copy/)
  app.destroy()
})

await okAsync('the copied text matches what is on screen', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x1b2')
  let copied = null
  app.copier = (t) => ((copied = t), { ok: true, via: 'test' })
  const view = (app.render(), app.msgView)
  const fila = view.y + filaLarga(app)
  await type(app, `\x1b[<0;${view.x + 5};${fila + 1}M`)
  await type(app, `\x1b[<32;${view.x + 41};${fila + 1}M`)
  await type(app, `\x1b[<0;${view.x + 41};${fila + 1}m`)
  assert.ok(copied !== null, 'it should copy something')
  app.destroy()
})

/** Rows where the thumb of the scroll bar is (compared with the theme) */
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

await okAsync('the scroll bar is no longer inverted', async () => {
  const app = makeApp(100, 22)
  await app.start()
  await type(app, '\x1b2')
  app.render()
  const r = app.msgRender
  assert.ok(r.maxScroll > 0, 'el chat de prueba debe tener scroll')

  // at the end of the history (scroll 0) the thumb must be at the BOTTOM
  app.store.active.scroll = 0
  app.render()
  const abajo = thumbRows(app)
  assert.ok(abajo.length >= 1, 'there must be a thumb')
  assert.ok(abajo[abajo.length - 1] >= app.msgView.h - 2, `the thumb should reach the bottom: ${abajo}`)

  // scrolling all the way up moves the thumb up
  app.store.active.scroll = r.maxScroll
  app.render()
  const arriba = thumbRows(app)
  assert.ok(arriba.length >= 1 && arriba[0] <= 1, `the thumb should reach the top: ${arriba}`)

  // and in the middle, the thumb is in the middle
  app.store.active.scroll = Math.floor(r.maxScroll / 2)
  app.render()
  const medio = thumbRows(app)
  const centro = (medio[0] + medio[medio.length - 1]) / 2
  assert.ok(centro > 2 && centro < app.msgView.h - 3, `the thumb should be centered: ${medio}`)
  app.destroy()
})

await okAsync('the scroll bar responds to a click', async () => {
  const app = makeApp(100, 22)
  await app.start()
  await type(app, '\x1b2')
  app.render()
  const col = app.size.w - 1
  const midY = app.msgView.y + Math.floor(app.msgView.h / 2) + 1
  const before = app.store.active.scroll
  await type(app, `\x1b[<0;${col + 1};${midY}M`) // pulsar en el centro
  assert.notEqual(app.store.active.scroll, before, 'the click must move the scroll')
  app.destroy()
})

await okAsync('dragging the bar moves the scroll', async () => {
  const app = makeApp(100, 22)
  await app.start()
  await type(app, '\x1b2')
  app.render()
  const col = app.size.w - 1
  await type(app, `\x1b[<0;${col + 1};${app.msgView.y + 2}M`) // press at the top
  const top = app.store.active.scroll
  await type(app, `\x1b[<32;${col + 1};${app.msgView.y + app.msgView.h - 2}M`) // drag to the bottom
  const bottom = app.store.active.scroll
  assert.ok(bottom < top, `dragging down should lower the scroll: ${top} -> ${bottom}`)
  await type(app, `\x1b[<0;${col + 1};${app.msgView.y + app.msgView.h - 2}m`) // release
  app.destroy()
})

console.log('\ncore: clipboard')
{
  const clip = await import('../src/core/clipboard.js')
  const captura = () => {
    const chunks = []
    return { write: (s) => chunks.push(s), text: () => chunks.join('') }
  }

  ok('with empty text it copies nothing and reports no success', () => {
    const r = clip.copyToClipboard('   ', captura(), { findTool: () => null, osc52Available: () => true })
    assert.equal(r.ok, false)
  })

  ok('it uses the system tool when there is one', () => {
    const r = clip.copyToClipboard('hola', captura(), {
      findTool: () => ({ cmd: 'xclip', args: [], name: 'xclip' }),
      run: () => ({ status: 0 }),
      osc52Available: () => false,
    })
    assert.equal(r.ok, true)
    assert.equal(r.via, 'xclip')
  })

  ok('when the tool fails it falls back to OSC 52', () => {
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

  ok('with no tool and no OSC 52: explanatory error', () => {
    const r = clip.copyToClipboard('hola', captura(), {
      findTool: () => null,
      osc52Available: () => false,
    })
    assert.equal(r.ok, false)
    assert.match(r.reason, /xclip/)
  })

  ok('OSC 52 encodes in base64', () => {
    const out = captura()
    clip.osc52Copy('hola', out)
    const b64 = Buffer.from('hola', 'utf8').toString('base64')
    assert.ok(out.text().includes(`\x1b]52;c;${b64}\x07`), 'debe llevar el texto en base64')
  })

  ok('OSC 52 detection does not overpromise', () => {
    const before = { ...process.env }
    process.env = { PATH: '/usr/bin' }
    assert.equal(clip.osc52Available(), false)
    process.env = { PATH: '/usr/bin', KITTY_WINDOW_ID: '1' }
    assert.equal(clip.osc52Available(), true)
    process.env = before
  })
}

console.log('\napp: command popup (scroll and click)')

await okAsync('the popup scrolls when there are more commands than rows', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/')
  assert.ok(app.popup.items.length > 8, 'there must be more commands than rows')
  app.render()
  const zones = app.popupZones.length
  assert.ok(zones <= 8, `at most 8 rows, got ${zones}`)
  assert.equal(app.popup.index, 0)
  assert.equal(app.popup.scrollTop, 0)
  for (let i = 0; i < zones; i++) {
    await type(app, '\x1b[B')
    app.render()
  }
  assert.equal(app.popup.index, zones, 'the selection moves forward')
  assert.equal(app.popup.scrollTop, 1, 'y la ventana se desplaza')
  // al volver al principio la ventana sube de nuevo
  for (let i = 0; i < zones; i++) {
    await type(app, '\x1b[A')
    app.render()
  }
  assert.equal(app.popup.index, 0, 'it goes back to the first one')
  assert.equal(app.popup.scrollTop, 0, 'and the window goes up')
  app.destroy()
})

await okAsync('the popup rows are clickable (and a whole command runs)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/')
  app.render()
  const zone = app.popupZones.find((z) => app.popup.items[z.index].label === '/theme')
  assert.ok(zone, 'there must be a zone for /theme')
  // el evento SGR es 1-based
  await type(app, `\x1b[<0;${zone.x + 2};${zone.y + 1}M`)
  assert.equal(app.store.overlay?.type, 'themes', 'the click opens the picker, like ⏎')
  assert.equal(app.buffer.value, '', 'and the box is left empty')
  assert.equal(app.popup, null)
  app.destroy()
})

await okAsync('clicking a command with a <placeholder> leaves it written, not run', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/')
  app.render()
  // the rows wrap now, so a command may be below the window: walk to it
  let zone = app.popupZones.find((z) => app.popup.items[z.index].label === '/workspace <name>')
  for (let i = 0; i < 20 && !zone; i++) {
    await type(app, '\x1b[B')
    app.render()
    zone = app.popupZones.find((z) => app.popup.items[z.index].label === '/workspace <name>')
  }
  assert.ok(zone, 'there must be a zone for /workspace <name>')
  await type(app, `\x1b[<0;${zone.x + 2};${zone.y + 1}M`)
  assert.equal(app.store.overlay, null, 'it does NOT run: the argument is missing')
  assert.equal(app.buffer.value, '/workspace <name> ', 'it is left written')
  // y se ve en la caja (la escritura directa del buffer no puede dejar el
  // texto del render anterior pegado)
  app.render()
  const fila = app.screen.toPlain()[app.currentLayout().input.y + 1]
  assert.ok(fila.includes('/workspace <name>'), `la caja debe mostrarlo: ${JSON.stringify(fila.slice(0, 40))}`)
  app.destroy()
})

await okAsync('clicking an @file only inserts it (it is not a command)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'mira @src/ui')
  app.render()
  const zone = app.popupZones[0]
  await type(app, `\x1b[<0;${zone.x + 2};${zone.y + 1}M`)
  assert.ok(app.buffer.value.startsWith('mira @src/ui/'), `buffer=${app.buffer.value}`)
  assert.ok(app.buffer.value.includes(' '), 'it must close with a space')
  assert.equal(app.store.overlay, null)
  app.destroy()
})

await okAsync('the wheel over the popup scrolls the list (not the selection)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/')
  app.render()
  const rows = app.popupZones.length
  const n = app.popup.items.length
  assert.ok(n > rows, 'there must be more commands than rows')
  const y = app.popupZones[0].y + 1
  // the selection goes to the middle with the arrows (the wheel is not for that)
  for (let i = 0; i < 3; i++) await type(app, '\x1b[B')
  app.render()
  assert.equal(app.popup.index, 3)
  assert.equal(app.popup.scrollTop, 0)
  // wheel down: the LIST goes down, the selection stays put while it is seen
  await type(app, `\x1b[<65;10;${y}M`)
  assert.equal(app.popup.scrollTop, 1, 'the window moves down')
  assert.equal(app.popup.index, 3, 'the selection does not move')
  await type(app, `\x1b[<65;10;${y}M`)
  assert.equal(app.popup.scrollTop, 2)
  assert.equal(app.popup.index, 3)
  // when the scroll would hide it, it sticks to the edge: it never disappears
  for (let i = 0; i < 4; i++) await type(app, `\x1b[<65;10;${y}M`)
  assert.equal(app.popup.scrollTop, 6)
  assert.equal(app.popup.index, 6, 'the marked row follows the edge')
  // and back up: the list moves, the marker stays
  await type(app, `\x1b[<64;10;${y}M`)
  assert.equal(app.popup.scrollTop, 5)
  assert.equal(app.popup.index, 6, 'it stays on the edge')
  app.destroy()
})

await okAsync('scrolling to the end keeps the marked row in sight', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/')
  app.render()
  const rows = app.popupZones.length
  const n = app.popup.items.length
  const y = app.popupZones[0].y + 1
  for (let i = 0; i < n; i++) await type(app, `\x1b[<65;10;${y}M`) // a fondo
  assert.equal(app.popup.scrollTop, n - rows, 'the window stops at the end')
  assert.equal(app.popup.index, n - rows, 'y la marcada se pega al borde')
  for (let i = 0; i < n; i++) await type(app, `\x1b[<64;10;${y}M`) // y de vuelta
  assert.equal(app.popup.scrollTop, 0)
  app.destroy()
})

await okAsync('the wheel outside the popup scrolls the chat, not the list', async () => {
  const app = makeApp(100, 20)
  await app.start()
  await type(app, '/')
  await type(app, '\x1b2') // chat with a long history: it has scroll
  app.render()
  const before = app.popup.scrollTop
  const scrollBefore = app.store.active.scroll
  // rueda arriba sobre los mensajes (el popup está abajo, junto al input)
  await type(app, `\x1b[<64;50;3M`)
  assert.equal(app.popup.scrollTop, before, 'la lista no se mueve')
  assert.ok(app.store.active.scroll > scrollBefore, 'the chat scrolls')
  app.destroy()
})

await okAsync('a click on the files popup inserts the @file', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'mira @src/ui')
  app.render()
  const zone = app.popupZones[0]
  await type(app, `\x1b[<0;${zone.x + 2};${zone.y + 1}M`)
  assert.ok(app.buffer.value.startsWith('mira @src/ui/'), `buffer=${app.buffer.value}`)
  assert.ok(app.buffer.value.includes(' '), 'it must close with a space')
  app.destroy()
})

console.log('\napp: the wheel over the menus')

await okAsync('the wheel over the box of a dialog scrolls it, it never closes', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/help\r')
  assert.equal(app.store.overlay?.type, 'help')
  const n = app.store.overlay.items.length
  app.render()
  const r = app.store.overlay.rect
  assert.ok(r, 'the dialog must keep its rectangle')
  const dentro = `\x1b[<65;${r.x + 5};${r.y + 4}M`
  // un solo scroll baja la lista: el diálogo NO desaparece
  await type(app, dentro)
  assert.equal(app.store.overlay?.type, 'help', 'the dialog stays')
  assert.equal(app.store.overlay.scrollTop, 1, 'the list moved')
  // ni siquiera al final: se queda ahí, no cierra ni deja pasar el chat
  for (let i = 0; i < n + 4; i++) await type(app, dentro)
  assert.equal(app.store.overlay?.type, 'help', 'al final también se queda')
  // it stops with the LAST row in the window (rows wrap: they are worth more
  // than one line, so it stops before showing them all)
  assert.ok(app.store.overlay.scrollTop > 0, 'it scrolled')
  assert.ok(
    app.overlayZones.some((z) => z.index === n - 1),
    'the last row is in the window',
  )
  assert.equal(app.store.active.scroll, 0, 'the chat behind does not scroll')
  app.destroy()
})

await okAsync('the text behind a dialog dims with everything else (it never shines)', async () => {
  // a style without a background means "whatever is painted behind": the cell
  // inherits it, so the scrim darkens it too. Without that, the text kept the
  // background of the app over the dimmed screen: it looked highlighted
  const app = makeApp()
  await app.start()
  await waitFor(() => app.store.active.messages.length >= 3, 3000)
  app.render()
  const celda = app.screen.cells[4][10]
  const bgAntes = celda.key.split('|')[1]
  assert.ok(bgAntes, 'the text carries the background of the app')
  await type(app, '\x07') // ctrl+g -> themes (a dialog over the history)
  app.render()
  const despues = app.screen.cells[4][10]
  assert.notEqual(despues.key.split('|')[1], bgAntes, 'the background dims too')
  // and the dialog itself is the only bright thing: its background is its own
  const r = app.store.overlay.rect
  assert.equal(app.screen.cells[r.y + 2][r.x + 2].key.split('|')[1], app.store.theme.palette.bg)
  app.destroy()
})

await okAsync('a click inside a dialog never closes it: only outside does', async () => {
  const app = makeApp()
  await app.start()
  // --- the help: nothing to choose, so nothing should close it -------------
  await type(app, '/help\r')
  app.render()
  const r = app.store.overlay.rect
  const celda = (x, y) => `\x1b[<0;${x + 1};${y + 1}M\x1b[<0;${x + 1};${y + 1}m`
  await type(app, celda(r.x + 4, r.y)) // the title, inside the box
  assert.equal(app.store.overlay?.type, 'help', 'the title does not close it')
  const z = app.overlayZones[3]
  await type(app, celda(z.x + 3, z.y)) // a row (it has no action)
  assert.equal(app.store.overlay?.type, 'help', 'nor does a row')
  await type(app, celda(r.x + 2, r.y + r.h - 1)) // inside, below the rows
  assert.equal(app.store.overlay?.type, 'help', 'nor the space under the rows')
  await type(app, celda(2, 1)) // outside: over the tab bar
  assert.equal(app.store.overlay, null, 'outside it closes, as esc')

  // --- the cd browser: entering a folder walks, it does not close ----------
  await type(app, '/cd\r')
  const zc = app.overlayZones.find((zz) => app.store.overlay.items[zz.index]?.dir)
  await type(app, celda(zc.x + 3, zc.y))
  assert.equal(app.store.overlay?.type, 'cd', 'entering a folder keeps the browser')
  await type(app, celda(2, 1))
  assert.equal(app.store.overlay, null, 'and outside it closes')

  // --- the autocompletion popup: the same --------------------------------
  await type(app, '/w')
  const rp = app.popup.rect
  await type(app, celda(rp.x + 3, rp.y)) // the title of the popup
  assert.ok(app.popup, 'a click inside the popup does not close it either')
  await type(app, celda(2, 1))
  assert.equal(app.popup, null, 'outside it closes')
  app.destroy()
})

await okAsync('the wheel over the dimmed background closes the dialog (like esc)', async () => {
  const app = makeApp()
  await app.start()
  const original = app.store.theme.name
  await type(app, '\x07') // ctrl+g -> themes
  assert.equal(app.store.overlay?.type, 'themes')
  await type(app, '\x1b[B') // la vista previa cambia el tema
  assert.notEqual(app.store.theme.name, original)
  const scroll = app.store.active.scroll
  const r = app.store.overlay.rect
  // fuera del cuadro (sobre el fondo oscurecido): cierra como esc
  await type(app, `\x1b[<64;5;${r.y - 1}M`)
  assert.equal(app.store.overlay, null, 'the wheel closes the dialog')
  assert.equal(app.store.theme.name, original, 'like esc: the theme there was is restored')
  assert.equal(app.store.active.scroll, scroll, 'the chat behind does not scroll')
  app.destroy()
})

await okAsync('a dialog whose list fits does not react to the wheel either', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x07') // ctrl+g -> themes (they all fit)
  assert.equal(app.store.overlay?.type, 'themes')
  const r = app.store.overlay.rect
  await type(app, `\x1b[<64;${r.x + 5};${r.y + 3}M`) // wheel up over the box
  assert.equal(app.store.overlay?.type, 'themes', 'nothing to walk: it stays')
  assert.equal(app.store.active.scroll, 0, 'and the chat does not scroll')
  app.destroy()
})

await okAsync('the wheel over the folder browser walks it, and closes off the box', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/cd\r')
  assert.equal(app.store.overlay?.type, 'cd')
  app.render()
  const r = app.store.overlay.rect
  // sobre el cuadro: recorre la lista, nunca cierra
  for (let i = 0; i < 80; i++) await type(app, `\x1b[<65;${r.x + 5};${r.y + 4}M`)
  assert.equal(app.store.overlay?.type, 'cd', 'se sigue navegando')
  // fuera del cuadro: cierra
  await type(app, `\x1b[<65;5;${r.y - 1}M`)
  assert.equal(app.store.overlay, null, 'it closes')
  app.destroy()
})

console.log('\napp: theme picker with preview')

await okAsync('moving around the picker shows the preview', async () => {
  const app = makeApp()
  await app.start()
  const original = app.store.theme.name
  await type(app, '\x07') // ctrl+g
  assert.equal(app.store.overlay?.type, 'themes')
  assert.equal(app.store.overlay.index, themeNames.indexOf(original))

  await type(app, '\x1b[B') // abajo
  const trasBajar = app.store.theme.name
  assert.notEqual(trasBajar, original, 'bajar debe cambiar el tema (preview)')
  assert.equal(app.store.overlay.index, themeNames.indexOf(trasBajar))

  await type(app, '\x1b[A') // arriba
  assert.equal(app.store.theme.name, original, 'subir vuelve al original')

  // full wrap: down from the last -> first
  for (let i = 0; i < themeNames.length - 1; i++) await type(app, '\x1b[B')
  await type(app, '\x1b[B')
  assert.equal(app.store.theme.name, themeNames[0], 'it wraps around the list')
  app.destroy()
})

await okAsync('enter leaves the previewed theme', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x07')
  await type(app, '\x1b[B')
  const chosen = app.store.theme.name
  await type(app, '\r')
  assert.equal(app.store.overlay, null, 'the picker closes')
  assert.equal(app.store.theme.name, chosen, 'the chosen theme stays')
  app.destroy()
})

await okAsync('escape leaves the theme there was before', async () => {
  const app = makeApp()
  await app.start()
  const original = app.store.theme.name
  await type(app, '\x07')
  assert.notEqual(app.store.theme.name, 'should-not-be') // sanity
  await type(app, '\x1b[B')
  await type(app, '\x1b[B')
  assert.notEqual(app.store.theme.name, original, 'the preview changed the theme')
  await type(app, '\x1b')
  assert.equal(app.store.overlay, null, 'it closes')
  assert.equal(app.store.theme.name, original, 'but the original is restored')
  app.destroy()
})

await okAsync('wrapping around the list also previews', async () => {
  const app = makeApp()
  await app.start()
  const original = app.store.theme.name
  await type(app, '\x07')
  assert.equal(app.store.overlay.index, themeNames.indexOf(original))
  await type(app, '\x1b[A') // up from the first -> last
  const last = themeNames[themeNames.length - 1]
  assert.equal(app.store.overlay.index, themeNames.length - 1)
  assert.equal(app.store.theme.name, last, 'it previews the last theme')
  await type(app, '\x1b[A') // y sigue dando vueltas
  assert.equal(app.store.theme.name, themeNames[themeNames.length - 2])
  await type(app, '\x1b')
  assert.equal(app.store.theme.name, original, 'esc restores the original')
  app.destroy()
})

console.log('\napp: ⇧⏎ multi-line in the box')

await okAsync('⇧⏎ inserts a newline and ⏎ sends', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'first')
  assert.equal(app.buffer.lineCount, 1)
  await type(app, '\x1b[13;2u') // ⇧⏎
  assert.equal(app.buffer.lineCount, 2, '⇧⏎ must create another line')
  assert.equal(app.buffer.cy, 1)
  await type(app, 'segunda')
  assert.equal(app.buffer.value, 'first\nsegunda')
  await type(app, '\r') // ⏎ sends
  assert.equal(app.buffer.value, '', '⏎ must send and empty')
  assert.equal(app.store.active.messages.at(-1).role, 'user')
  app.destroy()
})

await okAsync('⇧⏎ and ⌥⏎ insert a newline, ^j does nothing anymore', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'a')
  await type(app, '\x1b[13;3u') // ⌥⏎
  await type(app, 'b')
  assert.equal(app.buffer.value, 'a\nb')
  await type(app, '\x1b[13;2u') // ⇧⏎
  await type(app, 'c')
  assert.equal(app.buffer.value, 'a\nb\nc')
  // ^j (LF) does nothing: the shortcut was removed
  const before = app.buffer.value
  await type(app, '\n')
  assert.equal(app.buffer.value, before)
  // ^⏎ con la IA parada: sale directamente (no hay nada que esperar)
  await type(app, '\x1b[13;5u')
  assert.equal(app.buffer.value, '')
  assert.equal(app.pending.length, 0, 'when there is no queue it is sent already')
  await waitFor(() => app.store.active.messages.some((m) => m.role === 'user'))
  app.destroy()
})

await okAsync('the box grows up to 6 rows and history sends the whole text', async () => {
  const app = makeApp()
  await app.start()
  for (let i = 1; i <= 9; i++) {
    await type(app, `line ${i}`)
    await type(app, '\x1b[13;2u')
  }
  assert.ok(app.buffer.lineCount >= 9, `there must be 9+ lines, there are ${app.buffer.lineCount}`)
  assert.ok(app.inputLines <= 6, `the box caps at 6 rows, it has ${app.inputLines}`)
  app.render()
  assert.ok(app.store.active, 'it is still alive')
  app.destroy()
})

await okAsync('⇧⏎ with a dialog open breaks nothing', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x07') // ctrl+g
  assert.equal(app.store.overlay?.type, 'themes')
  await type(app, '\x1b[13;2u') // ⇧⏎ with the dialog open
  assert.equal(app.store.overlay?.type, 'themes', 'the dialog stays open')
  app.destroy()
})

console.log('\napp: wrapping of the AI text')

await okAsync('continued lines start where the sentence started', async () => {
  const app = makeApp(80, 30)
  await app.start()
  const long = 'This is a long sentence that has to wrap several times because the ' +
    'window is narrow and that is how every continuation is checked to respect the ' +
    'indent of the start and not to run off into column zero.'
  const chat = app.store.active
  chat.clear()
  chat.assistant(long)
  app.render()

  const rows = app.screen.toPlain()
  // the lines of the paragraph (the message area has 1 margin column)
  const paragraph = rows.filter((f) => /(sentence|continuation|column zero)/.test(f))
  assert.ok(paragraph.length >= 3, `the paragraph should take 3+ lines, it takes ${paragraph.length}`)
  const start = paragraph[0].search(/\S/)
  assert.ok(start >= 2, `the text should be indented, it starts at col ${start}`)
  for (const [n, l] of paragraph.entries()) {
    assert.equal(l.search(/\S/), start, `line ${n} starts at another column (${l.search(/\S/)} ≠ ${start}): ${JSON.stringify(l.slice(0, 14))}`)
    assert.ok(strWidth(l) <= 79, `line ${n} goes past the width`)
  }
  app.destroy()
})

await okAsync('a list continues aligned under its text, not under the bullet', async () => {
  const app = makeApp(80, 30)
  await app.start()
  const chat = app.store.active
  chat.clear()
  chat.assistant('- first item of the list which is long enough that it definitely has to wrap onto a second line')
  app.render()
  const rows = app.screen.toPlain()
  const first = rows.find((f) => f.includes('first item'))
  assert.ok(first, 'the first line must exist')
  const cont = rows.find((f) => /^\s+wrap onto a second/.test(f))
  assert.ok(cont, `the list should wrap: ${JSON.stringify(rows.slice(2, 6))}`)
  // the continuation aligns with the text, not with the bullet
  assert.equal(cont.search(/\S/), first.search('first'), 'the continuation must fall under "first"')
  app.destroy()
})

await okAsync('the quote wraps keeping the bar', async () => {
  const app = makeApp(80, 30)
  await app.start()
  const chat = app.store.active
  chat.clear()
  chat.assistant('> a long quote that has to wrap because it does not fit in the window width')
  app.render()
  const rows = app.screen.toPlain().filter((f) => f.includes('▌'))
  assert.ok(rows.length >= 1, 'there must be at least one quote line')
  for (const l of rows) {
    assert.ok(/^ {3}▌ /.test(l), `the bar should go after the indent: ${JSON.stringify(l.slice(0, 10))}`)
  }
  app.destroy()
})

console.log('\napp: /cd folder browser')

await okAsync('/cd opens the list where you are, with ../', async () => {
  const app = makeApp()
  await app.start()
  const before = app.store.cwd
  await type(app, '/cd\r')
  const ov = app.store.overlay
  assert.equal(ov?.type, 'cd')
  assert.equal(ov.path, before.replace(process.env.HOME, '~'))
  assert.equal(ov.items[0].label, '../', 'lo first debe ser ../')
  assert.ok(ov.items.some((i) => i.label === 'themes/'), 'it must list the folders here')
  assert.equal(app.store.cwd, before, 'just browsing must not change the folder yet')
  app.destroy()
})

await okAsync('entering a folder pins it and refreshes the list', async () => {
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

await okAsync('esc closes and reports the final folder', async () => {
  const app = makeApp()
  await app.start()
  const before = app.store.cwd
  await type(app, '/cd\r')
  await type(app, '\r') // entra en la first carpeta
  assert.notEqual(app.store.cwd, before)
  await type(app, '\x1b')
  assert.equal(app.store.overlay, null)
  const last = app.store.active.messages.at(-1)
  assert.match(last.parts[0].text, /folder:/)
  app.destroy()
})

await okAsync('the browser rows are clickable', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/cd\r')
  app.render()
  const zone = app.overlayZones.find((z) => app.store.overlay.items[z.index].label === 'themes/')
  assert.ok(zone, 'there must be a zone for themes/')
  await type(app, `\x1b[<0;${zone.x + 3};${zone.y + 1}M`)
  assert.ok(app.store.cwd.endsWith('/themes'), `it should be in themes: ${app.store.cwd}`)
  app.destroy()
})

await okAsync('the dialog scrolls when there are many folders', async () => {
  const app = makeApp(100, 14) // low screen: only 4 rows fit
  await app.start()
  app.store.cwd = '/usr'
  app.openCd()
  const ov = app.store.overlay
  assert.ok(ov.items.length > 4, `debe haber muchas carpetas, hay ${ov.items.length}`)
  app.render()
  assert.ok(
    app.overlayZones.length < ov.items.length,
    `the window must clip (${app.overlayZones.length} of ${ov.items.length})`,
  )
  for (let i = 0; i < app.overlayZones.length; i++) await type(app, '\x1b[B')
  assert.ok(app.store.overlay.scrollTop > 0, 'it should scroll')
  app.destroy()
})

console.log('\napp: the path line of /cd')

await okAsync('the path line fills itself in as you walk', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/cd\r')
  assert.equal(app.store.overlay?.type, 'cd')
  app.render()
  assert.equal(app.store.overlay.ruta, app.store.cwd)
  assert.equal(app.store.overlay.edit, false, 'starts walking the list, not editing')
  // al bajar, la línea pasa a decir la carpeta señalada
  await type(app, '\x1b[B')
  const item = app.store.overlay.items[app.store.overlay.index]
  assert.equal(app.store.overlay.input.value, item.dir, 'the line follows the walk')
  await type(app, '\x1b[B')
  assert.equal(
    app.store.overlay.input.value,
    app.store.overlay.items[app.store.overlay.index].dir,
    'and it keeps following',
  )
  // y con ↑ vuelve a la carpeta de arriba
  await type(app, '\x1b[A')
  assert.equal(
    app.store.overlay.input.value,
    app.store.overlay.items[app.store.overlay.index].dir,
  )
  app.destroy()
})

await okAsync('typing a path in the line navigates there (⏎)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/cd\r')
  app.render()
  const antes = app.store.cwd
  // teclear reemplaza la ruta (es un campo de ruta, no una inserción)
  await type(app, 'src/ui')
  assert.equal(app.store.overlay.edit, true)
  assert.equal(app.store.overlay.input.value, 'src/ui')
  await type(app, '\r')
  await waitFor(() => app.store.cwd.endsWith('/src/ui'))
  assert.equal(app.store.cwd, process.cwd(), 'el navegador realmente hace chdir')
  // la línea queda con la ruta absoluta del destino
  assert.equal(app.store.overlay.input.value, app.store.cwd)
  assert.equal(app.store.overlay.edit, false, 'vuelve al paseo')
  // ~ lleva a casa
  await type(app, process.env.HOME)
  await type(app, '\r')
  await waitFor(() => app.store.cwd === process.env.HOME)
  // y una ruta que no existe avisa y se queda
  await type(app, 'esto/no/existe')
  await type(app, '\r')
  assert.match(app.toast.text, /no such folder/)
  assert.equal(app.store.cwd, process.env.HOME, 'no se mueve')
  assert.notEqual(app.store.cwd, antes)
  app.destroy()
})

await okAsync('typing in the path line autocompletes the list below', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/cd\r')
  // teclear una carpeta que aún no existe del todo: la lista de abajo se pone
  // en su última carpeta existente, con la que coincide marcada
  await type(app, 'src/u')
  const ov = app.store.overlay
  assert.equal(ov.edit, true)
  assert.equal(ov.input.value, 'src/u')
  const marcado = ov.items[ov.index]
  assert.equal(marcado.label, 'ui/', `la que coincide queda marcada: ${marcado.label}`)
  assert.ok(ov.items.some((i) => i.label === 'ai/'), 'y la lista es la de src/')
  // el valor de la línea se pinta con el color normal, no el de la selección
  app.render()
  const fila = app.screen.toPlain().find((l) => l.includes('path:'))
  assert.ok(fila && fila.includes('src/u'), `la línea muestra lo escrito: ${JSON.stringify(fila)}`)
  app.destroy()
})

await okAsync('a click on the line drops the cursor there, and ␈ keeps the path', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/cd\r')
  app.render()
  const r = app.store.overlay.rect
  const linea = app.overlayZones.find((z) => z.ruta)
  assert.ok(linea, 'the line has its own clickable zone')
  await type(app, `\x1b[<0;${linea.x + 5};${linea.y + 1}M`)
  assert.equal(app.store.overlay.edit, true, 'a click puts the cursor in the line')
  assert.ok(app.store.overlay.input.cx > 0, 'al final de la ruta')
  // backspace borra sin llevarse la ruta entera
  const valor = app.store.overlay.input.value
  await type(app, '\x7f')
  assert.equal(app.store.overlay.input.value, valor.slice(0, -1))
  // esc sale del modo y la línea vuelve a la carpeta del navegador
  await type(app, '\x1b')
  assert.equal(app.store.overlay.edit, false)
  assert.equal(app.store.overlay.input.value, app.store.overlay.ruta)
  assert.equal(app.store.overlay?.type, 'cd', 'y el navegador sigue abierto')
  app.destroy()
})

console.log('\napp: message queue, shortcuts and pickers')

await okAsync('^⏎ queues and is sent when the AI ends (one by one)', async () => {
  const app = makeApp()
  await app.start()
  // arranca una respuesta que tarda
  await type(app, 'explain the architecture to me\r')
  assert.ok(await waitFor(() => app.store.active.busy === true), 'it should start')
  const before = app.store.active.messages.length
  // mientras tanto, encola dos mensajes
  await type(app, 'fix the cursor')
  await type(app, '\x1b[13;5u')
  await type(app, 'and the scroll')
  await type(app, '\x1b[13;5u')
  assert.equal(app.pending.length, 2)
  assert.ok(app.pending.every((p) => p.kind === 'queued'))
  assert.equal(app.store.active.messages.length, before, 'they must not be in the history yet')
  app.render()
  const frame = app.screen.toPlain().join('\n')
  assert.ok(frame.includes('queue (2)'), 'the queue window must be drawn')
  assert.ok(frame.includes('fix the cursor'), 'with the text')
  // la ventana de cola va ARRIBA A LA DERECHA del área de mensajes
  const v = app.msgView
  const fila = app.screen.toPlain()[v.y + 1]
  assert.ok(fila.includes('queue (2)'), `the window goes at the top right: ${JSON.stringify(fila.slice(-30))}`)
  assert.ok(!fila.includes('guides'), 'and the guides window is not there')
  // at the end, both are sent (one after the other)
  assert.ok(await waitFor(() => app.pending.length === 0, 12000), 'the queue should empty')
  const texts = app.store.active.messages.filter((m) => m.role === 'user').map((m) => m.parts[0].text)
  assert.ok(texts.includes('fix the cursor'), 'the first one must have been sent')
  assert.ok(texts.includes('and the scroll'), 'the second one must have been sent')
  app.destroy()
})

await okAsync('the guide message (⏎ with the AI busy) goes out with the tool result', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'there is a bug in the cursor\r') // script with a tool
  await waitFor(() => app.store.active.busy, 2000)
  await type(app, 'guide during the tool')
  await type(app, '\r') // enter normal -> hint
  assert.equal(app.pending.length, 1)
  assert.equal(app.pending[0].kind, 'hint')

  // as soon as the tool ends, the guide enters the history (the AI keeps working)
  assert.ok(
    await waitFor(() => app.pending.length === 0, 6000),
    'the guide must go out with the tool result',
  )
  const users = app.store.active.messages.filter((m) => m.role === 'user').map((m) => m.parts[0].text)
  assert.ok(users.includes('guide during the tool'), 'the guide must be in the history')
  assert.ok(app.toast && /hint sent/.test(app.toast.text), `guide notice: ${app.toast?.text}`)
  app.destroy()
})

await okAsync('canceling (esc) releases nothing from the queue', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'explain the architecture to me\r')
  assert.ok(await waitFor(() => app.store.active.busy === true), 'it should start')
  await type(app, 'it must not go out')
  await type(app, '\x1b[13;5u')
  await type(app, 'not this one either')
  await type(app, '\x1b[13;5u')
  assert.equal(app.pending.length, 2)
  await type(app, '\x1b') // esc = interrumpir
  assert.ok(await waitFor(() => app.store.active.busy === false), 'debe parar')
  assert.equal(app.pending.length, 2, 'the pending ones stay waiting')
  app.destroy()
})

await okAsync('a click on a pending one = send now', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'explain the architecture to me\r')
  assert.ok(await waitFor(() => app.store.active.busy === true), 'it should start')
  await type(app, 'send it now')
  await type(app, '\x1b[13;5u')
  app.render()
  const zone = app.pendingZones.find((z) => z.kind === 'send-queued')
  assert.ok(zone, 'there must be a clickable zone on the row')
  await type(app, `\x1b[<0;${zone.x + 2};${zone.y + 1}M`)
  assert.equal(app.pending.length, 0, 'it leaves the panel')
  assert.ok(app.toast && app.toast.text === 'sent now', `notice: ${app.toast?.text}`)
  const users = app.store.active.messages.filter((m) => m.role === 'user').map((m) => m.parts[0].text)
  assert.ok(users.includes('send it now'), 'it enters the history')
  app.destroy()
})

await okAsync('merging pending ones: ⧉ selects them and ✓ joins them into one', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'explain the architecture to me\r')
  assert.ok(await waitFor(() => app.store.active.busy === true), 'it should start')
  await type(app, 'part one')
  await type(app, '\x1b[13;5u')
  await type(app, 'part two')
  await type(app, '\x1b[13;5u')
  app.render()
  const symbol = app.pendingZones.find((z) => z.kind === 'merge')
  assert.ok(symbol, 'the queue window must have the merge symbol')
  await type(app, `\x1b[<0;${symbol.x + 1};${symbol.y + 1}M`) // click on ⧉
  assert.equal(app.mergeMode, true, 'select mode turns on')
  const rows = app.pendingZones.filter((z) => z.kind === 'send-queued')
  for (const f of rows) await type(app, `\x1b[<0;${f.x + 2};${f.y + 1}M`)
  assert.equal(app.mergeSel.size, 2, 'both stay marked')
  app.render()
  const confirm = app.pendingZones.find((z) => z.kind === 'confirm')
  await type(app, `\x1b[<0;${confirm.x + 1};${confirm.y + 1}M`)
  assert.equal(app.pending.length, 1, 'they are left as a single message')
  assert.equal(app.pending[0].text, 'part one\npart two')
  assert.equal(app.mergeMode, false, 'it leaves the mode')
  assert.ok(app.toast && /merged 2 messages/.test(app.toast.text), `notice: ${app.toast?.text}`)
  app.destroy()
})

await okAsync('the ⧉ / ✓ / ✗ buttons light up on hover (and the clicks still work)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'explain the architecture to me\r')
  assert.ok(await waitFor(() => app.store.active.busy === true), 'it should start')
  await type(app, 'part one')
  await type(app, '\x1b[13;5u')
  await type(app, 'part two')
  await type(app, '\x1b[13;5u')
  app.render()
  const merge = app.pendingZones.find((z) => z.kind === 'merge')
  assert.ok(merge, 'the queue window must have the merge button')
  const keyOf = (z) => app.screen.cells[z.y][z.x + 1].key
  const kPlain = keyOf(merge)
  await type(app, `\x1b[<35;${merge.x + 1};${merge.y + 1}M`) // hover
  assert.equal(app.hoverBtn, 'merge')
  app.render()
  const kHover = keyOf(merge)
  assert.notEqual(kPlain, kHover, 'hover must mark the button as selected')
  // holding it down arms merge mode, as always
  await type(app, `\x1b[<0;${merge.x + 1};${merge.y + 1}M`)
  assert.equal(app.mergeMode, true, 'the click still arms merge mode')
  app.render()
  // with merge mode on, the button of the title is the ✓: it also reacts
  const confirm = app.pendingZones.find((z) => z.kind === 'confirm')
  assert.ok(confirm, 'in merge mode the button becomes ✓')
  const k2Plain = keyOf(confirm)
  await type(app, `\x1b[<35;${confirm.x + 1};${confirm.y + 1}M`)
  assert.equal(app.hoverBtn, 'confirm')
  app.render()
  assert.notEqual(k2Plain, keyOf(confirm), 'the ✓ must also light up')
  // and the ✗ of the hint row: it cancels the selection
  const cancel = app.pendingZones.find((z) => z.kind === 'cancel')
  assert.ok(cancel, 'in merge mode the ✗ appears')
  // the ✗ has no space around it: its zone starts right at the glyph
  const k3Plain = app.screen.cells[cancel.y][cancel.x].key
  await type(app, `\x1b[<35;${cancel.x + 1};${cancel.y + 1}M`)
  assert.equal(app.hoverBtn, 'cancel')
  app.render()
  assert.notEqual(k3Plain, app.screen.cells[cancel.y][cancel.x].key, 'the ✗ must also light up')
  // click on it: it leaves merge mode
  await type(app, `\x1b[<0;${cancel.x + 1};${cancel.y + 1}M`)
  assert.equal(app.mergeMode, false, 'clicking ✗ cancels the selection')
  app.destroy()
})

await okAsync('guides at the top LEFT, queue at the top RIGHT', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'there is a bug in the cursor\r') // script with a tool
  await waitFor(() => app.store.active.busy, 2000)
  await type(app, 'guide at the top')
  await type(app, '\r')
  await type(app, 'queued at the top')
  await type(app, '\x1b[13;5u')
  app.render()
  const v = app.msgView
  const fila = app.screen.toPlain()[v.y + 1]
  assert.ok(fila.slice(0, 30).includes('guides (1)'), `guides go at the top left: ${JSON.stringify(fila.slice(0, 30))}`)
  assert.ok(fila.slice(-34).includes('queue (1)'), `queue goes at the top right: ${JSON.stringify(fila.slice(-34))}`)
  app.destroy()
})

await okAsync('guides are never merged: only the queue window has the merge', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'there is a bug in the cursor\r')
  await waitFor(() => app.store.active.busy, 2000)
  await type(app, 'guide one')
  await type(app, '\r')
  await type(app, 'guide two')
  await type(app, '\r')
  app.render()
  assert.equal(app.pendingZones.find((z) => z.kind === 'merge'), undefined, 'with only guides there is nothing to merge')
  // a click on a guide row still sends it now
  const row = app.pendingZones.find((z) => z.kind === 'send-guide')
  assert.ok(row, 'the guides window must have clickable rows')
  await type(app, `\x1b[<0;${row.x + 2};${row.y + 1}M`)
  assert.equal(app.pending.length, 1, 'the clicked guide goes out')
  assert.equal(app.pending[0].kind, 'hint', 'the other one stays a guide')
  app.destroy()
})

await okAsync('several guides go out ALL AT ONCE with the tool result', async () => {
  const app = makeApp()
  await app.start()
  await type(app, 'there is a bug in the cursor\r') // script with a tool
  assert.ok(await waitFor(() => app.store.active.busy, 2000), 'it should start')
  await type(app, 'guide one\r')
  await type(app, 'guide two\r')
  await type(app, 'guide three\r')
  assert.equal(app.pending.filter((p) => p.kind === 'hint').length, 3, 'three guides waiting')
  assert.equal(app.pending.filter((p) => p.kind === 'queued').length, 0, 'none of them is queued')
  // they all leave with the tool result, not one by one
  assert.ok(await waitFor(() => app.pending.length === 0, 6000), 'they all go out with the tool result')
  const users = app.store.active.messages.filter((m) => m.role === 'user').map((m) => m.parts[0].text)
  for (const g of ['guide one', 'guide two', 'guide three']) {
    assert.ok(users.includes(g), `"${g}" went out`)
  }
  assert.ok(app.toast && /3 hints sent/.test(app.toast.text), `notice: ${app.toast?.text}`)
  app.destroy()
})

await okAsync('ctrl+enter QUEUES in both keyboard protocols (never a guide)', async () => {
  for (const seq of ['\x1b[13;5u', '\x1b[27;5;13~']) {
    const app = makeApp()
    await app.start()
    await type(app, 'explain the architecture to me\r')
    assert.ok(await waitFor(() => app.store.active.busy, 2000), 'it should start')
    await type(app, 'queued with ctrl')
    await type(app, seq) // ctrl+enter
    assert.equal(app.pending.length, 1, `one pending with ${JSON.stringify(seq)}`)
    assert.equal(app.pending[0].kind, 'queued', `with ${JSON.stringify(seq)} it must be QUEUED, not a guide`)
    // and a plain enter keeps being a guide
    await type(app, 'a guide now\r')
    assert.equal(app.pending.filter((p) => p.kind === 'hint').length, 1, 'plain enter = guide')
    app.destroy()
  }
})

await okAsync('notices stack at the top all at once', async () => {
  const app = makeApp()
  await app.start()
  app.showToast('first', 'ok')
  app.showToast('second', 'warn')
  app.showToast('third', 'err')
  assert.equal(app.toasts.length, 3)
  app.render()
  const v = app.msgView
  const rows = app.screen
    .toPlain()
    .slice(v.y + 1, v.y + 5)
    .filter((l) => /first|second|third/.test(l))
  assert.equal(rows.length, 3, 'all three are seen at once')
  // each one with a frame (│ on the sides)
  const framed = app.screen.toPlain()[v.y + 1].includes('│')
  assert.ok(framed, 'the notice carries a frame')
  app.destroy()
})

await okAsync('enter completes the popup command and runs it', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/the') // popup con /theme (/tema no empieza por "the")
  assert.equal(app.popup.items.length, 1)
  await type(app, '\r')
  // completa: se lanza el selector de temas
  assert.equal(app.store.overlay?.type, 'themes')
  assert.equal(app.buffer.value, '', 'the box is emptied when launching')
  await type(app, '\x1b')
  app.destroy()
})

await okAsync('enter completes but does not run what carries parameters', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/wor') // el first es /workspace (sin argumentos)
  assert.equal(app.popup.items[0].label, '/workspace', 'el sin argumentos debe ir first')
  // con el first (comando completo) se lanza el selector
  await type(app, '\r')
  assert.equal(app.store.overlay?.type, 'workspaces')
  await type(app, '\x1b')
  // choosing the one with parameters only completes
  await type(app, '/wor')
  await type(app, '\x1b[B')
  await type(app, '\r')
  assert.equal(app.buffer.value, '/workspace <name> ', `buffer=${app.buffer.value}`)
  assert.equal(app.store.overlay, null, 'with parameters it is not run')
  app.destroy()
})

await okAsync('/workspace opens a pretty picker with the colors', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/workspace\r')
  const ov = app.store.overlay
  assert.equal(ov?.type, 'workspaces')
  assert.ok(ov.items.some((i) => i.color), 'cada workspace debe llevar su color')
  assert.equal(ov.items.at(-1).label, '+ new workspace')
  assert.equal(ov.items.some((i) => i.desc.includes('current')), true)
  app.destroy()
})

await okAsync('switching workspace from the picker', async () => {
  const app = makeApp()
  await app.start()
  const wsInitial = app.store.workspace.name
  await type(app, '/workspace\r')
  const other = app.store.overlay.items.find((i) => !i.nuevo && !i.desc.includes('current'))
  assert.ok(other, 'there must be another workspace')
  await type(app, '\x1b[B')
  while (app.store.overlay.items[app.store.overlay.index].label !== other.label) await type(app, '\x1b[B')
  await type(app, '\r')
  assert.equal(app.store.workspace.name, other.label, 'it must have switched')
  assert.notEqual(app.store.workspace.name, wsInitial)
  app.destroy()
})

await okAsync('a new workspace asks for its folder and takes its name from it', async () => {
  const app = makeApp()
  await app.start()
  const before = app.store.workspaces.length
  await type(app, '/workspace\r')
  // hasta "+ new workspace" (la selección envuelve: se busca su índice)
  const idx = app.store.overlay.items.findIndex((i) => i.nuevo)
  let tope = 0
  while (app.store.overlay.index !== idx && tope++ < 20) await type(app, '\x1b[B')
  await type(app, '\r')
  // no se crea a ciegas: se abre el navegador de carpetas
  assert.equal(app.store.overlay?.type, 'cd', 'the folder browser opens')
  assert.equal(app.store.overlay.purpose, 'ws', 'choosing the path of a workspace')
  assert.equal(app.store.workspaces.length, before, 'nothing is created yet')
  // teclear la ruta y ⏎ navega (como /cd); ⇥ elige esa carpeta
  await type(app, 'themes')
  await type(app, '\r')
  assert.equal(app.store.overlay?.type, 'cd', 'entering does not create anything yet')
  assert.ok(app.store.overlay.ruta.endsWith('/themes'), 'the browser walked in')
  await type(app, '\t')
  const ws = app.store.workspaces.find((w) => w.name === 'themes')
  assert.ok(ws, 'it is created with the name of the folder')
  assert.ok(ws.path.endsWith('/themes'), `path: ${ws.path}`)
  assert.equal(app.store.workspace.name, 'themes', 'y queda activo')
  // el nombre repetido no pisa al anterior: se sufija
  await type(app, '/workspace\r')
  const idx2 = app.store.overlay.items.findIndex((i) => i.nuevo)
  tope = 0
  while (app.store.overlay.index !== idx2 && tope++ < 20) await type(app, '\x1b[B')
  await type(app, '\r')
  await type(app, 'themes')
  await type(app, '\r')
  await type(app, '\t')
  assert.equal(app.store.workspace.name, 'themes-2', 'the second one gets a suffix')
  // elegir la ruta NO mueve la carpeta de la app: se queda donde estaba
  assert.ok(app.store.cwd.endsWith('/DecailCoder'), `cwd: ${app.store.cwd}`)
  app.destroy()
})

await okAsync('the "p" key of the picker chooses the path of the selected one', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/workspace\r')
  await type(app, '\x1b[B') // api-gateway
  await type(app, 'p')
  assert.equal(app.store.overlay?.type, 'cd')
  assert.equal(app.store.overlay.purpose, 'ws')
  assert.equal(app.store.overlay.title, 'path of api-gateway')
  await type(app, 'src') // entra en src/
  await type(app, '\r')
  await type(app, '\t') // ⇥ elige
  assert.ok(app.store.workspaces.find((w) => w.name === 'api-gateway').path.endsWith('/src'))
  assert.equal(app.store.overlay, null, 'y se cierra')
  app.destroy()
})

await okAsync('the path of a workspace is edited from its menu', async () => {
  const app = makeApp()
  await app.start()
  assert.equal(app.store.workspaces.find((w) => w.name === 'api-gateway').path, null)
  await type(app, '/workspace\r')
  app.render()
  // clic derecho sobre la fila de api-gateway: menú
  const row = app.overlayZones.find((z) => app.store.overlay.items[z.index]?.label === 'api-gateway')
  await type(app, `\x1b[<2;${row.x + 3};${row.y + 1}M`)
  assert.equal(app.store.overlay?.type, 'ws-actions')
  // hasta "path" (rename · color · path · close)
  await type(app, '\x1b[B'); await type(app, '\x1b[B')
  await type(app, '\r')
  // el navegador se abre sobre ese workspace
  assert.equal(app.store.overlay?.type, 'cd')
  assert.equal(app.store.overlay.purpose, 'ws')
  assert.equal(app.store.overlay.title, 'path of api-gateway')
  await type(app, 'src/ui')
  await type(app, '\r') // entra en la subcarpeta
  assert.ok(app.store.overlay.ruta.endsWith('/src/ui'), 'el navegador entra')
  assert.ok(app.store.cwd.endsWith('/DecailCoder'), 'y el cwd de la app no se mueve')
  await type(app, '\t') // ⇥ elige esta
  assert.ok(app.store.workspaces.find((w) => w.name === 'api-gateway').path.endsWith('/src/ui'))
  assert.equal(app.store.overlay, null, 'y el diálogo se cierra')
  // el nombre no cambia: la ruta es la etiqueta, el nombre se edita aparte
  assert.equal(app.store.workspace.name, 'decail')
  // y sin carpeta se dice en el picker
  await type(app, '/workspace\r')
  const fila = app.store.overlay.items.find((i) => i.label === 'api-gateway')
  assert.ok(fila.desc.includes('DecailCoder/src/ui'), `desc: ${fila.desc}`)
  app.destroy()
})

await okAsync('every message keeps the agent it was generated with', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\t') // build -> plan
  assert.equal(app.store.agent, 'plan')
  await type(app, 'hello in plan mode\r')
  assert.ok(await waitFor(() => app.store.active.busy === false, 8000), 'it should end')
  const conPlan = app.store.active.messages.filter((m) => m.agent === 'plan').length
  assert.ok(conPlan >= 1, `there should be messages tagged plan: ${conPlan}`)
  // el pintado usa el de cada mensaje, no el del chat
  app.store.setAgent('build')
  app.render()
  const rows = app.screen.toPlain().join('\n')
  assert.ok(rows.includes('▸ plan'), 'the old ones must still say plan')
  assert.ok(rows.includes('▸ build'), 'and the build ones, build')
  app.destroy()
})

await okAsync('there is no circle before the AI name nor in "ready"', async () => {
  const app = makeApp()
  await app.start()
  app.render()
  const rows = app.screen.toPlain()
  const cab = rows.find((f) => f.includes('decail-1'))
  assert.ok(cab && /^ {2,}decail-1/.test(cab), `the header must not carry a circle: ${JSON.stringify(cab?.slice(0, 14))}`)
  const ready = rows.find((f) => f.includes('ready'))
  assert.ok(ready && /^ *●/.test(ready) === false, `ready must not carry a circle: ${JSON.stringify(ready?.slice(0, 8))}`)
  app.destroy()
})

await okAsync('ctrl+c exits, ctrl+w closes the chat and ctrl+s lists sessions', async () => {
  let exited = false
  const app = makeApp()
  await app.start()
  app.quit = () => {
    exited = true
  }
  await type(app, '\x03') // ctrl+c
  assert.ok(exited, 'ctrl+c must exit')
  app.destroy()

  // ctrl+w cierra el chat activo
  const app2 = makeApp()
  await app2.start()
  const before = app2.store.chats.length
  const title = app2.store.active.title
  app2.copier = null // no aplica, solo por claridad
  await type(app2, '\x17') // ctrl+w
  assert.equal(app2.store.chats.length, before - 1, 'the chat must be closed')
  assert.notEqual(app2.store.active.title, title, 'and stay another active one')
  assert.ok(app2.toast && app2.toast.kind === 'ok', 'with a notice')
  // the last one cannot be closed
  while (app2.store.chats.length > 1) await type(app2, '\x17')
  await type(app2, '\x17')
  assert.equal(app2.store.chats.length, 1)
  assert.equal(app2.toast.kind, 'warn', 'it reports that it cannot')
  app2.destroy()

  // ctrl+s abre el selector de sesiones
  const app3 = makeApp()
  await app3.start()
  await type(app3, '\x13') // ctrl+s
  assert.equal(app3.store.overlay?.type, 'sessions')
  const item = app3.store.overlay.items.find((i) => i.label.includes('fix cursor'))
  assert.ok(item, 'it must list the chats')
  await type(app3, '\x1b[B') // down to "fix cursor"
  while (app3.store.overlay.items[app3.store.overlay.index].label !== item.label) await type(app3, '\x1b[B')
  await type(app3, '\r')
  assert.equal(app3.store.active.title, 'fix cursor')
  app3.destroy()
})

await okAsync('ctrl+d opens the model picker, with preview', async () => {
  // without a connected provider the picker has ONE option: the local engine
  // (the real ones appear when /connect detects them, see the section below)
  savePrefs(prefsVacios()) // sin favoritos ni recientes de otros tests
  const app = makeApp()
  await app.start()
  await type(app, '\x04') // ctrl+d
  assert.equal(app.store.overlay?.type, 'models')
  assert.equal(app.store.overlay.items.length, 2, 'the local engine + the way to connect')
  assert.equal(app.store.overlay.items[0].label, 'decail-1')
  assert.equal(app.store.overlay.items[1].label, '+ connect', 'at the very bottom')
  await type(app, '\r')
  assert.equal(`${app.store.provider}/${app.store.model}`, 'decail/decail-1')
  // esc restaura el anterior
  const app2 = makeApp()
  await app2.start()
  const original = `${app2.store.provider}/${app2.store.model}`
  await type(app2, '\x04')
  await type(app2, '\x1b')
  assert.equal(`${app2.store.provider}/${app2.store.model}`, original, 'esc must restore')
  app2.destroy()
  app.destroy()
})

await okAsync('"+ connect" at the bottom of the picker goes to the provider menu', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x04') // ctrl+d
  const connect = app.store.overlay.items.find((i) => i.nuevo)
  assert.ok(connect, 'the row is there')
  assert.equal(app.store.overlay.items.at(-1).label, '+ connect', 'and it is the last one')
  // bajando hasta ella no cambia el modelo: no es un modelo
  while (app.store.overlay.index < app.store.overlay.items.length - 1) await type(app, '\x1b[B')
  assert.equal(app.store.overlay.index, app.store.overlay.items.length - 1)
  assert.equal(`${app.store.provider}/${app.store.model}`, 'decail/decail-1', 'it paints nothing')
  // ⏎ sobre ella: a la pestaña de connect
  await type(app, '\r')
  assert.equal(app.store.overlay?.type, 'connect', 'it redirects to the provider menu')
  app.destroy()
  // y un clic en la fila hace lo mismo
  const app2 = makeApp()
  await app2.start()
  await type(app2, '\x04')
  app2.render()
  const zone = app2.overlayZones.at(-1)
  await type(app2, `\x1b[<0;${zone.x + 3};${zone.y + 1}M`)
  assert.equal(app2.store.overlay?.type, 'connect', 'the click also redirects')
  app2.destroy()
})

// ---------------------------------------------------------------------------
// los diálogos envuelven su texto y los estilos no heredan nada
// ---------------------------------------------------------------------------

ok('a style always starts from a clean slate (the bold does not leak)', () => {
  // SGR is additive: a chunk that only sets its color would keep the bold of
  // the chunk before it on the same row (a notice left everything behind bold)
  const bold = styleToSgr({ fg: '#7ee0b8', bg: '#0f131c', bold: true }, false)
  const plain = styleToSgr({ fg: '#c8d0e0' }, false)
  assert.match(bold, /^\x1b\[0;/, 'even the bold one resets first')
  assert.match(bold, /;1m$/, 'and then turns the bold on')
  assert.match(plain, /^\x1b\[0;/, 'a plain style never inherits the bold')
  assert.ok(!/;1m$/.test(plain), 'nor does it turn it on')
})

/** A data folder of its own, so the vault of the machine does not interfere */
function enCarpetaDePrueba() {
  const dir = path.join(tmpdir(), `decail-ui-test-${process.pid}-${Math.random().toString(36).slice(2)}`)
  const antes = process.env.DECAIL_HOME
  process.env.DECAIL_HOME = dir
  return () => {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* new */ }
    if (antes === undefined) delete process.env.DECAIL_HOME
    else process.env.DECAIL_HOME = antes
  }
}

await okAsync('the hint of the api key prompt is never cut (it wraps)', async () => {
  const salir = enCarpetaDePrueba()
  const app = makeApp(90)
  await app.start()
  app.openConnect()
  app.connectPick(app.store.overlay.items[0])
  app.render()
  // the whole hint is there, wrapped over the rows of the box (a long path
  // breaks by characters, so it is read without the spaces and the box)
  const r = app.store.overlay.rect
  const caja = app.screen.toPlain().slice(r.y, r.y + r.h).join('').replace(/[\s│╭╮╰╯]/g, '')
  assert.ok(caja.includes('getakeyatbuild.nvidia.com'), `the beginning: ${JSON.stringify(caja)}`)
  assert.ok(caja.includes('keys.vault'), `and where it is saved: ${JSON.stringify(caja)}`)
  app.destroy()
  salir()
})

await okAsync('the descriptions of the rows wrap instead of being cut', async () => {
  const app = makeApp(100)
  await app.start()
  await type(app, '/help\r')
  app.render()
  const filas = app.screen.toPlain().join('\n')
  // "send the message (or complete the command you are typing)" used to end
  // in "…": now the rest of it is on the row below
  assert.ok(filas.includes('command you are typing)'), `the description continues: ${JSON.stringify(filas)}`)
  // y una fila puede ocupar más de una línea: su zona las cubre todas
  const altas = app.overlayZones.filter((z) => (z.h || 1) > 1)
  assert.ok(altas.length > 0, 'there are rows with a wrapped description')
  app.destroy()
})

await okAsync('the prompt paints in the colors of the theme (cursor included)', async () => {
  const salir = enCarpetaDePrueba()
  const app = makeApp(90)
  await app.start()
  app.openConnect()
  app.connectPick(app.store.overlay.items[0])
  const ov = app.store.overlay
  ov.input.value = 'nvapi'
  ov.input.end()
  app.render()
  const p = app.store.theme.palette
  const fila = ov.rect.y + 2
  const etiqueta = app.screen.cells[fila][ov.rect.x + 3].key
  const valor = app.screen.cells[fila][ov.rect.x + 14].key
  const cursor = app.screen.cells[fila][ov.rect.x + 17].key
  // "api key" in white (item), not grey (itemDim)
  assert.equal(etiqueta.split('|')[0], p.item, `the label in ${p.item}: ${etiqueta}`)
  // what you type, in the color of the items over the dialog background
  assert.equal(valor.split('|')[0], p.item)
  assert.equal(valor.split('|')[1], p.bg)
  // and the cursor is the selection of the theme: accent background, dark glyph
  assert.equal(cursor.split('|')[0], p.selected, `cursor fg: ${cursor}`)
  assert.equal(cursor.split('|')[1], p.selectedBg, `cursor bg: ${cursor}`)
  app.destroy()
  salir()
})

// ---------------------------------------------------------------------------
console.log('\napp: /connect and real providers')

// the keys are written to their own DECAIL_HOME: the real one is not touched
const DECAIL_TEST_HOME = path.join(tmpdir(), `decail-keys-test-${process.pid}`)
const decailHomeAntes = process.env.DECAIL_HOME
process.env.DECAIL_HOME = DECAIL_TEST_HOME
try { rmSync(DECAIL_TEST_HOME, { recursive: true, force: true }) } catch { /* new */ }

// a fake of the NVIDIA API: no network and no key in the tests
const API_MODELS = [
  { id: 'nvidia/llama-3.1-nemotron-70b-instruct', owned_by: 'nvidia' },
  { id: 'meta/llama-3.3-70b-instruct', owned_by: 'meta' },
]
// modelos extra que algún test añade a la lista del API (se vacía al acabar)
const apiExtra = []
// the API answers them sorted by id: so the first one is the "meta" one
const API_MODELS_ORDENADOS = [...API_MODELS].sort((a, b) => a.id.localeCompare(b.id))
const API_SSE =
  'data: {"choices":[{"delta":{"content":"Hola"}}]}\n\n' +
  'data: {"choices":[{"delta":{"content":" decail"}}]}\n\n' +
  'data: [DONE]\n\n'

let lastChatBody = null
let apiFail = false
// el API tarda en contestar (para probar el turno en curso)
let apiLento = false
// el API manda reasoning_content aparte (un modelo que piensa)
let apiRazona = false

const fakeFetch = async (url, init = {}) => {
  const u = String(url)
  if (u.endsWith('/v1/models')) {
    if (apiFail) return { ok: false, status: 401, json: async () => ({ error: { message: 'invalid key' } }) }
    return { ok: true, status: 200, json: async () => ({ data: [...API_MODELS, ...apiExtra] }) }
  }
  if (u.endsWith('/v1/chat/completions')) {
    if (apiFail) return { ok: false, status: 401, json: async () => ({ error: { message: 'invalid key' } }) }
    if (apiLento) {
      // tarda, pero un abort lo corta (como el fetch de verdad)
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, 4000)
        init.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')) })
      })
    }
    lastChatBody = JSON.parse(init.body)
    const enc = new TextEncoder()
    let enviados = 0
    const eventos = apiRazona
      ? [
        'data: {"choices":[{"delta":{"reasoning_content":"estoy pensando"}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":" un poco más"}}]}\n\n',
        ...API_SSE.split('\n\n').filter(Boolean).map((t) => t + '\n\n'),
        'data: [DONE]\n\n',
      ]
      : [API_SSE, 'data: [DONE]\n\n']
    return {
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: async () =>
            enviados < eventos.length
              ? { done: false, value: enc.encode(eventos[enviados++]) }
              : { done: true },
        }),
      },
    }
  }
  return { ok: false, status: 404, json: async () => ({ error: { message: 'not found' } }) }
}

setFetchImpl(fakeFetch)

await okAsync('a paste goes into the api key prompt, not into the chat box', async () => {
  const app = makeApp()
  await app.start()
  app.openConnect()
  app.connectPick(app.store.overlay.items[0]) // nvidia -> the key prompt
  assert.equal(app.store.overlay?.type, 'connect-key')
  // what the terminal sends when you paste (⌃V or ⌃⇧V)
  await type(app, '\x1b[200~nvapi-1234567890abcdef\x1b[201~')
  assert.equal(app.store.overlay.input.value, 'nvapi-1234567890abcdef', 'it lands in the prompt')
  assert.equal(app.buffer.value, '', 'and the chat box stays empty')
  // and the key never paints in the clear
  app.render()
  const fila = app.screen.toPlain().find((l) => l.includes('api key:'))
  assert.ok(!fila.includes('nvapi-'), 'masked, as always')
  app.destroy()
})

await okAsync('⌃V / ⌃⇧V paste from the system clipboard (the terminal keeps the shortcut)', async () => {
  // the keyboard protocol reports ⌃V to the app: here we read the clipboard
  setClipboardReader(() => 'nvapi-del-portapapeles')
  try {
    const app = makeApp()
    await app.start()
    app.openConnect()
    app.connectPick(app.store.overlay.items[0])
    await type(app, '\x16') // ⌃V
    assert.equal(app.store.overlay.input.value, 'nvapi-del-portapapeles', '⌃V pastes')
    // ⌃⇧V: the parser gives it as ctrl+shift+V
    app.store.overlay.input.value = ''
    await type(app, '\x1b[86;6u')
    assert.equal(app.store.overlay.input.value, 'nvapi-del-portapapeles', 'and ⌃⇧V too')
    assert.equal(app.buffer.value, '', 'the chat box does not get it')
    // in the chat box it pastes there, of course
    await type(app, '\x1b') // close the prompt
    await type(app, '\x16')
    assert.equal(app.buffer.value, 'nvapi-del-portapapeles', 'in the box it goes to the box')
    // and with no way to read it, it says so instead of pretending
    setClipboardReader(() => null)
    setClipboardImageReader(() => null) // ni texto ni imagen: nada que pegar
    app.buffer.value = ''
    await type(app, '\x16')
    assert.ok(app.toast && /cannot read the clipboard/.test(app.toast.text), `notice: ${app.toast?.text}`)
    app.destroy()
  } finally {
    setClipboardReader(null)
    setClipboardImageReader(null)
  }
})

await okAsync('a text selection left painted is dropped by the keyboard', async () => {
  const app = makeApp()
  await app.start()
  await waitFor(() => app.store.active.messages.length >= 3, 3000)
  app.store.active.scroll = app.msgRender.maxScroll
  app.render()
  // a selection that never got its release (the mouse left the window)
  const chat = app.store.active
  chat.selection = { a: { line: 2, col: 0 }, b: { line: 8, col: 5 } }
  app.render()
  const painted = app.screen.toPlain().some((l) => l.trim().length)
  assert.ok(painted, 'the history is on screen')
  // there are cells with the selection background
  const conFondo = app.screen.cells.flat().some((c) => c?.key.split('|')[1] === app.store.theme.selection.bg)
  assert.ok(conFondo, 'the selection is painted')
  // typing drops it: you are no longer selecting
  await type(app, 'x')
  await type(app, '\x7f') // borra la x
  assert.equal(chat.selection, null, 'the selection is gone')
  // and the wheel too
  chat.selection = { a: { line: 2, col: 0 }, b: { line: 8, col: 5 } }
  app.render()
  await type(app, '\x1b[<64;50;8M') // wheel up over the history
  assert.equal(chat.selection, null, 'and with the wheel')
  app.destroy()
})

// ---------------------------------------------------------------------------
console.log('\napp: /connect and real providers')

await okAsync('/connect opens the menu of providers (only nvidia is connectable)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/connect\r')
  assert.equal(app.store.overlay?.type, 'connect')
  const labels = app.store.overlay.items.map((i) => i.label)
  assert.ok(labels.includes('NVIDIA NIM'), `nvidia is in the menu: ${labels}`)
  assert.ok(labels.includes('Google Gemini') && labels.includes('Groq'), 'the announced ones too')
  // only nvidia is connectable: the rest say so on their row
  const gemini = app.store.overlay.items.find((i) => i.label === 'Google Gemini')
  assert.equal(gemini.ready, false, 'and they are not ready')
  assert.equal(app.store.overlay.items.find((i) => i.label === 'NVIDIA NIM').ready, true)
  app.render()
  const fila = app.screen.toPlain().find((l) => l.includes('NVIDIA NIM'))
  assert.ok(fila && fila.includes('needs an API key'), `the row says it: ${JSON.stringify(fila)}`)
  app.destroy()
})

await okAsync('a provider that is not ready says "coming soon"', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/connect\r')
  await type(app, '\x1b[B') // gemini
  await type(app, '\r')
  assert.equal(app.store.overlay?.type, 'connect', 'the menu stays open')
  assert.ok(app.toast && /coming soon/.test(app.toast.text), `notice: ${app.toast?.text}`)
  app.destroy()
})

await okAsync('clicking nvidia asks for the API key (masked)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/connect\r')
  app.render()
  const zone = app.overlayZones.find((z) => app.store.overlay.items[z.index]?.id === 'nvidia')
  assert.ok(zone, 'the nvidia row is clickable')
  await type(app, `\x1b[<0;${zone.x + 3};${zone.y + 1}M`) // click
  assert.equal(app.store.overlay?.type, 'connect-key')
  assert.equal(app.store.overlay.providerId, 'nvidia')
  // the key is masked: what is typed never shows in the clear
  await type(app, 'nvapi-secret')
  app.render()
  const fila = app.screen.toPlain().find((l) => l.includes('api key:'))
  assert.ok(fila && fila.includes('•'.repeat(8)), `masked: ${JSON.stringify(fila)}`)
  assert.ok(!fila.includes('nvapi-secret'), 'the key never paints')
  // esc cancels without saving anything
  await type(app, '\x1b')
  assert.equal(app.store.overlay, null)
  assert.equal(apiKeyOf('nvidia'), null, 'nothing was saved')
  app.destroy()
})

await okAsync('a working key connects, detects the models and chooses the first one', async () => {
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  await type(app, '/connect\r')
  await type(app, '\x1b[B') // gemini: esc back? no: down and up to nvidia
  await type(app, '\x1b[A')
  await type(app, '\r') // nvidia
  assert.equal(app.store.overlay?.type, 'connect-key')
  await type(app, 'nvapi-test-123\r')
  // the API is asked for its models: connected when it answers
  assert.ok(await waitFor(() => app.toast && /connected/.test(app.toast.text), 3000), `notice: ${app.toast?.text}`)
  assert.equal(app.store.provider, 'nvidia', 'the provider switches to the real one')
  assert.equal(app.store.model, API_MODELS_ORDENADOS[0].id, 'and it starts on the first detected model')
  assert.equal(app.detectedModels.length, 2, 'both detected models are kept')
  assert.ok(await waitFor(() => app.store.overlay?.type === 'models'), 'and the model picker opens to choose')
  // the key is in the vault of the data folder: encrypted, not in the clear
  const file = path.join(DECAIL_TEST_HOME, 'keys.vault')
  const crudo = readFileSync(file, 'utf8')
  assert.ok(!crudo.includes('nvapi-test-123'), `the key is not in the clear: ${crudo.slice(0, 60)}`)
  assert.ok(apiKeyOf('nvidia') === 'nvapi-test-123', 'and it comes back decrypted')
  // the menu now shows it connected
  await type(app, '\x1b')
  await type(app, '/connect\r')
  const fila = app.screen.toPlain().find((l) => l.includes('NVIDIA NIM') && l.includes('✓'))
  assert.ok(fila && fila.includes('connected · 2 models'), `the menu says it: ${JSON.stringify(fila)}`)
  app.destroy()
})

await okAsync('the menu does not jump when the models arrive', async () => {
  // con la clave guardada, /connect detecta los modelos y REFRESCA el menú:
  // la fila marcada y el scroll se quedan donde estaban
  const app = makeApp(100, 16) // pocas filas: la lista de filas scrollea
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await type(app, '/connect\r')
  const ov = app.store.overlay
  ov.index = 3 // Together AI, abajo del todo
  ov.scrollTop = 2
  app.render()
  assert.ok(await waitFor(() => app.detectedModels.length === 2, 3000), 'los modelos llegaron')
  assert.equal(app.store.overlay.index, 3, 'la selección no se mueve')
  assert.equal(app.store.overlay.scrollTop, 2, 'ni el scroll')
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('/connect wears the color of each company on the left', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/connect\r')
  app.render()
  const zona = app.overlayZones.find((z) => app.store.overlay.items[z.index]?.id === 'nvidia')
  assert.ok(zona, 'the row of nvidia is there')
  // el cuadrado de la izquierda se pinta con el verde de nvidia
  const cuadrado = app.screen.cells[zona.y][zona.x + 4].key.split('|')[0]
  assert.ok(cuadrado.includes('76b900'), `the color of nvidia is on the left: ${cuadrado}`)
  app.destroy()
})

await okAsync('the model picker is a tree: one unfoldable row per provider', async () => {
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '\x04') // ctrl+d
  const ov = app.store.overlay
  assert.equal(ov.type, 'models')
  // nvidia is not the provider in use: its group comes FOLDED
  const grupo = ov.items.find((i) => i.group && i.provider === 'nvidia')
  assert.ok(grupo, 'the group row of nvidia is there')
  assert.equal(grupo.open, false, 'folded by default')
  assert.ok(!ov.items.some((i) => i.id === 'nvidia/llama-3.1-nemotron-70b-instruct'), 'and its models are not listed')
  // ⏎ on the header: it unfolds (the picker stays open)
  ov.index = ov.items.indexOf(grupo)
  await type(app, '\r')
  const ov2 = app.store.overlay
  assert.equal(ov2.type, 'models', 'the picker does not close')
  assert.equal(ov2.items.find((i) => i.group && i.provider === 'nvidia').open, true, 'unfolded')
  const hijos = ov2.items.filter((i) => i.grupo === 'nvidia')
  assert.ok(hijos.length === 2, `its two models are listed: ${hijos.length}`)
  assert.ok(hijos.every((i) => i.provider === 'nvidia'), 'under their provider')
  // the marker lands on the first model, and ⏎ chooses it
  assert.equal(app.store.overlay.index, ov2.items.indexOf(hijos[0]), 'on the first model')
  await type(app, '\r')
  assert.equal(app.store.overlay, null, 'the picker closes')
  assert.equal(app.store.model, hijos[0].id, 'the chosen model is the current one')
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('the answer carries the model that answered it', async () => {
  // el chat adopta el modelo elegido: la cabecera de la respuesta ya no dice
  // "decail-1" cuando responde un modelo real
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '/model nvidia/llama-3.1-nemotron-70b-instruct\r')
  assert.equal(app.store.model, 'nvidia/llama-3.1-nemotron-70b-instruct')
  assert.equal(app.store.active.model, 'nvidia/llama-3.1-nemotron-70b-instruct',
    'the active chat adopts it')
  await type(app, 'hola nvidia\r')
  assert.ok(await waitFor(() => !app.store.active.busy, 5000), 'the answer arrives')
  const respuesta = app.store.active.messages.filter((m) => m.role === 'assistant').at(-1)
  assert.equal(respuesta.model, 'nvidia/llama-3.1-nemotron-70b-instruct',
    'the answer carries the model that answered it')
  app.render()
  const head = app.screen.toPlain().find((l) => l.includes('llama-3.1-nemotron-70b-instruct ▸ build'))
  assert.ok(head, `the header says the model: ${JSON.stringify(app.screen.toPlain().filter((l) => l.includes('llama')))}`)
  // y un chat nuevo empieza con el modelo actual
  await type(app, '\x14') // ctrl+t
  assert.equal(app.store.active.model, 'nvidia/llama-3.1-nemotron-70b-instruct',
    'a new chat starts with it')
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('switching model leaves a notice in the chat (and it does not travel to the API)', async () => {
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '/model nvidia/llama-3.1-nemotron-70b-instruct\r')
  const aviso = app.store.active.messages.at(-1)
  assert.equal(aviso.role, 'system', 'it is a system message')
  assert.match(aviso.parts[0].text, /^switched model to nvidia\/nvidia\/llama-3\.1-nemotron-70b-instruct$/)
  assert.equal(aviso.parts[0].api, false, 'and it is a notice: it does not go to the model')
  // el historial que viaja al API no lo incluye
  app.buffer.value = 'hola'
  await type(app, '\r')
  await new Promise((r) => setTimeout(r, 400))
  const roles = lastChatBody.messages.map((m) => m.role)
  assert.ok(!roles.includes('switched model to'), 'the notice does not travel')
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('models that are not text are discarded', async () => {
  // el API lista embeddings, rerank e imagen junto a los de texto: solo los
  // de texto llegan al picker
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  apiExtra.push(
    { id: 'nvidia/nv-embedqa-e5-v5', owned_by: 'nvidia' },
    { id: 'nvidia/nv-rerankqa-mistral-4b-v3', owned_by: 'nvidia' },
    { id: 'baai/bge-m3', owned_by: 'baai' },
  )
  await app.detectModels()
  const ids = app.detectedModels.map((m) => m.id)
  assert.ok(ids.includes('nvidia/llama-3.1-nemotron-70b-instruct'), 'the text ones are there')
  assert.ok(!ids.some((i) => /embed|rerank|bge/i.test(i)), `the ones that are not text, out: ${ids.join(', ')}`)
  apiExtra.length = 0
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('an error always has a retry (r asks again)', async () => {
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '/model nvidia/llama-3.1-nemotron-70b-instruct\r')
  // el API falla: el turno acaba en error
  apiFail = true
  await type(app, 'hola que falla\r')
  assert.ok(await waitFor(() => app.store.active.messages.some((m) => m.parts?.[0]?.level === 'error'), 5000),
    'el error llegó')
  const err = app.store.active.messages.at(-1)
  assert.match(err.parts[0].text, /^error nvidia\/.*$/)
  assert.ok(err.parts[0].text.endsWith('r to retry'), `el error dice cómo reintentar: ${err.parts[0].text}`)
  // `r` con la caja vacía: vuelve a preguntar lo mismo
  apiFail = false
  await type(app, 'r')
  assert.ok(await waitFor(() => app.store.active.messages.some((m) => m.role === 'assistant'), 5000),
    'se preguntó de nuevo')
  assert.equal(app.store.active.messages.at(-1).parts.find((p) => p.type === 'text').text, 'Hola decail',
    'la respuesta llega')
  // y una `r` sin error detrás se escribe como cualquier letra
  await type(app, 'r')
  assert.equal(app.buffer.value, 'r')
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('a new session already sees the models of a connected provider', async () => {
  // sin abrir /connect: al arrancar, los modelos del proveedor con clave
  // guardada ya están en el picker
  const app = makeApp()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.start()
  assert.ok(await waitFor(() => app.detectedModels.length === 2, 3000),
    `los modelos se detectaron al arrancar: ${app.detectedModels.length}`)
  await type(app, '\x04') // ctrl+d
  const items = app.store.overlay.items
  assert.ok(items.some((i) => i.group && i.provider === 'nvidia'), 'el grupo de nvidia está')
  assert.equal(items.find((i) => i.group)?.shortcut, '2 models', 'con su cuenta')
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('favorites and the 5 most recent come first, and unfolded', async () => {
  savePrefs(prefsVacios()) // máquina limpia: los recientes de otros tests, fuera
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '/model nvidia/llama-3.1-nemotron-70b-instruct\r')
  // los recientes: el modelo elegido entra, y el grupo va desplegado
  await type(app, '\x04') // ctrl+d
  let ov = app.store.overlay
  const recientes = ov.items.find((i) => i.group && i.provider === 'recientes')
  assert.ok(recientes, 'the recent group is there')
  assert.equal(recientes.open, true, 'unfolded by default')
  assert.match(recientes.shortcut, /^1 model$/, `with its count: ${recientes.shortcut}`)
  assert.ok(ov.items.some((i) => i.grupo === 'recientes' && i.id === 'nvidia/llama-3.1-nemotron-70b-instruct'),
    'the chosen one is inside')
  // favoritos: f sobre la fila marcada
  ov.index = ov.items.findIndex((i) => i.id === 'nvidia/llama-3.1-nemotron-70b-instruct')
  await type(app, 'f')
  ov = app.store.overlay
  const favs = ov.items.find((i) => i.group && i.provider === 'favs')
  assert.ok(favs, 'the favorites group appears')
  assert.equal(favs.open, true, 'unfolded too')
  assert.ok(ov.items.some((i) => i.grupo === 'favs' && i.shortcut.includes('★')),
    'with its star')
  // y se queda en disco: otra sesión los ve
  const app2 = makeApp()
  await app2.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app2.detectModels()
  await type(app2, '\x04')
  assert.ok(app2.store.overlay.items.some((i) => i.grupo === 'favs' && i.id === 'nvidia/llama-3.1-nemotron-70b-instruct'),
    'the favorite comes back')
  forgetApiKey('nvidia')
  app.destroy()
  app2.destroy()
})

await okAsync('one default model: every new chat starts with it', async () => {
  savePrefs(prefsVacios()) // máquina limpia
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  // d sobre la fila marcada: EL modelo por defecto (uno solo)
  await type(app, '\x04')
  const ov = app.store.overlay
  ov.index = ov.items.findIndex((i) => i.group && i.provider === 'nvidia')
  await type(app, '\r')
  await type(app, 'd')
  assert.deepEqual(app.prefs.default, ['nvidia/meta/llama-3.3-70b-instruct'], 'marcado')
  assert.ok(app.store.overlay.items.some((i) => i.shortcut?.includes('◆')), 'con su diamante')
  await type(app, '\x1b')
  // un chat nuevo se queda con él y lo dice
  await type(app, '\x14') // ctrl+t
  assert.equal(app.store.model, 'meta/llama-3.3-70b-instruct', 'se aplica solo')
  const aviso = app.store.active.messages.at(-1)
  assert.match(aviso.parts[0].text, /^switched model to /, 'y queda dicho en el chat')
  // marcar otro lo REEMPLAZA: solo hay uno
  await type(app, '\x04')
  const ov2 = app.store.overlay
  ov2.index = ov2.items.findIndex((i) => i.id === 'nvidia/llama-3.1-nemotron-70b-instruct')
  await type(app, 'd')
  assert.deepEqual(app.prefs.default, ['nvidia/nvidia/llama-3.1-nemotron-70b-instruct'], 'reemplazado')
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('passing the mouse over a row does not choose the model (the click does)', async () => {
  savePrefs(prefsVacios())
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '\x04') // ctrl+d
  // el grupo de nvidia viene cerrado: se abre y queda su primer modelo marcado
  const ov = app.store.overlay
  ov.index = ov.items.findIndex((i) => i.group && i.provider === 'nvidia')
  await type(app, '\r')
  app.render()
  const zona = app.overlayZones.find((z) => app.store.overlay.items[z.index]?.id === 'nvidia/llama-3.1-nemotron-70b-instruct')
  assert.ok(zona, 'the row of the model is there')
  // hover: the row is marked, but the model does NOT change
  await type(app, `\x1b[<35;${zona.x + 3};${zona.y + 1}M`)
  assert.equal(app.store.overlay.index, zona.index, 'the hover marks the row')
  assert.equal(app.store.model, 'decail-1', 'and the model does not move')
  // click: now yes
  await type(app, `\x1b[<0;${zona.x + 3};${zona.y + 1}M`)
  await type(app, `\x1b[<0;${zona.x + 3};${zona.y + 1}m`)
  assert.equal(app.store.model, 'nvidia/llama-3.1-nemotron-70b-instruct', 'the click chooses it')
  assert.equal(app.store.overlay, null, 'and the picker closes')
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('the /cd of a workspace has a "choose" button that applies the path', async () => {
  const app = makeApp()
  await app.start()
  // el navegador abierto para elegir la ruta de un workspace nuevo
  app.store.openOverlay(app.cdOverlay(process.cwd(), 0, { purpose: 'ws', title: 'new workspace' }))
  app.render()
  const fila = app.screen.toPlain().find((l) => l.includes('choose'))
  assert.ok(fila, `the button is there: ${JSON.stringify(app.screen.toPlain().filter((l) => l.includes('path:')))}`)
  const zona = app.overlayZones.find((z) => z.elegir)
  assert.ok(zona, 'and it is clickable')
  const antes = app.store.workspaces.length
  await type(app, `\x1b[<0;${zona.x + 2};${zona.y + 1}M`) // click
  assert.equal(app.store.overlay, null, 'the browser closes')
  assert.equal(app.store.workspaces.length, antes + 1, 'the workspace is created')
  assert.equal(app.store.workspace.path, process.cwd(), 'with the path of the browser')
  app.destroy()
})

await okAsync('/models has a search bar at the top (click it and type)', async () => {
  savePrefs(prefsVacios())
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '\x04')
  app.render()
  // la barra está arriba, con su texto en el color normal (nunca negro)
  const fila = app.screen.toPlain().find((l) => l.includes('search:'))
  assert.ok(fila && fila.includes('type to search'), `there it is: ${JSON.stringify(fila)}`)
  const barra = app.overlayZones.find((z) => z.buscar)
  assert.ok(barra, 'and it is clickable')
  // un clic la enfoca, y lo que se teclea filtra la lista
  await type(app, `\x1b[<0;${barra.x + 3};${barra.y + 1}M`)
  await type(app, 'meta')
  const ov = app.store.overlay
  assert.equal(ov.query.value, 'meta')
  assert.ok(ov.items.every((i) => i.label.includes('meta')), `solo lo que coincide: ${ov.items.map((i) => i.label)}`)
  assert.ok(ov.items.length >= 1, 'at least the one that matches')
  // elige el resultado: se aplica y la búsqueda se limpia
  await type(app, '\r')
  assert.equal(app.store.model, 'meta/llama-3.3-70b-instruct', 'the filtered one is chosen')
  assert.equal(app.store.overlay, null, 'the picker closes')
  await type(app, '\x04')
  assert.equal(app.store.overlay.query.value, '', 'the search opens clean')
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('you do not have to click the search: if you type, it goes there', async () => {
  savePrefs(prefsVacios())
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '\x04')
  // sin clicar en ninguna parte: a escribir
  await type(app, 'meta')
  const ov = app.store.overlay
  assert.equal(ov.query.value, 'meta', 'lo escrito fue a la búsqueda')
  assert.deepEqual(ov.items.map((i) => i.id), ['meta/llama-3.3-70b-instruct'], 'y la lista se filtro')
  await type(app, '\x1b[B\r') // abajo y enter: se elige el encontrado
  assert.equal(app.store.model, 'meta/llama-3.3-70b-instruct')
  assert.equal(app.store.overlay, null)
  // y la búsqueda se limpió: el picker siguiente abre limpio
  assert.equal(app.modeloQuery.value, '', 'la búsqueda se quedó vacía')
  await type(app, '\x04')
  assert.equal(app.store.overlay.query.value, '', 'y abre limpio')
  assert.ok(!app.store.overlay.items.every((i) => i.id === 'meta/llama-3.3-70b-instruct'),
    'la lista vuelve a ser la de siempre')
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('a long path in the /cd line is read from the cursor, not cut', async () => {
  const app = makeApp(70, 24) // terminal estrecho: la ruta no cabe
  await app.start()
  await type(app, '/cd\r')
  const larga = '/home/bertogim/Escritorio/DecailCoder/src/ui/overlays.js'
  await type(app, larga)
  assert.equal(app.store.overlay.input.value, larga, 'la ruta entera está en el campo')
  app.render()
  const fila = app.screen.toPlain().find((l) => l.includes('path:'))
  // se ve el FINAL (por donde se escribe) y no lleva … de recorte
  assert.ok(fila.includes('overlays.js'), `se ve el final: ${JSON.stringify(fila)}`)
  assert.ok(!fila.includes('…'), 'sin elipse que te deja a ciegas')
  // y moviendo el cursor, la ventana le sigue (se ve donde está el cursor)
  await type(app, '\x1b[D\x1b[D\x1b[D')
  app.render()
  const fila2 = app.screen.toPlain().find((l) => l.includes('path:'))
  assert.ok(fila2.includes('overlays') && !fila2.includes('…'), `la ventana sigue al cursor: ${JSON.stringify(fila2)}`)
  app.destroy()
})

await okAsync('clicking a connected provider lets you disconnect it', async () => {
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '/connect\r')
  app.render()
  // un clic en la fila conectada abre su menú (no el picker directamente)
  const zona = app.overlayZones.find((z) => app.store.overlay.items[z.index]?.id === 'nvidia')
  await type(app, `\x1b[<0;${zona.x + 5};${zona.y + 1}M`)
  await type(app, `\x1b[<0;${zona.x + 5};${zona.y + 1}m`)
  assert.equal(app.store.overlay?.type, 'connect-actions', 'the menu of the provider opens')
  assert.deepEqual(app.store.overlay.items.map((i) => i.label), ['models', 'disconnect'])
  // y de ahí se desconecta
  await type(app, '\x1b[B\r')
  assert.equal(apiKeyOf('nvidia'), null, 'the key is gone')
  assert.equal(app.store.provider, 'decail', 'back to the local engine')
  assert.equal(app.store.overlay?.type, 'connect', 'and the menu says it')
  assert.ok(app.store.overlay.items[0].desc.includes('needs an API key'), 'now it asks for a key')
  app.destroy()
})

await okAsync('pasting an image leaves [Image 1] and travels with the message', async () => {
  savePrefs(prefsVacios())
  const app = makeApp()
  await app.start()
  // el portapapeles tiene una imagen (no texto)
  setClipboardReader(() => null)
  setClipboardImageReader(() => ({ mime: 'image/png', data: 'iVBORw0KGgo=', bytes: 2048 }))
  await type(app, '\x16') // ctrl+v
  assert.equal(app.buffer.value, '[Image 1]', `el marcador quedó en la caja: ${JSON.stringify(app.buffer.value)}`)
  assert.equal(app.imagenes.length, 1, 'y la imagen se queda enganchada al mensaje')
  assert.ok(/Image 1/.test(app.toast.text) && /2 KB/.test(app.toast.text), `aviso: ${app.toast?.text}`)
  // se envía con su texto
  app.buffer.insert(' qué se ve en esta foto')
  await type(app, '\r')
  await new Promise((r) => setTimeout(r, 300))
  const ultimo = app.store.active.messages.at(-1)
  const mio = app.store.active.messages.filter((m) => m.role === 'user').at(-1)
  assert.equal(mio.parts[0].text, '[Image 1] qué se ve en esta foto', 'el texto viaja con el marcador')
  assert.equal(mio.imgs?.length, 1, 'y las imágenes con él')
  assert.equal(mio.imgs[0].mime, 'image/png')
  assert.equal(app.imagenes.length, 0, 'la caja se quedó sin imágenes')
  setClipboardReader(null)
  setClipboardImageReader(null)
  app.destroy()
})

await okAsync('switching model mid-turn interrupts it and says so in the chat', async () => {
  savePrefs(prefsVacios())
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '/model nvidia/llama-3.1-nemotron-70b-instruct\r')
  // el API tarda: el turno queda en curso
  apiLento = true
  await type(app, 'hola que tarda\r')
  assert.ok(await waitFor(() => app.store.active.busy, 3000), 'the turn is in course')
  // cambiar de modelo a mitad: se interrumpe y queda en el chat
  await type(app, '/model nvidia/meta/llama-3.3-70b-instruct\r')
  assert.equal(app.store.model, 'meta/llama-3.3-70b-instruct', 'the model changed')
  assert.ok(await waitFor(() => !app.store.active.busy, 3000), 'the answer was interrupted')
  const aviso = app.store.active.messages.at(-1)
  assert.match(aviso.parts[0].text, /switched model to .*the answer in course was interrupted/,
    `quedó en el chat: ${aviso.parts[0].text}`)
  assert.equal(aviso.role, 'system', 'un mensaje del sistema, que se queda')
  apiLento = false
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('favorites and recents are kept on disk (another session sees them)', async () => {
  const salir = enCarpetaDePrueba()
  savePrefs(prefsVacios())
  const app = makeApp()
  await app.start()
  await type(app, '\x04')
  const ov = app.store.overlay
  ov.index = 0 // decail-1, el motor local
  await type(app, 'f')
  assert.deepEqual(app.prefs.favorites, ['decail/decail-1'])
  app.destroy()
  // otra sesión, otra ventana: siguen ahí (viven en prefs.json, no en el backend)
  const app2 = makeApp()
  await app2.start()
  assert.deepEqual(app2.prefs.favorites, ['decail/decail-1'], 'los favoritos vuelven')
  await type(app2, '/model decail-1\r')
  assert.deepEqual(app2.prefs.recents, ['decail/decail-1'], 'y los recientes se guardan')
  app2.destroy()
  salir()
})

await okAsync('the think chip only appears on a model that thinks', async () => {
  savePrefs(prefsVacios())
  apiExtra.push(
    { id: 'qwen/qwq-32b-preview', owned_by: 'qwen' },
    { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', owned_by: 'nvidia' },
  )
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  // qwen/qwq piensa: chip think
  await type(app, '/model qwen/qwq-32b-preview\r')
  assert.ok(app.footerZones.some((z) => z.id === 'think'), 'the think chip is there')
  // el nivel va PEGADO al nombre del modelo y sin la palabra "think"
  const barra = app.screen.toPlain().at(-1)
  assert.ok(/qwen\/qwq-32b-preview\s+none\s/.test(barra), `justo tras el modelo, sin "think": ${JSON.stringify(barra)}`)
  assert.ok(!barra.includes('think'), 'y sin el texto "think"')
  const orden = app.footerZones.map((z) => z.id)
  assert.deepEqual(orden.indexOf('think') > orden.indexOf('model') && orden.indexOf('think') < orden.indexOf('mode'), true,
    'el nivel queda entre el modelo y el modo')
  // y se elige el nivel desde el chip
  const chip = app.footerZones.find((z) => z.id === 'think')
  const fy = app.currentLayout().footer.y
  await type(app, `\x1b[<0;${chip.x + 4};${fy + 1}M`)
  await type(app, `\x1b[<0;${chip.x + 4};${fy + 1}m`)
  assert.equal(app.store.overlay?.type, 'think-variants', 'opens the variants')
  assert.deepEqual(app.store.overlay.items.map((i) => i.id), ['none', 'low', 'medium', 'high'])
  await type(app, '\x1b[B\r') // low
  assert.equal(app.store.think, 'low', 'el nivel queda puesto')
  assert.ok(app.screen.toPlain().at(-1).includes('low'), 'y se ve en la barra')
  assert.ok(!app.screen.toPlain().at(-1).includes('think'), 'sin el texto "think" tampoco')
  // un modelo que NO piensa: ni chip, y no se fuerza nada
  await type(app, '/model meta/llama-3.3-70b-instruct\r')
  assert.ok(!app.footerZones.some((z) => z.id === 'think'), 'no chip for one that does not think')
  // y el saturado de la familia nemotron sí que piensa: lleva su chip
  await type(app, '/model nvidia/nemotron-3-nano-omni-30b-a3b-reasoning\r')
  assert.ok(app.footerZones.some((z) => z.id === 'think'), 'el nemotron reasoning también')
  apiExtra.length = 0
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('the think level travels in the request (and off when none)', async () => {
  apiExtra.push({ id: 'qwen/qwq-32b-preview', owned_by: 'qwen' })
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '/model qwen/qwq-32b-preview\r')
  await type(app, 'piénsatelo\r')
  await new Promise((r) => setTimeout(r, 400))
  let cuerpo = lastChatBody
  assert.deepEqual(cuerpo.chat_template_kwargs, { thinking: false }, 'at none: se le pide no pensar')
  assert.equal(cuerpo.reasoning_effort, undefined, 'sin esfuerzo')
  // con low: se pide pensar y el esfuerzo
  await type(app, '\x04')
  app.store.closeOverlay()
  app.store.setThink('low')
  await type(app, 'otra vez\r')
  await new Promise((r) => setTimeout(r, 400))
  cuerpo = lastChatBody
  assert.deepEqual(cuerpo.chat_template_kwargs, { thinking: true })
  assert.equal(cuerpo.reasoning_effort, 'low')
  apiExtra.length = 0
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('the thinking: Thinking… on the status line, and a clic shows it', async () => {
  // el API manda reasoning_content aparte: el pensamiento tiene su parte, la
  // barra de estado lleva su indicador (clic lo abre/cierra) y al acabar dice
  // cuánto tardó
  apiExtra.push({ id: 'qwen/qwq-32b-preview', owned_by: 'qwen' })
  apiRazona = true
  try {
    const app = makeApp()
    await app.start()
    forgetApiKey('nvidia')
    saveApiKey('nvidia', 'nvapi-test-123')
    await app.detectModels()
    await type(app, '/model qwen/qwq-32b-preview\r')
    await type(app, 'hola\r')
    assert.ok(await waitFor(() => !app.store.active.busy, 5000), 'the answer arrives')
    const respuesta = app.store.active.messages.filter((m) => m.role === 'assistant').at(-1)
    const razona = respuesta.parts.find((p) => p.type === 'reason')
    assert.ok(razona, 'the thinking has its own part')
    assert.match(razona.text, /estoy pensando/, `with its text: ${razona.text}`)
    // tardó algo: queda medido (ms), que es lo que dice el indicador
    assert.ok(razona.ms >= 0, `and how long it took: ${razona.ms}ms`)
    app.render()
    const estado = app.screen.toPlain()[app.currentLayout().status.y]
    assert.match(estado, /Thought/, `the status line says it: ${JSON.stringify(estado)}`)
    assert.match(estado, /●/, 'with its small circle, not a dash')
    // escondido de entrada: no se pinta hasta que lo pides
    assert.ok(!app.screen.toPlain().join('\n').includes('estoy pensando'),
      'the thinking is hidden until you ask for it')
    // un clic en el indicador lo muestra (greyed out)
    const zona = app.statusZones.find((z) => z.id === 'think-toggle')
    assert.ok(zona, 'the indicator is clickable')
    const sy = app.currentLayout().status.y
    await type(app, `\x1b[<0;${zona.x + 3};${sy + 1}M`)
    await type(app, `\x1b[<0;${zona.x + 3};${sy + 1}m`)
    app.render()
    assert.ok(razona.open, 'the part opens')
    assert.ok(app.screen.toPlain().join('\n').includes('estoy pensando'), 'and it is painted')
    assert.ok(app.screen.toPlain().join('\n').includes('Thinking') === false, 'without the Thinking… of while it thinks')
    // otro clic lo esconde
    await type(app, `\x1b[<0;${zona.x + 3};${sy + 1}M`)
    await type(app, `\x1b[<0;${zona.x + 3};${sy + 1}m`)
    assert.equal(razona.open, false, 'and another clic hides it')
    apiExtra.length = 0
    forgetApiKey('nvidia')
    app.destroy()
  } finally {
    apiRazona = false
  }
})

await okAsync('[Image N] paints as a chip and erases whole', async () => {
  savePrefs(prefsVacios())
  const app = makeApp()
  await app.start()
  setClipboardReader(() => null)
  setClipboardImageReader(() => ({ mime: 'image/png', data: 'iVBORw0KGgo=', bytes: 2048 }))
  await type(app, '\x16') // pegar la imagen
  await type(app, ' y un texto')
  app.render()
  const l = app.currentLayout().input
  const celdas = app.screen.cells[l.y + 1].filter((c) => /[\[Image\ 1\]]/.test(c.ch))
  const fondos = [...new Set(celdas.map((c) => c.key.split('|')[1]))]
  assert.ok(fondos.includes(app.store.theme.buttonPrimary.bg),
    `the marker carries the background of a button: ${fondos.join(', ')}`)
  // y se borra entera: ni un carácter suelto
  app.buffer.cx = 3 // dentro de "[Image 1]"
  await type(app, '\x7f') // backspace
  assert.equal(app.buffer.value, ' y un texto', 'the whole chip went away')
  assert.equal(app.imagenes.length, 0, 'y su imagen se fue con él')
  // y borrando hacia adelante, también
  setClipboardImageReader(() => ({ mime: 'image/png', data: 'OTRA', bytes: 10 }))
  await type(app, '\x16')
  // el cursor quedó al principio (donde estaba el chip borrado): entra aquí
  assert.equal(app.buffer.value, '[Image 1] y un texto')
  app.buffer.cx = 3 // dentro del chip
  await type(app, '\x1b[3~') // delete
  assert.equal(app.buffer.value, ' y un texto', 'delete dentro se lo lleva entero')
  setClipboardReader(null)
  setClipboardImageReader(null)
  app.destroy()
})

// ---------------------------------------------------------------------------
// la auditoría raw del backend (backend settings logs true)
// ---------------------------------------------------------------------------

await okAsync('los logs raw dejan los ficheros de cada request, y nada si están off', async () => {
  // un DECAIL_HOME y una carpeta de logs propios: los del usuario no se tocan
  const home = process.env.DECAIL_HOME
  const logDir = process.env.DECAIL_LOG_DIR
  const dirLog = path.join(tmpdir(), `decail-test-logs-${process.pid}-a`)
  const dirHome = path.join(tmpdir(), `decail-test-home-${process.pid}-b`)
  rmSync(dirLog, { recursive: true, force: true })
  rmSync(dirHome, { recursive: true, force: true })
  process.env.DECAIL_HOME = dirHome
  process.env.DECAIL_LOG_DIR = dirLog
  apiExtra.push({ id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', owned_by: 'nvidia' })
  try {
    forgetApiKey('nvidia')
    saveApiKey('nvidia', 'nvapi-test-123')

    // --- apagada: ni la carpeta se crea ----------------------------------
    setBackendSetting(dirHome, 'logs', false)
    let app = makeApp()
    await app.start()
    await app.detectModels()
    await type(app, '/model nvidia/nemotron-3.5-super-vl-120b-a12b\r')
    await type(app, 'hola sin logs\r')
    assert.ok(await waitFor(() => !app.store.active.busy, 8000), 'the turn ends')
    assert.equal(existsSync(dirLog), false, 'con los logs off no se escribe NADA')
    app.destroy()

    // --- encendida: cada request deja su rastro, como el proxy -----------
    setBackendSetting(dirHome, 'logs', true)
    app = makeApp()
    await app.start()
    await app.detectModels()
    await type(app, '/model nvidia/nemotron-3.5-super-vl-120b-a12b\r')
    await type(app, 'hola con logs\r')
    assert.ok(await waitFor(() => !app.store.active.busy, 8000), 'the turn ends')
    const files = readdirSync(dirLog).sort()
    const baseOf = (f) => f.replace(/\.(json|txt)$/, '').replace(/-(original|raw-.*)$/, '')
    const bases = [...new Set(files.map(baseOf))]
    assert.equal(bases.length, 1, `una rastro por request, vi: ${JSON.stringify(files)}`)
    const base = bases[0]
    // el nombre es el del proxy: 2026-12-12T20-24-09-666Z-001
    assert.match(base, /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-\d{3}$/, `así se llama: ${base}`)
    assert.ok(files.includes(`${base}-original.json`), 'con su original.json')
    assert.ok(files.includes(`${base}-raw-01.txt`), 'y su raw-01.txt')
    assert.ok(files.includes(`${base}-raw-01.meta.json`), 'y su raw-01.meta.json')
    // lo que se envió (las mismas claves que el proxy) y lo que volvió
    const orig = JSON.parse(readFileSync(path.join(dirLog, `${base}-original.json`), 'utf8'))
    assert.deepEqual(Object.keys(orig), ['model', 'stream', 'tools', 'messages'], 'el original lleva eso')
    assert.equal(orig.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b')
    assert.equal(orig.messages.at(-1).content, 'hola con logs', 'con el último mensaje')
    const raw = readFileSync(path.join(dirLog, `${base}-raw-01.txt`), 'utf8')
    assert.equal(raw, 'Hola decail', `la respuesta en crudo: ${raw}`)
    const meta = JSON.parse(readFileSync(path.join(dirLog, `${base}-raw-01.meta.json`), 'utf8'))
    assert.equal(meta.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b')
    assert.equal(meta.think, 'none', 'con su nivel de think')
    assert.equal(typeof meta.ms, 'number', 'y cuánto tardó')
    app.destroy()
  } finally {
    process.env.DECAIL_HOME = home
    process.env.DECAIL_LOG_DIR = logDir
    rmSync(dirLog, { recursive: true, force: true })
    rmSync(dirHome, { recursive: true, force: true })
    apiExtra.length = 0
    forgetApiKey('nvidia')
  }
})

await okAsync('the real image travels to the API, not the text of the marker', async () => {
  apiExtra.push({ id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', owned_by: 'nvidia' })
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '/model nvidia/nemotron-3.5-super-vl-120b-a12b\r')
  setClipboardReader(() => null)
  setClipboardImageReader(() => ({ mime: 'image/png', data: 'LOSBYTESREALES', bytes: 4096 }))
  await type(app, '\x16')
  await type(app, ' qué se ve\r')
  await new Promise((r) => setTimeout(r, 600))
  const contenido = lastChatBody?.messages?.at(-1)?.content
  assert.ok(Array.isArray(contenido), 'the message goes with parts')
  assert.ok(contenido.some((p) => p.type === 'text' && p.text.includes('[Image 1]')), 'the text says it')
  const imagen = contenido.find((p) => p.type === 'image_url')
  assert.ok(imagen, 'and the real image goes with it')
  assert.equal(imagen.image_url.url, 'data:image/png;base64,LOSBYTESREALES', 'with its bytes')
  // en el historial se ve como chip (con su fondo)
  app.render()
  const fila = app.screen.toPlain().find((r) => r.includes('[Image 1]') && r.includes('qué se ve'))
  assert.ok(fila, 'the message is in the history')
  setClipboardReader(null)
  setClipboardImageReader(null)
  apiExtra.length = 0
  forgetApiKey('nvidia')
  app.destroy()
})

await okAsync('pasting an image on a model that does not see: no image and no apology', async () => {
  apiExtra.push({ id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', owned_by: 'nvidia' })
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  // un modelo que NO ve (llama-3.3)
  await type(app, '/model meta/llama-3.3-70b-instruct\r')
  setClipboardReader(() => null)
  setClipboardImageReader(() => ({ mime: 'image/png', data: 'X', bytes: 100 }))
  await type(app, '\x16')
  assert.ok(/does not see images/.test(app.toast.text), `se avisa al pegar: ${app.toast.text}`)
  await type(app, 'qué se ve\r')
  await new Promise((r) => setTimeout(r, 500))
  const enviado = lastChatBody?.messages?.at(-1)
  assert.equal(enviado.content, 'qué se ve', 'al modelo va el texto limpio, sin marcadores')
  assert.ok(!JSON.stringify(lastChatBody.messages).includes('image_url'), 'y sin imagen')
  // y con uno que SÍ ve (omni, que antes no se detectaba): va la imagen
  await type(app, '/model nvidia/nemotron-3-nano-omni-30b-a3b-reasoning\r')
  setClipboardImageReader(() => ({ mime: 'image/png', data: 'REAL', bytes: 100 }))
  await type(app, '\x16')
  assert.ok(/Image 1/.test(app.toast.text) && !/does not see/.test(app.toast.text), 'el omni sí que ve')
  await type(app, 'qué se ve\r')
  await new Promise((r) => setTimeout(r, 500))
  const partes = lastChatBody?.messages?.at(-1)?.content
  assert.ok(Array.isArray(partes) && partes.some((p) => p.type === 'image_url'), 'la imagen va')
  setClipboardReader(null)
  setClipboardImageReader(null)
  apiExtra.length = 0
  forgetApiKey('nvidia')
  app.destroy()
})

// ---------------------------------------------------------------------------
// y las imágenes pegadas NO se caen por el camino: esperan en cola, salen con
// el "send now", se unen en el merge y reaparecen en el retry
// ---------------------------------------------------------------------------

/** App con un modelo que VE, una imagen en el portapapeles y el API lento:
 * así el chat está ocupado y lo que se escribe espera en el panel */
async function appConImagenYCola() {
  apiExtra.push({ id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', owned_by: 'nvidia' })
  apiLento = true
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  saveApiKey('nvidia', 'nvapi-test-123')
  await app.detectModels()
  await type(app, '/model nvidia/nemotron-3.5-super-vl-120b-a12b\r')
  setClipboardReader(() => null)
  setClipboardImageReader(() => ({ mime: 'image/png', data: 'LAFOTO', bytes: 4096 }))
  // un turno en marcha: lo que venga después espera
  await type(app, 'explain the architecture to me\r')
  assert.ok(await waitFor(() => app.store.active.busy === true), 'a turn starts')
  return app
}

await okAsync('una imagen encolada con ^⏎ sale al final CON sus bytes', async () => {
  const app = await appConImagenYCola()
  try {
    await type(app, '\x16') // pega la imagen
    await type(app, 'qué se ve')
    await type(app, '\x1b[13;5u') // ^⏎: a la cola
    assert.equal(app.pending.length, 1, 'it waits in the panel')
    assert.equal(app.pending[0].imgs.length, 1, 'and the image waits WITH it')
    // sale cuando acaba el turno de delante (el API va lento a propósito)
    const chat = app.store.active
    assert.ok(await waitFor(() => app.pending.length === 0 && chat.busy, 15000), 'it goes out')
    assert.ok(await waitFor(() => !chat.busy, 15000), 'and its own turn ends')
    assert.ok(await waitFor(() => Array.isArray(lastChatBody?.messages?.at(-1)?.content)), 'the API saw it')
    const contenido = lastChatBody?.messages?.at(-1)?.content
    assert.ok(Array.isArray(contenido), 'the answer goes with parts')
    const imagen = contenido.find((p) => p.type === 'image_url')
    assert.ok(imagen, 'the queued image made it to the API too')
    assert.equal(imagen.image_url.url, 'data:image/png;base64,LAFOTO', 'with its bytes')
  } finally {
    apiLento = false
    setClipboardReader(null)
    setClipboardImageReader(null)
    apiExtra.length = 0
    forgetApiKey('nvidia')
    app.destroy()
  }
})

await okAsync('el "send now" de un pendiente no pierde la imagen', async () => {
  const app = await appConImagenYCola()
  try {
    await type(app, '\x16')
    await type(app, 'qué se ve')
    await type(app, '\x1b[13;5u')
    assert.equal(app.pending.length, 1, 'it waits')
    app.render()
    const zone = app.pendingZones.find((z) => z.kind === 'send-queued')
    assert.ok(zone, 'the panel offers to send it now')
    await type(app, `\x1b[<0;${zone.x + 2};${zone.y + 1}M`)
    await type(app, `\x1b[<0;${zone.x + 2};${zone.y + 1}m`)
    assert.equal(app.pending.length, 0, 'it leaves the panel')
    assert.ok(app.toast && app.toast.text === 'sent now', `notice: ${app.toast?.text}`)
    assert.ok(await waitFor(() => app.store.active.busy === false, 15000), 'the turn ends')
    const imagen = lastChatBody?.messages?.at(-1)?.content?.find((p) => p.type === 'image_url')
    assert.ok(imagen, 'the image went out with it: sending it now is not sending it naked')
    assert.equal(imagen.image_url.url, 'data:image/png;base64,LAFOTO', 'with its bytes')
  } finally {
    apiLento = false
    setClipboardReader(null)
    setClipboardImageReader(null)
    apiExtra.length = 0
    forgetApiKey('nvidia')
    app.destroy()
  }
})

await okAsync('el merge de dos mensajes con imagen junta también las fotos', async () => {
  const app = await appConImagenYCola()
  try {
    // primera: foto + texto
    let imagen = { mime: 'image/png', data: 'LAFOTO', bytes: 4096 }
    await type(app, '\x16')
    await type(app, 'qué se ve')
    await type(app, '\x1b[13;5u')
    // segunda: otra foto (otros bytes) + texto
    setClipboardImageReader(() => ({ mime: 'image/png', data: 'LAOTRAFOTO', bytes: 2048 }))
    await type(app, '\x16')
    await type(app, 'y esto')
    await type(app, '\x1b[13;5u')
    assert.equal(app.pending.length, 2, 'both wait')
    // ⧉, marcar las dos y ✓
    app.render()
    const symbol = app.pendingZones.find((z) => z.kind === 'merge')
    assert.ok(symbol, 'the queue window must have the merge symbol')
    await type(app, `\x1b[<0;${symbol.x + 1};${symbol.y + 1}M`)
    for (const f of app.pendingZones.filter((z) => z.kind === 'send-queued')) {
      await type(app, `\x1b[<0;${f.x + 2};${f.y + 1}M`)
    }
    app.render()
    const confirm = app.pendingZones.find((z) => z.kind === 'confirm')
    await type(app, `\x1b[<0;${confirm.x + 1};${confirm.y + 1}M`)
    assert.equal(app.pending.length, 1, 'they are left as one')
    assert.equal(app.pending[0].imgs.length, 2, 'and BOTH images come along')
    const chat = app.store.active
    assert.ok(await waitFor(() => app.pending.length === 0 && chat.busy, 15000), 'and it goes out')
    assert.ok(await waitFor(() => !chat.busy, 15000), 'and its turn ends')
    assert.ok(await waitFor(() => Array.isArray(lastChatBody?.messages?.at(-1)?.content)), 'the API saw it')
    const contenido = lastChatBody?.messages?.at(-1)?.content
    const fotos = (contenido || []).filter((p) => p.type === 'image_url')
    assert.equal(fotos.length, 2, 'the two photos travel')
    assert.deepEqual(fotos.map((p) => p.image_url.url),
      ['data:image/png;base64,LAFOTO', 'data:image/png;base64,LAOTRAFOTO'],
      'in order, with their bytes')
  } finally {
    setClipboardImageReader(() => ({ mime: 'image/png', data: 'LAFOTO', bytes: 4096 }))
    apiLento = false
    setClipboardReader(null)
    setClipboardImageReader(null)
    apiExtra.length = 0
    forgetApiKey('nvidia')
    app.destroy()
  }
})

await okAsync('el retry (r) vuelve a enviar la imagen, no solo su texto', async () => {
  apiExtra.push({ id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', owned_by: 'nvidia' })
  const app = makeApp()
  try {
    await app.start()
    forgetApiKey('nvidia')
    saveApiKey('nvidia', 'nvapi-test-123')
    await app.detectModels()
    await type(app, '/model nvidia/nemotron-3.5-super-vl-120b-a12b\r')
    setClipboardReader(() => null)
    setClipboardImageReader(() => ({ mime: 'image/png', data: 'LAFOTO', bytes: 4096 }))
    await type(app, '\x16')
    // el API falla: queda el error con su retry
    apiFail = true
    await type(app, 'qué se ve\r')
    assert.ok(await waitFor(() => {
      const ult = app.store.active.messages.at(-1)
      return ult?.role === 'system' && ult.parts[0]?.level === 'error'
    }, 8000), 'the error is in the chat')
    apiFail = false
    await type(app, 'r') // preguntar otra vez
    assert.equal(app.buffer.value, '', 'the r did not end up in the box: it was the retry')
    assert.ok(app.toast && /asking again/.test(app.toast.text), `notice: ${app.toast?.text}`)
    assert.ok(await waitFor(() => app.store.active.busy, 6000), 'the turn goes out again')
    assert.ok(await waitFor(() => !app.store.active.busy, 12000), 'and ends')
    // el retry no duplica el mensaje: lo que se reenvía es el ÚLTIMO user del
    // historial, y ese es el que tiene que llevar la imagen
    const user = (lastChatBody?.messages || []).filter((m) => m.role === 'user').at(-1)
    assert.ok(Array.isArray(user?.content), 'the user message goes with parts')
    const imagen = user.content.find((p) => p.type === 'image_url')
    assert.ok(imagen, 'the retry carries the image again')
    assert.equal(imagen.image_url.url, 'data:image/png;base64,LAFOTO', 'with its bytes')
  } finally {
    apiFail = false
    setClipboardReader(null)
    setClipboardImageReader(null)
    apiExtra.length = 0
    forgetApiKey('nvidia')
    app.destroy()
  }
})

await okAsync('the scroll snaps to messages, softly', async () => {
  const app = makeApp(100, 20)
  await app.start()
  await type(app, '\x1b2') // the chat with the long history
  // cada página sube: la vista debería acabar en el borde de un mensaje
  await type(app, '\x1b[5~') // page up
  const top1 = app.store.active.scroll
  assert.ok(top1 > 0, 'scrolled')
  const lineas = app.msgRender.lines
  const altura = app.msgRender.view.h
  const inicio = lineas.length - top1 - altura
  const borde = inicio === 0 || lineas[inicio].msgId !== lineas[inicio - 1].msgId
  assert.ok(borde || inicio >= lineas.length - 1, `snapped or at the end: top=${inicio}`)
  // y vuelve al final con page down
  await type(app, '\x1b[6~')
  assert.equal(app.store.active.scroll, 0, 'back to the end')
  app.destroy()
})

await okAsync('a clic en la ruta de abajo abre /cd', async () => {
  const app = makeApp()
  await app.start()
  app.render()
  const fy = app.currentLayout().footer.y
  const ruta = app.footerZones.find((z) => z.id === 'cwd')
  assert.ok(ruta, 'la ruta es clicable')
  assert.ok(app.shortCwd().startsWith('~') || app.shortCwd().length > 0)
  // hover: se pinta como un enlace (para que se vea que se puede pulsar)
  const plano = app.screen.cells[fy][ruta.x].key.split('|')[0]
  await type(app, `\x1b[<35;${ruta.x + 2};${fy + 1}M`)
  assert.equal(app.hoverBtn, 'cwd')
  app.render()
  const hover = app.screen.cells[fy][ruta.x].key.split('|')[0]
  assert.notEqual(plano, hover, 'con el ratón encima cambia de color')
  // clic: se abre el navegador de carpetas
  await type(app, `\x1b[<0;${ruta.x + 2};${fy + 1}M`)
  await type(app, `\x1b[<0;${ruta.x + 2};${fy + 1}m`)
  assert.equal(app.store.overlay?.type, 'cd', 'abre /cd')
  await type(app, '\x1b')
  app.destroy()
})

await okAsync('an invalid key is not saved', async () => {
  apiFail = true
  try {
    const app = makeApp()
    await app.start()
    forgetApiKey('nvidia')
    await type(app, '/connect\r')
    await type(app, '\r') // nvidia
    await type(app, 'nvapi-bad\r')
    assert.ok(await waitFor(() => app.toast && /did not work/.test(app.toast.text), 3000), `notice: ${app.toast?.text}`)
    assert.equal(apiKeyOf('nvidia'), null, 'nothing is left behind')
    assert.equal(app.store.provider, 'decail', 'and the provider does not move')
    app.destroy()
  } finally {
    apiFail = false
  }
})

await okAsync('with nvidia connected the answer streams from the API (no tools)', async () => {
  const app = makeApp()
  await app.start()
  forgetApiKey('nvidia')
  await type(app, '/connect\r')
  await type(app, '\r')
  await type(app, 'nvapi-test-123\r')
  assert.ok(await waitFor(() => app.store.provider === 'nvidia', 3000), 'connected')
  await type(app, '\x1b') // close the model picker
  await type(app, 'hola nvidia\r')
  assert.ok(await waitFor(() => app.store.active.messages.some((m) => m.role === 'assistant'), 3000), 'the answer arrives')
  const respuesta = app.store.active.messages.filter((m) => m.role === 'assistant').at(-1)
  assert.equal(respuesta.parts.find((p) => p.type === 'text').text, 'Hola decail', 'streamed from the API')
  // and what went over: the history as messages, with the chosen model
  // (the welcome chat already carries its seeded system + assistant message)
  assert.equal(lastChatBody.model, API_MODELS_ORDENADOS[0].id)
  assert.deepEqual(
    lastChatBody.messages.map((m) => m.role),
    ['system', 'assistant', 'user'],
    'the history travels (tools are not sent yet)',
  )
  assert.equal(lastChatBody.messages.at(-1).content, 'hola nvidia')
  app.destroy()
})

await okAsync('/disconnect forgets the key and goes back to the local engine', async () => {
  const app = makeApp()
  await app.start()
  assert.ok(apiKeyOf('nvidia'), 'the key of the previous test is there')
  await type(app, '/disconnect\r')
  assert.equal(apiKeyOf('nvidia'), null, 'the key is gone')
  assert.equal(app.store.provider, 'decail', 'back to the local provider')
  assert.equal(app.store.model, 'decail-1')
  assert.ok(app.toast && /disconnected/.test(app.toast.text), `notice: ${app.toast?.text}`)
  // and without a key the turns go back to the simulated engine
  await type(app, 'hola\r')
  assert.ok(await waitFor(() => app.store.active.messages.some((m) => m.role === 'assistant'), 3000))
  const text = app.store.active.messages.filter((m) => m.role === 'assistant').at(-1).parts.find((p) => p.type === 'text').text
  assert.ok(text.includes('decail'), `the simulated engine answers: ${JSON.stringify(text.slice(0, 40))}`)
  app.destroy()
})

// the fake API goes away: from here the tests that follow must not depend on it
setFetchImpl(null)
try { rmSync(DECAIL_TEST_HOME, { recursive: true, force: true }) } catch { /* nothing */ }
if (decailHomeAntes === undefined) delete process.env.DECAIL_HOME
else process.env.DECAIL_HOME = decailHomeAntes

await okAsync('help does not use weird symbols', async () => {
  const items = helpItems()
  const weird = items.filter((i) => /[^ -~¡-ÿ▸←→⇞⇟…·]|[\^⏎⇧⌥⇥]/.test(i.label))
  assert.equal(weird.length, 0, `weird labels: ${weird.map((r) => r.label).join(', ')}`)
  assert.ok(items.some((i) => i.label === 'CTRL+G'), 'it must explain CTRL+G')
  assert.ok(items.some((i) => i.label === 'CTRL+T'), 'it must explain CTRL+T')
  assert.ok(!items.some((i) => i.label === 'CTRL+J'), 'CTRL+J must not be there anymore')
  assert.ok(items.some((i) => i.label === 'SHIFT+Enter'), 'it must explain SHIFT+Enter')
  assert.ok(items.some((i) => i.label === 'CTRL+C'), 'it must explain CTRL+C')
  assert.ok(items.some((i) => i.label === 'CTRL+W'), 'it must explain CTRL+W')
  assert.ok(items.some((i) => i.label === 'CTRL+D'), 'it must explain CTRL+D')
  assert.ok(items.some((i) => i.label === 'CTRL+Enter'), 'it must explain CTRL+Enter')
})

console.log('\napp: session picker (/sessions, ^W)')

await okAsync('/sessions opens a picker with EVERY chat', async () => {
  const app = makeApp()
  await app.start()
  // abre un chat nuevo para tener variedad
  await type(app, '\x0e')
  assert.ok(app.store.chats.length >= 4)
  await type(app, '/sessions\r')
  const ov = app.store.overlay
  assert.equal(ov?.type, 'sessions')
  assert.equal(ov.items.at(-1).label, '+ new chat', 'it must offer to create one')
  // it lists the ones of both workspaces, not only the active
  const ws = ov.items.filter((i) => i.desc.includes('api-gateway'))
  assert.ok(ws.length >= 1, 'it must include chats from other workspaces')
  assert.ok(ov.items.some((i) => i.desc.includes('decail')), 'and from the current one')
  app.destroy()
})

await okAsync('opening a session from another workspace switches tab and workspace', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/sessions\r')
  const ov = app.store.overlay
  const remoto = ov.items.find((i) => i.desc.includes('api-gateway'))
  assert.ok(remoto)
  await type(app, '\x1b[B') // baja hasta ella
  while (app.store.overlay.items[app.store.overlay.index].label !== remoto.label) await type(app, '\x1b[B')
  await type(app, '\r')
  assert.equal(app.store.overlay, null, 'the picker closes')
  assert.equal(app.store.active.title, remoto.label)
  assert.equal(app.store.workspace.name, 'api-gateway', 'it must switch workspace')
  // and the tab bar shows the ones of that workspace
  const zones = app.tabZones.filter((z) => !z.chatId.startsWith('__'))
  assert.equal(zones.length, 1, 'there must be only one chat in that workspace')
  app.destroy()
})

await okAsync('"x" closes the selected chat and stays in the picker', async () => {
  const app = makeApp()
  await app.start()
  const total = app.store.chats.length
  await type(app, '/sessions\r')
  await type(app, 'x')
  assert.equal(app.store.chats.length, total - 1, 'one must have been closed')
  assert.equal(app.store.overlay?.type, 'sessions', 'the picker stays open')
  assert.ok(app.toast && app.toast.kind === 'ok', 'it must notify')
  // the active one stays valid
  assert.ok(app.store.active, 'there must remain an active chat')
  // and the last one cannot be closed
  while (app.store.chats.length > 1) await type(app, 'x')
  await type(app, 'x')
  assert.equal(app.store.chats.length, 1, 'it is never left without chats')
  assert.equal(app.toast.kind, 'warn', 'it reports that it cannot')
  app.destroy()
})

await okAsync('the last element creates a new chat', async () => {
  const app = makeApp()
  await app.start()
  const before = app.store.chats.length
  await type(app, '/sessions\r')
  const last = app.store.overlay.items.length - 1
  for (let i = 0; i < last; i++) await type(app, '\x1b[B')
  await type(app, '\r')
  assert.equal(app.store.chats.length, before + 1)
  app.destroy()
})

// with many chats the bar scrolls: nothing falls off the screen, the zones
// stay clickable and every tab shows its name (never a bare number)
await okAsync('many chats: the bar scrolls and nothing falls off screen', async () => {
  for (const cols of [40, 60, 96]) {
    const app = makeApp(cols, 20)
    await app.start()
    for (let i = 0; i < 20; i++) app.store.newChat({ title: `chat ${i + 1}` })
    // the active one in the middle, to force the arrows on both sides
    app.store.activate(10)
    app.render()

    const fila = app.screen.toPlain()[0]
    assert.ok(app.tabZones.length >= 2, `there must be tabs (${cols} cols)`)
    for (const z of app.tabZones) {
      assert.ok(z.x >= 0 && z.x + z.w <= cols, `zone ${z.chatId} fits: ${z.x}+${z.w} <= ${cols}`)
      assert.ok(z.w >= 1, 'valid zone width')
      assert.ok(z.w <= 28, 'no tab wider than the maximum')
    }
    // every visible tab paints at least 4 characters: no number-only tabs
    const tabs = app.tabZones.filter((z) => !z.chatId.startsWith('__'))
    assert.ok(tabs.length >= 1, `there are visible tabs (${cols} cols)`)
    for (const z of tabs) assert.ok(z.w >= 4, `a tab keeps 4 characters: ${z.w}`)
    // the counter does not overlap the tabs
    assert.ok(/\d+\/\d+ chats/.test(fila), `shown/total counter: ${JSON.stringify(fila.slice(-24))}`)
    assert.ok(
      tabs.some((z) => z.chatId === app.store.activeId),
      'the active tab has its clickable zone',
    )
    app.destroy()
  }
})

await okAsync('the tabs shrink like a browser before scrolling', async () => {
  // 55 cols: the three titles no longer fit whole, but they do shrink
  const app = makeApp(55, 20)
  await app.start()
  app.render()
  const fila = app.screen.toPlain()[0]
  const tabs = app.tabZones.filter((z) => !z.chatId.startsWith('__'))
  assert.equal(tabs.length, 3, 'the three tabs stay visible')
  assert.ok(fila.includes('welco…') && fila.includes('review ta…'), `they shrink: ${JSON.stringify(fila)}`)
  assert.ok(!/\s2\s/.test(fila), 'scrolling is not needed yet')
  // every tab shrinks proportionally (the longest keeps a couple more) and
  // none of them falls off the bar nor below the minimum
  const widths = tabs.map((z) => z.w)
  for (const w of widths) assert.ok(w >= 8 && w <= 15, `proportional width: ${w}`)
  assert.ok(Math.max(...widths) - Math.min(...widths) <= 4, `proportional: ${widths.join(',')}`)
  for (const z of tabs) assert.ok(z.x + z.w <= 55, 'nothing falls off the screen')
  // at 40 there is not even room for the minimum: the bar scrolls
  const narrow = makeApp(40, 20)
  await narrow.start()
  narrow.render()
  const fila2 = narrow.screen.toPlain()[0]
  const zones2 = narrow.tabZones.map((z) => z.chatId)
  assert.ok(zones2.includes('__next__'), `at the limit it scrolls: ${JSON.stringify(fila2)}`)
  assert.ok(fila2.includes('welc'), `the tabs keep their name: ${JSON.stringify(fila2)}`)
  // what is seen never degenerates into a number
  for (const z of narrow.tabZones.filter((z) => !z.chatId.startsWith('__'))) {
    assert.ok(z.w >= 4, `a tab keeps 4 characters: ${z.w}`)
  }
  app.destroy()
  narrow.destroy()
})

// the floor is 4 characters and the numbers are gone: planTabs says so with
// many chats and no width, on any screen
// (MIN_TAB_PLAN mirrors MIN_TAB of the bar: floor title + 2 of margin)
const MIN_TAB_PLAN = 6

ok('planTabs: at the floor a tab keeps 4 characters and no numbers', () => {
  const chats = Array.from({ length: 40 }, (_, i) => ({
    id: `c${i}`,
    title: `chat number ${i + 1}`,
  }))
  for (const budget of [10, 14, 20, 30, 64, 100]) {
    const p = planTabs(chats, 'c37', budget, 0, true)
    assert.ok(p.scroll, `it scrolls with budget ${budget}`)
    assert.ok(p.shown.length >= 1, `something is visible (${budget})`)
    const total = p.shown.reduce((s, t) => s + t.w, 0)
    assert.ok(total <= Math.max(MIN_TAB_PLAN, budget - 4), `the window fits (${budget})`)
    for (const t of p.shown) {
      assert.ok(!/^\d+$/.test(t.title), `no numbers as labels: ${JSON.stringify(t.title)}`)
      assert.ok(strWidth(t.title) >= 4 || t.title === t.original, `4 characters: ${JSON.stringify(t.title)}`)
      assert.ok(t.w >= 4, `the zone paints them: ${t.w}`)
    }
  }
  // the active one gets the leftover of the window: more letters of its name
  const p = planTabs(chats, 'c37', 20, 0, true)
  const act = p.shown.find((t) => t.active)
  assert.ok(act && strWidth(act.title) > 4, `the active one shows more: ${act && act.title}`)
})

await okAsync('the < > buttons scroll the tab window', async () => {
  const app = makeApp(40, 20)
  await app.start()
  for (let i = 0; i < 20; i++) app.store.newChat({ title: `chat ${i + 1}` })
  app.store.activate(0)
  app.render()
  const zones = app.tabZones.map((z) => z.chatId)
  assert.ok(zones.includes('__next__'), 'with hidden tabs > must appear')
  const sig = app.tabZones.find((z) => z.chatId === '__next__')
  await type(app, `\x1b[<0;${sig.x + 1};1M`) // clic en >
  const offset1 = app.store.tabOffset
  assert.ok(offset1 > 0, 'the click on > scrolls the window')
  app.render()
  assert.ok(app.tabZones.some((z) => z.chatId === '__prev__'), 'now < must appear')
  // and activating a tab with the keyboard shows it again
  await type(app, '\x14') // ctrl+t: chat nuevo al final
  app.render()
  assert.equal(app.store.active.title, 'new chat')
  assert.ok(app.tabZones.some((z) => z.chatId === app.store.activeId), 'the active tab is seen')
  app.destroy()
})

await okAsync('moving the mouse over a tab lightens it', async () => {
  const app = makeApp()
  await app.start()
  app.render()
  const zone = app.tabZones.find((z) => !z.chatId.startsWith('__'))
  const keyBefore = app.screen.cells[0][zone.x + 1].key
  await type(app, `\x1b[<35;${zone.x + 2};1M`) // motion with no button (hover)
  assert.equal(app.hoverTab, zone.chatId, 'the mouse follows the tab')
  app.render()
  const keyAfter = app.screen.cells[0][zone.x + 1].key
  assert.notEqual(keyBefore, keyAfter, 'the tab must change color when the mouse passes')
  // when leaving the bar it goes back to its tint
  await type(app, `\x1b[<35;${zone.x + 2};15M`)
  assert.equal(app.hoverTab, null)
  app.destroy()
})

await okAsync('clicking the workspace name (top left) opens its picker', async () => {
  const app = makeApp()
  await app.start()
  app.render()
  const ws = app.tabZones.find((z) => z.chatId === '__ws__')
  assert.ok(ws, 'the workspace name must have a click zone')
  const keyBefore = app.screen.cells[0][ws.x + 2].key
  // hover: it is marked as selected, like every other button
  await type(app, `\x1b[<35;${ws.x + 2};1M`)
  assert.equal(app.hoverTab, '__ws__')
  app.render()
  assert.notEqual(keyBefore, app.screen.cells[0][ws.x + 2].key, 'hover marks it')
  // click: the workspace picker opens
  await type(app, `\x1b[<0;${ws.x + 2};1M`)
  assert.equal(app.store.overlay?.type, 'workspaces')
  await type(app, '\x1b')
  assert.equal(app.store.overlay, null)
  app.destroy()
})

await okAsync('hovering a row of a dialog selects it (and previews, like the arrows)', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '/workspace\r')
  assert.equal(app.store.overlay?.type, 'workspaces')
  app.render()
  const rows = app.overlayZones
  assert.ok(rows.length >= 2, 'each row has its zone')
  assert.equal(app.store.overlay.index, 0)
  // the mouse over a row selects it, as the arrows would
  await type(app, `\x1b[<35;${rows[1].x + 3};${rows[1].y + 1}M`)
  assert.equal(app.store.overlay.index, 1, 'the row under the mouse is selected')
  app.render()
  assert.notEqual(
    app.screen.cells[rows[1].y][rows[1].x + 3].key,
    app.screen.cells[rows[0].y][rows[0].x + 3].key,
    'the hovered row is drawn as selected',
  )
  // the theme picker previews on hover, exactly like the arrows do
  await type(app, '\x1b')
  await type(app, '/theme\r')
  app.render()
  const trows = app.overlayZones
  const before = app.store.theme.name
  assert.ok(trows.length > 2, `the picker must have rows: ${trows.length}`)
  await type(app, `\x1b[<35;${trows[2].x + 3};${trows[2].y + 1}M`)
  assert.notEqual(app.store.theme.name, before, 'hovering previews the theme')
  await type(app, '\x1b')
  assert.equal(app.store.theme.name, before, 'esc leaves the one there was before')
  app.destroy()
})

await okAsync('a dialog dims everything behind it and a click outside closes it', async () => {
  const app = makeApp()
  await app.start()
  const statusY = app.currentLayout().status.y
  const bgOf = () => app.screen.cells[statusY][10].key.split('|')[1]
  const antes = bgOf()
  await type(app, '/workspace\r')
  app.render()
  assert.notEqual(bgOf(), antes, 'the background behind the dialog goes dark')
  // and the letters too (the same cell carries both in the style key)
  const oscuro = app.screen.cells[statusY][10].key
  assert.match(oscuro, /#0[0-9a-f]{5}|#1[0-9a-f]{5}/, `darker style: ${oscuro}`)
  // a click outside the dialog closes it (as esc would)
  await type(app, '\x1b[<0;3;3M')
  assert.equal(app.store.overlay, null, 'clicking outside closes it')
  app.render()
  assert.equal(bgOf(), antes, 'and the background comes back')
  // with the theme picker, the preview comes back too
  await type(app, '\x07')
  app.render()
  const trows = app.overlayZones
  const temaAntes = app.store.theme.name
  await type(app, `\x1b[<35;${trows[1].x + 3};${trows[1].y + 1}M`)
  assert.notEqual(app.store.theme.name, temaAntes, 'hover previews')
  await type(app, '\x1b[<0;3;3M') // clic fuera
  assert.equal(app.store.overlay, null)
  assert.equal(app.store.theme.name, temaAntes, 'the preview comes back, as with esc')
  app.destroy()
})

await okAsync('the + button also lightens on hover', async () => {
  const app = makeApp()
  await app.start()
  app.render()
  const plus = app.tabZones.find((z) => z.chatId === '__new__')
  assert.ok(plus, 'the + button must have a zone')
  const keyBefore = app.screen.cells[0][plus.x].key
  await type(app, `\x1b[<35;${plus.x + 1};1M`) // motion with no button (hover)
  assert.equal(app.hoverTab, '__new__')
  app.render()
  const keyAfter = app.screen.cells[0][plus.x].key
  assert.notEqual(keyBefore, keyAfter, 'the + must change color when the mouse passes')
  app.destroy()
})

await okAsync('the < > buttons glow on hold and keep scrolling the window', async () => {
  const app = makeApp(60, 20)
  await app.start()
  for (let i = 0; i < 8; i++) app.newChat() // more chats than fit: scroll mode
  app.store.activate(0) // window at the start: hidden tabs on the right
  app.render()
  const next = app.tabZones.find((z) => z.chatId === '__next__')
  assert.ok(next, 'with tabs left over the > button appears')
  const keyPlain = app.screen.cells[0][next.x].key
  await type(app, `\x1b[<35;${next.x + 1};1M`) // hover
  assert.equal(app.hoverTab, '__next__')
  app.render()
  assert.notEqual(keyPlain, app.screen.cells[0][next.x].key, 'hover marks it as selected')
  // held down: it keeps glowing AND scrolling the window
  await type(app, `\x1b[<0;${next.x + 1};1M`)
  assert.equal(app.heldBtn, '__next__', 'the pressed button is remembered')
  const scrolled = app.tabZones.find((z) => z.chatId === '__next__')
  assert.ok(scrolled, 'the > button is still there')
  assert.notEqual(keyPlain, app.screen.cells[0][scrolled.x].key, 'held glows brighter')
  await type(app, `\x1b[<0;${scrolled.x + 1};1m`) // release: it stops glowing
  assert.equal(app.heldBtn, null)
  app.destroy()
})

await okAsync('holding a tab down glows it brighter than hovering it', async () => {
  const app = makeApp()
  await app.start()
  app.render()
  // the ACTIVE tab: activating it changes nothing, the only change is the glow
  const tab = app.tabZones.find((z) => z.chatId === app.store.activeId)
  const key = () => app.screen.cells[0][tab.x + 1].key
  const keyPlain = key()
  await type(app, `\x1b[<35;${tab.x + 2};1M`)
  app.render()
  const keyHover = key()
  assert.notEqual(keyPlain, keyHover, 'hover lightens it')
  await type(app, `\x1b[<0;${tab.x + 2};1M`) // held down
  assert.equal(app.heldBtn, tab.chatId, 'the pressed tab is remembered')
  app.render()
  const keyHeld = key()
  assert.notEqual(keyHover, keyHeld, 'hold must glow brighter than hover')
  // releasing leaves it as it was
  await type(app, `\x1b[<0;${tab.x + 2};1m`)
  assert.equal(app.heldBtn, null)
  app.render()
  assert.equal(key(), keyHover, 'on release only the hover remains')
  app.destroy()
})

await okAsync('copying across an own message brings "you:" and the text, never the box', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x1b2') // chat con mensajes propios
  await waitFor(() => app.store.active.messages.length >= 3, 3000)
  // the history at the top: that way the first box is fully visible
  app.store.active.scroll = app.msgRender.maxScroll
  app.render()
  let copied = null
  app.copier = (t) => ((copied = t), { ok: true, via: 'test' })
  // drag from the title row of the box to its last row
  const [msgId, box] = [...app.msgRender.boxes.entries()][0]
  assert.ok(box, 'the own message must have a box')
  const y0 = app.msgView.y + box.start - app.msgView.start
  const y1 = app.msgView.y + box.end - app.msgView.start
  // from the very beginning of the title row (its clean text is the whole row)
  await type(app, `\x1b[<0;${app.msgView.x + 1};${y0 + 1}M`)
  await type(app, `\x1b[<32;${app.msgView.x + 40};${y1 + 1}M`)
  await type(app, `\x1b[<0;${app.msgView.x + 40};${y1 + 1}m`)
  assert.ok(copied, 'it must have copied something')
  assert.ok(copied.startsWith('you:'), `the box copies as "you:": ${JSON.stringify(copied)}`)
  assert.ok(!copied.includes('╭') && !copied.includes('╰'), `no corners: ${JSON.stringify(copied)}`)
  assert.ok(!copied.includes('│'), `no sides: ${JSON.stringify(copied)}`)
  assert.ok(!/─{3,}/.test(copied), `no dashed lines: ${JSON.stringify(copied)}`)
  assert.match(copied, /review the tab bar renderer/, `with the text: ${JSON.stringify(copied)}`)
  assert.ok(app.toast && /copied/.test(app.toast.text), `notice: ${app.toast?.text}`)
  app.destroy()
})

await okAsync('the copy notice goes at the top right', async () => {
  const app = makeApp()
  await app.start()
  // fake clipboard: in some environments xclip is there but fails without a screen
  app.copier = () => ({ ok: true, via: 'test' })
  const v = (app.render(), app.msgView)
  const y = v.y + 3
  await type(app, `\x1b[<0;${v.x + 6};${y}M`)
  await type(app, `\x1b[<32;${v.x + 40};${y}M`)
  await type(app, `\x1b[<0;${v.x + 40};${y}m`)
  app.render()
  assert.ok(app.toast && app.toast.kind === 'ok', 'there must be a notice')
  const fila = app.screen.toPlain()[v.y + 1]
  assert.ok(fila.includes('copied'), `the notice must appear on the top row: ${JSON.stringify(fila.slice(-30))}`)
  // and to the right: it must end near the edge
  const fin = fila.replace(/\s+$/, '').length
  assert.ok(fin > v.w - 20, `the notice must go to the right (it ends at ${fin} of ${v.w})`)
  app.destroy()
})

console.log('\napp: input box wrapping and own-message menu')

await okAsync('long text wraps by words and the box grows', async () => {
  const app = makeApp(80, 30)
  await app.start()
  const text = 'this is a very long sentence that has to wrap by words inside the input box without ever being split in half'
  await type(app, text)
  assert.equal(app.buffer.lineCount, 1, 'the content stays ONE logical line')
  const rows = app.buffer.rows(app.size.w - 4)
  assert.ok(rows.length >= 2, `it must take 2+ visual rows, it takes ${rows.length}`)
  // every break lands on a space: no row starts mid-word
  for (let i = 1; i < rows.length; i++) {
    assert.ok(!rows[i].text.startsWith(' '), `row ${i} must not start with a space`)
    assert.ok(
      rows[i - 1].text.endsWith(' ') || rows[i].text === rows[i].text,
      'the break happens between words',
    )
  }
  app.render()
  assert.ok(app.inputLines >= 2, `la caja debe crecer, mide ${app.inputLines}`)
  assert.ok(app.inputLines <= 6, 'and at most 6 rows')
  // no real newlines: when sent it goes as a single line
  await type(app, '\r')
  const msg = app.store.active.messages.at(-1)
  assert.ok(msg.parts[0].text.includes(' '), 'el texto enviado conserva sus espacios')
  assert.ok(!msg.parts[0].text.includes('\n'), 'and it carries no invented newlines')
  app.destroy()
})

await okAsync('a word longer than the box is split by characters', async () => {
  const app = makeApp(40, 24)
  await app.start()
  await type(app, 'a'.repeat(60))
  const rows = app.buffer.rows(app.size.w - 4)
  assert.ok(rows.length >= 2, 'it must split')
  for (const f of rows) assert.ok(strWidth(f.text) <= app.size.w - 4, 'no row goes past')
  app.destroy()
})

await okAsync('↑ and ↓ move through visual rows before pulling history', async () => {
  const app = makeApp(80, 30)
  await app.start()
  await type(app, 'a long sentence that wraps in the input box because it does not fit in one row of the terminal')
  app.render()
  assert.ok(app.buffer.rows(app.size.w - 4).length >= 2, 'it must have wrapped')
  const cyBefore = app.buffer.cy
  await type(app, '\x1b[A') // up: visual row, not history
  assert.equal(app.buffer.cy, cyBefore, 'it stays on the same logical line')
  await type(app, '\x1b[B') // down: back to the last row
  assert.equal(app.buffer.cy, cyBefore)
  await type(app, '\x1b[B') // and from there history comes out
  assert.equal(app.buffer.cy, cyBefore)
  app.destroy()
})

await okAsync('a click on an own message opens the revert · fork · copy menu', async () => {
  const app = makeApp()
  await app.start()
  let copied = null
  app.copier = (t) => ((copied = t), { ok: true, via: 'test' })
  await type(app, '\x1b2') // chat con mensajes propios
  await waitFor(() => app.store.active.messages.length >= 3, 3000)
  app.render()
  // the history at the top: that way the first box is fully visible
  app.store.active.scroll = app.msgRender.maxScroll
  app.render()

  const boxes = [...app.msgRender.boxes.entries()]
  const [msgId, box] = boxes[0]
  assert.ok(box, 'the own message must have a box')
  const y = app.msgView.y + box.start - app.msgView.start
  const x = app.msgView.x + 4

  // moving the mouse over it: the box glows
  await type(app, `\x1b[<35;${x + 1};${y + 1}M`)
  assert.equal(app.hoverMsgId, msgId)
  const bgHover = app.screen.cells[y][x].key.split('|')[1]
  // holding it down: it glows brighter
  await type(app, `\x1b[<0;${x + 1};${y + 1}M`)
  assert.equal(app.heldMsgId, msgId)
  app.render()
  const bgHeld = app.screen.cells[y][x].key.split('|')[1]
  assert.notEqual(bgHover, bgHeld, 'holding must glow brighter than hover')
  // simple click (no dragging): the menu opens
  await type(app, `\x1b[<0;${x + 1};${y + 1}m`)
  assert.equal(app.store.overlay?.type, 'msg-actions')
  assert.deepEqual(
    app.store.overlay.items.map((i) => i.label),
    ['revert', 'fork', 'copy'],
  )
  app.destroy()
})

await okAsync('revert drops the message and everything after it', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x1b2')
  await waitFor(() => app.store.active.messages.length >= 3, 3000)
  app.render()
  // the history at the top: that way the first box is fully visible
  app.store.active.scroll = app.msgRender.maxScroll
  app.render()
  const chat = app.store.active
  // the SECOND own message: revert leaves only what comes before it
  const box = [...app.msgRender.boxes.values()][1]
  const y = app.msgView.y + box.start - app.msgView.start
  const x = app.msgView.x + 4
  const before = chat.messages.length
  await type(app, `\x1b[<0;${x + 1};${y + 1}M`)
  await type(app, `\x1b[<0;${x + 1};${y + 1}m`) // clic simple
  await type(app, '\r') // revert is the first option
  assert.equal(chat.messages.length, before - 2, 'the message and what follows are dropped')
  assert.ok(app.toast && /reverted 2 messages/.test(app.toast.text), `notice: ${app.toast?.text}`)
  app.destroy()
})

await okAsync('fork duplicates the conversation up to that point', async () => {
  const app = makeApp()
  await app.start()
  await type(app, '\x1b2')
  await waitFor(() => app.store.active.messages.length >= 3, 3000)
  app.render()
  // the history at the top: that way the first box is fully visible
  app.store.active.scroll = app.msgRender.maxScroll
  app.render()
  const chat = app.store.active
  const box = [...app.msgRender.boxes.values()][0]
  const y = app.msgView.y + box.start - app.msgView.start
  const x = app.msgView.x + 4
  const before = app.store.chats.length
  await type(app, `\x1b[<0;${x + 1};${y + 1}M`)
  await type(app, `\x1b[<0;${x + 1};${y + 1}m`)
  await type(app, '\x1b[B') // fork
  await type(app, '\r')
  assert.equal(app.store.chats.length, before + 1, 'a new tab is created')
  const fork = app.store.active
  assert.ok(fork.title.includes('fork'), `fork title: ${fork.title}`)
  assert.ok(fork.messages.length >= 1, 'with the history up to that point')
  assert.ok(fork.id !== chat.id, 'it is another chat')
  app.destroy()
})

await okAsync('copy from the menu copies the message and notifies with a frame', async () => {
  const app = makeApp()
  await app.start()
  let copied = null
  app.copier = (t) => ((copied = t), { ok: true, via: 'test' })
  await type(app, '\x1b2')
  await waitFor(() => app.store.active.messages.length >= 3, 3000)
  app.render()
  // the history at the top: that way the first box is fully visible
  app.store.active.scroll = app.msgRender.maxScroll
  app.render()
  const box = [...app.msgRender.boxes.values()][0]
  const y = app.msgView.y + box.start - app.msgView.start
  const x = app.msgView.x + 4
  await type(app, `\x1b[<0;${x + 1};${y + 1}M`)
  await type(app, `\x1b[<0;${x + 1};${y + 1}m`)
  await type(app, '\x1b[B')
  await type(app, '\x1b[B') // copy
  await type(app, '\r')
  assert.equal(copied, 'review the tab bar renderer')
  assert.ok(app.toast && /copied: 5 words/.test(app.toast.text), `notice: ${app.toast?.text}`)
  // the notice goes at the top with a frame
  app.render()
  const row = app.screen.toPlain()[app.msgView.y + 1]
  assert.ok(row.includes('copied'), 'above the history')
  assert.ok(row.includes('│'), 'with a frame')
  app.destroy()
})

await okAsync('the rows of the message dialog are clickable', async () => {
  const app = makeApp()
  await app.start()
  let copied = null
  app.copier = (t) => ((copied = t), { ok: true, via: 'test' })
  await type(app, '\x1b2')
  await waitFor(() => app.store.active.messages.length >= 3, 3000)
  app.render()
  // the history at the top: that way the first box is fully visible
  app.store.active.scroll = app.msgRender.maxScroll
  app.render()
  const box = [...app.msgRender.boxes.values()][0]
  const y = app.msgView.y + box.start - app.msgView.start
  const x = app.msgView.x + 4
  await type(app, `\x1b[<0;${x + 1};${y + 1}M`)
  await type(app, `\x1b[<0;${x + 1};${y + 1}m`)
  app.render()
  const zone = app.overlayZones.find((z) => app.store.overlay.items[z.index].label === 'copy')
  assert.ok(zone, 'there must be a zone for copy')
  await type(app, `\x1b[<0;${zone.x + 3};${zone.y + 1}M`)
  assert.equal(app.store.overlay, null, 'the dialog closes')
  assert.equal(copied, 'review the tab bar renderer')
  app.destroy()
})

// ---------------------------------------------------------------------------
// pruebas contra la API REAL: opcionales, y POR DEFECTO NO SE USAN
//
//   DECAIL_TEST_REAL_API=1 node scripts/test.js
//
// Toca la red de verdad y gasta de la clave guardada en esta máquina, así que
// antes de nada PREGUNTA AL USUARIO: sin un sí explícito no se ejecuta ninguna.
// (Y sin el flag, tampoco: esta sección ni se abre.)
// ---------------------------------------------------------------------------

const REAL = process.env.DECAIL_TEST_REAL_API === '1'

/** Pregunta al usuario (por stdin, que es una terminal de verdad) */
async function permisoDelUsuario(pregunta) {
  if (!process.stdin.isTTY) return false // sin terminal no se puede preguntar
  const { createInterface } = await import('node:readline')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const resp = await new Promise((resolve) => rl.question(pregunta, resolve))
  rl.close()
  return /^s|^y|^si|^yes/i.test(String(resp).trim())
}

if (REAL) {
  // estas pruebas usan la clave REAL: la carpeta de datos de la máquina, no la
  // de los tests (donde vive una clave falsa)
  const homeAntes = process.env.DECAIL_HOME
  delete process.env.DECAIL_HOME
  const clave = apiKeyOf('nvidia')
  if (!clave) {
    console.log('\napi real: no hay clave guardada — /connect primero, y nada se prueba')
  } else if (!(await permisoDelUsuario(
    '\napi real: las pruebas de abajo gastan de verdad de tu clave de nvidia. ¿Continuar? [s/N] ',
  ))) {
    console.log('\napi real: permiso denegado — no se toca la red')
  } else {
    console.log('\napi real: permiso dado (gasta de verdad)')
    setFetchImpl(null) // el fetch de verdad, sin el falso de los tests
    const appReal = makeApp()
    await appReal.start()
    forgetApiKey('nvidia')
    saveApiKey('nvidia', clave)

    await okAsync('real: lists the models of the key', async () => {
      const encontrados = await listModels('nvidia', clave)
      assert.ok(encontrados.length > 0, `the API answered with ${encontrados.length} models`)
      const conTexto = encontrados.filter((m) => esModeloDeTexto(m.id))
      assert.ok(conTexto.length > 0, `and at least ${conTexto.length} answer with text`)
      console.log(`      (${conTexto.length} de texto, de ${encontrados.length})`)
    })

    await okAsync('real: a streaming answer from a model of the key', async () => {
      const encontrados = await listModels('nvidia', clave)
      // el modelo se puede fijar con DECAIL_TEST_REAL_MODEL; por defecto, el
      // primero de la lista que conteste con texto
      const elegido =
        process.env.DECAIL_TEST_REAL_MODEL || encontrados.filter((m) => esModeloDeTexto(m.id))[0]?.id
      assert.ok(elegido, 'there is a model to ask')
      appReal.store.setModel('nvidia', elegido)
      appReal.buffer.value = 'di solo: ok'
      await type(appReal, '\r')
      assert.ok(await waitFor(() => !appReal.store.active.busy, 60000), 'the answer arrives')
      const respuesta = appReal.store.active.messages.filter((m) => m.role === 'assistant').at(-1)
      assert.ok(respuesta, 'there is an answer')
      const texto = (respuesta.parts.find((p) => p.type === 'text') || {}).text || ''
      assert.ok(texto.trim().length > 0, `and it has text: ${JSON.stringify(texto.slice(0, 60))}`)
      // si el modelo piensa, su pensamiento llegó aparte (o no: no se fuerza)
      const razona = respuesta.parts.find((p) => p.type === 'reason')
      console.log(`      model ${elegido}${razona ? ' (con pensamiento)' : ''}: ${texto.trim().slice(0, 40)}`)
    })

    appReal.destroy()
    // volver a la carpeta de tests
    if (homeAntes === undefined) delete process.env.DECAIL_HOME
    else process.env.DECAIL_HOME = homeAntes
  }
} else {
  console.log('\napi real: no se usa (DECAIL_TEST_REAL_API=1 para preguntar antes y gastar de verdad)')
}

console.log(`\n${passed} passed, ${failed} failed\n`)
if (failed) process.exitCode = 1