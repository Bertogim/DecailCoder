// ---------------------------------------------------------------------------
// db.js — the database of decail: chats, messages and keys, on disk.
//
// No dependencies and no SQLite: Node ≥ 18 does not carry one. What it is is a
// LOG-STRUCTURED store, which is the shape a chat history actually has:
//
//   state.json    the SNAPSHOT: the whole state, written atomically (tmp +
//                 rename), so a crash never leaves it half written
//   events.jsonl  what happened AFTER the snapshot, one JSON per line,
//                 append-only. Opening = read the snapshot + replay the log
//
// Every line of the log carries the schema version (v), so a future decail
// can read what an older one wrote and MIGRATE it: the store is made to be
// updated, not rewritten. A chat is messages, a message is parts: writing a
// streamed answer is appending its chunks (small lines) and, when the turn
// ends, the next compaction folds them into the snapshot. 10 GB of chat text
// is 10 GB of lines: appending is O(1) and reading is sequential.
//
// The API keys do NOT travel in the clear: they go into keys.vault, encrypted
// with AES-256-GCM. The key of the vault is a file of its own (vault.key,
// mode 600) that never leaves the machine: it does not stop whoever sits at
// the keyboard, but it does stop a backup, a sync or a .gitignore from
// leaking the keys, and it is what the OS keychain gives minus the OS part.
// ---------------------------------------------------------------------------

import {
  appendFileSync, closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import path from 'node:path'
import { dataPaths } from '../state/paths.js'
import { Chat } from '../state/chat.js'
import { getTheme } from '../../themes/index.js'

/** Schema version of what is written (a reader of the future migrates by it) */
export const SCHEMA = 1

/** Events appended before the log is folded into a new snapshot */
const COMPACT_EVERY = 400

/**
 * The store of the state. `load()` gives what the previous session left;
 * from there on, every change is `log()`ged and, from time to time, saved.
 */
export class Db {
  /** @param {string} [dir] the data folder (the one of the system by default) */
  constructor(dir = null) {
    this.paths = dir ? dataPathsFor(dir) : dataPaths()
    this.events = 0
    this.state = null
  }

  // ------------------------------------------------------------------ lectura

  /** The saved state, or null when there is nothing yet */
  load() {
    const snap = this.readSnapshot()
    const eventos = this.readEvents()
    if (!snap && !eventos.length) return null
    return { state: snap, events: eventos }
  }

  readSnapshot() {
    try {
      const raw = readFileSync(this.paths.state, 'utf8')
      const data = JSON.parse(raw)
      // a snapshot of another schema version: it is not ours to interpret
      if (data && data.v !== SCHEMA) return null
      return data
    } catch {
      return null
    }
  }

  readEvents() {
    try {
      const raw = readFileSync(this.paths.events, 'utf8')
      const out = []
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue
        try {
          const ev = JSON.parse(line)
          // an event of the future is ignored: the rest still replays
          if (ev && (ev.v === undefined || ev.v === SCHEMA)) out.push(ev)
        } catch {
          /* a half-written line (a crash): the rest of the log is fine */
        }
      }
      return out
    } catch {
      return []
    }
  }

  // ------------------------------------------------------------------ escritura

  /** Appends a change to the log (and flushes it: it is on disk at once) */
  log(ev) {
    const linea = JSON.stringify({ v: SCHEMA, ...ev })
    try {
      appendFileSync(this.paths.events, linea + '\n')
    } catch {
      return false
    }
    this.events++
    // every so often the log folds into a new snapshot and starts over
    if (this.events >= COMPACT_EVERY) this.compact()
    return true
  }

  /**
   * Writes the snapshot and empties the log. It is the expensive one, so it
   * happens on a schedule (or on a clean exit), never on every chunk.
   */
  compact(state = this.state) {
    if (!state) return false
    this.state = state
    const tmp = this.paths.state + '.tmp'
    try {
      // tmp + rename: a crash in the middle leaves the previous snapshot whole
      writeFileSync(tmp, JSON.stringify(state))
      renameSync(tmp, this.paths.state)
      // the log is only truncated once the snapshot is in place
      closeSync(openSync(this.paths.events, 'w'))
      this.events = 0
      return true
    } catch {
      return false
    }
  }

  /** Forgets everything (a test, or a "start over") */
  destroy() {
    for (const f of [this.paths.state, this.paths.events, this.paths.state + '.tmp']) {
      try {
        rmSync(f, { force: true })
      } catch {
        /* nothing to erase */
      }
    }
    this.events = 0
    this.state = null
  }
}

