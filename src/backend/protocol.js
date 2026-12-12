// ---------------------------------------------------------------------------
// protocol.js — what travels between the daemon and a frontend (shared code).
//
// The connection is a UNIX socket with newline-delimited JSON: one JSON object
// per line, no framing library, no dependencies.
//
//   frontend → daemon   { t:'hello' }                 asks for a snapshot
//                       { t:'call', name, args }      runs a Backend method
//                       { t:'store', method, args }   runs a Store method
//                       { t:'chat', id, method, args } runs a method of a chat
//                       { t:'set', path, value }      sets a data property
//                       { t:'shutdown' }              stops the daemon
//   daemon → frontend   { t:'hello', snapshot, pid }  the same + who answers
//                       { t:'res', id, ok, result, snapshot }
//                       { t:'ev', ev }                a backend event
//                       { t:'snapshot' }              state changed (broadcast)
//
// The store does not travel as a live object: it SERIALIZES. View state
// (scroll, selection, the open dialog, expanded tools) never goes over: each
// frontend keeps its own. Dates are revived on the other side.
// ---------------------------------------------------------------------------

/** Message that carries the whole state (what a frontend renders from) */
export function serializeStore(store, backend) {
  return {
    theme: store.theme?.name || null,
    agent: store.agent,
    provider: store.provider,
    model: store.model,
    cwd: store.cwd,
    status: store.status,
    activeWorkspace: store.activeWorkspace,
    activeId: store.activeId,
    workspaces: store.workspaces.map((w) => ({ id: w.id, name: w.name, color: w.color, path: w.path })),
    // token (the abort handle) and the view fields do not travel
    chats: store.chats.map((c) => ({
      id: c.id,
      title: c.title,
      agent: c.agent,
      workspaceId: c.workspaceId,
      model: c.model,
      busy: c.busy,
      messages: c.messages.map((m) => ({
        id: m.id,
        role: m.role,
        time: m.time instanceof Date ? m.time.toISOString() : m.time,
        agent: m.agent,
        model: m.model,
        // las imágenes pegadas con el mensaje viajan TAMBIÉN (son JSON: mime +
        // base64 + bytes): son lo que el motor convierte en image_url. Sin
        // ellas el snapshot dejaría el [Image N] como texto huérfano
        imgs: Array.isArray(m.imgs) ? m.imgs.map((i) => ({ ...i })) : undefined,
        parts: m.parts.map((p) => ({ ...p })),
      })),
    })),
    pending: (backend?.pending || []).map((p) => ({ ...p })),
    usage: backend?.usage ? { ...backend.usage } : { tokens: 0, context: 0 },
  }
}

/** Back from the wire: dates come back as dates */
export function reviveStore(data) {
  if (!data) return data
  const out = { ...data }
  for (const c of out.chats || []) {
    for (const m of c.messages || []) {
      if (typeof m.time === 'string') m.time = new Date(m.time)
    }
  }
  return out
}

/** Newline-delimited JSON: writes a line, splits the buffer on \n */
export class LineCodec {
  constructor(onLine) {
    this.onLine = onLine
    this.buf = ''
  }

  push(chunk) {
    this.buf += chunk.toString('utf8')
    let i = this.buf.indexOf('\n')
    while (i !== -1) {
      const line = this.buf.slice(0, i)
      this.buf = this.buf.slice(i + 1)
      if (line.trim()) {
        try {
          this.onLine(JSON.parse(line))
        } catch {
          /* a half-written or garbage line: it is dropped, never fatal */
        }
      }
      i = this.buf.indexOf('\n')
    }
  }

  static frame(obj) {
    return JSON.stringify(obj) + '\n'
  }
}