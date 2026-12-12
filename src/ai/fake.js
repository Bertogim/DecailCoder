// ---------------------------------------------------------------------------
// fake.js — simulated reply engine (no network, no API keys)
// It generates a realistic sequence: think -> tool -> streamed reply.
// Later on it can be replaced by a real client with the same interface.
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

/** Writes a text word by word inside a text part */
async function streamText(part, text, ctx, token, speed = 12) {
  const words = text.split(/(\s+)/)
  for (const w of words) {
    if (token.aborted) return
    part.text += w
    ctx.emit()
    await sleep(speed + Math.random() * 30)
  }
}

/** Detects the intent of the user and picks a script */
function pickScript(text) {
  const t = text.toLowerCase()
  if (/^(hi|hello|hey|greetings)/.test(t)) return 'greet'
  if (/(bug|error|fails|broken|crash|not working)/.test(t)) return 'bug'
  if (/(test|spec)/.test(t)) return 'test'
  if (/(theme|color|style)/.test(t)) return 'theme'
  if (/(refactor|clean|organize|improve)/.test(t)) return 'refactor'
  if (/(plan|how|what|why|explain|architecture)/.test(t)) return 'explain'
  return 'default'
}

/**
 * Runs a full turn over a chat.
 * @param {Chat} chat
 * @param {string} userText
 * @param {object} ctx {emit, setStatus}
 * @param {Token} token
 */
export async function runTurn(chat, userText, ctx, token, imgs = []) {
  const kind = pickScript(userText)

  // 1) "thinking"
  ctx.setStatus('thinking…', 'run')
  await sleep(220)
  if (token.aborted) return

  const msg = chat.assistant('')
  const part = msg.parts[0]

  // 2) script
  switch (kind) {
    case 'greet':
      await streamText(
        part,
        'Hello! I am **decail**, your agent TUI.\n\nI can:\n\n- read and explain project files\n- run commands and show you the output\n- apply changes with a visible diff\n- keep several chats in tabs\n\nWhere should we start?',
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
        '  ✔ render/screen   diffs only on changed cells',
        '  ✔ render/tabbar   3 tabs, active one highlighted',
        '  ✖ render/input   cursor not visible on wrapped lines',
        '',
        '  2 passed, 1 failed (0.8s)',
      ].join('\n')
      tp.meta = '0.8s'
      ctx.emit()
      await streamText(
        part,
        'I found the bug: the cursor is drawn on the last visible row of the box, but when the text wraps the visual row of the cursor has to be computed.\n\nI fix it in `src/ui/inputbox.js` with a per-row *sync*:',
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
      await streamText(part, 'All green.\n\nThe *diff renderer* only writes the rows that changed, so there is no flicker even redrawing at 60fps.', ctx, token)
      break
    }

    case 'theme': {
      await streamText(
        part,
        'Every color lives in `themes/decail.js`. To change, for instance, the blue of the active tabs:\n\n```js\n// themes/decail.js\ntabActive: {\n  bg: \'#4f8ef7\',   // background of the open tab\n  fg: \'#0d1017\',   // text of the open tab\n  border: \'#4f8ef7\',\n},\n```\n\nAnd for the buttons at the bottom: `buttonPrimary`, `buttonToggle` and `button` in the same file. Press `^g` to switch on the fly.',
        ctx, token,
      )
      break
    }

    case 'refactor': {
      const tp = toolPart({ name: 'read', title: 'src/ui/messages.js', status: 'pending', meta: '612 lines' })
      msg.parts.push(tp)
      ctx.emit()
      await sleep(180)
      tp.status = 'ok'
      tp.output = '(content read and analyzed)'
      ctx.emit()
      await streamText(part, 'I read the file. Two things I would split:\n\n1. `buildChatLines` mixes parsing and painting\n2. the scroll computation is duplicated\n\nShould I do it in **build** mode or would you rather see a **plan** first?', ctx, token)
      break
    }

    case 'explain':
      await streamText(
        part,
        'The architecture in four pieces:\n\n- `core/` — engine: cell buffer, diff, keyboard, character width\n- `ui/` — components: tabs, messages, input, state\n- `state/` — chats and messages\n- `themes/` — colors per element\n\nThere are no external dependencies: just Node and ANSI sequences.',
        ctx, token,
      )
      break

    default:
      await streamText(
        part,
        `Understood: *${truncateLine(userText, 48)}*${imgs.length ? `, with ${imgs.length} image${imgs.length === 1 ? '' : 's'} ([Image])` : ''}\n\nI start by locating the files involved and then I propose the change to you.`,
        ctx, token,
      )
      const tp = toolPart({ name: 'glob', title: '**/*.js', status: 'ok', meta: `${FILES.length} files`, output: FILES.join('\n') })
      msg.parts.push(tp)
      ctx.emit()
  }

  if (token.aborted) {
    const last = msg.parts[msg.parts.length - 1]
    if (last && last.type === 'text') last.text += '\n\n*(interrupted)*'
  }

  ctx.setStatus('ready', 'ok')
  ctx.emit()
}

function truncateLine(s, n) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

/** Welcome chat (first start) */
export function seedWelcome(chat) {
  chat.system('decail 0.1.0 — type /help to see the shortcuts', 'info')
  chat.assistant([
    textPart(
      'Welcome to **decail**.\n\nLayout:\n\n' +
        '- your chat tabs up top (CTRL+T opens another, 1…9 jump)\n' +
        '- the multi-line input box at the bottom (SHIFT+Enter newlines)\n' +
        '- CTRL+G switches theme on the fly\n\n' +
        'Type something to try it out.',
    ),
  ])
}

/** Example chat with a conversation already loaded */
export function seedDemo(chat) {
  chat.user('review the tab bar renderer')
  chat.assistant([
    textPart('Reviewed. The `diff renderer` writes only the rows that changed, and the active tab is painted with `tabActive.bg`.\n\nDetail: the width of every tab depends on the title, and it is truncated so it fits on screen.'),
    toolPart({
      name: 'read',
      title: 'src/ui/tabbar.js',
      status: 'ok',
      meta: '96 lines',
      output: 'export function renderTabbar(screen, t, rect, store, extra) {\n  ...\n}',
    }),
  ])
  chat.user('perfect, add a new chat button')
  chat.assistant([
    textPart('Done. I added the `tabPlus` with the clickable zones for the mouse.'),
    diffPart('src/ui/tabbar.js', 12, 1, [
      { type: 'add', text: "screen.text(col, y, t.glyphs.plus, plusStyle)" },
      { type: 'add', text: "zones.push({ chatId: '__new__', x: col, w: 1 })" },
      { type: 'del', text: '// TODO: new chat button' },
    ]),
  ])
}