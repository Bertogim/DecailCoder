// ---------------------------------------------------------------------------
// commands.js — comandos de barra (/help, /theme, /clear, ...)
// ---------------------------------------------------------------------------

export const commands = [
  { label: '/help', desc: 'muestra los atajos de teclado', shortcut: '^?', run: 'help' },
  { label: '/new', desc: 'abre un chat nuevo en otra pestaña', shortcut: '^n', run: 'new' },
  { label: '/close', desc: 'cierra la pestaña actual', shortcut: '^w', run: 'close' },
  { label: '/clear', desc: 'vacía el historial del chat', shortcut: '^l', run: 'clear' },
  { label: '/theme', desc: 'selector de temas y colores', shortcut: '^t', run: 'theme' },
  { label: '/tema', desc: 'alias de /theme', run: 'theme' },
  { label: '/workspace <nombre>', desc: 'crea o cambia de workspace', shortcut: '^⇧←→', run: 'workspace' },
  { label: '/cd', desc: 'navega a otra carpeta (empieza donde estás)', run: 'cd' },
  { label: '/workspace', desc: 'lista los workspaces', run: 'workspace-list' },
  { label: '/agent build', desc: 'modo construir (lee y escribe)', shortcut: 'tab', run: 'agent-build' },
  { label: '/agent plan', desc: 'modo planificar (solo lectura)', shortcut: '⇧tab', run: 'agent-plan' },
  { label: '/model <id>', desc: 'cambia el modelo mostrado', run: 'model' },
  { label: '/sessions', desc: 'lista de pestañas de chat', run: 'sessions' },
  { label: '/status', desc: 'estado del sistema y contexto', run: 'status' },
  { label: '/exit', desc: 'salir de la aplicación', shortcut: '^q', run: 'exit' },
]

/** Comandos que empiezan por un texto dado (para el autocompletado) */
export function matchCommands(query) {
  const q = query.replace(/^\//, '').toLowerCase()
  return commands.filter((c) => c.label.slice(1).startsWith(q))
}

/** Ejecuta un comando por su identificador `run` */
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
      store.closeChat(chat.id)
      break
    case 'clear':
      chat.clear()
      store.emit('clear')
      break
    case 'theme':
      app.openThemePicker()
      break
    case 'cd':
      app.openCd()
      break
    case 'workspace': {
      if (!arg.trim()) {
        chat.system('uso: /workspace <nombre> — escribe el nombre del workspace')
        break
      }
      const ws = store.ensureWorkspace(arg)
      if (!store.activeChats.length) {
        const nuevo = app.newChat()
        nuevo.system(`workspace ${ws.name} creado`, 'info')
      } else {
        store.activate(0)
        chat.system(`workspace ${ws.name} · ${store.activeChats.length} chat(s)`, 'info')
      }
      app.setStatus(`workspace ${ws.name}`, 'ok')
      break
    }
    case 'workspace-list': {
      const actual = store.workspace?.name
      chat.system(
        'workspaces: ' +
          store.workspaces.map((w) => (w.name === actual ? `[${w.name}]` : w.name)).join('   ·   ') +
          (store.workspaces.length > 1 ? '   (^⇧←→ para cambiar)' : ''),
      )
      break
    }
    case 'agent-build':
      store.setAgent('build')
      chat.agent = 'build'
      break
    case 'agent-plan':
      store.setAgent('plan')
      chat.agent = 'plan'
      break
    case 'model':
      if (arg) {
        store.model = arg.trim()
        chat.model = arg.trim()
      } else {
        app.setStatus(`uso: /model <id> — actual: ${store.model}`, 'warn')
      }
      break
    case 'sessions':
      chat.system(
        'pestañas: ' + store.chats.map((c, i) => `${i + 1}. ${c.title}`).join('  ·  '),
      )
      break
    case 'status':
      chat.system(
        `modelo ${store.provider}/${store.model} · agente ${chat.agent} · tema ${store.theme.name} · mensajes ${chat.messages.length}`,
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
    { label: '⏎', desc: 'enviar mensaje', shortcut: 'enter' },
    { label: '⇧⏎', desc: 'salto de línea', shortcut: 'shift+enter' },
    { label: '⌥⏎ / ^j', desc: 'salto de línea (si ⇧⏎ no va)', shortcut: 'alt+enter' },
    { label: '⇥', desc: 'completar comando o fichero', shortcut: 'tab' },
    { label: '^n', desc: 'chat nuevo (otra pestaña)', shortcut: 'ctrl+n' },
    { label: '^w', desc: 'cerrar pestaña', shortcut: 'ctrl+w' },
    { label: '^←/^→', desc: 'pestaña anterior / siguiente', shortcut: 'ctrl+← →' },
    { label: '1…9', desc: 'ir a la pestaña n', shortcut: 'digit' },
    { label: '^t', desc: 'selector de temas', shortcut: 'ctrl+t' },
    { label: '^l', desc: 'limpiar el chat', shortcut: 'ctrl+l' },
    { label: '⇞ / ⇟', desc: 'desplazar el historial', shortcut: 'pgup/pgdn' },
    { label: 'rueda', desc: 'desplazar con el ratón', shortcut: 'wheel' },
    { label: '^↑/^↓', desc: 'seleccionar mensaje', shortcut: 'ctrl+↑ ↓' },
    { label: 'o', desc: 'expandir/contraer tool', shortcut: 'o' },
    { label: '↑/↓', desc: 'historial de prompts', shortcut: 'up/down' },
    { label: 'esc', desc: 'interrumpir / cerrar diálogo', shortcut: 'esc' },
    { label: '^q', desc: 'salir', shortcut: 'ctrl+q' },
  ]
}