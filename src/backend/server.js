// ---------------------------------------------------------------------------
// server.js — the daemon: the backend LISTENING on a UNIX socket.
//
// This is the process that stays in the background. It owns one Backend (and
// therefore the state) and serves every frontend that connects to it: the
// terminal one today, a web one later. A frontend going away (^C) changes
// nothing here: the turns keep running and the state stays where it was.
//
//   node bin/deca.js backend __serve__     runs it in the foreground
//   node bin/deca.js backend start         spawns it detached, if not running
//   node bin/deca.js backend stop          asks it to go away
// ---------------------------------------------------------------------------

import { createServer, connect } from 'node:net'
import { rmSync } from 'node:fs'
import { Backend } from './index.js'
import { serializeStore, LineCodec } from './protocol.js'

/** Methods a frontend may call over the socket (everything else stays local) */
const CALLABLE = new Set([
  'seed', 'send', 'enqueue', 'sendPending', 'interrupt', 'closeChat', 'clearChat',
  'revert', 'fork', 'mergeQueued', 'newChat', 'setStatus', 'chdir', 'estimateUsage', 'retry',
])
/** Store methods a frontend may call over the socket */
const CALLABLE_STORE = new Set([
  'setTheme', 'setAgent', 'setModel', 'activate', 'activateChat', 'cycle', 'cycleWorkspace',
  'ensureWorkspace', 'renameWorkspace', 'setWorkspaceColor', 'deleteWorkspace',
  'setWorkspacePath', 'newChat', 'closeChat', 'forkChat',
])
/** Chat methods a frontend may call over the socket */
const CALLABLE_CHAT = new Set(['user', 'assistant', 'system', 'notice', 'clear', 'revertTo'])

/** Store properties a frontend may set over the socket (the rest are its own) */
const SETTABLE_STORE = new Set(['provider', 'model', 'think', 'activeWorkspace', 'activeId'])
/** Chat properties a frontend may set over the socket */
const SETTABLE_CHAT = new Set(['title', 'agent', 'model'])

/** Does anybody answer on this socket? (to tell a leftover from a live one) */
function socketAlive(path, timeoutMs = 600) {
  return new Promise((resolve) => {
    const sock = connect(path)
    const timer = setTimeout(() => {
      try {
        sock.destroy()
      } catch {
        /* already gone */
      }
      resolve(false)
    }, timeoutMs)
    sock.on('connect', () => {
      clearTimeout(timer)
      try {
        sock.destroy()
      } catch {
        /* already gone */
      }
      resolve(true)
    })
    sock.on('error', () => {
      clearTimeout(timer)
      resolve(false)
    })
  })
}

export class BackendServer {
  /**
   * @param {object}   opts
   * @param {Backend}  opts.backend    the backend to expose (a new one by default)
   * @param {string}   opts.socketPath where to listen
   * @param {boolean}  opts.exitOnClose exit the process when the server closes
   */
  constructor({ backend = new Backend(), socketPath, exitOnClose = false } = {}) {
    this.backend = backend
    this.socketPath = socketPath
    this.exitOnClose = exitOnClose
    this.clients = new Set()
    this.server = null
    this.startedAt = Date.now()
  }

  /**
   * Starts listening. A socket file left behind by a daemon that was killed
   * without cleaning up is TAKEN OVER: if somebody answers on it there is
   * another daemon alive (it is reported); if nobody does, it is a leftover
   * and it is removed before binding.
   */
  listen() {
    return new Promise((resolve, reject) => {
      this.server = createServer((sock) => this.onConnection(sock))
      let up = false
      this.server.on('error', (err) => {
        if (!up && err.code === 'EADDRINUSE') {
          up = true
          socketAlive(this.socketPath).then((alive) => {
            if (alive) {
              reject(new Error(`there is already a daemon on ${this.socketPath}`))
              return
            }
            try {
              rmSync(this.socketPath, { force: true })
            } catch {
              /* nothing to remove */
            }
            this.listen().then(resolve, reject)
          })
          return
        }
        if (up) return
        up = true
        reject(err)
      })
      this.server.listen(this.socketPath, () => {
        up = true
        this.backend.on((ev) => this.onBackend(ev))
        resolve(this)
      })
    })
  }

  onConnection(sock) {
    const codec = new LineCodec((msg) => this.onMessage(sock, msg))
    sock.codec = codec
    this.clients.add(sock)
    sock.on('data', (chunk) => codec.push(chunk))
    sock.on('error', () => this.drop(sock))
    sock.on('close', () => this.drop(sock))
    // the new frontend paints right away: it gets the state as it is now
    this.send(sock, { t: 'hello', snapshot: serializeStore(this.backend.store, this.backend), pid: process.pid })
  }

  drop(sock) {
    this.clients.delete(sock)
    try {
      sock.destroy()
    } catch {
      /* already gone */
    }
  }

  // ------------------------------------------------------------------ traffic

