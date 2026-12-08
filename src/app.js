// ---------------------------------------------------------------------------
// app.js — aplicación principal: terminal, bucle de render, teclado y ratón
// ---------------------------------------------------------------------------

import { Screen } from './core/screen.js'
import { parseKeys } from './core/keys.js'
import { computeLayout, MIN_HEIGHT, MIN_WIDTH } from './ui/layout.js'
import { renderTabbar, renderSeparator } from './ui/tabbar.js'
import { renderMessages, renderQueued, moveSelection, normalizeSelection, selectedText } from './ui/messages.js'
import { renderInput, renderPopup, movePopup } from './ui/inputbox.js'
import { renderStatus, renderFooter } from './ui/status.js'
import { renderOverlay, moveOverlay } from './ui/overlays.js'
import { Store } from './state/store.js'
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
import { renderToast } from './ui/toast.js'
import { listDirs, parentDir, shortPath } from './state/fsdir.js'

export class App {
  constructor(opts = {}) {
    this.out = opts.out || process.stdout
    this.in = opts.stdin || process.stdin
    this.screen = new Screen(this.out, { use256: !!opts.use256 })
    this.store = new Store()

    // tema inicial desde CLI: --theme=nord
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
    this.queue = []
    // tema activo antes de abrir el selector (para revertir con esc)
    this.themeBeforePicker = null

    // selección de texto con el ratón y arrastre de la barra de scroll
    this.msgView = null
    this.scrollDrag = false
    this.selecting = false
    this.popupZones = []
    this.overlayZones = []
    this.cwdBefore = null
    this.toast = null
    this.toastTimer = null
    // función de copia (se puede sustituir en pruebas)
    this.copier = copyToClipboard
  }

  // ------------------------------------------------------------------ ciclo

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
    // cualquier cambio de estado (pestaña, workspace, tema, diálogo) repinta
    this.store.on(() => this.scheduleRender())