// ---------------------------------------------------------------------------
// the vault: API keys encrypted with AES-256-GCM
// ---------------------------------------------------------------------------

/** 32 bytes for the key of the vault, derived from a secret of the machine */
function vaultKey(paths) {
  try {
    if (existsSync(paths.vaultKey)) {
      const raw = readFileSync(paths.vaultKey)
      if (raw.length >= 32) return raw.subarray(0, 32)
    }
    const fresco = randomBytes(32)
    writeFileSync(paths.vaultKey, fresco, { mode: 0o600 })
    return fresco
  } catch {
    // without a place to keep the key: one derived from the machine, which
    // at least keeps the file from being readable elsewhere
    return scryptSync(paths.dir, 'decail-vault', 32)
  }
}

/** { providerId: key } saved here (encrypted, or {} when there is none) */
function readVault(paths) {
  try {
    const data = JSON.parse(readFileSync(paths.vault, 'utf8'))
    if (!data || !data.iv || !data.tag || !data.data) return {}
    const d = createDecipheriv('aes-256-gcm', vaultKey(paths), Buffer.from(data.iv, 'base64'))
    d.setAuthTag(Buffer.from(data.tag, 'base64'))
    const out = Buffer.concat([d.update(Buffer.from(data.data, 'base64')), d.final()]).toString('utf8')
    const json = JSON.parse(out)
    return json && typeof json === 'object' ? json : {}
  } catch {
    // a key from another machine (or a corrupted file): nothing is readable
    return {}
  }
}

function writeVault(paths, keys) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', vaultKey(paths), iv)
  const data = Buffer.concat([c.update(JSON.stringify(keys), 'utf8'), c.final()])
  const payload = {
    v: SCHEMA,
    iv: iv.toString('base64'),
    tag: c.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  }
  // tmp + rename, as with the snapshot: never a half-written vault
  const tmp = paths.vault + '.tmp'
  writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 })
  renameSync(tmp, paths.vault)
  return true
}

/**
 * The API keys of this machine. Not a keychain (there is none in a terminal
 * without dependencies): a vault encrypted with a key that only exists here.
 */
export class Vault {
  constructor(dir = null) {
    this.paths = dir ? dataPathsFor(dir) : dataPaths()
  }

  /** The key of a provider, or null */
  get(providerId) {
    const key = readVault(this.paths)[providerId]
    return typeof key === 'string' && key.trim() ? key.trim() : null
  }

  /** Saves (or replaces) the key of a provider */
  set(providerId, key) {
    const clean = String(key || '').trim()
    if (!clean) return null
    const keys = readVault(this.paths)
    keys[providerId] = clean
    writeVault(this.paths, keys)
    return clean
  }

  /** Forgets the key of a provider */
  delete(providerId) {
    const keys = readVault(this.paths)
    if (!(providerId in keys)) return false
    delete keys[providerId]
    writeVault(this.paths, keys)
    return true
  }

  /** Ids of the providers that have a key here */
  ids() {
    return Object.keys(readVault(this.paths))
  }
}

/** The paths of a folder given by hand (the tests, and DECAIL_HOME) */
function dataPathsFor(dir) {
  return {
    dir,
    state: path.join(dir, 'state.json'),
    events: path.join(dir, 'events.jsonl'),
    vault: path.join(dir, 'keys.vault'),
    vaultKey: path.join(dir, 'vault.key'),
    config: path.join(dir, 'config.json'),
  }
}

// ---------------------------------------------------------------------------
// de un store vivo a lo que se guarda, y de vuelta
// ---------------------------------------------------------------------------

/** The text of a message (what streams: only the text parts travel apart) */
export function plainText(msg) {
  return (msg?.parts || [])
    .filter((p) => p.type === 'text' || p.type === 'system')
    .map((p) => p.text || '')
    .join('')
}

/** A message, as it is saved (the date as ISO: JSON has no dates) */
export function plainMsg(m) {
  return {
    id: m.id,
    role: m.role,
    time: m.time instanceof Date ? m.time.toISOString() : m.time,
    agent: m.agent ?? null,
    model: m.model ?? null,
    // las imágenes del mensaje se guardan también: sin ellas, al reabrir el
    // historial el [Image N] se quedaría en un marcador sin foto (y el `r` no
    // podría volver a enviarla)
    imgs: Array.isArray(m.imgs) && m.imgs.length ? m.imgs.map((i) => ({ ...i })) : undefined,
    parts: m.parts.map((p) => ({ ...p })),
  }
}

