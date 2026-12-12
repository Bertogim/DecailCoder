// ---------------------------------------------------------------------------
// app.js — FRONTEND (terminal UI): render loop, keyboard, mouse and the slash
// commands. It translates every key into backend calls and repaints when the
// backend says so: it never runs an AI turn (that lives in src/backend).
// ---------------------------------------------------------------------------

import { Screen } from './core/screen.js'
import { parseKeys } from './core/keys.js'
import { computeLayout, MIN_HEIGHT, MIN_WIDTH } from './ui/layout.js'
import { renderTabbar, renderSeparator } from './ui/tabbar.js'
import { renderMessages, renderPendingWindows, queuedWindowHeight, moveSelection, normalizeSelection, selectedText } from './ui/messages.js'
import { renderInput, renderPopup, movePopup, scrollPopup, popupVisibleRows } from './ui/inputbox.js'
import { renderStatus, renderFooter } from './ui/status.js'
import { renderOverlay, moveOverlay, scrollOverlay } from './ui/overlays.js'
import { Store, WORKSPACE_COLORS, THINK_LEVELS } from './state/store.js'
import { TextBuffer } from './ui/editor.js'
import { matchCommands, commands, runCommand, helpItems } from './commands.js'
import { AGENTS, agentById, nextAgent } from './agents.js'
import { fileTree } from './ai/fake.js'
import { PROVIDERS, providerById, apiKeyOf, saveApiKey, forgetApiKey, listModels, esModeloVision, modoPiensa } from './ai/providers.js'
import { themes } from '../themes/index.js'
import {
  ENTER_ALT, EXIT_ALT, HIDE_CURSOR, SHOW_CURSOR, MOUSE_ON, MOUSE_OFF, BRACKET_PASTE_ON, BRACKET_PASTE_OFF,
  KEYBOARD_ENHANCED_ON, KEYBOARD_ENHANCED_OFF,
} from './core/ansi.js'
import { truncate, strWidth } from './core/text.js'
import { copyToClipboard, readFromClipboard, readImageFromClipboard } from './core/clipboard.js'
import { renderToasts } from './ui/toast.js'
import { Backend } from './backend/index.js'
import { listDirs, parentDir, shortPath, toAbsDir, isDir, baseName } from './state/fsdir.js'
import { dataPaths } from './state/paths.js'
import { loadPrefs, savePrefs, toggleEn } from './state/prefs.js'

/** What is clickable in the bottom bar: the chips (model / mode / think) and
 * the current path, which opens /cd */
const CHIPS = ['model', 'mode', 'think', 'cwd', 'think-toggle']
/** Buttons of the pending windows (⧉ / ✓ / ✗) */
const PENDING_BUTTONS = ['merge', 'confirm', 'cancel']

/** Name of a workspace from its folder (last segment of the path) */
const nombreDesdeRuta = (dir) => Store.slug(baseName(dir)) || 'ws'

/** Context window assumed for the footer (234K/1M) until each model declares
 * its own: the number of the model is not in the API of the list */
const CONTEXT_WINDOW = 1_000_000