    this.render()
    return this
  }

  seedChats() {
    // dos workspaces para ver el color y el par/impar de las pestañas
    this.store.ensureWorkspace('decail')
    const a = this.store.newChat({ title: 'bienvenida', agent: 'build' })
    seedWelcome(a)
    const b = this.store.newChat({ title: 'revisar tabbar', agent: 'build' })
    seedDemo(b)
    const c = this.store.newChat({ title: 'fix cursor', agent: 'plan' })
    c.system('el parpadeo del cursor vuelve al redimensionar', 'info')

    this.store.ensureWorkspace('api-gateway')
    const d = this.store.newChat({ title: 'endpoint /v2/users', agent: 'build' })
    d.user('añade paginado al listado')
    d.assistant([
      textPart('Listo, con `cursor` + `limit`. Devuelvo un diff.'),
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

  // ------------------------------------------------------------------ tamaño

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
    this.ensureTimer()
  }

  /** Timer del spinner mientras hay streaming */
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

    // pantalla demasiado pequeña: aviso en lugar de romper el layout
    if (h < MIN_HEIGHT || w < MIN_WIDTH) {
      const s = this.screen
      s.begin(w, h)
      s.clear({ bg: t.base.bg })
      const msg = `necesito ${MIN_WIDTH}x${MIN_HEIGHT} — tengo ${w}x${h}`
      s.text(0, Math.floor(h / 2), msg, { fg: t.msgTool.err, bold: true }, w)
      s.flush()
      return
    }

    const chat = this.store.active
    const layout = computeLayout(w, h, this.inputLines, 1)

    const s = this.screen
    s.begin(layout.width, layout.height)
    s.clear({ bg: t.base.bg })

    this.tabZones = renderTabbar(s, t, layout.tabbar, this.store, { spinnerFrame: this.frame })
    renderSeparator(s, t, layout.separator)
    this.msgRender = renderMessages(s, t, layout.messages, chat)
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
        placeholder: streaming ? 'streaming… ⏎ encola otro mensaje' : 'Ask anything…',
        streaming,
        prefix: chat?.agent === 'plan' ? '◇ ' : t.glyphs.pointer + ' ',
      },
    )

    if (this.popup && this.popup.items.length) {
      this.popupZones = renderPopup(s, t, layout, this.popup)
    } else {
      this.popupZones = []
    }

    // mensajes en cola: se dibujan abajo, sin mezclarse con el historial
    if (this.queue.length) {
      renderQueued(s, t, layout.messages, this.queue, { spinnerFrame: this.frame })
    }

    if (this.toast) {
      renderToast(s, t, layout.messages, this.toast)
    }

    if (this.store.overlay) {
      this.overlayZones = renderOverlay(s, t, this.store.overlay, layout.width, layout.height)
    } else {
      this.overlayZones = []
    }

    renderFooter(s, t, layout.footer, {
      provider: this.store.provider,
      model: this.store.model,
      mode: this.store.agent,
      modeColor: this.store.agent === 'plan' ? t.info.plan : t.buttonToggle.onBg,
      cwd: this.shortCwd(),
      // el tema ya no se muestra abajo: se ve en el selector (CTRL+T)
      workspace: this.store.workspace?.name,
      context: this.context ? Math.round(this.context) : undefined,
      tokens: this.tokens ? formatTokens(this.tokens) : '',
    })

    s.flush()
  }

  /** Atajo: ruta corta del directorio actual */
  /** CTRL+W: cierra el chat actual */
  closeChat() {
    const chat = this.store.active
    if (!chat) return
    const cerrado = this.store.closeChat(chat.id)
    if (!cerrado) {
      this.showToast('no se puede cerrar el último chat', 'warn')
      return
    }
    this.showToast(`chat cerrado: ${truncate(cerrado.title, 24)}`, 'ok')
  }

  shortCwd() {
    const home = process.env.HOME
    const cwd = this.store.cwd
    if (home && cwd.startsWith(home)) return '~' + cwd.slice(home.length)
    return cwd.split('/').slice(-2).join('/')
  }

  // ------------------------------------------------------------------ estado

  /** Chat activo (atajo usado por comandos y herramientas) */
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

  // ------------------------------------------------------------------ entrada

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

    // --- diálogo abierto: solo navega ---------------------------------------
    if (this.store.overlay) {
      this.onOverlayKey(ev)
      return
    }

    // --- popup de autocompletado --------------------------------------------
    // ⏎ completa el comando/fichero que estás escribiendo, y si ya queda un
    // comando válido, lo lanza directamente.
    if (this.popup && this.popup.items.length && name === 'enter') {
      this.applyPopup()
      const texto = this.buffer.value.trim()
      // si al completar queda un comando completo (sin parámetros que rellenar)
      // se lanza directamente; si lleva un <placeholder>, se deja escribirlo
      const listo = commands.some(
        (c) => c.label.slice(1) === texto.slice(1) && !c.label.includes('<'),
      )
      if (listo) this.submit()
      return
    }
    if (this.popup && this.popup.items.length) {
      if (name === 'up') return movePopup(this.popup, -1)
      if (name === 'down') return movePopup(this.popup, 1)
      if (name === 'escape') { this.popup = null; return }
      if (name === 'tab') return this.applyPopup()
    }

    // ⏎ envía. ⇧⏎, ⌥⏎ y ^j meten un salto de línea. ^⏎ lo pone en cola.
    // (va antes de los atajos globales para que ctrl no se lo coma)
    if (name === 'enter' && (ev.alt || ev.shift)) {
      this.buffer.insert('\n')
      this.inputLines = Math.min(6, this.buffer.lineCount)
      this.afterEdit()
      return
    }
    if (name === 'enter' && ev.ctrl) {
      this.enqueue()
      return
    }

    // --- atajos globales ------------------------------------------------------
    if (ev.ctrl) {
      switch (name) {
        case 'q': return this.quit()      // sigue funcionando, pero CTRL+C es el de salir
        case 'c': return this.quit()
        case 't': return this.openThemePicker()
        case 'n': return this.newChat()
        case 'w': return this.closeChat()
        case 's': return this.openSessionPicker()
        case 'd': return this.openModelPicker()
        case 'l': return this.clearChat()
        case 'up': return this.selectMessage(-1)
        case 'down': return this.selectMessage(1)
        case 'left': return ev.shift ? this.store.cycleWorkspace(-1) : this.store.cycle(-1)
        case 'right': return ev.shift ? this.store.cycleWorkspace(1) : this.store.cycle(1)
        case 'c':
          this.buffer.value = ''
          return this.afterEdit()
        case 'j':
          // ^j (LF) también mete salto de línea
          this.buffer.insert('\n')
          this.inputLines = Math.min(6, this.buffer.lineCount)
          return this.afterEdit()
        case 'u': {
          const cur = this.buffer.lines[this.buffer.cy]
          this.buffer.lines[this.buffer.cy] = cur.slice(this.buffer.cx)
          return this.afterEdit()
        }
      }
      return
    }

    // ⏎ envía. ⇧⏎, ⌥⏎ y ^⏎ meten un salto de línea.
    if (name === 'enter' && (ev.alt || ev.shift || ev.ctrl)) {
      this.buffer.insert('\n')
      this.inputLines = Math.min(6, this.buffer.lineCount)
      this.afterEdit()
      return
    }

    switch (name) {
      case 'escape':
        if (this.token) {
          this.token.abort()
          this.setStatus('interrumpido', 'warn')
        }
        return
      case 'enter':
        return this.submit()
      case 'tab':
      case 'shift+tab':
        return this.toggleAgent()
      case 'backspace':
        this.buffer.backspace()
        return this.afterEdit()
      case 'delete':
        this.buffer.del()
        return this.afterEdit()
      case 'left':
        this.buffer.moveLeft()
        return this.afterEdit()
      case 'right':
        this.buffer.moveRight()
        return this.afterEdit()
      case 'up':
        if (this.buffer.cy > 0) this.buffer.moveUp()
        else this.historyPrev()
        this.inputLines = Math.min(6, this.buffer.lineCount)
        return this.afterEdit()
      case 'down':
        if (this.buffer.cy < this.buffer.lineCount - 1) this.buffer.moveDown()
        else this.historyNext()
        this.inputLines = Math.min(6, this.buffer.lineCount)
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
      case 'ctrl+j':
        this.buffer.insert('\n')
        this.inputLines = Math.min(6, this.buffer.lineCount)
        return this.afterEdit()
    }

    // --- números: saltar a pestaña (solo con la caja vacía) ------------------
    if (ev.text && /^[1-9]$/.test(ev.text) && this.buffer.blank) {
      return this.store.activate(Number(ev.text) - 1)
    }

    if (ev.text === 'o' && this.buffer.blank) return this.expandSelection()

    // --- texto normal -------------------------------------------------------
    if (ev.text) {
      this.buffer.insert(ev.text)
      this.inputLines = Math.min(6, this.buffer.lineCount)
      this.afterEdit()
    }
  }

  afterEdit() {
    this.updatePopup()
    this.estimateTokens()
    this.scheduleRender()
  }

  // ------------------------------------------------------------------ ratón

  /** Layout actual (el ratón puede llegar entre renders) */
  currentLayout() {
    const { w, h } = this.size
    return computeLayout(w, h, this.inputLines, 1)
  }

  /** Columna de la barra de scroll, o null si no hay histórico que mostrar */
  scrollbarColumn() {
    const layout = this.currentLayout()
    const view = this.msgView
    if (!view) return null
    const maxScroll = this.msgRender.maxScroll
    if (maxScroll <= 0) return null
    return { x: layout.messages.x + layout.messages.w - 1, y: layout.messages.y, h: layout.messages.h }
  }

  /** Convierte una posición de pantalla en {line, col} dentro del historial */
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

  /** Salta el scroll a la posición indicada (ratón sobre la barra) */
  jumpScroll(mouseY) {
    const chat = this.store.active
    const view = this.msgView
    if (!chat || !view) return
    const maxScroll = this.msgRender.maxScroll
    if (maxScroll <= 0) return
    const rel = (mouseY - view.y) / Math.max(1, view.h)
    const clamped = Math.min(1, Math.max(0, rel))
    // arriba del todo = historial antiguo (scroll máximo); abajo = final
    chat.scroll = Math.round((1 - clamped) * maxScroll)
    chat.follow = chat.scroll === 0
    this.scheduleRender()
  }

  onMouse(ev) {
    // --- popup de autocompletado: rueda y clic sobre las filas ---------------
    if (this.popup && this.popup.items.length) {
      // rueda sobre el popup -> desplaza la selección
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

    // --- soltar el botón -----------------------------------------------------
    if (ev.action === 'up') {
      if (this.scrollDrag) {
        this.scrollDrag = false
        this.scheduleRender()
        return
      }
      if (this.selecting) {
        this.finishSelection()
        return
      }
      return
    }

    // --- arrastre ------------------------------------------------------------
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

    // --- diálogo abierto: sus filas también son clicables -------------------
    if (this.store.overlay) {
      const zona = this.overlayZones.find((z) => ev.y === z.y && ev.x >= z.x && ev.x < z.x + z.w)
      if (zona) {
        const ov = this.store.overlay
        ov.index = zona.index
        if (ov.type === 'themes') {
          this.previewThemeAt(ov.index)
          this.store.closeOverlay()
          this.setStatus(`tema ${this.store.theme.name}`, 'ok')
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
        }
        return
      }
      return // un clic fuera del diálogo no hace nada
    }

    if (ev.button === 'wheelUp') return this.scrollChat(3)
    if (ev.button === 'wheelDown') return this.scrollChat(-3)

    // un clic fuera del popup lo cierra (la lista solo tiene sentido mientras escribes)
    const dentroInput = (() => {
      const l = this.currentLayout()
      return ev.y >= l.input.y && ev.y < l.input.y + l.input.h
    })()
    if (!dentroInput) this.popup = null

    // --- barra de scroll: clic y arrastre -------------------------------------
    const sb = this.scrollbarColumn()
    if (sb && ev.x === sb.x) {
      this.scrollDrag = true
      this.selecting = false
      this.jumpScroll(ev.y)
      return
    }

    const layout = this.currentLayout()

    // --- pestañas -------------------------------------------------------------
    if (ev.y === layout.tabbar.y) {
      for (const z of this.tabZones) {
        if (ev.x >= z.x && ev.x < z.x + z.w) {
          if (z.chatId === '__new__') this.newChat()
          else this.store.activate(this.store.chats.findIndex((c) => c.id === z.chatId))
          return
        }
      }
    }

    // --- selección de texto en los mensajes ----------------------------------
    if (this.store.overlay) return
    if (ev.button !== 'left') return
    const hit = this.hitMessages(ev.x, ev.y)
    if (hit) {
      const chat = this.store.active
      if (chat) {
        this.selecting = true
        chat.selecting = true
        chat.selection = { a: { line: hit.line, col: hit.col }, b: { line: hit.line, col: hit.col } }
        this.scheduleRender()
      }
    }
  }

  /** Al soltar el ratón: copia lo seleccionado y avisa (éxito o fallo) */
  finishSelection() {
    const chat = this.store.active
    this.selecting = false
    if (!chat) return
    chat.selecting = false

    const sel = normalizeSelection(chat.selection)
    if (!sel) {
      chat.selection = null
      this.scheduleRender()
      return
    }
    const text = selectedText(this.msgRender.lines, chat.selection).replace(/\s+$/, '')
    if (!text.trim()) {
      chat.selection = null
      this.showToast('no se seleccionó texto', 'warn')
      return
    }

    const result = this.copier(text, this.out)
    if (result && result.ok) {
      const words = text.trim().split(/\s+/).length
      const meta = result.via === 'OSC 52' ? ' (OSC 52)' : ''
      this.showToast(`copiado: ${words} ${words === 1 ? 'línea' : 'palabras'}${meta}`, 'ok')
    } else {
      this.showToast(`no se pudo copiar — ${result?.reason || 'error'}`, 'err')
    }
    this.scheduleRender()
  }

  /** Aviso flotante durante unos segundos */
  showToast(text, kind = 'ok') {
    this.toast = { text, kind }
    if (this.toastTimer) clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => {
      this.toast = null
      this.toastTimer = null
      if (this.running) this.render()
    }, 2600)
  }

  // ------------------------------------------------------------------ acciones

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
    this.setStatus(`modo ${next}`, 'info')
  }

  newChat() {
    const chat = this.store.newChat({ title: 'chat nuevo', agent: this.store.agent })
    chat.system('nueva pestaña — escribe para empezar', 'info')
    this.buffer.value = ''
    this.inputLines = 1
    this.setStatus('chat nuevo', 'ok')
    return chat
  }

  clearChat() {
    const chat = this.store.active
    chat?.clear()
    this.setStatus('historial vacío', 'ok')
  }

  // ------------------------------------------------------------------ historial

  historyPrev() {
    if (!this.history.length) return
    if (this.historyIndex === -1) this.historyIndex = this.history.length - 1
    else this.historyIndex = Math.max(0, this.historyIndex - 1)
    this.buffer.value = this.history[this.historyIndex]
    this.buffer.cy = this.buffer.lineCount - 1
    this.inputLines = Math.min(6, this.buffer.lineCount)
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
    this.inputLines = Math.min(6, this.buffer.lineCount)
  }

  // ------------------------------------------------------------------ popup

  updatePopup() {
    const token = this.currentToken()
    if (token.startsWith('/')) {
      const items = matchCommands(token)
      this.popup = items.length
        ? { kind: 'commands', title: 'comandos', items, index: 0, scrollTop: 0, start: this.buffer.cx - token.length, token }
        : null
    } else if (token.startsWith('@')) {
      const q = token.slice(1).toLowerCase()
      const items = fileTree
        .filter((f) => f.toLowerCase().includes(q))
        .map((f) => ({ label: f, desc: '' }))
      this.popup = items.length
        ? { kind: 'files', title: 'ficheros', items, index: 0, scrollTop: 0, start: this.buffer.cx - token.length, token }
        : null
    } else {
      this.popup = null
    }
  }

  /** Palabra bajo el cursor */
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
    // se recuerda el tema actual para poder volver con esc
    this.themeBeforePicker = this.store.theme.name
    this.store.openOverlay({
      type: 'themes',
      minWidth: 56,
      index: themes.findIndex((x) => x.name === this.store.theme.name),
      items: themes.map((x) => ({ label: x.label || x.name, desc: x.name })),
    })
  }

  /**
 * Selector de sesiones (CTRL+W / /sessions): TODOS los chats de todos los
   workspaces. ⏎ abre el seleccionado (cambiando de workspace si hace falta) y
   `x` lo cierra.
  */
  openSessionPicker() {
    this.store.openOverlay(this.sessionsOverlay())
  }

  /** Construye (o reconstruye) el diálogo de sesiones */
  sessionsOverlay() {
    const chats = this.store.chats
    const items = chats.map((c) => {
      const ws = this.store.workspaces.find((w) => w.id === c.workspaceId)
      return {
        label: truncate(c.title, 26),
        desc: `${ws ? ws.name : '?'}${c.busy ? ' · en marcha' : ''} · ${c.messages.length} msg`,
        chatId: c.id,
      }
    })
    items.push({ label: '+ chat nuevo', desc: 'en este workspace', nuevo: true })
    const actual = this.store.activeId
    let index = Math.max(0, chats.findIndex((c) => c.id === actual))
    return { type: 'sessions', minWidth: 56, index, scrollTop: 0, items }
  }

  /** Abre el chat seleccionado (y su workspace si es de otro) */
  sessionOpen(item) {
    if (!item) return
    if (item.nuevo) {
      this.newChat()
      return
    }
    const chat = this.store.chats.find((c) => c.id === item.chatId)
    if (!chat) return
    this.store.activeWorkspace = chat.workspaceId
    this.store.activeId = chat.id
    this.store.emit('sessions')
  }

  /** Cierra el chat seleccionado y deja la lista abierta */
  sessionClose(item) {
    if (!item || item.nuevo) return
    const cerrado = this.store.closeChat(item.chatId)
    if (!cerrado) {
      this.showToast('no se puede cerrar el último chat', 'warn')
      return
    }
    this.store.openOverlay(this.sessionsOverlay())
    this.showToast(`chat cerrado: ${truncate(cerrado.title, 24)}`, 'ok')
    this.render()
  }

  /** Selector de modelo (^D) */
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

  /** Aplica un modelo (vista previa o elección) */
  previewModel(name) {
    const m = models.find((x) => modelLabel(x) === name)
    if (!m) return
    this.store.provider = m.provider
    this.store.model = m.id
    this.setStatus(`modelo ${name}`, 'info')
  }

  /** Selector de workspaces (/workspace, CTRL+SHIFT+←→ alterna) */
  openWorkspacePicker() {
    this.store.openOverlay(this.workspaceOverlay())
  }

  /** Construye el diálogo de workspaces */
  workspaceOverlay() {
    const activo = this.store.activeWorkspace
    const items = this.store.workspaces.map((w) => ({
      label: w.name,
      desc: `${this.store.chatsFor(w.id).length} ${this.store.chatsFor(w.id).length === 1 ? 'chat' : 'chats'}${w.id === activo ? ' · actual' : ''}`,
      color: w.color,
      wsId: w.id,
    }))
    items.push({ label: '+ workspace nuevo', desc: `se llamará ws-${this.store.workspaces.length + 1}`, nuevo: true })
    const index = Math.max(0, this.store.workspaces.findIndex((w) => w.id === activo))
    return { type: 'workspaces', minWidth: 52, index, scrollTop: 0, items }
  }

  /** Cambia al workspace seleccionado (o crea uno nuevo) */
  workspaceOpen(item) {
    if (!item) return
    if (item.nuevo) {
      const nombre = `ws-${this.store.workspaces.length + 1}`
      const ws = this.store.ensureWorkspace(nombre)
      if (!this.store.activeChats.length) {
        this.newChat().system(`workspace ${ws.name} creado`, 'info')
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

  /** Abre el navegador de carpetas en el directorio actual */
  openCd() {
    this.cwdBefore = this.store.cwd
    this.store.openOverlay(this.cdOverlay(this.store.cwd, 0))
  }

  /** Construye el diálogo de carpetas para un directorio */
  cdOverlay(dir, index = 0) {
    const items = []
    const padre = parentDir(dir)
    if (padre) items.push({ label: '../', desc: 'subir un nivel', dir: padre })
    for (const d of listDirs(dir)) {
      items.push({
        label: d.name + '/',
        desc: d.dirs ? `${d.dirs} ${d.dirs === 1 ? 'carpeta' : 'carpetas'}` : 'vacía',
        dir: d.full,
      })
    }
    if (items.length === 1) items.push({ label: '.', desc: 'aquí no hay carpetas', dir, noop: true })
    return {
      type: 'cd',
      minWidth: 52,
      index,
      scrollTop: 0,
      path: shortPath(dir),
      items,
    }
  }

  /** Entra en la carpeta seleccionada y refresca la lista */
  cdEnter(index) {
    const ov = this.store.overlay
    if (!ov || ov.type !== 'cd') return
    const item = (ov.items || [])[index]
    if (!item || item.noop) return
    try {
      process.chdir(item.dir)
      this.store.cwd = process.cwd()
      const nuevo = this.cdOverlay(item.dir, 0)
      this.store.openOverlay(nuevo)
      this.render()
      return
    } catch (err) {
      this.showToast(`no se puede entrar: ${err.message}`, 'err')
    }
  }

  /** Aplica un tema en modo preview (sin cerrar el selector) */
  previewTheme(name) {
    this.store.setTheme(name)
    this.setStatus(`vista previa: ${name}`, 'info')
  }

  /** Preview según la fila seleccionada del selector */
  previewThemeAt(index) {
    const ov = this.store.overlay
    if (!ov || ov.type !== 'themes') return
    const item = (ov.items || [])[index]
    if (item && item.desc) this.previewTheme(item.desc)
  }

  /** Vista previa del modelo según la fila seleccionada */
  previewModelAt(index) {
    const ov = this.store.overlay
    if (!ov || ov.type !== 'models') return
    const item = (ov.items || [])[index]
    if (item && item.label) this.previewModel(item.label)
  }

  onOverlayKey(ev) {
    const ov = this.store.overlay
    const items = ov.items || []
    // ⇧⏎ / ⌥⏎ / ^⏎ no hacen nada en un diálogo (no deben cerrarlo)
    if (ev.name === 'enter' && (ev.alt || ev.shift || ev.ctrl)) return
    // en el selector de sesiones, "x" cierra el chat seleccionado
    if (ov.type === 'sessions' && (ev.name === 'x' || ev.text === 'x')) {
      this.sessionClose(items[ov.index])
      return
    }
    switch (ev.name) {
      case 'escape':
        // esc deja el tema que había antes de abrir el selector
        if (ov.type === 'themes' && this.themeBeforePicker) {
          this.store.setTheme(this.themeBeforePicker)
          this.setStatus(`tema ${this.store.theme.name}`, 'ok')
        }
        if (ov.type === 'models' && this.modelBefore) {
          this.store.provider = this.modelBefore.provider
          this.store.model = this.modelBefore.model
          this.setStatus(`modelo ${this.store.provider}/${this.store.model}`, 'ok')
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

  /** Cierra el navegador de carpetas avisando del cambio */
  cdClose() {
    if (this.store.cwd !== this.cwdBefore) {
      this.store.active?.system(`carpeta: ${shortPath(this.store.cwd)}`, 'info')
      this.setStatus(shortPath(this.store.cwd), 'ok')
    }
  }

  // ------------------------------------------------------------------ enviar

  /** Mete el mensaje en cola: se enviará cuando la IA acabe */
  enqueue() {
    const text = this.buffer.value.trim()
    if (!text) return
    this.queue.push({ text, at: Date.now() })
    this.buffer.value = ''
    this.inputLines = 1
    this.history.push(text)
    this.historyIndex = -1
    this.popup = null
    const chat = this.store.active
    if (!chat) return
    // si la IA está ocupada se queda dibujado abajo; si no, sale ya
    if (chat.busy) {
      this.setStatus(`${this.queue.length} en cola`, 'warn')
    } else {
      this.processQueue(text)
    }
    this.scheduleRender()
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
      // primero el comando exacto; si no, el más específico (con argumentos
      // gana al genérico: "/workspace algo" no debe abrir el selector)
      const porPrefijo = commands
        .filter((c) => c.label.slice(1).split(' ')[0] === cmd)
        .sort((a, b) => b.label.length - a.label.length)
      const match = commands.find((c) => c.label.slice(1) === body) || porPrefijo[0]
      if (match) {
        await runCommand(this, match.run, rest.join(' '))
      } else {
        this.store.active?.system(`comando desconocido: /${cmd}`, 'error')
      }
      this.afterEdit()
      return
    }

    const chat = this.store.active
    if (!chat) return

    // el título de la pestaña se deduce del primer mensaje
    if (chat.messages.filter((m) => m.role === 'user').length === 0) {
      chat.title = truncate(text.split('\n')[0], 24)
    }

    if (chat.busy) {
      // la IA está ocupada: se queda en cola y se dibuja abajo
      this.queue.push({ text, at: Date.now() })
      this.setStatus(`${this.queue.length} en cola`, 'warn')
      this.estimateTokens()
      this.scheduleRender()
      return
    }

    // libre: processQueue es quien mete el mensaje en el historial
    await this.processQueue(text)
  }

  async processQueue(text) {
    while (text) {
      const chat = this.store.active
      if (!chat) return
      // el texto puede venir como {text} (en cola) o como string (directo)
      const mensaje = typeof text === 'string' ? text : text.text
      const token = new Token()
      this.token = token
      chat.setBusy(true)
      // al empezar a procesarlo deja de estar "en cola"
      this.queue = this.queue.filter((q) => q.text !== mensaje)
      this.ensureTimer()
      this.estimateTokens()
      this.scheduleRender()

      try {
        // el mensaje entra en el historial cuando le toca salir, no antes
        chat.user(mensaje)
        await runTurn(chat, mensaje, this, token)
      } catch (err) {
        chat.system('error: ' + err.message, 'error')
      }

      chat.setBusy(false)
      this.token = null
      this.estimateTokens()
      this.ensureTimer()
      this.scheduleRender()

      text = this.queue.shift()
    }
  }
}

export default App

/** Formatea el contador de tokens: 840 -> "840 tok", 2340 -> "2.3k tok" */
export function formatTokens(n) {
  if (n < 1000) return `${n} tok`
  return `${Math.round(n / 100) / 10}k tok`
}