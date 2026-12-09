// ---------------------------------------------------------------------------
// store.js — global application state (minimal observable)
// ---------------------------------------------------------------------------

import { Chat } from './chat.js'
import { themes, getTheme } from '../../themes/index.js'

/** Color palette for workspaces (assigned in order) */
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
    this.provider = 'decail'  // shown at the bottom: provider/model
    this.model = 'decail-1'
    this.overlay = null
    this.cwd = process.cwd()
    this.listeners = new Set()
    this.quit = false
    this.status = { text: '', kind: 'info' }

    // --- workspaces (each one with its own color) -------------------------
    this.workspaces = []
    this.activeWorkspace = null
    // first tab shown in the bar when they do not all fit (< > buttons)
    this.tabOffset = 0
  }

  on(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Notifies changes (the UI redraws) */
  emit(reason = '') {
    for (const fn of this.listeners) fn(reason)
  }

  // --- workspaces --------------------------------------------------------

  /** Creates a workspace (if missing) and activates it. Returns the workspace. */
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

  /** Chats shown in the tab bar (the ones of the active workspace) */
  get activeChats() {
    return this.chatsFor(this.activeWorkspace)
  }

  chatsFor(workspaceId) {
    return this.chats.filter((c) => c.workspaceId === workspaceId)
  }

  /** Switches workspace, wrapping around the list */
  cycleWorkspace(dir) {
    if (this.workspaces.length < 2) return
    const i = this.workspaces.findIndex((w) => w.id === this.activeWorkspace)
    const next = (i + dir + this.workspaces.length) % this.workspaces.length
    this.activeWorkspace = this.workspaces[next].id
    const first = this.activeChats[0]
    if (first) this.activeId = first.id
    this.emit('workspace')
  }

  // --- tabs ----------------------------------------------------------------

  /** Creates a new chat in the active workspace and activates it */
  newChat(opts) {
    const chat = new Chat(opts)
    chat.workspaceId = this.activeWorkspace
    this.chats.push(chat)
    this.activeId = chat.id
    this.followActive()
    this.emit('new-chat')
    return chat
  }

  get active() {
    return this.chats.find((c) => c.id === this.activeId) || null
  }

  /** Activates by index *within the visible workspace* */
  activate(index) {
    const chat = this.activeChats[index]
    if (!chat) return
    this.activeId = chat.id
    this.followActive()
    this.emit('activate')
  }

  /** Closes a tab (never leaves the app without one) */
  closeChat(id) {
    if (this.chats.length === 1) return null
    const i = this.chats.findIndex((c) => c.id === id)
    if (i === -1) return null
    const [removed] = this.chats.splice(i, 1)

    // if it was the last chat of its workspace and there are more, cleanup
    const remaining = this.chatsFor(removed.workspaceId)
    if (!remaining.length && this.workspaces.length > 1) {
      this.workspaces = this.workspaces.filter((w) => w.id !== removed.workspaceId)
      if (this.activeWorkspace === removed.workspaceId) {
        this.activeWorkspace = this.workspaces[0].id
      }
    }
    if (this.activeId === id) {
      const next = this.activeChats[0] || this.chats[0]
      if (next) this.activeId = next.id
    }
    this.followActive()
    this.emit('close-chat')
    return removed
  }

  /** Cycles through tabs of the visible workspace */
  cycle(dir) {
    const list = this.activeChats
    if (list.length < 2) return
    const i = list.findIndex((c) => c.id === this.activeId)
    const next = (i + dir + list.length) % list.length
    this.activeId = list[next].id
    this.followActive()
    this.emit('activate')
  }

  /** Activates by id (adjusting the tab window) */
  activateChat(id) {
    if (!this.chats.some((c) => c.id === id)) return
    this.activeId = id
    this.followActive()
    this.emit('activate')
  }

  /**
   * Duplicates a chat up to a message (included) into a new tab of the active
   * workspace. Returns the new chat.
   */
  forkChat(chat, uptoId) {
    const nuevo = new Chat({ title: chat.title, agent: chat.agent })
    nuevo.workspaceId = this.activeWorkspace
    nuevo.model = chat.model
    const i = chat.messages.findIndex((m) => m.id === uptoId)
    const hasta = i === -1 ? chat.messages : chat.messages.slice(0, i + 1)
    // shallow copy of messages and parts: the fork is independent
    nuevo.messages = hasta.map((m) => ({ ...m, parts: m.parts.map((p) => ({ ...p })) }))
    this.chats.push(nuevo)
    this.activeId = nuevo.id
    this.followActive()
    this.emit('new-chat')
    return nuevo
  }

  /** Adjusts the tab window so the active one is visible */
  followActive() {
    const i = this.activeChats.findIndex((c) => c.id === this.activeId)
    this.tabOffset = Math.max(0, i - 1)
  }

  /** Moves the tab window with the < > buttons */
  scrollTabs(delta) {
    const n = this.activeChats.length
    this.tabOffset = n < 2 ? 0 : Math.max(0, Math.min(n - 1, this.tabOffset + delta))
    this.emit('tabs')
  }

  // --- settings ------------------------------------------------------------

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