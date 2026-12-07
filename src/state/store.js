// ---------------------------------------------------------------------------
// store.js — estado global de la aplicación (observable mínimo)
// ---------------------------------------------------------------------------

import { Chat } from './chat.js'
import { themes, getTheme } from '../../themes/index.js'

/** Paleta de colores para workspaces (se asignan en orden) */
export const WORKSPACE_COLORS = [
  '#4f8ef7', '#7ee0b8', '#f7c66a', '#f07178', '#b48ef7',
  '#5ecbf0', '#e08ce0', '#9ddb5a', '#f79e6a', '#8ea2ff',
]

let wsCounter = 0

export class Store {
  constructor() {
    this.theme = themes[0]
    this.chats = []
    this.activeId = null
    this.agent = 'build'      // build | plan
    this.provider = 'decail'  // aparece abajo: proveedor/modelo
    this.model = 'decail-1'
    this.overlay = null
    this.cwd = process.cwd()
    this.listeners = new Set()
    this.quit = false
    this.status = { text: '', kind: 'info' }

    // --- workspaces (cada uno con su color) ------------------------------
    this.workspaces = []
    this.activeWorkspace = null
  }

  on(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Notifica cambios (la UI se re-dibuja) */
  emit(reason = '') {
    for (const fn of this.listeners) fn(reason)
  }

  // --- workspaces --------------------------------------------------------

  /** Crea un workspace (si no existe) y lo activa. Devuelve el workspace. */
  ensureWorkspace(name) {
    const clean = String(name).trim().replace(/\s+/g, '-').toLowerCase()
    let ws = this.workspaces.find((w) => w.name === clean)
    if (!ws) {
      ws = {
        id: `ws-${++wsCounter}`,
        name: clean,
        color: WORKSPACE_COLORS[this.workspaces.length % WORKSPACE_COLORS.length],
      }
      this.workspaces.push(ws)
    }
    this.activeWorkspace = ws.id
    this.emit('workspace')
    return ws
  }

  get workspace() {
    return this.workspaces.find((w) => w.id === this.activeWorkspace) || null
  }

  /** Chats que se ven en la barra de pestañas (los del workspace activo) */
  get activeChats() {
    return this.chatsFor(this.activeWorkspace)
  }

  chatsFor(workspaceId) {
    return this.chats.filter((c) => c.workspaceId === workspaceId)
  }

  /** Cambia de workspace dando la vuelta a la lista */
  cycleWorkspace(dir) {
    if (this.workspaces.length < 2) return
    const i = this.workspaces.findIndex((w) => w.id === this.activeWorkspace)
    const next = (i + dir + this.workspaces.length) % this.workspaces.length
    this.activeWorkspace = this.workspaces[next].id
    const first = this.activeChats[0]
    if (first) this.activeId = first.id
    this.emit('workspace')
  }

  // --- pestañas -----------------------------------------------------------

  /** Crea un chat nuevo en el workspace activo y lo activa */
  newChat(opts) {
    const chat = new Chat(opts)
    chat.workspaceId = this.activeWorkspace
    this.chats.push(chat)
    this.activeId = chat.id
    this.emit('new-chat')
    return chat
  }

  get active() {
    return this.chats.find((c) => c.id === this.activeId) || null
  }

  /** Activa por índice *dentro del workspace visible* */
  activate(index) {
    const chat = this.activeChats[index]
    if (!chat) return
    this.activeId = chat.id
    this.emit('activate')
  }

  /** Cierra una pestaña (nunca deja la app sin ninguna) */
  closeChat(id) {
    if (this.chats.length === 1) return null
    const i = this.chats.findIndex((c) => c.id === id)
    if (i === -1) return null
    const [removed] = this.chats.splice(i, 1)

    // si era el último chat de su workspace y hay más workspaces, se limpia
    const quedan = this.chatsFor(removed.workspaceId)
    if (!quedan.length && this.workspaces.length > 1) {
      this.workspaces = this.workspaces.filter((w) => w.id !== removed.workspaceId)
      if (this.activeWorkspace === removed.workspaceId) {
        this.activeWorkspace = this.workspaces[0].id
      }
    }
    if (this.activeId === id) {
      const next = this.activeChats[0] || this.chats[0]
      if (next) this.activeId = next.id
    }
    this.emit('close-chat')
    return removed
  }

  /** Cicla entre pestañas del workspace visible */
  cycle(dir) {
    const list = this.activeChats
    if (list.length < 2) return
    const i = list.findIndex((c) => c.id === this.activeId)
    const next = (i + dir + list.length) % list.length
    this.activeId = list[next].id
    this.emit('activate')
  }

  // --- ajustes ------------------------------------------------------------

  setTheme(name) {
    this.theme = getTheme(name)
    this.emit('theme')
  }

  setAgent(agent) {
    this.agent = agent
    this.emit('agent')
  }

  // --- overlays -----------------------------------------------------------

  openOverlay(overlay) {
    this.overlay = overlay
    this.emit('overlay')
  }

  closeOverlay() {
    this.overlay = null
    this.emit('overlay')
  }
}