  /** A request from a frontend */
  async onMessage(sock, msg) {
    if (!msg || typeof msg.t !== 'string') return

    if (msg.t === 'hello') {
      this.send(sock, { t: 'res', id: msg.id, ok: true, snapshot: this.snapshot() })
      return
    }

    if (msg.t === 'shutdown') {
      this.send(sock, { t: 'res', id: msg.id, ok: true })
      this.close()
      return
    }

    if (msg.t === 'call') return this.onCall(sock, msg)
    if (msg.t === 'store') return this.onStoreCall(sock, msg)
    if (msg.t === 'chat') return this.onChatCall(sock, msg)
    if (msg.t === 'set') return this.onSet(sock, msg)

    this.send(sock, { t: 'res', id: msg.id, ok: false, error: `unknown request: ${msg.t}` })
  }

  /** A method of the Backend itself */
  async onCall(sock, msg) {
    const name = String(msg.name || '')
    if (!CALLABLE.has(name)) {
      this.send(sock, { t: 'res', id: msg.id, ok: false, error: `not callable: ${name}` })
      return
    }
    try {
      const result = await this.backend[name](...(msg.args || []))
      this.send(sock, { t: 'res', id: msg.id, ok: true, result: result ?? null, snapshot: this.snapshot() })
    } catch (err) {
      this.send(sock, { t: 'res', id: msg.id, ok: false, error: err?.message || String(err), snapshot: this.snapshot() })
    }
  }

  /** A method of the store (activate, setTheme, ensureWorkspace...) */
  onStoreCall(sock, msg) {
    const name = String(msg.method || '')
    if (!CALLABLE_STORE.has(name)) {
      this.send(sock, { t: 'res', id: msg.id, ok: false, error: `not callable: store.${name}` })
      return
    }
    try {
      const out = this.backend.store[name](...(msg.args || []))
      this.send(sock, { t: 'res', id: msg.id, ok: true, snapshot: this.snapshot() })
    } catch (err) {
      this.send(sock, { t: 'res', id: msg.id, ok: false, error: err?.message || String(err), snapshot: this.snapshot() })
    }
  }

  /** A method of one chat of the store (user, assistant, system...) */
  onChatCall(sock, msg) {
    const name = String(msg.method || '')
    const chat = this.backend.chatById(msg.id)
    if (!chat || !CALLABLE_CHAT.has(name)) {
      this.send(sock, { t: 'res', id: msg.id, ok: false, error: `not callable: chat.${name}` })
      return
    }
    try {
      chat[name](...(msg.args || []))
      this.send(sock, { t: 'res', id: msg.id, ok: true, snapshot: this.snapshot() })
    } catch (err) {
      this.send(sock, { t: 'res', id: msg.id, ok: false, error: err?.message || String(err), snapshot: this.snapshot() })
    }
  }

  /** store.provider = 'openai' and friends, from the other side */
  onSet(sock, msg) {
    const path = Array.isArray(msg.path) ? msg.path : []
    let ok = false
    try {
      if (path[0] === 'store' && SETTABLE_STORE.has(path[1])) {
        this.backend.store[path[1]] = msg.value
        ok = true
      } else if (path[0] === 'chat' && SETTABLE_CHAT.has(path[2])) {
        const chat = this.backend.chatById(path[1])
        if (chat) {
          chat[path[2]] = msg.value
          ok = true
        }
      }
    } catch {
      ok = false
    }
    this.send(sock, { t: 'res', id: msg.id, ok, snapshot: this.snapshot() })
  }

  /**
   * The backend published something. `change` and `turn` carry state (a turn
   * ending flips `busy` without a change event: it needs its snapshot too);
   * `notice` is a transient message, nothing else travels with it.
   */
  onBackend(ev) {
    if (!ev) return
    if (ev.type === 'change' || ev.type === 'turn') {
      this.broadcast({ t: 'snapshot', snapshot: this.snapshot() })
    }
    this.broadcast({ t: 'ev', ev })
  }

  snapshot() {
    return serializeStore(this.backend.store, this.backend)
  }

  send(sock, obj) {
    try {
      sock.write(LineCodec.frame(obj))
    } catch {
      this.drop(sock)
    }
  }

  broadcast(obj) {
    const frame = LineCodec.frame(obj)
    for (const sock of [...this.clients]) {
      try {
        sock.write(frame)
      } catch {
        this.drop(sock)
      }
    }
  }

  // ------------------------------------------------------------------ lifecycle

  /** Closes the connections and the socket (the state dies with the process) */
  close() {
    for (const sock of [...this.clients]) this.drop(sock)
    if (this.server) {
      try {
        this.server.close()
      } catch {
        /* already closed */
      }
      try {
        rmSync(this.socketPath, { force: true })
      } catch {
        /* nothing to remove */
      }
      this.server = null
    }
    if (this.exitOnClose) process.exit(0)
  }
}

export default BackendServer