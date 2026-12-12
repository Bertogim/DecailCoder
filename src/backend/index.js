// ---------------------------------------------------------------------------
// backend/index.js — the backend: state + the AI turn engine.
//
// It knows NOTHING about terminals: no ANSI, no keys, no screens. It owns the
// store, it turns what every chat sends into AI turns (sending, guides, the
// queue, interrupting) and it publishes everything that happens as EVENTS:
//
//   { type:'change', reason }        the state changed: repaint / push
//   { type:'notice', text, kind }   transient message for the user (a toast in
//                                    the TUI, a push notification on the web)
//   { type:'turn', phase:'start'|'end', chatId }
//
// A frontend subscribes with `on(fn)` and calls the methods below: the
// terminal one lives in src/app.js and a web one will only have to do the same
// from the other side of an HTTP/websocket transport. Nothing here imports
// the terminal: that is the whole point of the split.
//
// The ENGINE is the only piece that answers: the backend hands it a chat, the
// user text and a ctx, and it streams into the chat calling ctx.emit() after
// every chunk. The default engine is the ROUTER (src/ai/engine.js): it looks at
// the state and answers with a real provider (/connect, with its API key) when
// there is one, and with the simulated engine when there is not. That seam is
// the `engine` option of the constructor: a harness plugged in by hand keeps
// working exactly the same.
//
// The state does not live in RAM only: it is saved in the database of the
// machine (src/backend/db.js), a log of what happens + a periodic snapshot.
// Opening decail is replaying what the last session left, so a chat that was
// in the middle of an answer comes back with its half-written text and its
// pending messages, and a turn that was cut short does not pretend to be
// still running.
// ---------------------------------------------------------------------------

import { Store } from '../state/store.js'
import { textPart, toolPart } from '../state/chat.js'
import { truncate } from '../core/text.js'
import { runTurn, Token, seedWelcome, seedDemo } from '../ai/fake.js'
import { routerEngine, RETRY_HINT } from '../ai/engine.js'
import { Db, SCHEMA, plainChat, plainMsg, plainText, applyEvent, hydrateStore, emptyState } from './db.js'
import { ensureConfig } from '../state/config.js'

/** The simulated engine, on its own (a frontend may inject it by hand) */
export const fakeEngine = { runTurn, Token }

export class Backend {
  /**
   * @param {object}   opts
   * @param {object}   opts.engine  { runTurn(chat, text, ctx, token), Token }
   * @param {Store}    opts.store   injected store (a new one by default)
   * @param {boolean}  opts.persist save the state in the DB of the machine
   *                                (false: tests, or a session that forgets)
   * @param {string}   opts.dir     data folder (the one of the system by default)
   */
  constructor({ engine = null, store = null, persist = true, dir = null } = {}) {
    this.store = store || new Store()
    // by default: the router, which reads the store of THIS backend (the one
    // the daemon owns when the turns run in another process)
    this.engine = engine || routerEngine({ getStore: () => this.store })
    this.listeners = new Set()

    // pending messages: {text, kind:'hint'|'queued', chatId, at}
    //   hint   (⏎ with the AI busy) → goes out with a tool result or at the end
    //   queued (^⏎)                → waits for the AI to finish EVERYTHING
    this.pending = []
    // messages already in the history waiting for their reply turn
    this.ready = []
    this.dispatching = false
    // abort token of the turn in course
    this.token = null
    // token/context estimate of the active chat (the footer shows it)
    this.usage = { tokens: 0, context: 0 }
    // last tool result seen per chat: the guides go out with it
    this._tools = new Map()

    // --- the database of the machine --------------------------------------
    this.db = persist ? new Db(dir) : null
    // what was already written, to only log the difference
    this._imagen = { chats: new Map(), meta: null }
    this._timerPersist = null
    // the state of the disk is already in memory (the constructor restores)
    this._restaurado = false
    // the placeholder of the data folder (models and agents): written, not
    // read yet (src/state/config.js)
    if (this.db) ensureConfig(dir)
    this.restore()

    // every change of the store is also an event for the frontends
    this.store.on((reason) => {
      this.schedulePersist()
      this.emit({ type: 'change', reason })
    })
  }

