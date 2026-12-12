// ---------------------------------------------------------------------------
// client.js — the frontend side of the daemon.
//
// It exposes EXACTLY what the App already uses from the backend (the store,
// send/enqueue/interrupt/closeChat/fork/revert..., the events), so the TUI
// does not change: the difference is that the state lives in the daemon and
// arrives as snapshots, while every mutation is sent over.
//
// Two rules keep it simple:
//
//   1. DATA is the daemon's: it is forwarded and comes back in the snapshot.
//   2. VIEW state is ours: scroll, selection, the open dialog, expanded tools.
//      It never travels and survives every snapshot.
//
// The facade over the mirror is a Proxy: the TUI keeps writing
// `store.provider = ...` or `chat.agent = ...` exactly as before and those
// writes are forwarded; `chat.scroll = ...` or `store.openOverlay(...)` stay
// here. Optimistic local apply first (the UI answers at once), the snapshot
// from the daemon confirms a moment later.
// ---------------------------------------------------------------------------

import { connect } from 'node:net'
import { Store } from '../state/store.js'
import { Chat } from '../state/chat.js'
import { getTheme } from '../../themes/index.js'
import { reviveStore, LineCodec } from './protocol.js'

/** Store methods that MUTATE data: applied locally and forwarded */
const STORE_DATA_METHODS = new Set([
  'setTheme', 'setAgent', 'activate', 'activateChat', 'cycle', 'cycleWorkspace',
  'ensureWorkspace', 'renameWorkspace', 'setWorkspaceColor', 'deleteWorkspace',
  'setWorkspacePath', 'newChat', 'closeChat', 'forkChat',
])
/**
 * Methods that travel as PROPERTIES (the 'set' route), not as a method call:
 * setModel writes provider + model + the model of the active chat, and the
 * 'set' route is the one EVERY daemon understands. If it went as a method
 * call, a daemon that does not know it yet would refuse it, and the snapshot
 * of the next event (a setStatus, for instance) would bring the model back to
 * decail-1: that is the "elegido y revertido" of before.
 */
const STORE_PROP_METHODS = new Set(['setModel'])
/** Store properties that MUTATE data (the rest are view state: they stay) */
const STORE_DATA_PROPS = new Set(['provider', 'model', 'think', 'activeWorkspace', 'activeId'])
/** Chat methods that mutate data */
const CHAT_DATA_METHODS = new Set(['user', 'assistant', 'system', 'notice', 'clear', 'revertTo'])
/** Chat properties that mutate data */
const CHAT_DATA_PROPS = new Set(['title', 'agent', 'model'])

const RETRY_MS = 1000

export class BackendClient {
  /** @param {object} opts { socketPath, autoRetry = true } */
  constructor({ socketPath, autoRetry = true } = {}) {
    this.socketPath = socketPath
    this.autoRetry = autoRetry
    this.listeners = new Set()

    // the mirror: a real store the UI paints from, updated by the daemon
    this._mirror = new Store()
    this._chatProxies = new Map()
    this._storeProxy = null
    this._usage = { tokens: 0, context: 0 }
    this.pendingSource = []
    this._ready = false
    this._queue = []
    this._seq = 0
    this._waiters = new Map()
    this._timer = null
    this._closed = false

    // anything the TUI does to the mirror repaints (as the in-process backend did)
    this._mirror.on(() => this._emit({ type: 'change', reason: 'local' }))

    this.connect()
  }

  // ------------------------------------------------------------------ events

