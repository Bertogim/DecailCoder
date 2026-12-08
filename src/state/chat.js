// ---------------------------------------------------------------------------
// chat.js — modelo de datos: chats, mensajes y partes (texto, tools, diffs)
// ---------------------------------------------------------------------------

let counter = 0
const uid = (p) => `${p}-${(++counter).toString(36)}`

/**
 * Una parte del mensaje. Tipos:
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

export function systemPart(text, level = 'info') {
  return { type: 'system', text, level }
}

/** Crea un mensaje. `meta` guarda el agente/modelo con el que se generó. */
export function makeMessage(role, parts = [], meta = {}) {
  return { id: uid('m'), role, parts, time: new Date(), agent: meta.agent || null, model: meta.model || null }
}

/** Un chat = una pestaña */
export class Chat {
  constructor({ title = 'nuevo chat', agent = 'build', workspaceId = null } = {}) {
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
    // selección de texto con el ratón: { a:{line,col}, b:{line,col} } | null
    this.selection = null
    this.selecting = false
  }

  /** Añade un mensaje y devuelve el mensaje */
  add(message) {
    this.messages.push(message)
    this.follow = true
    return message
  }

  /** Mensaje del usuario */
  user(text) {
    return this.add(makeMessage('user', [textPart(text)]))
  }

  /** Mensaje del asistente (acepta partes o texto) */
  assistant(parts) {
    const list = typeof parts === 'string' ? [textPart(parts)] : parts
    // se queda con el agente/modelo de este chat en el momento de generarse
    return this.add(makeMessage('assistant', list, { agent: this.agent, model: this.model }))
  }

  /** Mensaje del sistema (avisos, errores) */
  system(text, level = 'info') {
    return this.add(makeMessage('system', [systemPart(text, level)]))
  }

  /** Limpia el historial */
  clear() {
    this.messages = []
    this.scroll = 0
    this.selectedId = null
  }

  /** Marca el chat como ocupado (streaming en curso) */
  setBusy(on) {
    this.busy = on
  }

  /** Busca el mensaje seleccionado */
  get selected() {
    return this.messages.find((m) => m.id === this.selectedId) || null
  }
}

/** Formatea la hora como HH:MM */
export function fmtTime(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}