  // ------------------------------------------------------------------ disco

  /**
   * Opening: what the last session left (snapshot + the log after it). With
   * nothing saved, the demo state is seeded as always.
   */
  restore() {
    if (!this.db) return false
    if (this._restaurado) return true
    let saved = null
    try {
      saved = this.db.load()
    } catch {
      saved = null
    }
    if (!saved) return false
    const state = { ...emptyState(), ...(saved.state || {}) }
    for (const ev of saved.events || []) applyEvent(state, ev)
    if (!state.chats.length && !state.workspaces.length) return false
    this._restaurado = true
    hydrateStore(this.store, state)
    this.pending = (state.pending || []).map((p) => ({ ...p }))
    // what had been accepted and was never answered comes back as a GUIDE:
    // it waits in the panel and the user sends it (or it goes out with the
    // next turn). A turn does not resume on its own: the process that was
    // answering it is gone
    for (const r of state.ready || []) {
      this.pending.push({ text: r.text, kind: 'hint', chatId: r.chatId, at: Date.now() })
    }
    this.ready = []
    this.db.state = this.snapshot()
    this._imagen = { chats: new Map(), meta: null }
    return true
  }

  /** The state as it is saved (the same shape that travels to a frontend) */
  snapshot() {
    return {
      v: SCHEMA,
      ...emptyState(),
      agent: this.store.agent,
      provider: this.store.provider,
      model: this.store.model,
      think: this.store.think,
      cwd: this.store.cwd,
      theme: this.store.theme?.name || null,
      activeWorkspace: this.store.activeWorkspace,
      activeId: this.store.activeId,
      workspaces: this.store.workspaces.map((w) => ({ ...w })),
      chats: this.store.chats.map(plainChat),
      pending: this.pending.map((p) => ({ ...p })),
      // accepted but never answered: the session ended in the middle
      ready: this.ready.map((r) => ({ ...r })),
    }
  }

  /** Saves now (the last message whole) and starts a clean snapshot */
  flush() {
    if (!this.db) return false
    this.persist()
    return this.db.compact(this.snapshot())
  }

  /**
   * The difference against what is written goes to the log: a new message
   * whole, a streamed answer as its CHUNKS (small lines) and the settings
   * when they move. Debounced: a turn emits on every word and the disk does
   * not need to see each one.
   */
  schedulePersist(retraso = 400) {
    if (!this.db || this._timerPersist) return
    this._timerPersist = setTimeout(() => {
      this._timerPersist = null
      this.persist()
    }, retraso)
    // a timer must not keep the process alive on its own
    this._timerPersist.unref?.()
  }

