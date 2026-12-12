// ---------------------------------------------------------------------------
// chat.js — data model: chats, messages and parts (text, tools, diffs)
// ---------------------------------------------------------------------------

let counter = 0
const uid = (p) => `${p}-${(++counter).toString(36)}`

/**
 * A message part. Types:
 *  - text   { type:'text', text, streaming? }
 *  - tool   { type:'tool', name, title, args, status, exitCode, output, meta, expanded }
 *  - diff   { type:'diff', file, added, removed, lines }
 *  - system { type:'system', text, level }
 */
export function textPart(text, streaming = false) {
  return { type: 'text', text, streaming }
}

export function toolPart(init) {
  return {
    type: 'tool',
    name: 'bash',
    title: '',
    args: '',
    status: 'pending',
    exitCode: undefined,
    output: '',
    meta: '',
    expanded: false,
    ...init,
  }
}

export function diffPart(file, added, removed, lines = []) {
  return { type: 'diff', file, added, removed, lines }
}

/**
 * A system part. `api: false` marks the ones that are NOTHING but a notice for
 * the user (a "switched model to…"): they are painted like any other system
 * message, but they do not travel to the model as context.
 */
/**
 * The THINKING of a model that reasons: it streams apart from the answer and
 * is painted dimmed, before the answer itself. Not every model sends it.
 */
export function reasonPart(text = '') {
  return { type: 'reason', text }
}

export function systemPart(text, level = 'info', api = true) {
  return { type: 'system', text, level, api }
}

/** Creates a message. `meta` keeps the agent/model it was generated with. */
export function makeMessage(role, parts = [], meta = {}) {
  return { id: uid('m'), role, parts, time: new Date(), agent: meta.agent || null, model: meta.model || null }
}

/** A chat = a tab */
export class Chat {
  constructor({ title = 'new chat', agent = 'build', workspaceId = null } = {}) {
    this.id = uid('chat')
    this.title = title
    this.agent = agent
    this.workspaceId = workspaceId
    this.messages = []
    this.scroll = 0
    this.follow = true
    this.busy = false
    this.selectedId = null
    this.model = 'decail-1'
    // text selection with the mouse: { a:{line,col}, b:{line,col} } | null
    this.selection = null
    this.selecting = false
  }

  /** Adds a message and returns it */
  add(message) {
    this.messages.push(message)
    this.follow = true
    return message
  }

  /**
   * User message. `imgs` are the images pasted with it ([Image 1], [Image 2]…):
   * they are the text of the marker, and here they travel as data for the
   * models that SEE.
   */
  user(text, imgs = []) {
    const msg = this.add(makeMessage('user', [textPart(text)]))
    if (Array.isArray(imgs) && imgs.length) msg.imgs = imgs.map((i) => ({ ...i }))
    return msg
  }

  /** Assistant message (accepts parts or text) */
  assistant(parts) {
    const list = typeof parts === 'string' ? [textPart(parts)] : parts
    // it keeps the agent/model of this chat at generation time
    return this.add(makeMessage('assistant', list, { agent: this.agent, model: this.model }))
  }

  /** System message (notices, errors) */
  system(text, level = 'info') {
    return this.add(makeMessage('system', [systemPart(text, level)]))
  }

  /**
   * A notice for the user that is NOT context for the model: it is painted
   * like a system message, but it does not travel to the API (a "switched
   * model to…" is the history of the session, not part of the conversation).
   */
  notice(text) {
    return this.add(makeMessage('system', [systemPart(text, 'info', false)]))
  }

  /** Clears the history */
  clear() {
    this.messages = []
    this.scroll = 0
    this.selectedId = null
  }

  /**
   * Revert: drops the given message and everything that came after it.
   * @returns {number} messages removed
   */
  revertTo(msgId) {
    const i = this.messages.findIndex((m) => m.id === msgId)
    if (i === -1) return 0
    const borrados = this.messages.length - i
    this.messages = this.messages.slice(0, i)
    this.scroll = 0
    this.follow = true
    this.selectedId = null
    this.selection = null
    return borrados
  }

  /** Marks the chat as busy (streaming in course) */
  setBusy(on) {
    this.busy = on
  }

  /** Returns the selected message */
  get selected() {
    return this.messages.find((m) => m.id === this.selectedId) || null
  }
}

/** Formats the time as HH:MM */
export function fmtTime(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}