// ---------------------------------------------------------------------------
// fake.js — motor de respuesta simulado (sin red, sin API keys)
// Genera una secuencia realista: pensar -> herramienta -> respuesta en stream.
// Más adelante se puede sustituir por un cliente real con la misma interfaz.
// ---------------------------------------------------------------------------

import { toolPart, diffPart, textPart } from '../state/chat.js'

const FILES = [
  'src/app.js',
  'src/core/screen.js',
  'src/core/keys.js',
  'src/ui/messages.js',
  'src/ui/inputbox.js',
  'themes/decail.js',
  'package.json',
  'README.md',
  'bin/deca.js',
]

export const fileTree = FILES

export class Token {
  constructor() {
    this.aborted = false
  }
  abort() {
    this.aborted = true
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Escribe un texto letra a letra dentro de una parte de texto */
async function streamText(part, text, ctx, token, speed = 12) {
  const words = text.split(/(\s+)/)
  for (const w of words) {
    if (token.aborted) return
    part.text += w
    ctx.emit()
    await sleep(speed + Math.random() * 30)
  }
}

/** Detecta la intención del usuario y elige un guion */
function pickScript(text) {
  const t = text.toLowerCase()
  if (/^(hola|hey|buenas|holi|hi|hello)/.test(t)) return 'greet'
  if (/(bug|error|falla|no funciona|rompe|roto)/.test(t)) return 'bug'
  if (/(test|prueba|spec)/.test(t)) return 'test'
  if (/(tema|color|theme|estilo)/.test(t)) return 'theme'
  if (/(refactor|limpia|organiza|mejora)/.test(t)) return 'refactor'
  if (/(plan|como|que|por que|explica|arquitectura)/.test(t)) return 'explain'
  return 'default'
}

/**
 * Ejecuta un turno completo sobre un chat.
 * @param {Chat} chat
 * @param {string} userText
 * @param {object} ctx {emit, setStatus}
 * @param {Token} token
 */
export async function runTurn(chat, userText, ctx, token) {
  const kind = pickScript(userText)

  // 1) "pensando"
  ctx.setStatus('pensando…', 'run')
  await sleep(220)
  if (token.aborted) return

  const msg = chat.assistant('')
  const part = msg.parts[0]

  // 2) guion
  switch (kind) {
    case 'greet':
      await streamText(
        part,
        '¡Hola! Soy **decail**, tu TUI de agente.\n\nPuedo:\n\n- leer y explicar ficheros del proyecto\n- ejecutar comandos y mostrarte la salida\n- aplicar cambios con un diff visible\n- mantener varios chats en pestañas\n\n¿Por dónde empezamos?',
        ctx, token,
      )
      break

    case 'bug': {
      const tool = msg.parts.push(toolPart({
        name: 'bash',
        title: 'npm test',
        status: 'pending',
        meta: '12 tests',
      }))
      const tp = msg.parts[tool - 1]
      ctx.emit()
      await sleep(260)
      tp.status = 'running'
      ctx.emit()
      await sleep(520)
      tp.status = 'ok'
      tp.exitCode = 0
      tp.output = [
        '  ✔ render/screen   diffs solo con celdas cambiadas',
        '  ✔ render/tabbar   3 pestañas, activa resaltada',
        '  ✖ render/input   cursor no se ve en líneas envueltas',
        '',
        '  2 pasados, 1 fallo (0.8s)',
      ].join('\n')
      tp.meta = '0.8s'
      ctx.emit()
      await streamText(
        part,
        'Encontré el fallo: el cursor se pinta en la última fila visible de la caja, pero cuando el texto se envuelve el cálculo de `cursorVisualX()` se queda con el desplazamiento antiguo.\n\nLo arreglo en `src/ui/inputbox.js` con un *sync* por fila:',
        ctx, token,
      )
      msg.parts.push(diffPart('src/ui/inputbox.js', 3, 1, [
        { type: 'ctx', text: 'const visibleRows = bh - 2' },
        { type: 'add', text: 'const cy = buf.cy - (visibleRows - 1) + row' },
        { type: 'del', text: 'const lineIdx = buf.cy' },
        { type: 'add', text: '    const px = buf.cursorXOn(lineIdx)' },
        { type: 'ctx', text: '' },
      ]))
      ctx.emit()
      break
    }

    case 'test': {
      const tp = toolPart({ name: 'bash', title: 'npm run render-test', status: 'pending' })
      msg.parts.push(tp)
      ctx.emit()
      await sleep(200)
      tp.status = 'running'
      ctx.emit()
      await sleep(480)
      tp.status = 'ok'
      tp.exitCode = 0
      tp.output = '41 frames renderizados\n0 columnas desalineadas\nok'
      tp.meta = '1.2s'
      ctx.emit()
      await streamText(part, 'Todo en verde.\n\nEl *diff renderer* solo escribe las filas que cambiaron, así que no hay parpadeo aunque redibuje a 60fps.', ctx, token)
      break
    }

    case 'theme': {
      await streamText(
        part,
        'Cada color vive en `themes/decail.js`. Para cambiar, por ejemplo, el azul de las pestañas activas:\n\n```js\n// themes/decail.js\ntabActive: {\n  bg: \'#4f8ef7\',   // fondo de la pestaña abierta\n  fg: \'#0d1017\',   // texto de la pestaña abierta\n  border: \'#4f8ef7\',\n},\n```\n\nY para los botones de abajo: `buttonPrimary`, `buttonToggle` y `button` en el mismo archivo. Pulsa `^t` para cambiar en caliente.',
        ctx, token,
      )
      break
    }

    case 'refactor': {
      const tp = toolPart({ name: 'read', title: 'src/ui/messages.js', status: 'pending', meta: '612 líneas' })
      msg.parts.push(tp)
      ctx.emit()
      await sleep(180)
      tp.status = 'ok'
      tp.output = '(contenido leído y analizado)'
      ctx.emit()
      await streamText(part, 'He leído el fichero. Dos cosas que yo separaría:\n\n1. `buildChatLines` mezcla parseo y pintado\n2. el cálculo del scroll está duplicado\n\n¿Quiero que lo haga en modo **build** o prefieres primero ver un **plan**?', ctx, token)
      break
    }

    case 'explain':
      await streamText(
        part,
        'La arquitectura en cuatro piezas:\n\n- `core/` — motor: buffer de celdas, diff, teclado, ancho de caracteres\n- `ui/` — componentes: pestañas, mensajes, input, estado\n- `state/` — chats y mensajes\n- `themes/` — colores por elemento\n\nNo hay dependencias externas: solo Node y secuencias ANSI.',
        ctx, token,
      )
      break

    default:
      await streamText(
        part,
        `Entendido: *${truncateLine(userText, 48)}*\n\nEmpiezo por localizar los ficheros implicados y luego te propongo el cambio.`,
        ctx, token,
      )
      const tp = toolPart({ name: 'glob', title: '**/*.js', status: 'ok', meta: `${FILES.length} ficheros`, output: FILES.join('\n') })
      msg.parts.push(tp)
      ctx.emit()
  }

  if (token.aborted) {
    const last = msg.parts[msg.parts.length - 1]
    if (last && last.type === 'text') last.text += '\n\n*(interrumpido)*'
  }

  ctx.setStatus('listo', 'ok')
  ctx.emit()
}

function truncateLine(s, n) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

/** Chat de bienvenida (primer arranque) */
export function seedWelcome(chat) {
  chat.system('decail 0.1.0 — escribe /help para ver los atajos', 'info')
  chat.assistant([
    textPart(
      'Bienvenido a **decail**.\n\nEstructura:\n\n' +
        '- pestañas arriba con tus chats (CTRL+N abre otra, 1…9 salta)\n' +
        '- caja de entrada abajo, multi-línea (SHIFT+Enter salta de línea)\n' +
        '- CTRL+T cambia de tema en caliente\n\n' +
        'Escribe algo para probar.',
    ),
  ])
}

/** Chat de ejemplo con conversación ya cargada */
export function seedDemo(chat) {
  chat.user('revisa el renderer de la barra de pestañas')
  chat.assistant([
    textPart('Revisado. El `diff renderer` escribe solo las filas que cambiaron, y la pestaña activa se pinta con `tabActive.bg`.\n\nDetalle: el ancho de cada pestaña depende del título, y se trunca para que quepa en pantalla.'),
    toolPart({
      name: 'read',
      title: 'src/ui/tabbar.js',
      status: 'ok',
      meta: '96 líneas',
      output: 'export function renderTabbar(screen, t, rect, store, extra) {\n  ...\n}',
    }),
  ])
  chat.user('perfecto, añade un botón de chat nuevo')
  chat.assistant([
    textPart('Listo. Añadí el `tabPlus` con las zonas clicables para el ratón.'),
    diffPart('src/ui/tabbar.js', 12, 1, [
      { type: 'add', text: "screen.text(col, y, t.glyphs.plus, plusStyle)" },
      { type: 'add', text: "zones.push({ chatId: '__new__', x: col, w: 1 })" },
      { type: 'del', text: '// TODO: botón nuevo chat' },
    ]),
  ])
}