/** A number, short: 840 -> "840", 234000 -> "234K", 1200000 -> "1.2M" */
function fmtCompact(n) {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${Math.round(n / 100) / 10}K`
  return `${Math.round(n / 100_000) / 10}M`
}

/**
 * Is this mouse event inside that rectangle? The coordinates of the mouse go
 * in base 1 and those of the rectangle in base 0, so one cell of margin is
 * given on each side: a click on the border or a cell next to it still counts
 * as inside (a click inside a box never closes it).
 */
function dentroDe(rect, ev) {
  return (
    ev.x >= rect.x - 1 && ev.x <= rect.x + rect.w &&
    ev.y >= rect.y - 1 && ev.y <= rect.y + rect.h
  )
}

export class App {
  constructor(opts = {}) {
    this.out = opts.out || process.stdout
    this.in = opts.stdin || process.stdin
    this.screen = new Screen(this.out, { use256: !!opts.use256 })
    // the backend owns the state and the turns: this TUI is one more frontend
    // on top of it (a web one would only need the same events + calls).
    // `persist:false` (the tests) leaves the session in RAM only
    this.backend = opts.backend || new Backend({ persist: opts.persist !== false })

    // initial theme from the CLI: --theme=nord
    const themeArg = (opts.args || []).find((a) => a.startsWith('--theme='))
    if (themeArg) this.backend.store.setTheme(themeArg.split('=')[1])

    this.buffer = new TextBuffer('')
    this.history = []
    this.historyIndex = -1
    this.frame = 0
    this.popup = null
    this.tabZones = []
    this.inputLines = 1
    this.timer = null
    this.running = false
    // theme active before opening the picker (to restore with esc)
    this.themeBeforePicker = null

    // text selection with the mouse and scroll bar dragging
    this.msgView = null
    this.scrollDrag = false
    this.selecting = false
    this.popupZones = []
    this.overlayZones = []
    // clickable zone of the status line (the Thinking… indicator)
    this.statusZones = []
    this.pendingZones = []
    this.cwdBefore = null
    // notices (stacked at the top); `toast` stays the most recent one
    this.toasts = []
    this.toastSeq = 0
    // hover/hold over tabs and boxes of own messages
    this.hoverTab = null
    this.hoverMsgId = null
    this.heldMsgId = null
    this.clickBox = null
    // hover/hold over the other buttons: footer chips (model/mode) and the
    // pending window buttons (⧉ ✓ ✗). The tab bar buttons (< > +) and the
    // tabs are covered by hoverTab / heldBtn
    this.hoverBtn = null
    this.heldBtn = null
    // chip pressed on down (the action fires on release, like the message boxes)
    this.clickChip = null
    // clickable zones of the bottom chips
    this.footerZones = []
    // merge mode of the pending panel
    this.mergeMode = false
    this.mergeSel = new Set()
    // message the menu (revert/fork/copy) was opened on
    this.msgActionId = null
    // copy function (it can be replaced in tests)
    this.copier = copyToClipboard
    // models detected on the connected providers (/connect asks the API for
    // them): they feed the /model picker and travel nowhere, each frontend
    // keeps its own copy
    this.detectedModels = []
    // the search bar of the model picker (it opens empty, always)
    this.modeloQuery = new TextBuffer('')
    // images pasted in the box, of the message being written: they leave with it
    this.imagenes = []
    // groups unfolded in the model picker (the one in use is, by default)
    this.modeloGrupos = new Map()
    // favorites and recents: the taste of the user, on disk
    this.prefs = loadPrefs()
  }

  /** The backend's store (read it freely; the turns live on the other side) */
  get store() {
    return this.backend.store
  }

  /** Pending messages of the active chat (guides + queue), straight from the backend */
  get pending() {
    return this.backend.pending
  }

  // ------------------------------------------------------------------ lifecycle

  async start() {
    this.backend.seed()
    // the backend publishes everything that happens: this frontend only listens
    this.backend.on(this.onBackend)
    this.out.write(ENTER_ALT + HIDE_CURSOR + BRACKET_PASTE_ON + KEYBOARD_ENHANCED_ON)
    if (this.in.isTTY && this.in.setRawMode) this.in.setRawMode(true)
    this.in.resume()
    this.enableMouse()
    this.running = true

    this.rest = ''
    this.in.on('data', this.onData)
    this.out.on?.('resize', this.onResize)

    this.render()
    // una sesión nueva ya ve los modelos de los proveedores conectados: no
    // hace falta abrir /connect para que aparezcan en el picker
    this.detectModels()
    return this
  }

  /**
   * The backend notifies: every event (except a transient notice) repaints,
   * and the spinner timer follows the busy state of the chats.
   */
  onBackend = (ev) => {
    if (ev.type === 'notice') {
      this.showToast(ev.text, ev.kind)
      return
    }
    this.scheduleRender()
    this.ensureTimer()
  }

  enableMouse() {
    if (this.in.isTTY) this.out.write(MOUSE_ON)
  }

  disableMouse() {
    if (this.in.isTTY) this.out.write(MOUSE_OFF)
  }

  destroy() {
    this.running = false
    if (this.timer) clearInterval(this.timer)
    this.in.off('data', this.onData)
    this.out.off?.('resize', this.onResize)
    // the turns in course stop with the frontend that was watching them
    this.backend.close()
    this.in.pause?.()
    if (this.in.isTTY && this.in.setRawMode) this.in.setRawMode(false)
    this.disableMouse()
    this.out.write(SHOW_CURSOR + BRACKET_PASTE_OFF + KEYBOARD_ENHANCED_OFF + EXIT_ALT)
  }

  quit() {
    this.destroy()
    if (this.onQuit) this.onQuit()
    // ^c closes THIS frontend: the backend keeps running in the background
    // (the engine turns keep going), until `deca.js backend stop`
    console.log('the backend keeps running — "node bin/deca.js backend stop" stops it')
    process.exit(0)
  }

  // ------------------------------------------------------------------ size

  get size() {
    const cols = this.out.columns || 80
    const rows = this.out.rows || 24
    return { w: cols, h: rows }
  }

  onResize = () => {
    this.render()
  }

  // ------------------------------------------------------------------ render

  scheduleRender() {
    if (!this.running) return
    this.render()
  }

  /** Spinner timer while streaming */
  ensureTimer() {
    const busy = this.store.chats.some((c) => c.busy)
    if (busy && !this.timer) {
      this.timer = setInterval(() => {
        this.frame += 1
        this.render()
      }, 90)
    } else if (!busy && this.timer) {
      clearInterval(this.timer)
      this.timer = null
      this.render()
    }
  }

  render() {
    if (!this.running) return
    this.frame += this.store.chats.some((c) => c.busy) ? 1 : 0
    const { w, h } = this.size
    const t = this.store.theme

    // screen too small: a notice instead of breaking the layout
    if (h < MIN_HEIGHT || w < MIN_WIDTH) {
      const s = this.screen
      s.begin(w, h)
      s.clear({ bg: t.base.bg })
      const msg = `need ${MIN_WIDTH}x${MIN_HEIGHT} — I have ${w}x${h}`
      s.text(0, Math.floor(h / 2), msg, { fg: t.msgTool.err, bold: true }, w)
      s.flush()
      return
    }

    const chat = this.store.active
    const layout = computeLayout(w, h, this.inputLines, 1)

    const s = this.screen
    s.begin(layout.width, layout.height)
    s.clear({ bg: t.base.bg })

    this.tabZones = renderTabbar(s, t, layout.tabbar, this.store, {
      spinnerFrame: this.frame,
      hoverTabId: this.hoverTab,
      heldTabId: this.heldBtn,
    })
    renderSeparator(s, t, layout.separator)
    this.msgRender = renderMessages(s, t, layout.messages, chat, {
      hoverMsgId: this.hoverMsgId,
      heldMsgId: this.heldMsgId,
    })
    this.msgView = this.msgRender ? this.msgRender.view : null
    this.statusZones = renderStatus(s, t, layout.status, {
      streaming: !!chat?.busy,
      label: this.store.status.text,
      spinner: this.frame,
      // el pensamiento del último mensaje, si lo hay (su indicador es clicable)
      think: this.pensamientoActual(),
    })

    const streaming = !!chat?.busy
    renderInput(
      s,
      t,
      layout.input,
      this.buffer,
      {
        focused: !this.store.overlay,
        placeholder: streaming ? 'streaming… ⏎ guide · ^⏎ queue' : 'Ask anything…',
        streaming,
        prefix: chat?.agent === 'plan' ? '◇ ' : t.glyphs.pointer + ' ',
      },
    )

    if (this.popup && this.popup.items.length) {
      this.popupZones = renderPopup(s, t, layout, this.popup)
    } else {
      this.popupZones = []
    }

    // pending messages of the active chat: two notification windows at the top
    // (guides top left, queue top right), without mixing into the history
    const pendItems = this.backend.pendingFor(chat?.id)
    const pendGuides = pendItems.filter((p) => p.kind === 'hint')
    const pendQueued = pendItems.filter((p) => p.kind === 'queued')
    if (pendItems.length) {
      this.pendingZones = renderPendingWindows(s, t, layout.messages, pendGuides, pendQueued, {
        mergeMode: this.mergeMode,
        mergeSel: this.mergeSel,
        hoverKind: PENDING_BUTTONS.includes(this.hoverBtn) ? this.hoverBtn : null,
        heldKind: PENDING_BUTTONS.includes(this.heldBtn) ? this.heldBtn : null,
      })
    } else {
      this.pendingZones = []
    }
    if (this.mergeMode && !pendQueued.length) {
      // only queued messages are merged: with none left, the mode closes
      this.mergeMode = false
      this.mergeSel.clear()
    }

    // notices: all at the top, stacked; under the queue window when there is one
    if (this.toasts.length) {
      renderToasts(s, t, layout.messages, this.toasts, queuedWindowHeight(pendQueued))
    }

    // the bottom bar goes BEFORE the dialog: the scrim of the dialog dims it
    // too (a dialog is modal: only the dialog stays bright)
    this.footerZones = renderFooter(s, t, layout.footer, {
      provider: this.store.provider,
      model: this.store.model,
      mode: this.store.agent,
      modeColor: this.store.agent === 'plan' ? t.info.plan : t.buttonToggle.onBg,
      // think: solo si el modelo en uso piensa (si no, ni chip ni niveles)
      think: modoPiensa(this.modeloActual() || this.store.model) ? this.store.think || 'none' : '',
      // the theme and the workspace are not shown at the bottom (they are in
      // the tab bar and the CTRL+G picker); the path and the context used
      // (234K/1M) are ALWAYS there
      cwd: this.shortCwd(),
      uso: `${fmtCompact(this.backend.usage.tokens)}/${fmtCompact(CONTEXT_WINDOW)}`,
      hoverChip: CHIPS.includes(this.hoverBtn) ? this.hoverBtn : null,
      heldChip: CHIPS.includes(this.heldBtn) ? this.heldBtn : null,
    })

    if (this.store.overlay) {
      this.overlayZones = renderOverlay(s, t, this.store.overlay, layout.width, layout.height)
    } else {
      this.overlayZones = []
    }

    s.flush()
  }

  /**
   * The thinking of the LAST message of the active chat, if it has one: what
   * the indicator of the status line shows (and what a clic opens or hides).
   * @returns {{ms:number, open:boolean}|null}
   */
  pensamientoActual() {
    const chat = this.store.active
    const ultimo = chat?.messages[chat.messages.length - 1]
    if (!ultimo || ultimo.role !== 'assistant') return null
    const razona = (ultimo.parts || []).find((p) => p.type === 'reason')
    if (!razona) return null
    return { ms: razona.ms || 0, open: !!razona.open, part: razona }
  }

  /** Shortcut: short path of the current directory */
  /** CTRL+W: closes the current chat */
  closeChat() {
    const chat = this.store.active
    if (!chat) return
    this.closeChatById(chat.id)
  }

  /**
   * Closes a specific tab (middle click on it in the tab bar). The backend
   * drops it: its pending messages go out with it, nobody is left waiting on a
   * closed chat.
   */
  closeChatById(chatId) {
    this.backend.closeChat(chatId)
  }

  shortCwd() {
    const home = process.env.HOME
    const cwd = this.store.cwd
    if (home && cwd.startsWith(home)) return '~' + cwd.slice(home.length)
    return cwd.split('/').slice(-2).join('/')
  }

  // ------------------------------------------------------------------ estado

  /** Active chat (shortcut used by commands and tools) */
  get chat() {
    return this.store.active
  }

  /** Status line text (the backend owns it: every frontend sees the same) */
  setStatus(text, kind = 'info') {
    this.backend.setStatus(text, kind)
  }

  // ------------------------------------------------------------------ input

  onData = (chunk) => {
    const data = this.rest + chunk.toString('utf8')
    const { events, rest } = parseKeys(data)
    this.rest = rest
    for (const ev of events) {
      if (ev.type === 'paste') {
        this.pegar(ev.text)
      } else if (ev.type === 'key') {
        this.onKey(ev)
      } else if (ev.type === 'mouse') {
        this.onMouse(ev)
      }
    }
    this.scheduleRender()
  }

  /**
   * Where a paste goes: the field of the dialog that is open (an API key, a
   * new name, the path line) or, with nothing open, the chat box. Before, a
   * paste always ended up in the chat box, and pasting a key was impossible.
   */
  pegar(texto) {
    const limpio = String(texto ?? '').replace(/\r\n/g, '\n')
    if (!limpio) return
    const ov = this.store.overlay
    if (ov?.type === 'ws-rename' || ov?.type === 'connect-key') {
      // a key or a name is ONE line: the newlines of a paste make no sense
      ov.input.insert(limpio.replace(/[\r\n]/g, ''))
      ov.input.end()
      this.scheduleRender()
      return
    }
    if (ov?.type === 'cd') {
      // the path line: the first character clears the field, as when typing
      if (!ov.edit) ov.input.value = ''
      ov.edit = true
      ov.input.insert(limpio.replace(/[\r\n]/g, ''))
      this.scheduleRender()
      return
    }
    this.buffer.insert(limpio)
    this.syncInputHeight()
    this.afterEdit()
  }

  /**
   * ⌃V / ⌃⇧V. The keyboard protocol (which ⇧⏎ needs) reports the shortcut to
   * the app instead of letting the terminal paste, so the clipboard is read
   * here, with the same tools the copy uses. If what there is in the clipboard
   * is an IMAGE, it goes in as its marker: [Image 1], [Image 2]...
   */
  pegarDelPortapapeles() {
    const texto = readFromClipboard()
    if (texto && texto.trim()) {
      this.pegar(texto)
      this.showToast('pasted', 'ok')
      return
    }
    const imagen = readImageFromClipboard()
    if (imagen) {
      this.pegarImagen(imagen)
      return
    }
    this.showToast('cannot read the clipboard (needs xclip, xsel, wl-paste or pbpaste)', 'warn')
  }

  /**
   * An image pasted in the box goes in as its marker ([Image N]) and stays
   * attached to the message that is being written: it travels with it (the
   * models that SEE are the ones that can read it).
   */
  pegarImagen(imagen) {
    const n = this.imagenes.length + 1
    this.imagenes.push(imagen)
    this.buffer.insert(`[Image ${n}]`)
    this.syncInputHeight()
    this.afterEdit()
    const kb = Math.round(imagen.bytes / 1024)
    const ve = esModeloVision(this.store.model)
    this.showToast(
      `[Image ${n}] — ${kb} KB${ve ? '' : ' (the current model does not see images: pick one with a V)'}`,
      ve ? 'ok' : 'warn',
    )
  }

  /**
   * A text selection with the mouse is dropped by the keyboard: you are no
   * longer selecting. A release that never arrived (the mouse went out of the
   * window) used to leave the whole answer painted for ever.
   */
  clearStaleSelection() {
    const chat = this.store.active
    if (this.selecting || this.scrollDrag) return false
    if (!chat?.selection) return false
    chat.selection = null
    chat.selecting = false
    this.scheduleRender()
    return true
  }

  onKey(ev) {
    // la barra espaciadora: el parser la anuncia como 'space', sin texto. Aquí
    // ya es un carácter más, para que escriba donde se esté escribiendo (la
    // caja del chat, la línea de path, un nombre, una API key).
    if (ev.name === 'space' && !ev.ctrl && !ev.alt) ev = { ...ev, name: 'text', text: ' ' }
    const name = ev.name

    // ⌃V / ⌃⇧V: paste. It goes FIRST: with a dialog open (an API key, a name)
    // the shortcut belongs to its field, and the chat box must not get it
    if (ev.ctrl && (name === 'v' || name === 'V')) return this.pegarDelPortapapeles()

    // a selection with the mouse that is left painted is dropped by typing
    this.clearStaleSelection()

    // --- dialog open: it only navigates ---------------------------------------
    if (this.store.overlay) {
      this.onOverlayKey(ev)
      return
    }

    // --- autocompletion popup ------------------------------------------------
    // ⏎ completes the command/file you are typing, and when a valid command
    // is left it runs it right away.
    if (this.popup && this.popup.items.length && name === 'enter') {
      // if completing leaves a full command it runs right away ("/workspace be"
      // completes to an existing workspace and switches to it); when it still
      // carries an empty <placeholder> you get to type it
      this.applyPopupRow(this.popup.index)
      return
    }
    if (this.popup && this.popup.items.length) {
      if (name === 'up') return movePopup(this.popup, -1)
      if (name === 'down') return movePopup(this.popup, 1)
      if (name === 'escape') { this.popup = null; return }
      if (name === 'tab') return this.applyPopup()
    }

    // ⏎ sends. ⇧⏎ and ⌥⏎ insert a newline (the box grows and wraps by words).
    // ^⏎ queues it. ^j does nothing anymore.
    // (it goes before the global shortcuts so ctrl does not eat it)
    if (name === 'enter' && (ev.alt || ev.shift)) {
      this.buffer.insert('\n')
      this.syncInputHeight()
      this.afterEdit()
      return
    }
    if (name === 'enter' && ev.ctrl) {
      this.enqueue()
      return
    }

    // --- global shortcuts ------------------------------------------------------
    if (ev.ctrl) {
      switch (name) {
        case 'q': return this.quit()      // still works, but CTRL+C is the one to exit
        case 'c': return this.quit()
        case 't': return this.newChat()
        case 'g': return this.openThemePicker()
        case 'n': return this.newChat()
        case 'w': return this.closeChat()
        case 's': return this.openSessionPicker()
        case 'd': return this.openModelPicker()
        case 'k': return this.openConnect()
        case 'l': return this.clearChat()
        case 'up': return this.selectMessage(-1)
        case 'down': return this.selectMessage(1)
        case 'left': return ev.shift ? this.store.cycleWorkspace(-1) : this.store.cycle(-1)
        case 'right': return ev.shift ? this.store.cycleWorkspace(1) : this.store.cycle(1)
        case 'u': {
          const cur = this.buffer.lines[this.buffer.cy]
          this.buffer.lines[this.buffer.cy] = cur.slice(this.buffer.cx)
          // el cursor baja a 0: si no, se queda colgando más allá del texto
          this.buffer.cx = 0
          return this.afterEdit()
        }
      }
      return
    }

    switch (name) {
      case 'escape':
        // with merge mode open, esc cancels the selection
        if (this.mergeMode) {
          this.mergeMode = false
          this.mergeSel.clear()
          this.scheduleRender()
          return
        }
        // the turn of the chat being viewed is interrupted
        this.backend.interrupt(this.store.active?.id)
        return
      case 'enter':
        return this.submit()
      case 'tab':
      case 'shift+tab': {
        // ⇧tab goes backwards through the catalog
        this.agentDir = name === 'shift+tab' ? -1 : 1
        return this.toggleAgent()
      }
      case 'backspace':
        this.buffer.backspace()
        this.syncInputHeight()
        this.soltarImagenesBorradas()
        return this.afterEdit()
      case 'delete':
        this.buffer.del()
        this.syncInputHeight()
        this.soltarImagenesBorradas()
        return this.afterEdit()
      case 'left':
        this.buffer.moveLeft()
        return this.afterEdit()
      case 'right':
        this.buffer.moveRight()
        return this.afterEdit()
      case 'up':
        // with wrapped text, ↑ moves through visual rows before pulling history
        if (this.buffer.canUp()) this.buffer.moveUp()
        else this.historyPrev()
        return this.afterEdit()
      case 'down':
        if (this.buffer.canDown()) this.buffer.moveDown()
        else this.historyNext()
        return this.afterEdit()
      case 'home':
        this.buffer.home()
        return this.afterEdit()
      case 'end':
        this.buffer.end()
        return this.afterEdit()
      case 'pageup':
        return this.scrollChat(5)
      case 'pagedown':
        return this.scrollChat(-5)
    }

    // --- ALT+1…9: jump to a tab ------------------------------------------------
    // the ALONE digits always type into the box: the chat keeps the focus, so
    // it does not matter what you press first. With alt the parser puts the
    // character in `name` (ESC+1 or CSI-u), not in `text`.
    if (ev.alt && /^[1-9]$/.test(ev.name || '')) {
      return this.store.activate(Number(ev.name) - 1)
    }

    if (ev.text === 'o' && this.buffer.blank) return this.expandSelection()

    // `r` con la caja vacía y lo último siendo un error: se vuelve a preguntar
    // (si no hay error detrás, la r se escribe como cualquier otra letra)
    if (ev.text === 'r' && this.buffer.blank) return this.retryLast()

    // --- regular text ---------------------------------------------------------
    if (ev.text) {
      this.buffer.insert(ev.text)
      this.syncInputHeight()
      this.afterEdit()
    }
  }

  /**
   * An [Image N] erased from the box takes its image with it: what is no
   * longer in the text is no longer attached to the message.
   */
  soltarImagenesBorradas() {
    if (!this.imagenes.length) return
    const texto = this.buffer.value
    this.imagenes = this.imagenes.filter((_, i) => texto.includes(`[Image ${i + 1}]`))
  }

  /**
   * The box measures its height in VISUAL ROWS (text wrapped by words):
   * it grows up to 6 rows and from there it scrolls.
   */
  syncInputHeight() {
    const width = Math.max(10, this.size.w - 4)
    this.inputLines = Math.min(6, this.buffer.rows(width).length)
  }

  afterEdit() {
    this.updatePopup()
    this.backend.estimateUsage()
    this.scheduleRender()
  }

  // ------------------------------------------------------------------ mouse

  /** Current layout (the mouse may arrive between renders) */
  currentLayout() {
    const { w, h } = this.size
    return computeLayout(w, h, this.inputLines, 1)
  }

  /** Scroll bar column, or null when there is no history to show */
  scrollbarColumn() {
    const layout = this.currentLayout()
    const view = this.msgView
    if (!view) return null
    const maxScroll = this.msgRender.maxScroll
    if (maxScroll <= 0) return null
    return { x: layout.messages.x + layout.messages.w - 1, y: layout.messages.y, h: layout.messages.h }
  }

  /** Converts a screen position into {line, col} inside the history */
  hitMessages(x, y) {
    const view = this.msgView
    if (!view) return null
    if (y < view.y || y >= view.y + view.h) return null
    if (x < view.x || x >= view.x + view.w) return null
    const row = y - view.y
    if (row >= view.end - view.start) return null
    const line = this.msgRender.lines[view.start + row]
    if (!line) return null
    return { line: view.start + row, col: Math.max(0, x - view.x), row }
  }

  /** Jumps the scroll to the given position (mouse over the bar) */
  jumpScroll(mouseY) {
    const chat = this.store.active
    const view = this.msgView
    if (!chat || !view) return
    const maxScroll = this.msgRender.maxScroll
    if (maxScroll <= 0) return
    const rel = (mouseY - view.y) / Math.max(1, view.h)
    const clamped = Math.min(1, Math.max(0, rel))
    // all the way up = old history (maximum scroll); bottom = the end
    chat.scroll = Math.round((1 - clamped) * maxScroll)
    chat.follow = chat.scroll === 0
    this.scheduleRender()
  }

  /**
   * Mouse motion (no button): over a dialog the option under the mouse is
   * selected (as the arrows would); outside, it lightens the tab or the
   * own-message box underneath and marks the chips / pending buttons.
   */
  onHover(ev) {
    // --- with a dialog open nothing behind it is hovered: the top layer
    // rules, the same as with clicks
    const ov = this.store.overlay
    if (ov && ov.items && ov.items.length) {
      // a row may take more than one line (its description wraps): any of them
      // is the row
      const zone = this.overlayZones.find(
        (z) => ev.y >= z.y && ev.y < z.y + (z.h || 1) && ev.x >= z.x && ev.x < z.x + z.w,
      )
      if (zone && !zone.ruta && zone.index !== ov.index) {
        // the row is MARKED (the hover is seen), but a model is NOT chosen by
        // passing the mouse over it: that is a click (or ⏎), never a hover
        ov.index = zone.index
        this.previewThemeAt(ov.index)
        this.scheduleRender()
      }
      // anything that was highlighted below stays clean while the dialog is up
      if (this.hoverTab || this.hoverBtn || this.hoverMsgId) {
        this.hoverTab = null
        this.hoverBtn = null
        this.hoverMsgId = null
        this.scheduleRender()
      }
      return
    }

    // --- autocompletion popup: the row under the mouse is selected ---------
    // (the whole row reacts, as with the arrows: ↑↓ move, ⇥ completes)
    if (this.popup && this.popup.items.length) {
      // a row may take more than one line (its description wraps): any of
      // them is the row
      const zone = this.popupZones.find(
        (z) => ev.y >= z.y && ev.y < z.y + (z.h || 1) && ev.x >= z.x && ev.x < z.x + z.w,
      )
      if (zone) {
        if (zone.index !== this.popup.index) {
          this.popup.index = zone.index
          this.scheduleRender()
        }
        return
      }
    }

    const layout = this.currentLayout()
    let changed = false

    let tab = null
    if (ev.y === layout.tabbar.y) {
      const zone = this.tabZones.find((z) => ev.x >= z.x && ev.x < z.x + z.w)
      tab = zone ? zone.chatId : null
    }
    if (tab !== this.hoverTab) {
      this.hoverTab = tab
      changed = true
    }

    const btn = this.hitButton(ev.x, ev.y)
    if (btn !== this.hoverBtn) {
      this.hoverBtn = btn
      changed = true
    }

    const box = this.hitUserBox(ev.x, ev.y)
    const msgId = box ? box.msgId : null
    if (msgId !== this.hoverMsgId) {
      this.hoverMsgId = msgId
      changed = true
    }

    if (changed) this.scheduleRender()
  }

  /**
   * BUTTON under these coordinates, or null: the chips of the bottom bar
   * ('model' / 'mode') and the buttons of the pending windows
   * ('merge' / 'confirm' / 'cancel'). The row of a pending window is not a
   * button: it is "send now", as always.
   */
  hitButton(x, y) {
    const layout = this.currentLayout()
    if (y === layout.footer.y) {
      const z = this.footerZones.find((z) => x >= z.x && x < z.x + z.w)
      return z ? z.id : null
    }
    // la línea de estado, cuando lleva el indicador de pensar (clic lo abre)
    if (y === layout.status.y) {
      const z = this.statusZones.find((z) => x >= z.x && x < z.x + z.w)
      return z ? z.id : null
    }
    const pz = this.pendingZones.find((z) => y === z.y && x >= z.x && x < z.x + z.w)
    if (pz && PENDING_BUTTONS.includes(pz.kind)) return pz.kind
    return null
  }

  /** Tab or button of the top bar under these coordinates (chatId / __prev__ / __next__ / __new__) */
  hitTabbar(x, y) {
    const layout = this.currentLayout()
    if (y !== layout.tabbar.y) return null
    const z = this.tabZones.find((z) => x >= z.x && x < z.x + z.w)
    return z ? z.chatId : null
  }

  /** Box of an own message under these coordinates (or null) */
  hitUserBox(x, y) {
    const render = this.msgRender
    const view = this.msgView
    if (!render || !render.boxes || !render.boxes.size || !view) return null
    if (y < view.y || y >= view.y + view.h) return null
    const absLine = view.start + (y - view.y)
    const rel = x - view.x
    for (const [msgId, box] of render.boxes) {
      if (absLine < box.start || absLine > box.end) continue
      if (rel < box.x0 || rel > box.x1) continue
      return { msgId, ...box }
    }
    return null
  }

  /**
   * Closes the dialog as `esc` would: coming back from the previews (theme,
   * model) and from the folder browser. A click outside the dialog does the
   * same: a dialog is modal, clicking outside leaves it.
   */
  overlayCancel() {
    const ov = this.store.overlay
    if (!ov) return
    if (ov.type === 'themes' && this.themeBeforePicker) {
      this.store.setTheme(this.themeBeforePicker)
      this.setStatus(`theme ${this.store.theme.name}`, 'ok')
    }
    if (ov.type === 'models' && this.modelBefore) {
      this.store.setModel(this.modelBefore.provider, this.modelBefore.model)
      this.setStatus(`model ${this.store.provider}/${this.store.model}`, 'ok')
    }
    if (ov.type === 'cd') this.cdClose()
    this.store.closeOverlay()
  }

  onMouse(ev) {
    // --- hover: follow the mouse across tabs and messages ---------------------
    if (ev.action === 'move') return this.onHover(ev)

    // --- dialog open: the wheel belongs to the dialog ---------------------------
    // over the box it walks the list and, at the end, it stays there (a menu
    // never lets the scroll reach the history behind, nor does it close by
    // itself). Scrolling over the dimmed background closes it, like esc.
    if (this.store.overlay && (ev.button === 'wheelUp' || ev.button === 'wheelDown')) {
      const ov = this.store.overlay
      const r = ov.rect
      const inside = r && ev.x >= r.x && ev.x < r.x + r.w && ev.y >= r.y && ev.y < r.y + r.h
      if (inside) {
        if (scrollOverlay(ov, ev.button === 'wheelUp' ? -1 : 1, this.size.h)) {
          // walking the list moves the marker: the THEME is previewed with it,
          // but a model is never chosen by scrolling: that is a click or ⏎
          this.previewThemeAt(ov.index)
          this.scheduleRender()
        }
      } else {
        this.overlayCancel()
      }
      return
    }

    // --- autocompletion popup: wheel and click on the rows --------------------
    if (this.popup && this.popup.items.length) {
      // the wheel over the popup scrolls the LIST (↑↓ move the selection)
      if (ev.button === 'wheelUp' || ev.button === 'wheelDown') {
        const r = this.popup.rect
        const inside = r && ev.x >= r.x && ev.x < r.x + r.w && ev.y >= r.y && ev.y < r.y + r.h
        if (inside) {
          scrollPopup(this.popup, ev.button === 'wheelUp' ? -1 : 1, popupVisibleRows(this.currentLayout(), this.popup.items.length))
          this.scheduleRender()
          return
        }
      }
      if (ev.action === 'down' && ev.button === 'left') {
        const zone = this.popupZones.find(
          (z) => ev.y >= z.y && ev.y < z.y + (z.h || 1) && ev.x >= z.x && ev.x < z.x + z.w,
        )
        if (zone) {
          // a click runs the command too (unless it still needs its argument)
          this.applyPopupRow(zone.index)
          return
        }
      }
      // a click INSIDE the popup that is not a row (the title, the border)
      // does nothing either: only what is outside closes it
      if (ev.action === 'down' && this.popup.rect && dentroDe(this.popup.rect, ev)) return
    }

    // --- releasing the button --------------------------------------------------
    if (ev.action === 'up') {
      this.heldMsgId = null
      this.heldBtn = null
      if (this.scrollDrag) {
        this.scrollDrag = false
        this.scheduleRender()
        return
      }
      if (this.selecting) {
        this.finishSelection()
        return
      }
      // the chips run on release (press + release on the same one), like the
      // menu of the own message boxes
      if (this.clickChip) {
        const chip = this.clickChip
        this.clickChip = null
        if (this.hitButton(ev.x, ev.y) === chip) this.chipClick(chip)
        this.scheduleRender()
        return
      }
      this.clickChip = null
      return
    }

    // --- dragging ---------------------------------------------------------------
    if (this.scrollDrag && (ev.action === 'drag' || ev.action === 'move')) {
      this.jumpScroll(ev.y)
      return
    }
    if (this.selecting && ev.action === 'drag') {
      const hit = this.hitMessages(ev.x, ev.y)
      const chat = this.store.active
      if (hit && chat && chat.selection) {
        chat.selection = { a: chat.selection.a, b: { line: hit.line, col: hit.col } }
        this.scheduleRender()
      }
      return
    }

    if (ev.action !== 'down') return

    // --- hold: any button under the press glows while it is held down --------
    // (tabs and the < > + buttons of the bar glow too, but their hover is
    // `hoverTab`: here only the pressed state is remembered)
    // only the LEFT button holds: the wheel (which has no release) scrolls
    const heldTab = ev.button === 'left' ? this.hitTabbar(ev.x, ev.y) : null
    const pressed = heldTab || (ev.button === 'left' ? this.hitButton(ev.x, ev.y) : null)
    if (pressed !== this.heldBtn) {
      this.heldBtn = pressed
      this.scheduleRender() // the pressed state paints on the spot
    }
    if (this.heldBtn && CHIPS.includes(this.heldBtn)) this.clickChip = this.heldBtn

    // --- dialog open: its rows are clickable too ------------------------------
    if (this.store.overlay) {
      const ov = this.store.overlay
      // a row of a dialog may take more than one line: any of them is the row
      const zone = this.overlayZones.find(
        (z) => ev.y >= z.y && ev.y < z.y + (z.h || 1) && ev.x >= z.x && ev.x < z.x + z.w,
      )
      // a click on the path line of the browser: the cursor goes there to edit
      if (zone && zone.elegir && ov.type === 'cd' && ev.action === 'down') {
        // the "choose" button: the folder the browser is on is THE path
        this.wsElegirAqui()
        return
      }
      // a click on the search bar of /models: the cursor goes there
      if (zone && zone.buscar && ov.type === 'models' && ev.action === 'down') {
        ov.qEdit = true
        this.modeloQuery.end()
        this.scheduleRender()
        return
      }
      if (zone && zone.ruta && ov.type === 'cd' && ev.action === 'down') {
        ov.edit = true
        ov.input.end()
        this.scheduleRender()
        return
      }
      // right click over a workspace: menu with rename · color · close
      if (ev.button === 'right' && ov.type === 'workspaces') {
        if (zone) {
          ov.index = zone.index
          const menu = this.wsActionsOverlay((ov.items || [])[zone.index])
          if (menu) this.store.openOverlay(menu)
          return
        }
        this.overlayCancel() // outside: it closes like esc
        return
      }
      if (zone) {
        const ov = this.store.overlay
        ov.index = zone.index
        // a dialog only closes when the row says so: entering a folder keeps
        // the browser open, and a click on a row that does nothing (help)
        // does not close it either
        if (ov.type === 'themes') {
          this.previewThemeAt(ov.index)
          this.store.closeOverlay()
          this.setStatus(`theme ${this.store.theme.name}`, 'ok')
          return
        }
        if (ov.type === 'ws-colors') {
          this.wsApplyColor(ov.wsId, (ov.items || [])[ov.index].color)
          return
        }
        if (ov.type === 'ws-actions') {
          this.wsActionRun((ov.items || [])[ov.index])
          return
        }
        if (ov.type === 'connect-actions') {
          this.connectActionRun((ov.items || [])[ov.index])
          return
        }
        if (ov.type === 'models') {
          const item = (ov.items || [])[ov.index]
          if (item && item.nuevo) return this.openConnect()
          // a click on a group header unfolds it too
          if (item && item.group) return this.modeloGrupoToggle(item.provider)
          this.elegirModelo(item)
          this.store.closeOverlay()
          return
        }
        if (ov.type === 'chats') {
          const item = (ov.items || [])[ov.index]
          if (item) this.store.activate(this.store.activeChats.findIndex((c) => c.id === item.chatId))
          this.store.closeOverlay()
          return
        }
        if (ov.type === 'sessions') {
          this.sessionOpen((ov.items || [])[ov.index])
          this.store.closeOverlay()
          return
        }
        if (ov.type === 'workspaces') {
          const item = (ov.items || [])[ov.index]
          if (item && item.nuevo) return this.openWorkspacePath()
          this.workspaceOpen(item)
          this.store.closeOverlay()
          return
        }
        if (ov.type === 'cd') {
          this.cdEnter(ov.index) // entering a folder walks, it does not close
          return
        }
        if (ov.type === 'connect') {
          this.connectPick((ov.items || [])[ov.index])
          return
        }
        if (ov.type === 'agents') {
          this.agentPick((ov.items || [])[ov.index])
          return
        }
        if (ov.type === 'think-variants') {
          this.thinkPick((ov.items || [])[ov.index])
          return
        }
        if (ov.type === 'msg-actions') {
          this.msgActionRun((ov.items || [])[ov.index])
          this.store.closeOverlay()
          return
        }
        // any other dialog (help, for instance): the click does nothing
        return
      }
      // a click INSIDE the box that is not a row (the title, the border, the
      // space under the rows) does nothing either: only what is OUTSIDE closes
      const r = ov.rect
      if (r && dentroDe(r, ev)) return
      // a click outside the dialog closes it, as esc would
      this.overlayCancel()
      return
    }

    // the wheel over the tab bar scrolls the tab window
    // scrolling is not selecting either: a selection left painted goes away
    this.clearStaleSelection()
    if ((ev.button === 'wheelUp' || ev.button === 'wheelDown') && ev.y === this.currentLayout().tabbar.y) {
      return this.store.scrollTabs(ev.button === 'wheelUp' ? -1 : 1)
    }
    if (ev.button === 'wheelUp') return this.scrollChat(3)
    if (ev.button === 'wheelDown') return this.scrollChat(-3)

    // --- pending panel: send now / merge ---------------------------------------
    const pz = this.pendingZones.find((z) => ev.y === z.y && ev.x >= z.x && ev.x < z.x + z.w)
    if (pz) return this.onPendingClick(pz)

    // a click outside the popup closes it (the list only makes sense while typing)
    const dentroInput = (() => {
      const l = this.currentLayout()
      return ev.y >= l.input.y && ev.y < l.input.y + l.input.h
    })()
    if (!dentroInput) this.popup = null

    // --- scroll bar: click and drag ----------------------------------------------
    const sb = this.scrollbarColumn()
    if (sb && ev.x === sb.x) {
      this.scrollDrag = true
      this.selecting = false
      this.jumpScroll(ev.y)
      return
    }

    const layout = this.currentLayout()

    // --- tabs -------------------------------------------------------------------
    if (ev.y === layout.tabbar.y) {
      for (const z of this.tabZones) {
        if (ev.x >= z.x && ev.x < z.x + z.w) {
          if (z.chatId === '__prev__') return this.store.scrollTabs(-1)
          if (z.chatId === '__next__') return this.store.scrollTabs(1)
          if (z.chatId === '__new__') return this.newChat()
          // the workspace name (top left) opens its picker
          if (z.chatId === '__ws__') return this.openWorkspacePicker()
          // middle click on a tab closes it (it never closes the last one)
          if (ev.button === 'middle') return this.closeChatById(z.chatId)
          this.store.activate(this.store.chats.findIndex((c) => c.id === z.chatId))
          return
        }
      }
    }

    // --- text selection in the messages --------------------------------------
    if (this.store.overlay) return
    if (ev.button !== 'left') return
    // box of an own message: it stays bright and, when it is only a click
    // (no dragging), the revert · fork · copy menu opens
    const boxHit = this.hitUserBox(ev.x, ev.y)
    if (boxHit) this.heldMsgId = boxHit.msgId
    const hit = this.hitMessages(ev.x, ev.y)
    if (hit) {
      const chat = this.store.active
      if (chat) {
        this.selecting = true
        chat.selecting = true
        this.clickBox = boxHit ? boxHit.msgId : null
        chat.selection = { a: { line: hit.line, col: hit.col }, b: { line: hit.line, col: hit.col } }
        this.scheduleRender()
      }
    }
  }

  /** On mouse release: copies the selection and notifies (success or failure) */
  finishSelection() {
    const chat = this.store.active
    this.selecting = false
    if (!chat) return
    chat.selecting = false

    const sel = normalizeSelection(chat.selection)
    const boxId = this.clickBox
    this.clickBox = null
    if (!sel) {
      chat.selection = null
      // simple click on an own box: revert · fork · copy menu
      if (boxId) {
        this.openMsgMenu(boxId)
        this.scheduleRender()
        return
      }
      this.showToast('no text selected', 'warn')
      return
    }
    const text = selectedText(this.msgRender.lines, chat.selection).replace(/\s+$/, '')
    if (!text.trim()) {
      chat.selection = null
      if (boxId) {
        this.openMsgMenu(boxId)
        this.scheduleRender()
        return
      }
      this.showToast('no text selected', 'warn')
      return
    }

    const result = this.copier(text, this.out)
    if (result && result.ok) {
      const words = text.trim().split(/\s+/).length
      const meta = result.via === 'OSC 52' ? ' (OSC 52)' : ''
      this.showToast(`copied: ${words} ${words === 1 ? 'word' : 'words'}${meta}`, 'ok')
    } else {
      this.showToast(`could not copy — ${result?.reason || 'error'}`, 'err')
    }
    this.scheduleRender()
  }

  /** Floating notice for a few seconds (they stack at the top, all at once) */
  showToast(text, kind = 'ok') {
    const id = ++this.toastSeq
    this.toasts.push({ id, text, kind })
    if (this.toasts.length > 4) this.toasts.shift()
    setTimeout(() => {
      const i = this.toasts.findIndex((t) => t.id === id)
      if (i !== -1) this.toasts.splice(i, 1)
      if (this.running) this.render()
    }, 2600)
    this.scheduleRender()
  }

  /** The most recent notice (the tests look at it here) */
  get toast() {
    return this.toasts[this.toasts.length - 1] || null
  }

  // ------------------------------------------------------------------ actions

  scrollChat(delta) {
    const chat = this.store.active
    if (!chat) return
    // el scroll SNAPEA a los mensajes: la vista se coloca en el borde de uno,
    // para no dejar ninguno partido por la mitad. Pero es un snap suave: si en
    // el segmento no hay ningún borde (un mensaje largo que ocupa media pantalla
    // y pico) no se snapea, y el salto nunca es exagerado
    const view = this.msgRender
    const lineas = view?.lines || []
    const altura = view?.view?.h || 0
    const total = lineas.length
    const maxScroll = Math.max(0, total - altura)
    // scroll = 0 es el final; al subir, el top baja de índice
    const inicioAntes = Math.max(0, Math.min(total - chat.scroll - altura, maxScroll))
    let inicio = Math.max(0, Math.min(inicioAntes - delta, maxScroll))
    if (lineas.length && altura) {
      // bordes de mensaje: la primera línea de cada uno
      const bordes = [0]
      for (let i = 1; i < lineas.length; i++) {
        if (lineas[i].msgId !== lineas[i - 1].msgId) bordes.push(i)
      }
      // tolerancia: un trozo de la pantalla. Más lejos que eso, no se snapea
      const tolerancia = Math.max(3, Math.floor(altura / 3))
      if (delta >= 0) {
        // hacia lo viejo: el borde del mensaje en el que caemos, si empieza cerca
        let actual = 0
        for (const b of bordes) if (b <= inicio) actual = b
        if (inicio - actual <= tolerancia && actual < inicioAntes) inicio = actual
      } else {
        // hacia lo nuevo: el siguiente borde, si queda cerca
        const siguiente = bordes.find((b) => b >= inicio)
        if (siguiente !== undefined && siguiente - inicio <= tolerancia && siguiente > inicioAntes) {
          inicio = siguiente
        }
      }
    }
    chat.scroll = Math.max(0, Math.min(total - inicio - altura, maxScroll))
    if (chat.scroll === 0) chat.follow = true
    this.backend.estimateUsage()
    this.scheduleRender()
  }

  selectMessage(dir) {
    const chat = this.store.active
    if (!chat) return
    moveSelection(chat, dir)
    this.scheduleRender()
  }

  expandSelection() {
    const chat = this.store.active
    if (!chat) return
    const msg = chat.selected
    if (!msg) return
    for (const part of msg.parts) {
      if (part.type === 'tool' && part.output) part.expanded = !part.expanded
    }
    this.scheduleRender()
  }

  toggleAgent() {
    // tab / ⇧tab walk through the WHOLE catalog: two agents today, more later
    const next = nextAgent(this.store.agent, this.agentDir || 1)
    this.applyAgent(next.id)
  }

  /** Puts an agent in charge (the store, the active chat and the footer) */
  applyAgent(id) {
    const agent = agentById(id)
    if (!agent) return
    this.store.setAgent(agent.id)
    const chat = this.store.active
    if (chat) chat.agent = agent.id
    this.setStatus(`mode ${agent.id}`, 'info')
  }

  /** Picker of agents (/agent): a row per agent, with the current one marked */
  openAgentPicker() {
    const items = AGENTS.map((a) => ({
      id: a.id,
      label: a.name,
      desc: a.desc,
      // each agent with its own color, like the providers in /model (a full
      // square: the color of a mode is seen at a glance)
      color: a.color,
      swatch: true,
      // a ✓ marks the one in charge, on the right of the row
      shortcut: a.id === this.store.agent ? '✓' : '',
    }))
    this.store.openOverlay({
      type: 'agents',
      minWidth: 54,
      index: Math.max(0, AGENTS.findIndex((a) => a.id === this.store.agent)),
      scrollTop: 0,
      items,
    })
  }

  /** ⏎ (or a click) on a row of the agent picker */
  agentPick(item) {
    if (!item || !item.id) return
    this.applyAgent(item.id)
    this.showToast(`mode ${item.id}`, 'ok')
    this.store.closeOverlay()
  }

  /** Click on a chip of the bottom bar: the model chip opens the picker, the
   * mode chip OPENS /agent, and the think chip opens its variants (a model
   * that does not think has no chip: nothing is forced) */
  chipClick(id) {
    if (id === 'model') this.openModelPicker()
    else if (id === 'mode') this.openAgentPicker()
    else if (id === 'think') this.openThinkPicker()
    // a clic en la ruta de abajo: el navegador de carpetas (/cd)
    else if (id === 'cwd') this.openCd()
    // un clic en "Thinking…"/"Thought …": muestra o esconde el pensamiento
    else if (id === 'think-toggle') this.togglePensamiento()
  }

  /** Muestra o esconde el pensamiento del último mensaje (está greyed out) */
  togglePensamiento() {
    const pensamiento = this.pensamientoActual()
    if (!pensamiento?.part) return
    pensamiento.part.open = !pensamiento.part.open
    this.scheduleRender()
  }

  /** Picker of the thinking levels of the model in use (none/low/medium/high) */
  openThinkPicker() {
    if (!modoPiensa(this.store.model)) return
    const items = THINK_LEVELS.map((nivel) => ({
      id: nivel,
      label: nivel,
      desc:
        nivel === 'none'
          ? 'it answers straight, without thinking'
          : nivel === 'low'
            ? 'it thinks a little before answering'
            : nivel === 'medium'
              ? 'it thinks before answering'
              : 'it thinks as much as it can',
      shortcut: nivel === this.store.think ? '✓' : '',
    }))
    this.store.openOverlay({
      type: 'think-variants',
      minWidth: 46,
      index: Math.max(0, THINK_LEVELS.indexOf(this.store.think)),
      scrollTop: 0,
      items,
    })
  }

  /** ⏎ (or a click) on a row of the thinking levels */
  thinkPick(item) {
    if (!item || !item.id) return
    this.store.setThink(item.id)
    this.setStatus(`think ${this.store.think}`, 'ok')
    this.store.closeOverlay()
  }

  newChat() {
    const chat = this.backend.newChat({ title: 'new chat', agent: this.store.agent, notice: 'new tab — type to start' })
    this.buffer.value = ''
    this.buffer.scrollY = 0
    this.inputLines = 1
    this.mergeMode = false
    this.mergeSel.clear()
    this.setStatus('new chat', 'ok')
    // el chat nuevo se queda con el modelo por defecto (si hay uno marcado)
    this.modeloPorDefecto()
    return chat
  }

  /**
   * The model of a NEW chat: the DEFAULT one, which is a single model (the one
   * you marked with d in the picker). It is applied and the chat says so; with
   * no default, the chat keeps the current model, as always.
   */
  modeloPorDefecto() {
    const clave = this.prefs.default?.[0]
    if (!clave) return
    const m = this.modelFind(clave)
    if (m) this.elegirModelo(m)
  }

  /** d over a row of the picker: THE default model (only one fits) */
  modeloDefToggle(item) {
    if (!item || !item.provider || !item.id) return
    const clave = `${item.provider}/${item.id}`
    const era = this.prefs.default?.[0] === clave
    this.prefs.default = era ? [] : [clave]
    savePrefs(this.prefs)
    this.showToast(
      era ? `${item.id} is not the default anymore` : `${item.id} is the default for the new chats`,
      'ok',
    )
    const antes = this.store.overlay
    if (antes?.type === 'models') this.store.openOverlay(this.modelsOverlay(antes.scrollTop || 0))
  }

  clearChat() {
    this.backend.clearChat(this.store.active?.id)
    this.setStatus('history cleared', 'ok')
  }

  // ------------------------------------------------------------------ history

  historyPrev() {
    if (!this.history.length) return
    if (this.historyIndex === -1) this.historyIndex = this.history.length - 1
    else this.historyIndex = Math.max(0, this.historyIndex - 1)
    this.buffer.value = this.history[this.historyIndex]
    this.buffer.cy = this.buffer.lineCount - 1
    this.buffer.scrollY = 0
    this.syncInputHeight()
  }

  historyNext() {
    if (this.historyIndex === -1) return
    this.historyIndex += 1
    if (this.historyIndex >= this.history.length) {
      this.historyIndex = -1
      this.buffer.value = ''
    } else {
      this.buffer.value = this.history[this.historyIndex]
    }
    this.buffer.scrollY = 0
    this.syncInputHeight()
  }

  // ------------------------------------------------------------------ popup

  updatePopup() {
    // /workspace <partial>: complete with the workspaces that already exist
    // ("/workspace be" suggests "bertocola" when there is one)
    const wsMatch = /^\/workspace\s+(\S*)$/.exec(this.buffer.lines[this.buffer.cy] || '')
    if (wsMatch) {
      const q = wsMatch[1].toLowerCase()
      const items = this.store.workspaces
        .filter((w) => w.name.includes(q))
        .map((w) => {
          const n = this.store.chatsFor(w.id).length
          return { label: w.name, desc: `${n} chat${n === 1 ? '' : 's'}` }
        })
      this.popup = items.length
        ? {
            kind: 'ws-names',
            title: 'workspaces',
            items,
            index: 0,
            scrollTop: 0,
            start: (this.buffer.lines[this.buffer.cy] || '').length - wsMatch[1].length,
            token: wsMatch[1],
          }
        : null
      return
    }
    const token = this.currentToken()
    if (token.startsWith('/')) {
      const items = matchCommands(token)
      this.popup = items.length
        ? { kind: 'commands', title: 'commands', items, index: 0, scrollTop: 0, start: this.buffer.cx - token.length, token }
        : null
    } else if (token.startsWith('@')) {
      const q = token.slice(1).toLowerCase()
      const items = fileTree
        .filter((f) => f.toLowerCase().includes(q))
        .map((f) => ({ label: f, desc: '' }))
      this.popup = items.length
        ? { kind: 'files', title: 'files', items, index: 0, scrollTop: 0, start: this.buffer.cx - token.length, token }
        : null
    } else {
      this.popup = null
    }
  }

  /** Word under the cursor */
  currentToken() {
    const line = this.buffer.lines[this.buffer.cy] || ''
    const before = Array.from(line).slice(0, this.buffer.cx).join('')
    const m = /([/@][\w./-]*|\/[\w-]*)$/.exec(before)
    return m ? m[1] : ''
  }

  movePopup(dir) {
    if (!this.popup || !this.popup.items.length) return
    movePopup(this.popup, dir)
    this.scheduleRender()
  }

  applyPopup() {
    if (!this.popup || !this.popup.items.length) return
    const item = this.popup.items[this.popup.index]
    const line = this.buffer.lines[this.buffer.cy] || ''
    const cps = Array.from(line)
    const head = cps.slice(0, this.popup.start).join('')
    const tail = cps.slice(this.buffer.cx).join('')
    const insert = (this.popup.kind === 'files' ? '@' : '') + item.label + ' '
    // setLine (not a bare assignment): otherwise the box keeps painting the
    // text of the previous render until you type something else
    this.buffer.setLine(this.buffer.cy, head + insert + tail)
    this.buffer.cx = (head + insert).length
    this.popup = null
    this.afterEdit()
  }

  /**
   * Applies the row of the popup, whether it comes from the keyboard or from
   * a click. If completing leaves a whole command it runs right away: one with
   * a <placeholder> is left written (you still have to fill the argument in).
   */
  applyPopupRow(index) {
    if (!this.popup || !this.popup.items.length) return
    this.popup.index = index
    this.applyPopup()
    const text = this.buffer.value.trim()
    if (this.commandFor(text)) this.submit()
  }

  // ------------------------------------------------------------------ overlays

  openThemePicker() {
    // the current theme is remembered to come back to it with esc
    this.themeBeforePicker = this.store.theme.name
    this.store.openOverlay({
      type: 'themes',
      minWidth: 56,
      index: themes.findIndex((x) => x.name === this.store.theme.name),
      items: themes.map((x) => ({ label: x.label || x.name, desc: x.name })),
    })
  }

  /**
 * Session picker (CTRL+W / /sessions): ALL the chats of all the workspaces.
   ⏎ opens the selected one (switching workspace when needed) and `x` closes it.
  */
  openSessionPicker() {
    this.store.openOverlay(this.sessionsOverlay())
  }

  /** Builds (or rebuilds) the sessions dialog */
  sessionsOverlay() {
    const chats = this.store.chats
    const items = chats.map((c) => {
      const ws = this.store.workspaces.find((w) => w.id === c.workspaceId)
      return {
        label: truncate(c.title, 26),
        desc: `${ws ? ws.name : '?'}${c.busy ? ' · running' : ''} · ${c.messages.length} msg`,
        chatId: c.id,
      }
    })
    items.push({ label: '+ new chat', desc: 'in this workspace', nuevo: true })
    const actual = this.store.activeId
    let index = Math.max(0, chats.findIndex((c) => c.id === actual))
    return { type: 'sessions', minWidth: 56, index, scrollTop: 0, items }
  }

  /** Opens the selected chat (and its workspace when it belongs to another) */
  sessionOpen(item) {
    if (!item) return
    if (item.nuevo) {
      this.newChat()
      return
    }
    const chat = this.store.chats.find((c) => c.id === item.chatId)
    if (!chat) return
    this.store.activeWorkspace = chat.workspaceId
    this.store.activateChat(chat.id)
    this.store.emit('sessions')
  }

  // ------------------------------------------------------------------ workspaces (edit)

  /** Dialog to rename a workspace: an inline name editor */
  openWsRename(item) {
    const ws = this.store.workspaces.find((w) => w.id === item?.wsId)
    if (!ws) return
    const input = new TextBuffer(ws.name)
    input.end()
    this.store.openOverlay({ type: 'ws-rename', wsId: ws.id, input, index: 0, items: [] })
    this.setStatus(`renaming ${ws.name}`, 'info')
  }

  /** Keys of the rename dialog: they all write the name (⏎ saves, esc cancels) */
  onRenameKey(ev) {
    const ov = this.store.overlay
    const input = ov.input
    if (ev.name === 'escape') {
      this.store.closeOverlay()
      return
    }
    if (ev.name === 'enter') {
      const ws = this.store.renameWorkspace(ov.wsId, input.value)
      if (ws) {
        this.showToast(`workspace renamed: ${ws.name}`, 'ok')
        this.store.closeOverlay()
      } else {
        this.showToast('that name is empty or already exists', 'warn')
      }
      return
    }
    if (ev.name === 'backspace') input.backspace()
    else if (ev.name === 'delete') input.del()
    else if (ev.name === 'left') input.moveLeft()
    else if (ev.name === 'right') input.moveRight()
    else if (ev.name === 'home') input.home()
    else if (ev.name === 'end') input.end()
    else if (ev.text) input.insert(ev.text.replace(/[\r\n]/g, ''))
    this.scheduleRender()
  }

  /** Color picker of a workspace (the same palette used to assign them) */
  openWsColors(item) {
    const ws = this.store.workspaces.find((w) => w.id === item?.wsId)
    if (!ws) return
    this.store.openOverlay({
      type: 'ws-colors',
      wsId: ws.id,
      minWidth: 34,
      index: Math.max(0, WORKSPACE_COLORS.indexOf(ws.color)),
      scrollTop: 0,
      items: WORKSPACE_COLORS.map((c) => ({ label: c, color: c, desc: c === ws.color ? 'current' : '' })),
    })
  }

  /** Applies the chosen color and comes back to the workspace picker (on the same one) */
  wsApplyColor(wsId, color) {
    const ws = this.store.setWorkspaceColor(wsId, color)
    if (!ws) return
    this.showToast(`color of ${ws.name}`, 'ok')
    const picker = this.workspaceOverlay()
    const i = (picker.items || []).findIndex((it) => it.wsId === wsId)
    picker.index = i < 0 ? 0 : i
    this.store.openOverlay(picker)
  }

  /** Right-click menu (and the "x" key) over the workspace picker */
  wsActionsOverlay(item) {
    const ws = this.store.workspaces.find((w) => w.id === item?.wsId)
    if (!ws) return null
    return {
      type: 'ws-actions',
      wsId: ws.id,
      minWidth: 44,
      index: 0,
      scrollTop: 0,
      items: [
        { label: 'rename', desc: 'change the workspace name' },
        { label: 'color', desc: 'pick another color' },
        { label: 'path', desc: ws.path ? shortPath(ws.path) : 'choose its folder' },
        {
          label: 'close',
          desc: this.store.chatsFor(ws.id).length
            ? 'it still has chats: close them first'
            : 'delete this workspace',
        },
      ],
    }
  }

  /** Runs an option of the workspace menu */
  wsActionRun(item) {
    const ov = this.store.overlay
    if (!item || !ov) return
    if (item.label === 'rename') return this.openWsRename({ wsId: ov.wsId })
    if (item.label === 'color') return this.openWsColors({ wsId: ov.wsId })
    if (item.label === 'path') return this.openWorkspacePath(ov.wsId)
    if (item.label === 'close') return this.wsClose({ wsId: ov.wsId })
  }

  /** Deletes a workspace (only when it has no chats and it is not the last) */
  wsClose(item) {
    const ws = this.store.workspaces.find((w) => w.id === item?.wsId)
    if (!ws) return
    const borrado = this.store.deleteWorkspace(ws.id)
    this.store.closeOverlay()
    if (!borrado) {
      const n = this.store.chatsFor(ws.id).length
      this.showToast(
        n ? `cannot close ${ws.name}: it has ${n} chat${n === 1 ? '' : 's'}` : 'cannot close the last workspace',
        'warn',
      )
      return
    }
    this.showToast(`workspace closed: ${ws.name}`, 'ok')
  }

  /** Closes the selected chat and keeps the list open */
  sessionClose(item) {
    if (!item || item.nuevo) return
    const closed = this.backend.closeChat(item.chatId)
    if (!closed) return
    this.store.openOverlay(this.sessionsOverlay())
    this.render()
  }

  /**
   * The models the /model picker shows: the ones DETECTED on the connected
   * providers (the API says which ones the key can see) plus the local
   * simulated engine, which needs no key.
   */
  modelItems() {
    const detected = this.detectedModels.map((m) => ({ ...m }))
    const local = { provider: 'decail', id: 'decail-1', desc: 'local test engine (no key)' }
    if (!detected.some((m) => m.id === local.id)) detected.unshift(local)
    return detected
  }

  /**
   * The model in use, WITH what the API said about it (its raw entry): vision
   * and thinking are read from there when the API sends them, and from the
   * name only when it does not.
   */
  modeloActual() {
    const clave = `${this.store.provider}/${this.store.model}`
    return this.modelItems().find((m) => `${m.provider}/${m.id}` === clave) || null
  }

  /** Finds a model by its "provider/id" label or just by id */
  modelFind(name) {
    const q = String(name || '').trim().toLowerCase()
    if (!q) return null
    const list = this.modelItems()
    return (
      list.find((m) => `${m.provider}/${m.id}`.toLowerCase() === q) ||
      list.find((m) => m.id.toLowerCase() === q) ||
      null
    )
  }

  /** Model picker (^D) */
  openModelPicker() {
    // a key saved on disk (no /connect in this frontend yet): its models are
    // detected in the background while the picker opens
    this.detectModels()
    this.modelBefore = { provider: this.store.provider, model: this.store.model }
    // the search of the last time is left behind: a picker opens clean
    this.modeloQuery.value = ''
    this.modeloQuery.cx = 0
    this.store.openOverlay(this.modelsOverlay())
  }

  /** What is typed in the search bar of the picker (rebuilt on every key) */
  modeloBuscar(ev) {
    const q = this.modeloQuery
    if (!q) return
    if (ev.name === 'escape' && q.value) {
      // the first esc empties the search, the second one closes the picker
      q.value = ''
      q.cx = 0
      this.store.openOverlay(this.modelsOverlay())
      return
    }
    if (ev.name === 'backspace') q.backspace()
    else if (ev.name === 'delete') q.del()
    else if (ev.name === 'left') q.moveLeft()
    else if (ev.name === 'right') q.moveRight()
    else if (ev.name === 'home') q.home()
    else if (ev.name === 'end') q.end()
    else if (ev.text && !ev.ctrl && !ev.alt) q.insert(ev.text.replace(/[\r\n]/g, ''))
    else return
    this.store.openOverlay(this.modelsOverlay())
  }

  /** 'favs' and 'recent' are groups of the picker like any provider */
  modeloGrupoAbierto(prov) {
    const guardado = this.modeloGrupos.get(prov)
    if (guardado !== undefined) return guardado
    // favorites and recent come UNFOLDED by default; the provider in use too
    if (prov === 'favs' || prov === 'recientes') return true
    return prov === this.store.provider
  }

  /** ▸ / ▾ on a group of the model picker */
  modeloGrupoToggle(prov) {
    this.modeloGrupos.set(prov, !this.modeloGrupoAbierto(prov))
    // the list is rebuilt where it was: the group that was just touched is
    // marked, and when it OPENS the marker lands on its first model
    const antes = this.store.overlay
    if (antes?.type === 'models') {
      this.store.openOverlay(this.modelsOverlay(antes.scrollTop || 0, prov))
    }
  }

  /** f over a row of the picker: favorite (or stop being one), on disk */
  modeloFavToggle(item) {
    if (!item || !item.provider || !item.id) return
    const clave = `${item.provider}/${item.id}`
    const { lista, dentro } = toggleEn(this.prefs.favorites, clave)
    this.prefs.favorites = lista
    savePrefs(this.prefs)
    this.showToast(dentro ? `${item.id} is a favorite` : `${item.id} is not a favorite anymore`, 'ok')
    const antes = this.store.overlay
    if (antes?.type === 'models') this.store.openOverlay(this.modelsOverlay(antes.scrollTop || 0))
  }

  /** The 5 most recent models (the chosen ones, most recent first) */
  modelosRecientes() {
    return this.prefs.recents.slice(0, 5)
  }

  /**
   * The model picker as a TREE. FIRST the favorites (unfolded, as they are
   * few and chosen), THEN the 5 most recent ones ("recent", also unfolded),
   * and then one unfoldable row per provider with its models inside. The
   * local engine is a single model, so it is a plain row. At the very bottom,
   * the way to a provider that is not there yet.
   *
   * With something written in the SEARCH bar the tree flattens: only the rows
   * that match stay (a model is also searched by the name of its company).
   * @param {number} scrollTop window to keep (rebuilding after a toggle)
   * @param {string} [marcar] group to leave marked (the one just toggled)
   */
  modelsOverlay(scrollTop = 0, marcar = null) {
    const t = this.store.theme
    const list = this.modelItems()
    const actual = `${this.store.provider}/${this.store.model}`
    const porId = new Map(list.map((m) => [`${m.provider}/${m.id}`, m]))
    const grupos = new Map()
    for (const m of list) {
      if (!grupos.has(m.provider)) grupos.set(m.provider, [])
      grupos.get(m.provider).push(m)
    }

    /** a row of a model: with its color, the ★ of a favorite, the ✓ of the
   * one in use and the V of the ones that SEE */
    const filaModelo = (m, { grupo, depth, color, fav = false }) => {
      const clave = `${m.provider}/${m.id}`
      // a vision model: the picker marks it with a bright V
      const marcas = [
        fav || this.prefs.favorites.includes(clave) ? '★' : '',
        // ◆ marks THE default model: the one every new chat starts with
        this.prefs.default?.[0] === clave ? '◆' : '',
        clave === actual ? '✓' : '',
      ].filter(Boolean).join(' ')
      return {
        // the label is the id the API uses: it goes whole, with no
        // description: the color and the indent already say whose it is
        label: m.id,
        provider: m.provider,
        id: m.id,
        // which group it appears under (a model can be in several)
        grupo,
        depth,
        color,
        shortcut: marcas,
        // the ones that accept an image carry their V (see overlays.js):
        // from what the API says, or from the name if it says nothing
        vision: esModeloVision(m),
      }
    }

    /** a group header: ⏎ unfolds it, with the color of its own */
    const filaGrupo = (clave, label, color, n) => ({
      group: true,
      open: this.modeloGrupoAbierto(clave),
      provider: clave,
      label,
      color,
      shortcut: `${n} ${n === 1 ? 'model' : 'models'}`,
    })

    const items = []
    let filaActual = -1
    let filaMarca = -1
    let filaMarcaHijo = -1
    const abrir = (clave, modelos, label, color) => {
      if (clave === marcar) filaMarca = items.length
      if (!modelos.length) return
      items.push(filaGrupo(clave, label, color, modelos.length))
      if (!this.modeloGrupoAbierto(clave)) return
      for (const m of modelos) {
        const esActual = `${m.provider}/${m.id}` === actual
        if (esActual && filaActual === -1) filaActual = items.length
        if (clave === marcar && filaMarcaHijo === -1) filaMarcaHijo = items.length
        const claveM = `${m.provider}/${m.id}`
        items.push(filaModelo(m, {
          grupo: clave,
          depth: 1,
          color,
          fav: this.prefs.favorites.includes(claveM),
        }))
      }
    }

    // --- favorites (first, and unfolded) ------------------------------------
    const favs = this.prefs.favorites.map((c) => porId.get(c)).filter(Boolean)
    abrir('favs', favs, 'favorites', t.msgAssistant.em)
    // --- the 5 most recent ones ("recent", unfolded too) -------------------
    const recientes = this.modelosRecientes().map((c) => porId.get(c)).filter(Boolean)
    abrir('recientes', recientes, 'recent', t.info.accent)

    // --- one group per provider, with its models inside ----------------------
    for (const [prov, modelos] of grupos) {
      const p = providerById(prov)
      if (prov === 'decail') {
        // the local engine: ONE model, it is a row like any other (what it
        // is, on the right: no key, no network)
        for (const m of modelos) {
          items.push({
            label: m.id,
            provider: prov,
            id: m.id,
            shortcut: 'local test engine (no key)',
          })
        }
        continue
      }
      if (prov === marcar) filaMarca = items.length
      items.push(filaGrupo(prov, p?.name || prov, p?.color, modelos.length))
      if (this.modeloGrupoAbierto(prov)) {
        for (const m of modelos) {
          const esActual = `${prov}/${m.id}` === actual
          if (esActual && filaActual === -1) filaActual = items.length
          if (prov === marcar && filaMarcaHijo === -1) filaMarcaHijo = items.length
          items.push(filaModelo(m, { grupo: prov, depth: 1, color: p?.color }))
        }
      }
    }
    // at the very bottom: the way to a real model that is not there yet
    items.push({
      label: '+ connect',
      shortcut: 'connect a real provider (API key)',
      nuevo: true,
    })

    // --- algo escrito en la búsqueda: la lista se queda plana y filtrada -----
    // se busca en TODOS los modelos, también en los de los grupos cerrados
    const q = (this.modeloQuery?.value || '').trim().toLowerCase()
    if (q) {
      const filtrados = list
        .filter((m) => `${m.id} ${providerById(m.provider)?.name || ''}`.toLowerCase().includes(q))
        .map((m) => filaModelo(m, { grupo: m.provider, depth: 0, color: providerById(m.provider)?.color }))
      return {
        type: 'models',
        minWidth: 64,
        labelShare: 0.9,
        index: 0,
        scrollTop: 0,
        query: this.modeloQuery,
        qEdit: true,
        items: filtrados,
      }
    }

    // the marked row: the model in use, the first model of the group just
    // opened, or the group just touched (when it CLOSED)
    let index = filaActual
    if (index === -1) index = filaMarcaHijo
    if (index === -1) index = filaMarca
    if (index === -1) index = Math.max(0, items.findIndex((i) => i.group && i.provider === this.store.provider))
    return {
      type: 'models',
      // long labels (model ids): the box is wide so they fit whole, next to
      // their marks (★ ✓ V)
      minWidth: 64,
      labelShare: 0.9,
      index: Math.max(0, index),
      scrollTop,
      // the search bar has the focus FROM THE START: if you type, it goes there
      // (nobody has to click it: clicking is for putting the cursor somewhere)
      query: this.modeloQuery,
      qEdit: true,
      items,
    }
  }

  /** Applies a model (preview or choice): the item, or its id by name */
  previewModel(model) {
    const m = typeof model === 'string' ? this.modelFind(model) : model
    // a row that is not a model ("+ connect") paints nothing
    if (!m || !m.provider || !m.id) return
    this.store.setModel(m.provider, m.id)
    this.setStatus(`model ${m.provider}/${m.id}`, 'info')
  }

  /**
   * CHOOSES a model: it is applied and the chat says so ("switched model to
   * …"), so switching is visible in the history and not only in the footer.
   * @param {object|string} model the item of the picker, or its id by name
   * @returns {boolean} true when there was a model to switch to
   */
  elegirModelo(model) {
    const m = typeof model === 'string' ? this.modelFind(model) : model
    if (!m || !m.provider || !m.id) return false
    this.previewModel(m)
    // the chosen ones go to the top of the recent (5 at most), on disk
    const clave = `${m.provider}/${m.id}`
    this.prefs.recents = [clave, ...this.prefs.recents.filter((x) => x !== clave)].slice(0, 5)
    savePrefs(this.prefs)
    // the search is left behind: a picker opens clean, and after choosing there
    // is nothing to search for
    this.modeloQuery.value = ''
    this.modeloQuery.cx = 0
    // a NOTICE: it is read in the chat, but it is not context for the model.
    // If the chat was answering, that answer is interrupted and it is SAID in
    // the chat (a system message that stays), not only in the status line
    const chat = this.store.active
    if (chat?.busy) {
      this.backend.interrupt(chat.id)
      chat.system(`switched model to ${clave} — the answer in course was interrupted`, 'info')
      this.setStatus(`model ${clave} (interrupted)`, 'warn')
      return true
    }
    chat?.notice(`switched model to ${clave}`)
    return true
  }

  // ------------------------------------------------------------------ /connect

  /** Menu of providers (/connect): every row is one provider of the catalog */
  openConnect() {
    this.store.openOverlay(this.connectOverlay(0))
    // with a key already saved (another day, another frontend) its models are
    // detected on the spot: the menu shows how many there are
    this.detectModels()
  }

  /**
   * Asks every provider that has a key for its models, without asking twice.
   * The list arrives later: the open menu and the picker refresh with it.
   * @returns {Promise} the one in course: whoever calls can wait for it
   */
  detectModels() {
    if (this._detectando) return this._detectando
    const pendientes = PROVIDERS.filter(
      (p) => p.ready && apiKeyOf(p.id) && !this.detectedModels.some((m) => m.provider === p.id),
    )
    if (!pendientes.length) return Promise.resolve()
    this._detectando = (async () => {
      try {
        for (const p of pendientes) {
          // a dead key (or no network) only leaves the count where it was
          const found = await listModels(p.id, apiKeyOf(p.id)).catch(() => [])
          this.detectedModels = [...this.detectedModels.filter((m) => m.provider !== p.id), ...found]
        }
      } finally {
        this._detectando = null
      }
      // el menú se refresca DONDE ESTABA: mismo índice y misma ventana, para
      // que la llegada de los modelos no tire el scroll ni mueva la selección
      if (this.store.overlay?.type === 'connect') {
        const antes = this.store.overlay
        const nuevo = this.connectOverlay(antes.index, antes.scrollTop || 0)
        // la medida de cuántas filas caben viaja con el diálogo: sin ella la
        // ventana se recalcula con la de por defecto y la selección salta
        nuevo.fit = antes.fit
        this.store.openOverlay(nuevo)
      }
      this.scheduleRender()
    })()
    return this._detectando
  }

  /** Builds the provider menu (the state of each one is read from the keys) */
  connectOverlay(index = 0, scrollTop = 0) {
    const items = PROVIDERS.map((p) => {
      const key = apiKeyOf(p.id)
      const found = this.detectedModels.filter((m) => m.provider === p.id)
      const estado = !p.ready
        ? 'coming soon'
        : key
          ? `connected · ${found.length} models`
          : 'needs an API key'
      return {
        id: p.id,
        label: p.name,
        desc: p.desc ? `${estado} · ${p.desc}` : estado,
        // the typical color of the company: the color on the LEFT, like /models
        color: p.color,
        // a full square (not a dot): the color of the company, well seen
        swatch: true,
        // a ✓ marks the connected ones, on the right of the row
        shortcut: key ? '✓' : '',
        ready: p.ready,
      }
    })
    return { type: 'connect', minWidth: 54, index, scrollTop, items }
  }

  /** ⏎ (or a click) on a row of the provider menu */
  connectPick(item) {
    if (!item) return
    if (!item.ready) {
      this.showToast(`${item.label}: coming soon`, 'warn')
      return
    }
    // already connected: what to do with it (choose a model, or disconnect)
    if (apiKeyOf(item.id)) {
      const menu = this.connectActionsOverlay(item)
      if (menu) this.store.openOverlay(menu)
      return
    }
    const p = providerById(item.id)
    // paste the API key: it is masked, and the API validates it on ⏎
    this.store.openOverlay({
      type: 'connect-key',
      title: p.name,
      hint: `get a key at ${p.desc} — it is saved encrypted in ${shortPath(dataPaths().vault)}`,
      providerId: p.id,
      index: 0,
      items: [],
      input: new TextBuffer(''),
    })
    this.setStatus(`paste the API key of ${p.name}`, 'info')
  }

  /** Menu over a CONNECTED provider: choose a model, or disconnect it */
  connectActionsOverlay(item) {
    const p = providerById(item?.id)
    if (!p) return null
    const found = this.detectedModels.filter((m) => m.provider === p.id)
    return {
      type: 'connect-actions',
      providerId: p.id,
      minWidth: 46,
      index: 0,
      scrollTop: 0,
      items: [
        { label: 'models', desc: `${found.length} ${found.length === 1 ? 'model' : 'models'} — choose which one answers` },
        { label: 'disconnect', desc: `forget the API key of ${p.name}` },
      ],
    }
  }

  /** Runs an option of the menu of a connected provider */
  connectActionRun(item) {
    const ov = this.store.overlay
    const prov = ov?.providerId || item?.providerId
    if (!prov) return
    if (item?.label === 'disconnect') {
      this.store.closeOverlay()
      this.connectForget(prov)
      return
    }
    this.openModelPicker()
  }

  /** ⏎ in the key prompt: save it, validate it and list its models */
  async connectSave(providerId, key) {
    const p = providerById(providerId)
    if (!p || !p.ready) return
    const clean = String(key || '').trim()
    if (!clean) {
      this.showToast('paste an API key', 'warn')
      return
    }
    saveApiKey(providerId, clean)
    this.store.closeOverlay()
    this.setStatus(`validating the key of ${p.name}…`, 'run')
    try {
      // the key is validated by asking the API itself for its models: if it
      // answers, it works, and the list comes back in the same trip
      const found = await listModels(providerId, clean)
      this.detectedModels = [...this.detectedModels.filter((m) => m.provider !== providerId), ...found]
      if (!found.length) {
        // the key works but sees nothing: nothing to switch to
        this.showToast(`${p.name} connected — it sees no models`, 'warn')
        this.setStatus(`${p.name}: no models`, 'warn')
        return
      }
      this.elegirModelo(found[0])
      this.showToast(`${p.name} connected — ${found.length} models`, 'ok')
      this.setStatus(`${p.name}: ${found.length} models`, 'ok')
      // connected: the next thing is choosing which model answers
      this.openModelPicker()
    } catch (err) {
      // a key that does not work is not saved: without it, nothing is left behind
      forgetApiKey(providerId)
      this.showToast(`the key did not work: ${err.message}`, 'err')
      this.setStatus('invalid API key', 'err')
    }
  }

  /** d on a connected provider (or on its row of the menu): forget its key */
  connectForget(providerId) {
    const p = providerById(providerId)
    if (!p || !apiKeyOf(providerId)) return
    forgetApiKey(providerId)
    this.detectedModels = this.detectedModels.filter((m) => m.provider !== providerId)
    // back to the local engine: no key, no network
    this.elegirModelo({ provider: 'decail', id: 'decail-1' })
    this.showToast(`${p.name} disconnected`, 'ok')
    this.setStatus(`${p.name} disconnected`, 'ok')
    this.store.openOverlay(this.connectOverlay())
    this.scheduleRender()
  }

  /** Everything typed in the API key prompt goes into the key (paste included) */
  onConnectKey(ev) {
    const ov = this.store.overlay
    const input = ov.input
    if (ev.name === 'escape') {
      this.store.closeOverlay()
      return
    }
    if (ev.name === 'enter') {
      void this.connectSave(ov.providerId, input.value)
      return
    }
    if (ev.name === 'backspace') input.backspace()
    else if (ev.name === 'delete') input.del()
    else if (ev.name === 'left') input.moveLeft()
    else if (ev.name === 'right') input.moveRight()
    else if (ev.name === 'home') input.home()
    else if (ev.name === 'end') input.end()
    else if (ev.text) input.insert(ev.text.replace(/[\r\n]/g, ''))
    this.scheduleRender()
  }

  /**
   * `r` sobre un error: asks the backend for the same thing again. Only when
   * the last message of the chat is an error: otherwise the letter is typed.
   */
  retryLast() {
    const chat = this.store.active
    const ultimo = chat?.messages[chat.messages.length - 1]
    const esError = ultimo && ultimo.role === 'system' && ultimo.parts[0]?.level === 'error'
    if (!esError || !this.backend.retry(chat.id)) {
      // nothing to retry: the letter goes into the box, as always
      this.buffer.insert('r')
      return this.afterEdit()
    }
    this.showToast('asking again', 'ok')
    this.scheduleRender()
  }

  /** Workspace picker (/workspace, CTRL+SHIFT+←→ switches) */
  openWorkspacePicker() {
    this.store.openOverlay(this.workspaceOverlay())
  }

  /** Builds the workspaces dialog */
  workspaceOverlay() {
    const active = this.store.activeWorkspace
    const items = this.store.workspaces.map((w) => {
      const n = this.store.chatsFor(w.id).length
      const ruta = w.path ? ` ${shortPath(w.path)}` : ' without a path yet'
      return {
        label: w.name,
        desc: `${ruta} · ${n} ${n === 1 ? 'chat' : 'chats'}${w.id === active ? ' · current' : ''}`,
        color: w.color,
        wsId: w.id,
      }
    })
    items.push({ label: '+ new workspace', desc: 'choose its folder', nuevo: true })
    const index = Math.max(0, this.store.workspaces.findIndex((w) => w.id === active))
    return { type: 'workspaces', minWidth: 52, index, scrollTop: 0, items }
  }

  /** Switches to the selected workspace (a new one first asks for its folder) */
  workspaceOpen(item) {
    if (!item) return
    if (item.nuevo) {
      this.openWorkspacePath()
      return
    }
    const ws = this.store.workspaces.find((w) => w.id === item.wsId)
    if (!ws) return
    this.store.activeWorkspace = ws.id
    const primero = this.store.activeChats[0]
    if (primero) this.store.activeId = primero.id
    else this.newChat()
    this.store.emit('workspace')
    this.setStatus(`workspace ${ws.name}`, 'ok')
  }

  /** Opens the folder browser to choose the path of a workspace */
  openWorkspacePath(wsId = null) {
    const ws = wsId ? this.store.workspaces.find((w) => w.id === wsId) : null
    this.store.openOverlay(
      this.cdOverlay(this.store.cwd, 0, {
        purpose: 'ws',
        wsId: ws ? ws.id : null,
        title: ws ? `path of ${ws.name}` : 'new workspace',
      }),
    )
    this.setStatus(ws ? `path of ${ws.name}` : 'choose the folder of the new workspace', 'info')
  }

  /**
   * Applies the chosen folder to a workspace: editing an existing one, or
   * creating a new one named after the folder (the basename of the path).
   */
  elegirRutaWorkspace(dir, ov = {}) {
    if (!dir) return
    const nombre = nombreDesdeRuta(dir)
    if (ov.wsId) {
      const ws = this.store.setWorkspacePath(ov.wsId, dir)
      if (ws) {
        this.showToast(`path of ${ws.name}: ${shortPath(dir)}`, 'ok')
        this.store.closeOverlay()
        this.setStatus(shortPath(dir), 'ok')
      }
      return
    }
    // new: the name comes from the folder, and if it is taken it gets a suffix
    let name = nombre
    let n = 2
    while (this.store.workspaces.some((w) => w.name === name)) name = `${nombre}-${n++}`
    const ws = this.store.ensureWorkspace(name, dir)
    if (!this.store.activeChats.length) {
      this.newChat().system(`workspace ${ws.name} — ${shortPath(dir)}`, 'info')
    }
    this.showToast(`workspace ${ws.name} — ${shortPath(dir)}`, 'ok')
    this.store.closeOverlay()
    this.setStatus(`workspace ${ws.name}`, 'ok')
  }

  /** Opens the folder browser in the current directory */
  openCd() {
    this.cwdBefore = this.store.cwd
    this.store.openOverlay(this.cdOverlay(this.store.cwd, 0))
  }

  /**
   * Builds the folder dialog for a directory. `extra` carries the purpose when
   * the same browser is used to choose the path of a workspace:
   * `{purpose:'ws'}` creates one and `{purpose:'ws', wsId}` edits that one
   * (in that mode nothing chdirs: the workspace path is only a label).
   */
  cdOverlay(dir, index = 0, extra = {}) {
    const items = []
    const parent = parentDir(dir)
    if (parent) items.push({ label: '../', desc: 'go up one level', dir: parent })
    for (const d of listDirs(dir)) {
      items.push({
        label: d.name + '/',
        desc: d.dirs ? `${d.dirs} ${d.dirs === 1 ? 'folder' : 'folders'}` : 'empty',
        dir: d.full,
      })
    }
    if (items.length === 1) items.push({ label: '.', desc: 'there are no folders here', dir, noop: true })
    const input = new TextBuffer(dir)
    input.end()
    return {
      type: 'cd',
      minWidth: 52,
      index,
      scrollTop: 0,
      path: shortPath(dir),
      ruta: dir, // absolute: what the path line goes back to on every move
      edit: false, // typing puts the focus in the path line
      input,
      items,
      ...extra,
    }
  }

  /** Reopens the browser on `dir`, keeping the purpose it was opened with */
  cdRefresh(dir, index = 0) {
    const ov = this.store.overlay
    const extra = ov && ov.purpose ? { purpose: ov.purpose, wsId: ov.wsId } : {}
    const nuevo = this.cdOverlay(dir, index, extra)
    // con la línea de path a medio escribir, lo escrito SE CONSERVA: el
    // autocompletado mueve la lista de abajo, no lo que tú tecleas
    if (ov && ov.edit && ov.input) {
      nuevo.edit = true
      nuevo.input = ov.input
    }
    this.store.openOverlay(nuevo)
  }

  /**
   * Mientras se escribe en la línea de path, la lista de abajo se pone al día
   * AUTCOMPLETANDO: se muestra el contenido de la última carpeta de lo escrito
   * que exista, y la que empieza por lo que falta queda marcada (como el tab
   * del shell). Nada se elige todavía: ⏎ va a donde diga la línea.
   */
  cdAutocompletar(ov) {
    if (!ov || ov.type !== 'cd' || !ov.edit) return
    const texto = String(ov.input.value || '')
    if (!texto.trim()) return
    const base = ov.purpose === 'ws' ? ov.ruta : this.store.cwd
    const abs = toAbsDir(texto, base)
    if (!abs) return
    // la carpeta más profunda de lo escrito que exista (y lo que falta)
    let dir = abs
    while (dir && !isDir(dir)) {
      const padre = parentDir(dir)
      if (!padre || padre === dir) return
      dir = padre
    }
    if (!dir) return
    const resto = dir === abs ? '' : abs.slice(dir.length + 1)
    // reconstruir la lista sobre esa carpeta, con la que coincide marcada
    const previo = this.store.overlay
    this.cdRefresh(dir)
    const ahora = this.store.overlay
    if (resto) {
      const q = resto.toLowerCase()
      const i = (ahora.items || []).findIndex((it) => (it.label || '').toLowerCase().startsWith(q))
      if (i > 0) ahora.index = i
    }
    // el ratón y el teclado siguen donde el usuario estaba
    if (previo && previo.type === 'cd') {
      ahora.scrollTop = previo.scrollTop || 0
      ahora.input.cx = previo.input.cx
    }
  }

  /**
   * The path line follows the browser: every move shows the folder it is on
   * (typing takes the focus away from the walk until ⏎ or esc bring it back).
   */
  cdSyncInput(ov) {
    if (!ov || ov.type !== 'cd' || !ov.input) return
    ov.edit = false
    const item = (ov.items || [])[ov.index]
    ov.input.value = item && item.dir ? item.dir : ov.ruta
  }

  /**
   * Moves the browser to whatever the path line says (typed or pasted). It
   * complains when it is not an existing folder. Choosing the path of a
   * workspace does not chdir: the app cwd is its own thing.
   */
  cdGoTo(texto) {
    const ov = this.store.overlay
    if (!ov || ov.type !== 'cd') return
    // walking inside a workspace only sets the point the browser is on: the
    // cwd of the app does not move (choosing a path is not changing folders)
    const eligiendo = ov.purpose === 'ws'
    const abs = toAbsDir(texto, eligiendo ? ov.ruta : this.store.cwd)
    if (!abs) return
    if (!isDir(abs)) {
      this.showToast(`no such folder: ${String(texto).trim()}`, 'err')
      return
    }
    if (!eligiendo) {
      // the chdir happens where the state lives (the daemon when there is one)
      Promise.resolve(this.backend.chdir(abs)).then((cwd) => {
        if (!cwd) this.showToast(`cannot enter: ${String(texto).trim()}`, 'err')
      })
    }
    this.cdRefresh(abs, 0)
    // la línea acaba mostrando la ruta absoluta del destino: el destino ya no
    // es lo que estabas escribiendo, y el paseo sigue desde ahí
    const ahora = this.store.overlay
    if (ahora && ahora.type === 'cd') {
      ahora.edit = false
      ahora.input.value = abs
      ahora.input.end()
    }
    this.setStatus(shortPath(abs), 'ok')
  }

  /** Enters the selected folder and refreshes the list */
  cdEnter(index) {
    const ov = this.store.overlay
    if (!ov || ov.type !== 'cd') return
    const item = (ov.items || [])[index]
    if (!item || item.noop) return
    if (ov.purpose === 'ws') {
      // sin chdir: la carpeta de la app no se mueve por elegir una ruta
      this.cdRefresh(item.dir, 0)
      return
    }
    // the chdir happens where the state lives (the daemon when there is one)
    Promise.resolve(this.backend.chdir(item.dir)).then((cwd) => {
      if (cwd) this.cdRefresh(item.dir, 0)
      else this.showToast(`cannot enter: ${item.dir}`, 'err')
    })
  }

  /**
   * Chooses the folder the browser is on for a workspace (⇥ when the browser
   * was opened to pick one). Walking around first is fine: ⏎ enters folders.
   */
  wsElegirAqui() {
    const ov = this.store.overlay
    if (!ov || ov.type !== 'cd' || ov.purpose !== 'ws') return
    this.elegirRutaWorkspace(ov.ruta, ov)
  }

  /** Applies a theme in preview mode (without closing the picker) */
  previewTheme(name) {
    this.store.setTheme(name)
    this.setStatus(`preview: ${name}`, 'info')
  }

  /** Preview according to the selected row of the picker */
  previewThemeAt(index) {
    const ov = this.store.overlay
    if (!ov || ov.type !== 'themes') return
    const item = (ov.items || [])[index]
    if (item && item.desc) this.previewTheme(item.desc)
  }

  /** Model preview according to the selected row */
  previewModelAt(index) {
    const ov = this.store.overlay
    if (!ov || ov.type !== 'models') return
    const item = (ov.items || [])[index]
    if (item && item.label) this.previewModel(item)
  }

  onOverlayKey(ev) {
    // la barra espaciadora escribe su espacio también en los campos de los
    // diálogos (la línea de path de /cd, un nombre, una API key)
    if (ev.name === 'space' && !ev.ctrl && !ev.alt) ev = { ...ev, name: 'text', text: ' ' }
    const ov = this.store.overlay
    const items = ov.items || []

    // --- la búsqueda de /models: lo que se teclea filtra la lista ------------
    // (las teclas de moverse y ⏎ siguen siendo de la lista; f y d son de
    // favorito y defecto solo con la búsqueda vacía)
    if (ov.type === 'models' && ov.query && ov.qEdit) {
      const deLaLista = ['up', 'down', 'pageup', 'pagedown', 'enter', 'escape', 'tab', 'shift+tab'].includes(ev.name)
      if (!deLaLista && !ev.ctrl && !ev.alt) {
        const esFavDef = (ev.text === 'f' || ev.text === 'd') && !String(ov.query.value || '')
        if (!esFavDef) return this.modeloBuscar(ev)
      }
    }
    // ⇧⏎ / ⌥⏎ / ^⏎ do nothing in a dialog (they must not close it)
    if (ev.name === 'enter' && (ev.alt || ev.shift || ev.ctrl)) return
    // renaming a workspace: everything you type goes into its name
    if (ov.type === 'ws-rename') return this.onRenameKey(ev)
    // pasting the API key of a provider: everything typed goes into the key
    if (ov.type === 'connect-key') return this.onConnectKey(ev)
    // ⇥ in the folder browser: always chooses the folder the browser is on
    // (walking with ⏎ or with the arrows comes first: this is "this one")
    if (ov.type === 'cd' && ev.name === 'tab') {
      ov.edit = false
      if (ov.purpose === 'ws') this.wsElegirAqui()
      this.scheduleRender()
      return
    }
    // --- in the folder browser the path line is a text box ------------------
    // typing (or pasting) replaces the whole path: it is a path field. The
    // arrows leave the line and walk the list again, which the line follows
    if (ov.type === 'cd') {
      if (ev.name === 'escape' && ov.edit) {
        ov.edit = false
        ov.input.value = ov.ruta // back to where the browser is
        this.scheduleRender()
        return
      }
      if (ev.name === 'enter' && ov.edit) {
        this.cdGoTo(ov.input.value)
        return
      }
      if (ev.text && !ev.ctrl && !ev.alt) {
        // the first character starts on a clean field
        if (!ov.edit) ov.input.value = ''
        ov.edit = true
        ov.input.insert(ev.text.replace(/[\r\n]/g, ''))
        this.cdAutocompletar(ov)
        this.scheduleRender()
        return
      }
      if (ov.edit) {
        if (ev.name === 'backspace') ov.input.backspace()
        else if (ev.name === 'delete') ov.input.del()
        else if (ev.name === 'left') ov.input.moveLeft()
        else if (ev.name === 'right') ov.input.moveRight()
        else if (ev.name === 'home') ov.input.home()
        else if (ev.name === 'end') ov.input.end()
        else if (!['up', 'down', 'pageup', 'pagedown'].includes(ev.name)) return
        else ov.edit = false // the arrows leave the line (the switch below moves)
        // borrar también actualiza la lista de abajo
        if (ev.name === 'backspace' || ev.name === 'delete') this.cdAutocompletar(ov)
        this.scheduleRender()
        return
      }
    }
    // in the sessions picker, "x" closes the selected chat
    if (ov.type === 'sessions' && (ev.name === 'x' || ev.text === 'x')) {
      this.sessionClose(items[ov.index])
      return
    }
    // in the provider menu: ⏎ connects (or opens its menu), d forgets the key
    if (ov.type === 'connect') {
      if (ev.name === 'd' || ev.text === 'd') return this.connectForget(items[ov.index]?.id)
    }
    // in the agent picker: ⏎ puts that mode in charge
    if (ov.type === 'agents' && ev.name === 'enter') {
      return this.agentPick(items[ov.index])
    }
    // in the model picker: f marks the selected model as a favorite
    if (ov.type === 'models' && (ev.name === 'f' || ev.text === 'f')) {
      return this.modeloFavToggle(items[ov.index])
    }
    // in the model picker: d marks it as THE default for the new chats
    if (ov.type === 'models' && (ev.name === 'd' || ev.text === 'd')) {
      return this.modeloDefToggle(items[ov.index])
    }
    // in the workspace picker: r rename · c color · p path · x close the selected one
    if (ov.type === 'workspaces') {
      if (ev.name === 'r' || ev.text === 'r') return this.openWsRename(items[ov.index])
      if (ev.name === 'c' || ev.text === 'c') return this.openWsColors(items[ov.index])
      if (ev.name === 'p' || ev.text === 'p') {
        const item = items[ov.index]
        return this.openWorkspacePath(item && item.wsId ? item.wsId : null)
      }
      if (ev.name === 'x' || ev.text === 'x') return this.wsClose(items[ov.index])
    }
    switch (ev.name) {
      case 'escape':
        // esc leaves the theme that was set before opening the picker
        if (ov.type === 'themes' && this.themeBeforePicker) {
          this.store.setTheme(this.themeBeforePicker)
          this.setStatus(`theme ${this.store.theme.name}`, 'ok')
        }
        if (ov.type === 'models' && this.modelBefore) {
          this.store.setModel(this.modelBefore.provider, this.modelBefore.model)
          this.setStatus(`model ${this.store.provider}/${this.store.model}`, 'ok')
        }
        if (ov.type === 'cd') this.cdClose()
        this.store.closeOverlay()
        return
      case 'up':
      case 'down':
      case 'pageup':
      case 'pagedown': {
        const delta = ev.name === 'up' ? -1 : ev.name === 'down' ? 1 : ev.name === 'pageup' ? -5 : 5
        moveOverlay(ov, delta)
        // the path line follows the walk (that is how it fills itself in)
        if (ov.type === 'cd') this.cdSyncInput(ov)
        this.previewThemeAt(ov.index)
        this.previewModelAt(ov.index)
        this.scheduleRender()
        return
      }
      case 'enter':
        if (ov.type === 'cd') {
          if (ov.edit) this.cdGoTo(ov.input.value)
          else this.cdEnter(ov.index)
          return
        }
        if (ov.type === 'ws-colors') {
          const item = items[ov.index]
          if (item) this.wsApplyColor(ov.wsId, item.color)
          return
        }
        if (ov.type === 'ws-actions') {
          this.wsActionRun(items[ov.index])
          return
        }
        if (ov.type === 'connect-actions') {
          this.connectActionRun(items[ov.index])
          return
        }
        if (ov.type === 'models') {
          const item = items[ov.index]
          // "+ connect" goes to the provider menu: that is where a model that
          // is not in the list yet comes from
          if (item && item.nuevo) return this.openConnect()
          // a group header unfolds (or folds) the models of its provider
          if (item && item.group) return this.modeloGrupoToggle(item.provider)
          if (item) this.elegirModelo(item)
          this.store.closeOverlay()
          return
        }
        if (ov.type === 'chats') {
          const item = items[ov.index]
          if (item) this.store.activate(this.store.activeChats.findIndex((c) => c.id === item.chatId))
          this.store.closeOverlay()
          return
        }
        if (ov.type === 'sessions') {
          this.sessionOpen(items[ov.index])
          this.store.closeOverlay()
          return
        }
        if (ov.type === 'workspaces') {
          const item = items[ov.index]
          // a new workspace asks for its folder: the browser REPLACES the
          // picker (it must not be closed right away)
          if (item && item.nuevo) return this.openWorkspacePath()
          this.workspaceOpen(item)
          this.store.closeOverlay()
          return
        }
        if (ov.type === 'connect') {
          this.connectPick(items[ov.index])
          return
        }
        if (ov.type === 'agents') {
          this.agentPick(items[ov.index])
          return
        }
        if (ov.type === 'think-variants') {
          return this.thinkPick(items[ov.index])
        }
        if (ov.type === 'msg-actions') {
          this.msgActionRun(items[ov.index])
          this.store.closeOverlay()
          return
        }
        {
          const item = items[ov.index]
          if (ov.type === 'themes' && item) {
            this.previewTheme(item.desc)
            this.setStatus(`tema ${item.desc}`, 'ok')
          }
          this.store.closeOverlay()
          return
        }
    }
  }

  /** Closes the folder browser reporting the change */
  cdClose() {
    if (this.store.cwd !== this.cwdBefore) {
      this.store.active?.system(`folder: ${shortPath(this.store.cwd)}`, 'info')
      this.setStatus(shortPath(this.store.cwd), 'ok')
    }
  }

  // ------------------------------------------------------------------ sending

  /** ^⏎ goes to the backend: it queues it or sends it now, as it must */
  enqueue() {
    const text = this.buffer.value.trim()
    if (!text) return
    this.buffer.value = ''
    this.inputLines = 1
    this.popup = null
    this.history.push(text)
    this.historyIndex = -1
    const chat = this.store.active
    if (!chat) return
    this.backend.enqueue(chat.id, text, this.imagenes)
    this.imagenes = []
    this.scheduleRender()
  }

  /**
   * The command a text runs: the exact one, or the most specific one when it
   * carries arguments ("/workspace api-gateway" is "workspace <name>").
   * Returns null when there is none.
   */
  commandFor(text) {
    const body = text.trim().slice(1)
    if (!body) return null
    const [cmd, ...rest] = body.split(/\s+/)
    const byPrefix = commands
      .filter((c) => c.label.slice(1).split(' ')[0] === cmd)
      .sort((a, b) => b.label.length - a.label.length)
    const match = commands.find((c) => c.label.slice(1) === body) || byPrefix[0] || null
    if (!match) return null
    // completing the label of a command with a <placeholder> is not enough:
    // the argument is still the literal placeholder ("/workspace <name>")
    if (match.label.includes('<') && /<[^>\s]+>/.test(body)) return null
    return match
  }

  async submit() {
    const text = this.buffer.value.trim()
    if (!text) return
    this.history.push(text)
    this.historyIndex = -1
    this.buffer.value = ''
    this.inputLines = 1
    this.popup = null

    if (text.startsWith('/')) {
      const [cmd, ...rest] = text.slice(1).split(/\s+/)
      const body = text.slice(1)
      // first the exact command; if not, the most specific one (one with arguments
      // beats the generic one: "/workspace something" must not open the picker)
      const byPrefix = commands
        .filter((c) => c.label.slice(1).split(' ')[0] === cmd)
        .sort((a, b) => b.label.length - a.label.length)
      const match = commands.find((c) => c.label.slice(1) === body) || byPrefix[0]
      if (match) {
        await runCommand(this, match.run, rest.join(' '))
      } else {
        this.store.active?.system(`unknown command: /${cmd}`, 'error')
      }
      this.afterEdit()
      return
    }

    const chat = this.store.active
    if (!chat) return

    // the text goes to the backend: it decides between sending it right away
    // or leaving it as a GUIDE while the AI is busy (it then goes out with the
    // next tool result or when the turn ends). The pasted images go with it
    this.backend.send(chat.id, text, this.imagenes)
    this.imagenes = []
    this.scheduleRender()
  }

  // ------------------------------------------------------------------ pending

  /** Pending messages of the active chat (what the windows draw) */
  pendingItems() {
    return this.backend.pendingFor(this.store.active?.id)
  }

  /** Click over one of the pending windows */
  onPendingClick(zone) {
    if (zone.kind === 'merge') {
      this.mergeMode = true
      this.mergeSel.clear()
      this.scheduleRender()
      return
    }
    if (zone.kind === 'cancel') {
      this.mergeMode = false
      this.mergeSel.clear()
      this.scheduleRender()
      return
    }
    if (zone.kind === 'confirm') {
      this.mergeConfirm()
      return
    }
    // each window numbers its own rows: guides on the left, queue on the right
    const isGuide = zone.kind === 'send-guide'
    const items = this.pendingItems().filter((p) => (isGuide ? p.kind === 'hint' : p.kind === 'queued'))
    const item = items[zone.index]
    if (!item) return
    if (this.mergeMode && !isGuide) {
      // merge mode (queued window only): they are marked and joined
      if (this.mergeSel.has(zone.index)) this.mergeSel.delete(zone.index)
      else this.mergeSel.add(zone.index)
      this.scheduleRender()
      return
    }
    // "send now": it leaves the panel and the backend delivers it right away
    this.backend.sendPending(item)
  }

  /** Joins the marked queued messages into a single one (guides are never merged) */
  mergeConfirm() {
    const items = this.pendingItems().filter((p) => p.kind === 'queued')
    const chosen = items.filter((_, i) => this.mergeSel.has(i))
    if (chosen.length >= 2) this.backend.mergeQueued(chosen[0].chatId, chosen)
    this.mergeMode = false
    this.mergeSel.clear()
    this.scheduleRender()
  }

  // ------------------------------------------------------------------ message menu

  /** Menu over an own message: revert · fork · copy */
  openMsgMenu(msgId) {
    this.msgActionId = msgId
    this.store.openOverlay({
      type: 'msg-actions',
      minWidth: 44,
      index: 0,
      scrollTop: 0,
      items: [
        { label: 'revert', desc: 'go back: drop this message and all after it' },
        { label: 'fork', desc: 'duplicate the conversation up to here' },
        { label: 'copy', desc: 'copy to clipboard' },
      ],
    })
  }

  /** Applies the chosen action of the menu */
  msgActionRun(item) {
    const chat = this.store.active
    const msg = chat?.messages.find((m) => m.id === this.msgActionId)
    if (!chat || !msg) return
    if (item.label === 'revert') {
      // the backend aborts the turn in course and drops the messages
      this.backend.revert(chat.id, msg.id)
    } else if (item.label === 'fork') {
      this.backend.fork(chat.id, msg.id)
    } else if (item.label === 'copy') {
      const text = msg.parts.map((p) => p.text || '').join('\n').replace(/\s+$/, '')
      const result = this.copier(text, this.out)
      if (result && result.ok) {
        const words = text.trim().split(/\s+/).length
        const via = result.via === 'OSC 52' ? ' (OSC 52)' : ''
        this.showToast(`copied: ${words} ${words === 1 ? 'word' : 'words'}${via}`, 'ok')
      } else {
        this.showToast(`could not copy — ${result?.reason || 'error'}`, 'err')
      }
    }
    this.msgActionId = null
    this.scheduleRender()
  }
}

export default App

/** Formatea el contador de tokens: 840 -> "840 tok", 2340 -> "2.3k tok" */
export function formatTokens(n) {
  if (n < 1000) return `${n} tok`
  return `${Math.round(n / 100) / 10}k tok`
}