  /** Writes what changed to the log (and compacts when it grows) */
  persist() {
    if (!this.db) return false
    const antes = this._imagen
    let algo = false

    // --- settings, workspaces and pending (small: they travel whole) -------
    const meta = {
      agent: this.store.agent,
      provider: this.store.provider,
      model: this.store.model,
      think: this.store.think,
      cwd: this.store.cwd,
      theme: this.store.theme?.name || null,
      activeWorkspace: this.store.activeWorkspace,
      activeId: this.store.activeId,
      workspaces: this.store.workspaces.map((w) => ({ ...w })),
      pending: this.pending.map((p) => ({ ...p })),
      ready: this.ready.map((r) => ({ ...r })),
    }
    if (JSON.stringify(meta) !== antes.meta) {
      algo = this.db.log({ t: 'meta', ...meta }) || algo
      antes.meta = JSON.stringify(meta)
    }

    // --- the chats ---------------------------------------------------------
    const vivos = new Set()
    for (const chat of this.store.chats) {
      vivos.add(chat.id)
      const previo = antes.chats.get(chat.id)
      if (!previo) {
        algo = this.db.log({ t: 'chat-new', chat: plainChat(chat) }) || algo
        antes.chats.set(chat.id, this.imagenDe(chat))
        continue
      }
      // messages that were not there
      if (chat.messages.length > previo.count) {
        for (const m of chat.messages.slice(previo.count)) {
          algo = this.db.log({ t: 'msg', chatId: chat.id, msg: plainMsg(m) }) || algo
        }
      }
      // the last one, growing (a streamed answer) or rewritten (a tool)
      const last = chat.messages[chat.messages.length - 1]
      if (last && last.id === previo.lastId) {
        const ahora = plainText(last)
        if (ahora.length > previo.lastText.length && ahora.startsWith(previo.lastText)) {
          algo = this.db.log({ t: 'chunk', chatId: chat.id, msgId: last.id, text: ahora.slice(previo.lastText.length) }) || algo
        } else if (ahora !== previo.lastText) {
          algo = this.db.log({ t: 'msg-set', chatId: chat.id, msg: plainMsg(last) }) || algo
        }
      }
      // its data: title, agent, model, busy
      const campos = {}
      if (chat.title !== previo.title) campos.title = chat.title
      if (chat.agent !== previo.agent) campos.agent = chat.agent
      if (chat.model !== previo.model) campos.model = chat.model
      if (chat.busy !== previo.busy) campos.busy = chat.busy
      if (Object.keys(campos).length) {
        algo = this.db.log({ t: 'chat-patch', id: chat.id, fields: campos }) || algo
      }
      antes.chats.set(chat.id, this.imagenDe(chat))
    }
    // and the ones that are gone
    for (const id of [...antes.chats.keys()]) {
      if (vivos.has(id)) continue
      algo = this.db.log({ t: 'chat-del', id }) || algo
      antes.chats.delete(id)
    }
    return algo
  }

  /** What a chat looked like the last time it was written */
  imagenDe(chat) {
    const last = chat.messages[chat.messages.length - 1]
    return {
      count: chat.messages.length,
      lastId: last?.id || null,
      lastText: last ? plainText(last) : '',
      title: chat.title,
      agent: chat.agent,
      model: chat.model,
      busy: chat.busy,
    }
  }

  // ------------------------------------------------------------------ events

