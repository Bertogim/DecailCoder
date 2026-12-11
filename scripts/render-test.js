// ---------------------------------------------------------------------------
// scripts/render-test.js — renders frames without a TTY to debug the UI.
// Usage: node scripts/render-test.js [--w 100] [--h 30] [--theme nord] [--input "hi"]
// ---------------------------------------------------------------------------

import { App } from '../src/app.js'
import { helpItems } from '../src/commands.js'

function makeFakeOut({ columns, rows }) {
  return {
    columns,
    rows,
    write() { return true },
    on() {},
    off() {},
  }
}

function makeFakeIn() {
  return {
    isTTY: false,
    setRawMode() {},
    resume() {},
    pause() {},
    on() {},
    off() {},
  }
}

const args = process.argv.slice(2)

const getFlag = (name, def) => {
  const a = args.find((x) => x.startsWith(`--${name}=`) || x === `--${name}`)
  if (!a) return def
  return a.includes('=') ? a.split('=').slice(1).join('=') : true
}

const width = Number(getFlag('w', 100))
const height = Number(getFlag('h', 30))
const theme = getFlag('theme', 'decail')
const input = getFlag('input', null)

const app = new App({
  out: makeFakeOut({ columns: width, rows: height }),
  stdin: makeFakeIn(),
  args: theme === true ? [] : [`--theme=${theme}`],
  // it paints one frame: nothing is written to the data folder
  persist: false,
})

await app.start()

// --- scenario options -------------------------------------------------------
const chatIdx = Number(getFlag('chat', 1)) - 1
if (chatIdx >= 0 && chatIdx < app.store.chats.length) app.store.activate(chatIdx)

const scroll = Number(getFlag('scroll', 0))
if (scroll) app.store.active.scroll = scroll

const overlay = getFlag('overlay', null)
if (overlay === 'themes') app.openThemePicker()
if (overlay === 'help') app.store.openOverlay({ type: 'help', index: 0, minWidth: 68, items: helpItems() })
if (overlay === 'connect') app.openConnect()
if (overlay === 'cd') app.openCd()

const popup = getFlag('popup', null)
if (popup && popup.startsWith('commands:')) {
  const q = popup.split(':').slice(1).join(':')
  app.buffer.value = q
  app.buffer.end()
  app.updatePopup()
}
if (popup === 'files') {
  app.buffer.value = 'mira @src'
  app.buffer.end()
  app.updatePopup()
}

const agent = getFlag('agent', null)
if (agent) app.store.setAgent(agent)

if (input) {
  app.buffer.value = String(input)
  app.inputLines = Math.min(6, app.buffer.lineCount)
}

app.render()

const plain = app.screen.toPlain()
const line = '─'.repeat(width)
console.log(line)
plain.forEach((l, i) => {
  const row = l.padEnd(width, '·')
  console.log(String(i).padStart(2, ' ') + '|' + row + '|')
})
console.log(line)
console.log(`frame ${app.screen.frames} · tema ${app.store.theme.name} · ${width}x${height}`)
app.destroy()