  on(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  _emit(ev) {
    for (const fn of [...this.listeners]) fn(ev)
  }

  // ------------------------------------------------------------------ socket

  connect() {
    if (this._closed) return
    const sock = connect(this.socketPath)
    this._sock = sock
    const codec = new LineCodec((msg) => this.onMessage(msg))
    this._codec = codec
    sock.on('connect', () => {
      this._ready = true
      this._caido = false
      // what piled up while there was no daemon goes now
      const queued = this._queue
      this._queue = []
      for (const obj of queued) this._write(obj)
      this._emit({ type: 'change', reason: 'connect' })
    })
    sock.on('data', (chunk) => codec.push(chunk))
    sock.on('error', () => {})
    sock.on('close', () => this.onDisconnect())
  }

  onDisconnect() {
    this._ready = false
    if (this._closed) return
    // the daemon went away (or has not started yet): the UI stays with the last
    // state it had and keeps trying to come back. ONE notice per outage: not
    // one per retry, that would be a toast every second
    if (!this._caido) {
      this._caido = true
      this._emit({ type: 'notice', text: 'backend desconectado — reintentando', kind: 'warn' })
    }
    if (this.autoRetry && !this._timer) {
      this._timer = setTimeout(() => {
        this._timer = null
        this.connect()
      }, RETRY_MS)
    }
  }

  _write(obj) {
    if (!this._ready) {
      this._queue.push(obj)
      return
    }
    try {
      this._sock.write(LineCodec.frame(obj))
    } catch {
      this.onDisconnect()
    }
  }

  /** A method of the Backend, over the socket. Resolves to its RESULT (the same
   * the in-process backend would return); the snapshot rides along. */
  call(name, args = []) {
    return new Promise((resolve) => {
      const id = ++this._seq
      this._waiters.set(id, (msg) => resolve(msg.ok ? msg.result ?? null : null))
      this._write({ t: 'call', id, name, args })
    })
  }

  /** A method of the store, over the socket */
  storeCall(method, args = []) {
    const id = ++this._seq
    this._write({ t: 'store', id, method, args })
  }

  /** A method of one chat, over the socket */
  chatCall(chatId, method, args = []) {
    const id = ++this._seq
    this._write({ t: 'chat', id, method, args })
  }

  /** A data property, over the socket */
  setCall(path, value) {
    const id = ++this._seq
    this._write({ t: 'set', id, path, value })
  }

  onMessage(msg) {
    if (!msg || typeof msg.t !== 'string') return

    if (msg.t === 'hello') {
      this.applySnapshot(msg.snapshot)
      this._emit({ type: 'notice', text: 'backend conectado', kind: 'ok' })
      return
    }
    if (msg.t === 'snapshot') {
      // applySnapshot already publishes the change for whoever paints
      this.applySnapshot(msg.snapshot)
      return
    }
    if (msg.t === 'ev') {
      this._emit(msg.ev)
      return
    }
    if (msg.t === 'res') {
      const done = this._waiters.get(msg.id)
      if (done) {
        this._waiters.delete(msg.id)
        if (msg.snapshot) this.applySnapshot(msg.snapshot)
        done(msg)
      }
    }
  }

  /** Disconnects this frontend. The DAEMON KEEPS RUNNING: that is the point. */
  close() {
    this._closed = true
    if (this._timer) clearTimeout(this._timer)
    this._timer = null
    try {
      this._sock?.destroy()
    } catch {
      /* already gone */
    }
  }

  // ------------------------------------------------------------------ mirror

  /** Applies a snapshot over the mirror, keeping OUR view state alive */
  applySnapshot(data) {
    const snap = reviveStore(data)
    if (!snap) return
    const s = this._mirror

    if (snap.theme) s.theme = getTheme(snap.theme)
    s.agent = snap.agent
    s.provider = snap.provider
    s.model = snap.model
    if (snap.cwd) s.cwd = snap.cwd
    s.status = snap.status || { text: '', kind: 'info' }
    s.activeWorkspace = snap.activeWorkspace
    s.activeId = snap.activeId

    // workspaces: replace (they are only read from the UI)
    s.workspaces = (snap.workspaces || []).map((w) => ({ ...w }))

    // chats: SAME objects, updated in place (the UI and the proxies hold them)
    for (const c of snap.chats || []) {
      let chat = s.chats.find((x) => x.id === c.id)
      if (!chat) {
        // built by hand: a mirror chat does not touch activeId nor the tabs
        chat = new Chat({ title: c.title, agent: c.agent })
        chat.id = c.id
        s.chats.push(chat)
      }
      chat.title = c.title
      chat.agent = c.agent
      chat.workspaceId = c.workspaceId
      chat.model = c.model
      chat.busy = c.busy
      // the expanded tools are ours: they carry over by position
      const expandedAntes = chat.messages.map((m) => m.parts.map((p) => !!p.expanded))
      chat.messages = (c.messages || []).map((m) => ({
        ...m,
        time: typeof m.time === 'string' ? new Date(m.time) : m.time,
        parts: (m.parts || []).map((p) => ({ ...p })),
      }))
      chat.messages.forEach((m, i) => {
        m.parts.forEach((p, j) => {
          if (expandedAntes[i] && expandedAntes[i][j]) p.expanded = true
        })
      })
    }
    // chats the daemon no longer has are gone
    s.chats = s.chats.filter((c) => (snap.chats || []).some((x) => x.id === c.id))

    this.pendingSource = (snap.pending || []).map((p) => ({ ...p }))
    this._usage = snap.usage ? { ...snap.usage } : this._usage

    // a mirror change is a change for whoever paints
    this._emit({ type: 'change', reason: 'snapshot' })
  }

  // ------------------------------------------------------------------ store

  /** The store the UI paints from: reads are local, data writes travel */
  get store() {
    if (this._storeProxy) return this._storeProxy
    const self = this
    this._storeProxy = new Proxy(this._mirror, {
      get(t, prop) {
        if (typeof prop === 'symbol') return Reflect.get(t, prop)
        if (STORE_PROP_METHODS.has(prop)) {
          return (...args) => {
            // optimistic: locally right away, the daemon confirms with a snapshot
            const out = t[prop](...args)
            const [provider, id] = args
            if (provider !== undefined) self.setCall(['store', 'provider'], provider)
            if (id !== undefined) {
              self.setCall(['store', 'model'], id)
              // the active chat too: its header says which model answers
              const chat = t.active
              if (chat) self.setCall(['chat', chat.id, 'model'], id)
            }
            return self._wrap(out)
          }
        }
        if (STORE_DATA_METHODS.has(prop)) {
          return (...args) => {
            // optimistic: locally right away, the daemon confirms with a snapshot
            const out = t[prop](...args)
            self.storeCall(prop, args)
            return self._wrap(out)
          }
        }
        const v = t[prop]
        if (typeof v === 'function') return v.bind(t)
        if ((prop === 'chats' || prop === 'activeChats') && Array.isArray(v)) {
          return v.map((c) => self._chat(c))
        }
        if (prop === 'active' && v) return self._chat(v)
        return v
      },
      set(t, prop, value) {
        if (STORE_DATA_PROPS.has(prop)) {
          t[prop] = value
          self.setCall(['store', prop], value)
        } else {
          // view state (overlay, tabOffset, ...): it stays here
          t[prop] = value
        }
        return true
      },
    })
    return this._storeProxy
  }

  /** Wraps what a store method returned, when it is a chat */
  _wrap(out) {
    if (out && typeof out.id === 'string' && Array.isArray(out.messages)) return this._chat(out)
    return out
  }

  /** A chat of the mirror with its data writes forwarded */
  _chat(chat) {
    const cached = this._chatProxies.get(chat.id)
    if (cached) return cached
    const self = this
    const p = new Proxy(chat, {
      get(t, prop) {
        if (typeof prop === 'symbol') return Reflect.get(t, prop)
        if (CHAT_DATA_METHODS.has(prop)) {
          return (...args) => {
            t[prop](...args)
            self.chatCall(t.id, prop, args)
            return undefined
          }
        }
        const v = t[prop]
        return typeof v === 'function' ? v.bind(t) : v
      },
      set(t, prop, value) {
        if (CHAT_DATA_PROPS.has(prop)) {
          t[prop] = value
          self.setCall(['chat', t.id, prop], value)
        } else {
          t[prop] = value
        }
        return true
      },
    })
    this._chatProxies.set(chat.id, p)
    return p
  }

  // ------------------------------------------------------------------ API

  /** seed is idempotent on the daemon: the second frontend does not reset it */
  seed() {
    return this.call('seed', [])
  }

  /**
   * Send / enqueue a message. The images pasted with it ([Image N]) travel
   * ALSO: they are what makes the message arrive as image_url to the models
   * that see — if they were dropped here the daemon would only get the text of
   * the marker and the model would answer "you haven't attached an image".
   */
  send(chatId, text, imgs = []) {
    return this.call('send', [chatId, text, imgs])
  }

  enqueue(chatId, text, imgs = []) {
    return this.call('enqueue', [chatId, text, imgs])
  }

  sendPending(item) {
    return this.call('sendPending', [item])
  }

  interrupt(chatId) {
    return this.call('interrupt', [chatId])
  }

  /** `r` on an error: asks again on the daemon (the one that owns the turn) */
  retry(chatId) {
    return this.call('retry', [chatId])
  }

  closeChat(chatId) {
    return this.call('closeChat', [chatId])
  }

  clearChat(chatId) {
    return this.call('clearChat', [chatId])
  }

  revert(chatId, msgId) {
    return this.call('revert', [chatId, msgId])
  }

  fork(chatId, msgId) {
    return this.call('fork', [chatId, msgId])
  }

  mergeQueued(chatId, items) {
    return this.call('mergeQueued', [chatId, items])
  }

  newChat(opts = {}) {
    return this.call('newChat', [opts]).then((chat) => {
      // the daemon created it: it comes back in the snapshot, by its id
      const viva = this._mirror.chats.find((c) => c.id === chat?.id)
      return this._chat(viva || this._mirror.active)
    })
  }

  setStatus(text, kind = 'info') {
    return this.call('setStatus', [text, kind])
  }

  /** chdir happens in the daemon: it is the one that owns the process */
  chdir(dir) {
    return this.call('chdir', [dir])
  }

  pendingFor(chatId) {
    return (this.pendingSource || []).filter((p) => p.chatId === chatId)
  }

  get pending() {
    return this.pendingSource || []
  }

  pendingSummary(chatId) {
    const items = this.pendingFor(chatId)
    const guides = items.filter((p) => p.kind === 'hint').length
    const queued = items.filter((p) => p.kind === 'queued').length
    const parts = []
    if (guides) parts.push(`${guides} guide${guides === 1 ? '' : 's'}`)
    if (queued) parts.push(`${queued} queued`)
    return parts.join(' · ') || 'nothing pending'
  }

  /** Same estimate as the backend, over the mirror: no round trip needed */
  estimateUsage() {
    let chars = 0
    const chat = this._mirror.active
    if (chat) for (const m of chat.messages) chars += JSON.stringify(m.parts).length
    this._usage = {
      tokens: Math.round((this._usage.tokens * 0.4) + (chars / 4) * 0.6),
      context: Math.min(100, (chars / 32000) * 100),
    }
  }

  get usage() {
    return this._usage
  }
}

export default BackendClient