  /** Subscribes to everything the backend publishes. Returns unsubscribe. */
  on(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  emit(ev) {
    for (const fn of [...this.listeners]) fn(ev)
  }

  /** Transient message for the user (the TUI paints it as a toast) */
  notice(text, kind = 'ok') {
    this.emit({ type: 'notice', text, kind })
  }

  /** Status line text (the engine and the turns set it) */
  setStatus(text, kind = 'info') {
    this.store.status = { text, kind }
    this.emit({ type: 'change', reason: 'status' })
  }

  // ------------------------------------------------------------------ arranque

  /** First-run state: a couple of workspaces with chats to look at.
   * Idempotent: when the daemon is already running, another frontend
   * connecting does not reset the state it has. Nor when the database
   * brought something back: what came from disk wins over the demo. */
  seed() {
    if (this.seeded) return
    // the constructor already restored what there was: re-hydrating now would
    // replace live chats with what was saved a moment ago
    if (this._restaurado) return
    if (this.restore()) return
    this.seeded = true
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
    this.estimateUsage()
  }

  /** Shutdown: every turn in course stops and what is left is saved */
  close() {
    for (const chat of this.store.chats) chat.token?.abort()
    this.listeners.clear()
    if (this._timerPersist) {
      clearTimeout(this._timerPersist)
      this._timerPersist = null
    }
    // a clean exit folds the log into a fresh snapshot
    this.flush()
  }

  // ------------------------------------------------------------------ chats

  chatById(id) {
    return this.store.chats.find((c) => c.id === id) || null
  }

  /** New tab (the "new tab" notice is written by whoever opens it) */
  newChat(opts = {}) {
    const chat = this.store.newChat({
      title: opts.title || 'new chat',
      agent: opts.agent || this.store.agent,
    })
    if (opts.notice) chat.system(opts.notice, opts.level || 'info')
    return chat
  }

  /**
   * Closes a tab. Its pending and queued messages go out with it: nobody is
   * left waiting on a chat that no longer exists.
   */
  closeChat(chatId) {
    this.pending = this.pending.filter((p) => p.chatId !== chatId)
    this.ready = this.ready.filter((p) => p.chatId !== chatId)
    this._tools.delete(chatId)
    const closed = this.store.closeChat(chatId)
    if (!closed) {
      this.notice('cannot close the last chat', 'warn')
      return null
    }
    this.notice(`chat closed: ${truncate(closed.title, 24)}`, 'ok')
    this.emit({ type: 'change', reason: 'close-chat' })
    return closed
  }

  /** Empties the history of a chat */
  clearChat(chatId) {
    const chat = this.chatById(chatId)
    if (!chat) return
    chat.clear()
    this.emit({ type: 'change', reason: 'clear' })
  }

  /** Goes back: drops a message and everything that came after it */
  revert(chatId, msgId) {
    const chat = this.chatById(chatId)
    if (!chat) return 0
    chat.token?.abort()
    const removed = chat.revertTo(msgId)
    const text = removed ? `reverted ${removed} message${removed === 1 ? '' : 's'}` : 'nothing to revert'
    this.notice(text, removed ? 'ok' : 'warn')
    this.setStatus(text, 'ok')
    this.emit({ type: 'change', reason: 'revert' })
    return removed
  }

  /** Duplicates the conversation up to a message (included) into a new tab */
  fork(chatId, msgId) {
    const chat = this.chatById(chatId)
    if (!chat) return null
    const upto = chat.messages.findIndex((m) => m.id === msgId)
    const forked = this.store.forkChat(chat, msgId)
    forked.title = truncate(`${chat.title} fork`, 26)
    this.notice(`forked ${upto + 1} messages`, 'ok')
    this.setStatus(`fork: ${forked.title}`, 'ok')
    this.emit({ type: 'change', reason: 'fork' })
    return forked
  }

  // ------------------------------------------------------------------ envíos

  /** The tab title is deduced from the first user message */
  deduceTitle(chat, text) {
    if (chat.messages.filter((m) => m.role === 'user').length === 0) {
      chat.title = truncate(text.split('\n')[0], 24)
    }
  }

  /** A message goes into the history and is answered when the AI is free */
  deliver(chat, text, imgs = []) {
    if (!chat) return
    this.deduceTitle(chat, text)
    chat.user(text, imgs)
    this.ready.push({ text, chatId: chat.id, imgs })
    this.dispatch()
    this.emit({ type: 'change', reason: 'send' })
  }

  /**
   * ⏎ with text (not a command): the tab title comes from the first message
   * and, with the AI busy, it waits as a GUIDE: it goes out with the next tool
   * result or when the turn ends, whichever comes first.
   */
  send(chatId, text, imgs = []) {
    const chat = this.chatById(chatId)
    if (!chat) return
    this.deduceTitle(chat, text)
    if (chat.busy) {
      this.pending.push({ text, kind: 'hint', chatId: chat.id, at: Date.now(), imgs })
      this.setStatus(this.pendingSummary(chat.id), 'warn')
      return
    }
    this.deliver(chat, text, imgs)
  }

  /** ^⏎: queued message. When the AI is busy it waits; otherwise it goes out now. */
  enqueue(chatId, text, imgs = []) {
    const chat = this.chatById(chatId)
    if (!chat) return
    if (chat.busy) {
      this.pending.push({ text, kind: 'queued', chatId: chat.id, at: Date.now(), imgs })
      this.setStatus(this.pendingSummary(chat.id), 'warn')
    } else {
      // free: it goes out now
      this.deliver(chat, text, imgs)
    }
    this.emit({ type: 'change', reason: 'enqueue' })
  }

  /** A pending one leaves the panel and is sent right away ("send now") */
  sendPending(item) {
    if (!item) return
    this.pending = this.pending.filter((p) => p !== item)
    const chat = this.chatById(item.chatId) || this.store.active
    this.notice('sent now', 'ok')
    // con sus imágenes: un "send now" sin ellas es el "no has adjuntado nada"
    this.deliver(chat, item.text, item.imgs)
  }

  /**
   * Asks again: the last thing the user said, without putting their message in
   * the history twice. It is the retry of an error (`r` in the chat): the turn
   * goes out again with the same text and, if a turn is in course, this one
   * waits for it to finish.
   * @returns {boolean} true when there was something to ask again
   */
  retry(chatId) {
    const chat = this.chatById(chatId)
    if (!chat) return false
    // the last thing the user said (the error came after it)
    const ultimo = [...chat.messages].reverse().find((m) => m.role === 'user')
    if (!ultimo) return false
    const texto = (ultimo.parts || []).map((p) => p.text || '').join('\n').trim()
    if (!texto) return false
    // y con las imágenes que traía: preguntar otra vez sin ellas sería volver a
    // enviar el texto del [Image N] y nada más
    this.ready.push({ text: texto, chatId: chat.id, imgs: ultimo.imgs })
    this.dispatch()
    this.emit({ type: 'change', reason: 'retry' })
    return true
  }

  /** esc: the turn of the chat is interrupted (nothing pending is released) */
  interrupt(chatId) {
    const chat = this.chatById(chatId) || this.store.active
    const turn = chat?.token || this.token
    if (!turn) return false
    turn.abort()
    this.setStatus('interrupted', 'warn')
    return true
  }

  /** Joins the chosen queued ones into a single message (guides never merge) */
  mergeQueued(chatId, items) {
    if (!items || items.length < 2) return
    const merged = {
      text: items.map((e) => e.text).join('\n'),
      kind: 'queued',
      chatId: items[0].chatId,
      at: Date.now(),
      // las imágenes de todos ellos, en orden: [Image 1], [Image 2]… de cada uno
      imgs: items.flatMap((e) => e.imgs || []),
    }
    this.pending = this.pending.filter((p) => !items.includes(p))
    this.pending.push(merged)
    this.notice(`merged ${items.length} messages`, 'ok')
    this.emit({ type: 'change', reason: 'merge' })
  }

  // ------------------------------------------------------------------ turnos

  /**
   * Processes the messages already sent, one by one (per chat: every tab can
   * be answering at the same time as the others).
   */
  dispatch(skipChatId = null) {
    if (this.dispatching) return
    if (!this.ready.length) return
    this.dispatching = true
    try {
      for (let i = 0; i < this.ready.length; ) {
        const item = this.ready[i]
        const chat = this.chatById(item.chatId)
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
        void this.runTurnFor(chat, item.text, item.imgs)
      }
    } finally {
      this.dispatching = false
    }
  }

  /** A reply turn over a chat: the engine does the work, the backend drives it */
  async runTurnFor(chat, text, imgs = []) {
    const token = new this.engine.Token()
    this.token = token
    chat.token = token
    chat.setBusy(true)
    this.estimateUsage()
    this.emit({ type: 'turn', phase: 'start', chatId: chat.id })

    const ctx = {
      emit: () => this.onEngineEmit(chat),
      setStatus: (text, kind) => this.setStatus(text, kind),
    }
    try {
      await this.engine.runTurn(chat, text, ctx, token, imgs)
    } catch (err) {
      // an error ALWAYS carries its retry: `r` in the chat asks again
      chat.system('error: ' + err.message + RETRY_HINT, 'error')
    }

    chat.setBusy(false)
    chat.token = null
    if (this.token === token) this.token = null
    this.estimateUsage()
    this.emit({ type: 'turn', phase: 'end', chatId: chat.id })

    // interrupted: nothing else goes out, the pending ones stay where they are
    if (token.aborted) {
      this.dispatch(chat.id)
      return
    }
    this.onTurnEnd(chat)
    this.dispatch()
  }

  /** The engine reports progress: repaint, and the guides go out with tool results */
  onEngineEmit(chat) {
    this.flushHintsOnTool(chat)
    this.emit({ type: 'change', reason: 'engine' })
  }

  /**
   * The AI ends on its own: the guide messages ALL go out at once and the
   * queued ones one by one (never on a cancellation).
   */
  onTurnEnd(chat) {
    this.flushHints(chat)
    const next = this.pending.find((p) => p.chatId === chat.id && p.kind === 'queued')
    if (next) {
      this.pending = this.pending.filter((p) => p !== next)
      chat.user(next.text, next.imgs)
      this.ready.push({ text: next.text, chatId: chat.id, imgs: next.imgs })
    }
  }

  /** Guide messages all go out at once */
  flushHints(chat) {
    const hints = this.pending.filter((p) => p.chatId === chat.id && p.kind === 'hint')
    if (!hints.length) return
    this.pending = this.pending.filter((p) => !hints.includes(p))
    for (const h of hints) {
      chat.user(h.text, h.imgs)
      this.ready.push({ text: h.text, chatId: chat.id, imgs: h.imgs })
    }
    this.notice(hints.length === 1 ? 'hint sent' : `${hints.length} hints sent`, 'ok')
    this.emit({ type: 'change', reason: 'hints' })
  }

  /** A guide goes out as soon as a tool result lands */
  flushHintsOnTool(chat) {
    if (!chat || !chat.busy) return
    const last = chat.messages[chat.messages.length - 1]
    if (!last || last.role !== 'assistant') return
    let done = 0
    for (const p of last.parts) {
      if (p.type === 'tool' && p.status !== 'pending' && p.status !== 'running') done++
    }
    const seen = this._tools.get(chat.id)
    if (!seen || seen.msgId !== last.id) {
      // first time we see this message: it becomes the starting point
      this._tools.set(chat.id, { msgId: last.id, done })
      return
    }
    if (done > seen.done) {
      seen.done = done
      if (this.pending.some((p) => p.chatId === chat.id && p.kind === 'hint')) this.flushHints(chat)
    }
  }

  // ------------------------------------------------------------------ pendientes

  /** Pending messages of a chat (what the notification windows draw) */
  pendingFor(chatId) {
    return this.pending.filter((p) => p.chatId === chatId)
  }

  /** Text for the status line: how many guides and queued ones are waiting */
  pendingSummary(chatId) {
    const items = this.pendingFor(chatId)
    const guides = items.filter((p) => p.kind === 'hint').length
    const queued = items.filter((p) => p.kind === 'queued').length
    const parts = []
    if (guides) parts.push(`${guides} guide${guides === 1 ? '' : 's'}`)
    if (queued) parts.push(`${queued} queued`)
    return parts.join(' · ') || 'nothing pending'
  }

  // ------------------------------------------------------------------ uso

  /**
   * Changes the working directory. It runs HERE, in the process that owns the
   * state: a frontend in another process cannot chdir for the daemon.
   * @returns {string|null} the new cwd, or null when it could not enter
   */
  chdir(dir) {
    if (!dir) return null
    try {
      process.chdir(dir)
    } catch {
      return null
    }
    this.store.cwd = process.cwd()
    this.emit({ type: 'change', reason: 'chdir' })
    return this.store.cwd
  }

  /** Estimated tokens/context of the active chat (the footer shows it) */
  estimateUsage() {
    let chars = 0
    const chat = this.store.active
    if (chat) for (const m of chat.messages) chars += JSON.stringify(m.parts).length
    this.usage = {
      tokens: Math.round((this.usage.tokens * 0.4) + (chars / 4) * 0.6),
      context: Math.min(100, (chars / 32000) * 100),
    }
  }
}

export default Backend