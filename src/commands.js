// ---------------------------------------------------------------------------
// commands.js — slash commands (/help, /theme, /clear, ...)
// ---------------------------------------------------------------------------

import { findModel } from './models.js'
import { PROVIDERS, providerById, apiKeyOf } from './ai/providers.js'

export const commands = [
  { label: '/help', desc: 'shows the keyboard shortcuts', shortcut: '^?', run: 'help' },
  { label: '/new', desc: 'opens a new chat in another tab', shortcut: '^t', run: 'new' },
  { label: '/close', desc: 'closes the current tab', shortcut: '^w', run: 'close' },
  { label: '/clear', desc: 'empties the chat history', shortcut: '^l', run: 'clear' },
  { label: '/theme', desc: 'theme and color picker', shortcut: '^g', run: 'theme' },
  { label: '/tema', desc: 'alias of /theme', run: 'theme' },
  { label: '/workspace', desc: 'workspace picker (create, switch or edit)', shortcut: '^⇧←→', run: 'workspace-list' },
  { label: '/workspace <name>', desc: 'creates or switches to it directly', run: 'workspace' },
  { label: '/cd', desc: 'browse to another folder (starts where you are)', run: 'cd' },
  { label: '/agent', desc: 'agent (mode) picker', shortcut: '⇧tab', run: 'agent-list' },
  { label: '/agent build', desc: 'build mode (reads and writes)', shortcut: 'tab', run: 'agent-build' },
  { label: '/agent plan', desc: 'plan mode (read only)', shortcut: '⇧tab', run: 'agent-plan' },
  { label: '/model', desc: 'AI model picker', shortcut: '^d', run: 'model-list' },
  { label: '/model <id>', desc: 'switches the model directly', run: 'model' },
  { label: '/connect', desc: 'connect a real AI provider (API key)', shortcut: '^k', run: 'connect' },
  { label: '/disconnect', desc: 'forget the API key of a provider', run: 'disconnect' },
  { label: '/sessions', desc: 'picker with every chat (open or close)', shortcut: '^s', run: 'sessions' },
  { label: '/status', desc: 'system and context state', run: 'status' },
  { label: '/exit', desc: 'exit the application', shortcut: '^q', run: 'exit' },
]

