// ---------------------------------------------------------------------------
// app.js — main application: terminal, render loop, keyboard and mouse
// ---------------------------------------------------------------------------

import { Screen } from './core/screen.js'
import { parseKeys } from './core/keys.js'
import { computeLayout, MIN_HEIGHT, MIN_WIDTH } from './ui/layout.js'
import { renderTabbar, renderSeparator } from './ui/tabbar.js'
import { renderMessages, renderPendingWindows, queuedWindowHeight, moveSelection, normalizeSelection, selectedText } from './ui/messages.js'
import { renderInput, renderPopup, movePopup } from './ui/inputbox.js'
import { renderStatus, renderFooter } from './ui/status.js'
import { renderOverlay, moveOverlay } from './ui/overlays.js'
import { Store, WORKSPACE_COLORS } from './state/store.js'
import { TextBuffer } from './ui/editor.js'
import { matchCommands, commands, runCommand, helpItems } from './commands.js'
import { models, modelLabel } from './models.js'
import { runTurn, seedWelcome, seedDemo, fileTree, Token } from './ai/fake.js'
import { textPart, toolPart } from './state/chat.js'
import { themes } from '../themes/index.js'
import {
  ENTER_ALT, EXIT_ALT, HIDE_CURSOR, SHOW_CURSOR, MOUSE_ON, MOUSE_OFF, BRACKET_PASTE_ON, BRACKET_PASTE_OFF,
  KEYBOARD_ENHANCED_ON, KEYBOARD_ENHANCED_OFF,
} from './core/ansi.js'
import { truncate, strWidth } from './core/text.js'
import { copyToClipboard } from './core/clipboard.js'
import { renderToasts } from './ui/toast.js'
import { listDirs, parentDir, shortPath } from './state/fsdir.js'

/** Chips of the bottom bar (clickable: model picker / mode toggle) */
const CHIPS = ['model', 'mode']
/** Buttons of the pending windows (⧉ / ✓ / ✗) */
const PENDING_BUTTONS = ['merge', 'confirm', 'cancel']

export class App {
  constructor(opts = {}) {
    this.out = opts.out || process.stdout
    this.in = opts.stdin || process.stdin
    this.screen = new Screen(this.out, { use256: !!opts.use256 })
    this.store = new Store()

    // initial theme from the CLI: --theme=nord
    const themeArg = (opts.args || []).find((a) => a.startsWith('--theme='))
    if (themeArg) this.store.setTheme(themeArg.split('=')[1])

    this.buffer = new TextBuffer('')
    this.history = []
    this.historyIndex = -1
    this.frame = 0
    this.token = null
    this.popup = null
    this.tabZones = []
    this.inputLines = 1
    this.tokens = 0
    this.context = 0
    this.timer = null
    this.running = false
    // pending messages: {text, kind:'hint'|'queued', chatId, at}
    //   hint   (⏎ with the AI busy) → goes out with a tool result or at the end
    //   queued (^⏎)                → waits for the AI to finish EVERYTHING
    this.pending = []
    // messages already in the history waiting for their reply turn
    this.ready = []
    this.dispatching = false
    // theme active before opening the picker (to restore with esc)
    this.themeBeforePicker = null

    // text selection with the mouse and scroll bar dragging
    this.msgView = null
    this.scrollDrag = false
    this.selecting = false
    this.popupZones = []
    this.overlayZones = []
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
    // tool tracking so guide messages go out on a tool result
    this._toolMsgId = null
    this._toolDone = 0
    // copy function (it can be replaced in tests)
    this.copier = copyToClipboard
  }

  // ------------------------------------------------------------------ lifecycle

  async start() {
    this.seedChats()
    this.out.write(ENTER_ALT + HIDE_CURSOR + BRACKET_PASTE_ON + KEYBOARD_ENHANCED_ON)
    if (this.in.isTTY && this.in.setRawMode) this.in.setRawMode(true)
    this.in.resume()
    this.enableMouse()
    this.running = true

    this.rest = ''
    this.in.on('data', this.onData)
    this.out.on?.('resize', this.onResize)
    // any state change (tab, workspace, theme, dialog) repaints
    this.store.on(() => this.scheduleRender())

    this.render()
    return this
  }