/** A chat, as it is saved (without the view state: scroll, selection, busy) */
export function plainChat(chat) {
  return {
    id: chat.id,
    title: chat.title,
    agent: chat.agent,
    workspaceId: chat.workspaceId,
    model: chat.model,
    messages: chat.messages.map(plainMsg),
  }
}

/** An empty state, as the snapshot is built */
export function emptyState() {
  return {
    agent: 'build',
    provider: 'decail',
    model: 'decail-1',
    think: 'none',
    cwd: null,
    theme: null,
    activeWorkspace: null,
    activeId: null,
    workspaces: [],
    chats: [],
    // what the user wrote and did not get an answer for yet
    pending: [],
    ready: [],
  }
}

/** Applies an event of the log over a plain state (replay of a session) */
export function applyEvent(state, ev) {
  if (!ev || typeof ev.t !== 'string') return state
  const chatDe = (id) => {
    let chat = state.chats.find((c) => c.id === id)
    if (!chat) {
      chat = { id, title: 'new chat', agent: state.agent, workspaceId: null, model: null, messages: [] }
      state.chats.push(chat)
    }
    return chat
  }
  switch (ev.t) {
    case 'meta':
      Object.assign(state, {
        agent: ev.agent, provider: ev.provider, model: ev.model, think: ev.think, cwd: ev.cwd,
        theme: ev.theme, activeWorkspace: ev.activeWorkspace, activeId: ev.activeId,
        workspaces: ev.workspaces || [], pending: ev.pending || [],
        ready: ev.ready || [],
      })
      break
    case 'chat-new':
      if (!state.chats.some((c) => c.id === ev.chat?.id)) state.chats.push(ev.chat)
      break
    case 'chat-del':
      state.chats = state.chats.filter((c) => c.id !== ev.id)
      break
    case 'chat-patch': {
      const chat = chatDe(ev.id)
      Object.assign(chat, ev.fields || {})
      break
    }
    case 'msg': {
      const chat = chatDe(ev.chatId)
      // a message that was already there (a replay from scratch) is not doubled
      if (!chat.messages.some((m) => m.id === ev.msg?.id)) chat.messages.push(ev.msg)
      break
    }
    case 'msg-set': {
      const chat = chatDe(ev.chatId)
      const i = chat.messages.findIndex((m) => m.id === ev.msg?.id)
      if (i >= 0) chat.messages[i] = ev.msg
      else chat.messages.push(ev.msg)
      break
    }
    case 'chunk': {
      const chat = state.chats.find((c) => c.id === ev.chatId)
      const msg = chat?.messages.find((m) => m.id === ev.msgId)
      if (msg) {
        const part = msg.parts.find((p) => p.type === 'text' || p.type === 'system')
        if (part) part.text = (part.text || '') + (ev.text || '')
      }
      break
    }
    default:
      break
  }
  return state
}

/**
 * Puts what was saved back into a live store: the chats come back as Chat
 * objects (the view state —scroll, selection— starts over, as it should).
 * A turn that was in course comes back NOT busy: the process that was
 * streaming it is gone, and its half-written text and its pending messages
 * stay where they were.
 */
export function hydrateStore(store, state) {
  if (!state) return store
  store.agent = state.agent || store.agent
  store.provider = state.provider || store.provider
  store.model = state.model || store.model
  if (state.think) store.think = state.think
  if (state.cwd) store.cwd = state.cwd
  if (state.theme) store.theme = getThemeGuard(state.theme)
  if (Array.isArray(state.workspaces)) store.workspaces = state.workspaces.map((w) => ({ ...w }))
  store.chats = (state.chats || []).map((c) => {
    const chat = new Chat({ title: c.title, agent: c.agent, workspaceId: c.workspaceId })
    chat.id = c.id
    chat.model = c.model || chat.model
    chat.busy = false // a turn does not survive its process
    chat.messages = (c.messages || []).map((m) => ({
      ...m,
      time: typeof m.time === 'string' ? new Date(m.time) : m.time,
      parts: (m.parts || []).map((p) => ({ ...p })),
    }))
    return chat
  })
  store.activeWorkspace = state.activeWorkspace || store.workspaces[0]?.id || null
  store.activeId = state.activeId || store.chats[0]?.id || null
  return store
}

/** The theme by name, without exploding when it is not one of ours */
function getThemeGuard(name) {
  if (!name) return null
  const found = getTheme(name)
  return found ? found : null
}

export default { Db, Vault, SCHEMA, plainChat, plainMsg, plainText, applyEvent, hydrateStore, emptyState }