/** Commands that start with a given text (for autocompletion) */
export function matchCommands(query) {
  const q = query.replace(/^\//, '').toLowerCase()
  return commands.filter((c) => c.label.slice(1).startsWith(q))
}

/** Runs a command by its `run` identifier */
export async function runCommand(app, name, arg) {
  const { store, chat } = app
  switch (name) {
    case 'help':
      store.openOverlay({ type: 'help', index: 0, items: helpItems(), minWidth: 68 })
      break
    case 'new':
      app.newChat()
      break
    case 'close':
      // through the backend: it also drops the pending messages of that chat
      app.closeChatById(chat.id)
      break
    case 'clear':
      app.clearChat()
      break
    case 'theme':
      app.openThemePicker()
      break
    case 'cd':
      app.openCd()
      break
    case 'workspace': {
      if (!arg.trim()) {
        chat.system('usage: /workspace <name> — type the workspace name')
        break
      }
      // an existing name (or a unique prefix, so "/workspace be" completes to
      // "bertocola" when it exists) SWITCHES to it: only a new one is created
      const existing = store.findWorkspace(arg)
      if (existing) {
        store.activeWorkspace = existing.id
        if (store.activeChats.length) store.activate(0)
        else app.newChat()
        store.emit('workspace')
        chat.system(`workspace ${existing.name} · ${store.activeChats.length} chat(s)`, 'info')
        app.setStatus(`workspace ${existing.name}`, 'ok')
        break
      }
      const ws = store.ensureWorkspace(arg)
      if (!store.activeChats.length) {
        const fresh = app.newChat()
        fresh.system(`workspace ${ws.name} created`, 'info')
      } else {
        store.activate(0)
        chat.system(`workspace ${ws.name} · ${store.activeChats.length} chat(s)`, 'info')
      }
      app.setStatus(`workspace ${ws.name}`, 'ok')
      break
    }
    case 'workspace-list':
      app.openWorkspacePicker()
      break
    case 'agent-list':
      app.openAgentPicker()
      break
    case 'agent-build':
      app.applyAgent('build')
      break
    case 'agent-plan':
      app.applyAgent('plan')
      break
    case 'model-list':
      app.openModelPicker()
      break
    case 'model':
      if (arg) {
        // the detected ones count too: /model <id> after /connect works
        const m = app.modelFind(arg) || findModel(arg)
        if (app.elegirModelo(m)) {
          // elegirModelo ya avisa en el chat y en la barra de estado
        } else {
          chat.system(`unknown model: ${arg} — use /model to see the list`)
        }
      } else {
        app.openModelPicker()
      }
      break
    case 'connect':
      app.openConnect()
      break
    case 'disconnect': {
      // the one in use, or the first that has a key on this machine
      const activo = providerById(store.provider)
      const p =
        (activo && apiKeyOf(activo.id) ? activo : null) ||
        PROVIDERS.find((x) => apiKeyOf(x.id)) ||
        providerById(arg.trim())
      if (!p || !apiKeyOf(p.id)) {
        chat.system('no provider connected — /connect connects one')
        break
      }
      app.connectForget(p.id)
      break
    }
    case 'sessions':
      app.openSessionPicker()
      break
    case 'status':
      chat.system(
        `model ${store.provider}/${store.model} · agent ${chat.agent} · theme ${store.theme.name} · messages ${chat.messages.length}`,
      )
      break
    case 'exit':
      app.quit()
      break
    default:
      chat.system(`comando desconocido: /${name}`, 'error')
  }
}

export function helpItems() {
  return [
    { label: 'Enter', desc: 'send the message (or complete the command you are typing)', shortcut: 'enter' },
    { label: 'CTRL+Enter', desc: 'queued message: it is sent when the AI ends (one by one)', shortcut: 'ctrl+enter' },
    { label: 'SHIFT+Enter', desc: 'newline (the box grows and breaks between words)', shortcut: 'shift+enter' },
    { label: 'CTRL+T', desc: 'new chat in another tab', shortcut: 'ctrl+t' },
    { label: 'CTRL+G', desc: 'theme picker', shortcut: 'ctrl+g' },
    { label: 'Tab', desc: 'complete a command (/) or a file (@)', shortcut: 'tab' },
    { label: 'Tab / SHIFT+Tab', desc: 'change agent (mode): build · plan', shortcut: 'tab' },
    { label: '/agent', desc: 'agent picker: build · plan (more agents later)', shortcut: 'slash' },
    { label: 'CTRL+W', desc: 'close the current chat', shortcut: 'ctrl+w' },
    { label: 'CTRL+S', desc: 'session picker: open or close any chat', shortcut: 'ctrl+s' },
    { label: 'CTRL+D', desc: 'AI model picker', shortcut: 'ctrl+d' },
    { label: 'CTRL+K', desc: 'connect a real AI provider (API key)', shortcut: 'ctrl+k' },
    { label: 'CTRL+C', desc: 'exit the application', shortcut: 'ctrl+c' },
    { label: 'ALT+1 … 9', desc: 'go to tab n (the digits alone write in the box)', shortcut: 'alt+numbers' },
    { label: '< >', desc: 'scroll the tab bar when they do not fit', shortcut: 'buttons' },
    { label: 'middle click', desc: 'on a tab: close it (never the last one)', shortcut: 'mouse' },
    { label: 'r · c · x', desc: 'in the workspace picker: rename · color · close', shortcut: 'keys' },
    { label: 'right click', desc: 'on a workspace of the picker: rename · color · close menu', shortcut: 'mouse' },
{ label: 'click / hold', desc: 'on the workspace name (top left): opens its picker', shortcut: 'mouse' },
    { label: 'CTRL+Left / Right', desc: 'previous / next tab', shortcut: 'ctrl+arrows' },
    { label: 'CTRL+SHIFT+Arrows', desc: 'switch workspace', shortcut: 'ctrl+shift+arrows' },
    { label: 'CTRL+N', desc: 'new chat', shortcut: 'ctrl+n' },
    { label: 'CTRL+L', desc: 'clear the chat', shortcut: 'ctrl+l' },
    { label: 'Page Up / Down', desc: 'scroll the history', shortcut: 'pgup pgdn' },
    { label: 'Mouse wheel', desc: 'scroll the history · over a menu it closes it · over the / popup it scrolls the list', shortcut: 'wheel' },
    { label: 'Path line', desc: 'in /cd: type or paste a path and press enter', shortcut: 'type' },
    { label: 'r · c · path', desc: 'in the workspace menu: rename · color · choose its folder', shortcut: 'keys' },
    { label: 'Drag', desc: 'select text and copy it', shortcut: 'drag' },
    { label: 'CTRL+Up / Down', desc: 'select message', shortcut: 'ctrl+arrows' },
    { label: 'o', desc: 'expand/collapse the output of a tool', shortcut: 'o' },
    { label: 'r', desc: 'ask again after an error (the chat says how)', shortcut: 'r' },
    { label: 'Up / Down', desc: 'prompt history', shortcut: 'up down' },
    { label: 'click / hold', desc: 'on an own message: revert · fork · copy menu', shortcut: 'mouse' },
    { label: 'Esc', desc: 'interrupt the stream or close a dialog', shortcut: 'esc' },
  ]
}