  seedChats() {
    // two workspaces to see the color and the even/odd tint of the tabs
    this.store.ensureWorkspace('decail')
    const a = this.store.newChat({ title: 'welcome', agent: 'build' })
    seedWelcome(a)
    const b = this.store.newChat({ title: 'review tabbar', agent: 'build' })
    seedDemo(b)
    const c = this.store.newChat({ title: 'fix cursor', agent: 'plan' })
    c.system('cursor blinking comes back on resize', 'info')

    this.store.ensureWorkspace('api-gateway')
    const d = this.store.newChat({ title: 'endpoint /v2/users', agent: 'build' })
    d.user('add pagination to the listing')
    d.assistant([
      textPart('Done, with `cursor` + `limit`. I return a diff.'),
      toolPart({ name: 'edit', title: 'src/routes/users.js', status: 'ok', meta: '+8 -2' }),
    ])

    this.store.ensureWorkspace('decail')
    this.store.activate(0)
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
    this.in.pause?.()
    if (this.in.isTTY && this.in.setRawMode) this.in.setRawMode(false)
    this.disableMouse()
    this.out.write(SHOW_CURSOR + BRACKET_PASTE_OFF + KEYBOARD_ENHANCED_OFF + EXIT_ALT)
  }

  quit() {
    this.destroy()
    if (this.onQuit) this.onQuit()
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

  emit() {
    this.scheduleRender()
    // when the AI lands a tool result, guide messages go out with it
    this.flushHintsOnTool()
    this.ensureTimer()
  }

  /** A guide message goes out as soon as a tool result lands */
  flushHintsOnTool() {
    const chat = this.store.active
    if (!chat || !chat.busy) return
    const last = chat.messages[chat.messages.length - 1]
    if (!last || last.role !== 'assistant') return
    let done = 0
    for (const p of last.parts) {
      if (p.type === 'tool' && p.status !== 'pending' && p.status !== 'running') done++
    }
    if (this._toolMsgId !== last.id) {
      // first time we see this message: it becomes the starting point
      this._toolMsgId = last.id
      this._toolDone = done
      return
    }
    if (done > this._toolDone) {
      this._toolDone = done
      if (this.pending.some((p) => p.chatId === chat.id && p.kind === 'hint')) this.flushHints(chat)
    }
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
    renderStatus(s, t, layout.status, {
      streaming: !!chat?.busy,
      label: this.statusText,
      spinner: this.frame,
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
    const pendItems = this.pending.filter((p) => p.chatId === chat?.id)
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
      cwd: this.shortCwd(),
      // the theme is no longer shown at the bottom: it lives in the picker (CTRL+G)
      workspace: this.store.workspace?.name,
      context: this.context ? Math.round(this.context) : undefined,
      tokens: this.tokens ? formatTokens(this.tokens) : '',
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

  /** Shortcut: short path of the current directory */
  /** CTRL+W: closes the current chat */
  closeChat() {
    const chat = this.store.active
    if (!chat) return
    this.closeChatById(chat.id)
  }

  /**
   * Closes a specific tab (middle click on it in the tab bar). Its pending
   * messages go out with it: nobody is left waiting on a closed chat.
   */
  closeChatById(chatId) {
    const closed = this.store.closeChat(chatId)
    if (!closed) {
      this.showToast('cannot close the last chat', 'warn')
      return
    }
    this.pending = this.pending.filter((p) => p.chatId !== chatId)
    this.ready = this.ready.filter((p) => p.chatId !== chatId)
    this.showToast(`chat closed: ${truncate(closed.title, 24)}`, 'ok')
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

  setStatus(text, kind = 'info') {
    this.statusText = text
    this.store.status = { text, kind }
    this.scheduleRender()
  }

  estimateTokens() {
    let chars = 0
    const chat = this.store.active
    if (chat) for (const m of chat.messages) chars += JSON.stringify(m.parts).length
    this.tokens = Math.round((this.tokens * 0.4) + (chars / 4) * 0.6)
    this.context = Math.min(100, (chars / 32000) * 100)
  }

  // ------------------------------------------------------------------ input

  onData = (chunk) => {
    const data = this.rest + chunk.toString('utf8')
    const { events, rest } = parseKeys(data)
    this.rest = rest
    for (const ev of events) {
      if (ev.type === 'paste') {
        this.buffer.insert(ev.text)
        this.afterEdit()
      } else if (ev.type === 'key') {
        this.onKey(ev)
      } else if (ev.type === 'mouse') {
        this.onMouse(ev)
      }
    }
    this.scheduleRender()
  }

  onKey(ev) {
    const name = ev.name

    // --- dialog open: it only navigates ---------------------------------------
    if (this.store.overlay) {
      this.onOverlayKey(ev)
      return
    }

    // --- autocompletion popup ------------------------------------------------
    // ⏎ completes the command/file you are typing, and when a valid command
    // is left it runs it right away.
    if (this.popup && this.popup.items.length && name === 'enter') {
      this.applyPopup()
      const text = this.buffer.value.trim()
      // if completing leaves a full command it runs right away ("/workspace be"
      // completes to an existing workspace and switches to it); when it still
      // carries an empty <placeholder> you get to type it
      if (this.commandFor(text)) this.submit()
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
        case 'l': return this.clearChat()
        case 'up': return this.selectMessage(-1)
        case 'down': return this.selectMessage(1)
        case 'left': return ev.shift ? this.store.cycleWorkspace(-1) : this.store.cycle(-1)
        case 'right': return ev.shift ? this.store.cycleWorkspace(1) : this.store.cycle(1)
        case 'u': {
          const cur = this.buffer.lines[this.buffer.cy]
          this.buffer.lines[this.buffer.cy] = cur.slice(this.buffer.cx)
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
        const turn = this.store.active?.token || this.token
        if (turn) {
          turn.abort()
          this.setStatus('interrupted', 'warn')
        }
        return
      case 'enter':
        return this.submit()
      case 'tab':
      case 'shift+tab':
        return this.toggleAgent()
      case 'backspace':
        this.buffer.backspace()
        this.syncInputHeight()
        return this.afterEdit()
      case 'delete':
        this.buffer.del()
        this.syncInputHeight()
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

    // --- regular text ---------------------------------------------------------
    if (ev.text) {
      this.buffer.insert(ev.text)
      this.syncInputHeight()
      this.afterEdit()
    }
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
    this.estimateTokens()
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
      const zone = this.overlayZones.find((z) => ev.y === z.y && ev.x >= z.x && ev.x < z.x + z.w)
      if (zone && zone.index !== ov.index) {
        ov.index = zone.index
        this.previewThemeAt(ov.index)
        this.previewModelAt(ov.index)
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
      const zone = this.popupZones.find((z) => ev.y === z.y && ev.x >= z.x && ev.x < z.x + z.w)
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
      this.store.provider = this.modelBefore.provider
      this.store.model = this.modelBefore.model
      this.setStatus(`model ${this.store.provider}/${this.store.model}`, 'ok')
    }
    if (ov.type === 'cd') this.cdClose()
    this.store.closeOverlay()
  }

  onMouse(ev) {
    // --- hover: follow the mouse across tabs and messages ---------------------
    if (ev.action === 'move') return this.onHover(ev)

    // --- autocompletion popup: wheel and click on the rows --------------------
    if (this.popup && this.popup.items.length) {
      // wheel over the popup -> moves the selection
      if (ev.button === 'wheelUp' && ev.y <= this.currentLayout().status.y - 1 && ev.y > this.currentLayout().messages.y) {
        return movePopup(this.popup, -1)
      }
      if (ev.button === 'wheelDown' && ev.y <= this.currentLayout().status.y - 1 && ev.y > this.currentLayout().messages.y) {
        return movePopup(this.popup, 1)
      }
      if (ev.action === 'down' && ev.button === 'left') {
        const zone = this.popupZones.find((z) => ev.y === z.y && ev.x >= z.x && ev.x < z.x + z.w)
        if (zone) {
          this.popup.index = zone.index
          this.applyPopup()
          return
        }
      }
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
      const zone = this.overlayZones.find((z) => ev.y === z.y && ev.x >= z.x && ev.x < z.x + z.w)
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
        if (ov.type === 'themes') {
          this.previewThemeAt(ov.index)
          this.store.closeOverlay()
          this.setStatus(`theme ${this.store.theme.name}`, 'ok')
        } else if (ov.type === 'ws-colors') {
          this.wsApplyColor(ov.wsId, (ov.items || [])[ov.index].color)
          return
        } else if (ov.type === 'ws-actions') {
          this.wsActionRun((ov.items || [])[ov.index])
          return
        } else if (ov.type === 'models') {
          this.previewModelAt(ov.index)
          this.store.closeOverlay()
        } else if (ov.type === 'chats') {
          const item = (ov.items || [])[ov.index]
          if (item) this.store.activate(this.store.activeChats.findIndex((c) => c.id === item.chatId))
          this.store.closeOverlay()
        } else if (ov.type === 'sessions') {
          this.sessionOpen((ov.items || [])[ov.index])
          this.store.closeOverlay()
        } else if (ov.type === 'workspaces') {
          this.workspaceOpen((ov.items || [])[ov.index])
          this.store.closeOverlay()
        } else if (ov.type === 'cd') {
          this.cdEnter(ov.index)
        } else if (ov.type === 'msg-actions') {
          this.msgActionRun((ov.items || [])[ov.index])
        }
        this.store.closeOverlay()
        return
      }
      // a click outside the dialog closes it, as esc would
      this.overlayCancel()
      return
    }

    // the wheel over the tab bar scrolls the tab window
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
    chat.scroll = Math.max(0, chat.scroll + delta)
    if (delta < 0) chat.follow = true
    this.estimateTokens()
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
    const chat = this.store.active
    const next = this.store.agent === 'build' ? 'plan' : 'build'
    this.store.setAgent(next)
    if (chat) chat.agent = next
    this.setStatus(`mode ${next}`, 'info')
  }

  /** Click on a chip of the bottom bar: the model chip opens the picker, the mode chip toggles build/plan */
  chipClick(id) {
    if (id === 'model') this.openModelPicker()
    else if (id === 'mode') this.toggleAgent()
  }

  newChat() {
    const chat = this.store.newChat({ title: 'new chat', agent: this.store.agent })
    chat.system('new tab — type to start', 'info')
    this.buffer.value = ''
    this.buffer.scrollY = 0
    this.inputLines = 1
    this.mergeMode = false
    this.mergeSel.clear()
    this.setStatus('new chat', 'ok')
    return chat
  }

  clearChat() {
    const chat = this.store.active
    chat?.clear()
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
    this.buffer.lines[this.buffer.cy] = head + insert + tail
    this.buffer.cx = (head + insert).length
    this.popup = null
    this.afterEdit()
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
    const closed = this.store.closeChat(item.chatId)
    if (!closed) {
      this.showToast('cannot close the last chat', 'warn')
      return
    }
    this.store.openOverlay(this.sessionsOverlay())
    this.showToast(`chat closed: ${truncate(closed.title, 24)}`, 'ok')
    this.render()
  }

  /** Model picker (^D) */
  openModelPicker() {
    this.modelBefore = { provider: this.store.provider, model: this.store.model }
    const actual = `${this.store.provider}/${this.store.model}`
    this.store.openOverlay({
      type: 'models',
      minWidth: 56,
      index: Math.max(0, models.findIndex((m) => modelLabel(m) === actual)),
      scrollTop: 0,
      items: models.map((m) => ({ label: modelLabel(m), desc: m.desc })),
    })
  }

  /** Applies a model (preview or choice) */
  previewModel(name) {
    const m = models.find((x) => modelLabel(x) === name)
    if (!m) return
    this.store.provider = m.provider
    this.store.model = m.id
    this.setStatus(`model ${name}`, 'info')
  }

  /** Workspace picker (/workspace, CTRL+SHIFT+←→ switches) */
  openWorkspacePicker() {
    this.store.openOverlay(this.workspaceOverlay())
  }

  /** Builds the workspaces dialog */
  workspaceOverlay() {
    const active = this.store.activeWorkspace
    const items = this.store.workspaces.map((w) => ({
      label: w.name,
      desc: `${this.store.chatsFor(w.id).length} ${this.store.chatsFor(w.id).length === 1 ? 'chat' : 'chats'}${w.id === active ? ' · current' : ''}`,
      color: w.color,
      wsId: w.id,
    }))
    items.push({ label: '+ new workspace', desc: `it will be named ws-${this.store.workspaces.length + 1}`, nuevo: true })
    const index = Math.max(0, this.store.workspaces.findIndex((w) => w.id === active))
    return { type: 'workspaces', minWidth: 52, index, scrollTop: 0, items }
  }

  /** Switches to the selected workspace (or creates a new one) */
  workspaceOpen(item) {
    if (!item) return
    if (item.nuevo) {
      const name = `ws-${this.store.workspaces.length + 1}`
      const ws = this.store.ensureWorkspace(name)
      if (!this.store.activeChats.length) {
        this.newChat().system(`workspace ${ws.name} created`, 'info')
      }
      this.setStatus(`workspace ${ws.name}`, 'ok')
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

  /** Opens the folder browser in the current directory */
  openCd() {
    this.cwdBefore = this.store.cwd
    this.store.openOverlay(this.cdOverlay(this.store.cwd, 0))
  }

  /** Builds the folder dialog for a directory */
  cdOverlay(dir, index = 0) {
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
    return {
      type: 'cd',
      minWidth: 52,
      index,
      scrollTop: 0,
      path: shortPath(dir),
      items,
    }
  }

  /** Enters the selected folder and refreshes the list */
  cdEnter(index) {
    const ov = this.store.overlay
    if (!ov || ov.type !== 'cd') return
    const item = (ov.items || [])[index]
    if (!item || item.noop) return
    try {
      process.chdir(item.dir)
      this.store.cwd = process.cwd()
      const fresh = this.cdOverlay(item.dir, 0)
      this.store.openOverlay(fresh)
      this.render()
      return
    } catch (err) {
      this.showToast(`cannot enter: ${err.message}`, 'err')
    }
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
    if (item && item.label) this.previewModel(item.label)
  }

  onOverlayKey(ev) {
    const ov = this.store.overlay
    const items = ov.items || []
    // ⇧⏎ / ⌥⏎ / ^⏎ do nothing in a dialog (they must not close it)
    if (ev.name === 'enter' && (ev.alt || ev.shift || ev.ctrl)) return
    // renaming a workspace: everything you type goes into its name
    if (ov.type === 'ws-rename') return this.onRenameKey(ev)
    // in the sessions picker, "x" closes the selected chat
    if (ov.type === 'sessions' && (ev.name === 'x' || ev.text === 'x')) {
      this.sessionClose(items[ov.index])
      return
    }
    // in the workspace picker: r rename · c color · x close the selected one
    if (ov.type === 'workspaces') {
      if (ev.name === 'r' || ev.text === 'r') return this.openWsRename(items[ov.index])
      if (ev.name === 'c' || ev.text === 'c') return this.openWsColors(items[ov.index])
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
          this.store.provider = this.modelBefore.provider
          this.store.model = this.modelBefore.model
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
        this.previewThemeAt(ov.index)
        this.previewModelAt(ov.index)
        this.scheduleRender()
        return
      }
      case 'enter':
        if (ov.type === 'cd') {
          this.cdEnter(ov.index)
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
        if (ov.type === 'models') {
          const item = items[ov.index]
          if (item) this.previewModel(item.label)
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
          this.workspaceOpen(items[ov.index])
          this.store.closeOverlay()
          return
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

  /** The tab title is deduced from the first user message */
  deduceTitle(chat, text) {
    if (chat.messages.filter((m) => m.role === 'user').length === 0) {
      chat.title = truncate(text.split('\n')[0], 24)
    }
  }

  /**
   * Sends a message right away: it enters the history and gets answered as soon
   * as the AI is free (when it is busy, right after its turn).
   * `record: false` to not save it again in the prompt history.
   */
  sendNow(text, chat, record = true) {
    if (!chat) return
    if (record) {
      this.history.push(text)
      this.historyIndex = -1
    }
    this.deduceTitle(chat, text)
    chat.user(text)
    this.ready.push({ text, chatId: chat.id })
    this.dispatchNext()
    this.scheduleRender()
  }

  /** Takes a pending item out of the panel and sends it now ("send now") */
  sendNowItem(item) {
    if (!item) return
    this.pending = this.pending.filter((p) => p !== item)
    const chat = this.store.chats.find((c) => c.id === item.chatId) || this.store.active
    this.showToast('sent now', 'ok')
    this.sendNow(item.text, chat, false)
  }

  /** ^⏎: queued message. When the AI is busy it waits; otherwise it goes out now. */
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
    if (chat.busy) {
      this.pending.push({ text, kind: 'queued', chatId: chat.id, at: Date.now() })
      this.setStatus(this.pendingStatus(), 'warn')
    } else {
      // free: it goes out now (the prompt history already has it)
      this.sendNow(text, chat, false)
    }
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

    this.deduceTitle(chat, text)

    if (chat.busy) {
      // the AI is busy: guide message, it goes out with a tool result or
      // when it ends (whichever comes first)
      this.pending.push({ text, kind: 'hint', chatId: chat.id, at: Date.now() })
      this.setStatus(this.pendingStatus(), 'warn')
      this.scheduleRender()
      return
    }

    // free: it goes out now (the prompt history already has it)
    this.sendNow(text, chat, false)
  }

  /** Processes the already sent messages, one by one (per chat: every tab can
   * answer at the same time as another) */
  dispatchNext(skipChatId = null) {
    if (this.dispatching) return
    if (!this.ready.length) return
    this.dispatching = true
    try {
      for (let i = 0; i < this.ready.length; ) {
        const item = this.ready[i]
        const chat = this.store.chats.find((c) => c.id === item.chatId)
        if (!chat) {
          this.ready.splice(i, 1)
          continue
        }
        // its turn goes through elsewhere, or it was just canceled: it keeps waiting
        if (chat.busy || chat.id === skipChatId) {
          i++
          continue
        }
        this.ready.splice(i, 1)
        void this.runTurnFor(chat, item.text)
      }
    } finally {
      this.dispatching = false
    }
  }

  /** A reply turn over a chat (AI engine) */
  async runTurnFor(chat, text) {
    const token = new Token()
    this.token = token
    chat.token = token
    chat.setBusy(true)
    this.ensureTimer()
    this.estimateTokens()
    this.scheduleRender()

    try {
      await runTurn(chat, text, this, token)
    } catch (err) {
      chat.system('error: ' + err.message, 'error')
    }

    chat.setBusy(false)
    chat.token = null
    if (this.token === token) this.token = null
    this.estimateTokens()
    this.ensureTimer()
    this.scheduleRender()

    // when it has been interrupted, nothing else goes out: pending ones stay put
    if (token.aborted) {
      this.dispatchNext(chat.id)
      return
    }
    this.onTurnEnd(chat)
    this.dispatchNext()
  }

  /**
   * The AI ends on its own: guide messages ALL go out at once and queued ones
   * one by one (never on a cancellation).
   */
  onTurnEnd(chat) {
    this.flushHints(chat)
    const next = this.pending.find((p) => p.chatId === chat.id && p.kind === 'queued')
    if (next) {
      this.pending = this.pending.filter((p) => p !== next)
      chat.user(next.text)
      this.ready.push({ text: next.text, chatId: chat.id })
    }
  }

  /** Guide messages all go out at once */
  flushHints(chat) {
    const hints = this.pending.filter((p) => p.chatId === chat.id && p.kind === 'hint')
    if (!hints.length) return
    this.pending = this.pending.filter((p) => !hints.includes(p))
    for (const h of hints) {
      chat.user(h.text)
      this.ready.push({ text: h.text, chatId: chat.id })
    }
    this.showToast(hints.length === 1 ? 'hint sent' : `${hints.length} hints sent`, 'ok')
  }

  // ------------------------------------------------------------------ pending

  /** Pending messages of the active chat (what the windows draw) */
  pendingItems() {
    const chat = this.store.active
    return this.pending.filter((p) => p.chatId === chat?.id)
  }

  /** Text for the status line: how many guides and queued are waiting */
  pendingStatus() {
    const items = this.pendingItems()
    const guides = items.filter((p) => p.kind === 'hint').length
    const queued = items.filter((p) => p.kind === 'queued').length
    const parts = []
    if (guides) parts.push(`${guides} guide${guides === 1 ? '' : 's'}`)
    if (queued) parts.push(`${queued} queued`)
    return parts.join(' · ') || 'nothing pending'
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
    this.sendNowItem(item)
  }

  /** Joins the marked queued messages into a single one (guides are never merged) */
  mergeConfirm() {
    const items = this.pendingItems().filter((p) => p.kind === 'queued')
    const chosen = items.filter((_, i) => this.mergeSel.has(i))
    if (chosen.length >= 2) {
      const merged = {
        text: chosen.map((e) => e.text).join('\n'),
        kind: 'queued',
        chatId: chosen[0].chatId,
        at: Date.now(),
      }
      this.pending = this.pending.filter((p) => !chosen.includes(p))
      this.pending.push(merged)
      this.showToast(`merged ${chosen.length} messages`, 'ok')
    }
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
      if (chat.busy) chat.token?.abort()
      const removed = chat.revertTo(msg.id)
      this.showToast(removed ? `reverted ${removed} message${removed === 1 ? '' : 's'}` : 'nothing to revert', removed ? 'ok' : 'warn')
      this.setStatus(removed ? `reverted ${removed}` : 'nothing to revert', 'ok')
    } else if (item.label === 'fork') {
      const upto = chat.messages.findIndex((m) => m.id === msg.id)
      const forked = this.store.forkChat(chat, msg.id)
      forked.title = truncate(`${chat.title} fork`, 26)
      this.showToast(`forked ${upto + 1} messages`, 'ok')
      this.setStatus(`fork: ${forked.title}`, 'ok')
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