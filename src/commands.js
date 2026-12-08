// ---------------------------------------------------------------------------
// commands.js — comandos de barra (/help, /theme, /clear, ...)
// ---------------------------------------------------------------------------

import { models, findModel, modelLabel } from './models.js'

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
  { label: '/model', desc: 'selector de modelo de IA', shortcut: '^d', run: 'model-list' },
  { label: '/model <id>', desc: 'cambia el modelo directamente', run: 'model' },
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
    case 'model-list':
      app.openModelPicker()
      break
    case 'model':
      if (arg) {
        const m = findModel(arg)
        if (m) {
          store.provider = m.provider
          store.model = m.id
          chat.model = m.id
          app.setStatus(`modelo ${modelLabel(m)}`, 'ok')
        } else {
          chat.system(`modelo desconocido: ${arg} — usa /model para ver la lista`)
        }
      } else {
        app.openModelPicker()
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
    { label: 'Enter', desc: 'enviar el mensaje (o completar el comando que estás escribiendo)', shortcut: 'intro' },
    { label: 'CTRL+Enter', desc: 'poner el mensaje en cola: se envía cuando la IA acabe', shortcut: 'ctrl+intro' },
    { label: 'Shift+Enter', desc: 'salto de línea en la caja de texto', shortcut: 'shift+intro' },
    { label: 'CTRL+J', desc: 'salto de línea también (por si Shift+Enter no va)', shortcut: 'ctrl+j' },
    { label: 'Tab', desc: 'completar comando (/) o fichero (@)', shortcut: 'tab' },
    { label: 'CTRL+W', desc: 'selector de chats', shortcut: 'ctrl+w' },
    { label: 'CTRL+D', desc: 'selector de modelo de IA', shortcut: 'ctrl+d' },
    { label: 'CTRL+C', desc: 'salir de la aplicación', shortcut: 'ctrl+c' },
    { label: '1 … 9', desc: 'ir a la pestaña n', shortcut: 'números' },
    { label: 'CTRL+Flecha izq / der', desc: 'pestaña anterior / siguiente', shortcut: 'ctrl+flechas' },
    { label: 'CTRL+SHIFT+Flecha', desc: 'cambiar de workspace', shortcut: 'ctrl+shift+flechas' },
    { label: 'CTRL+N', desc: 'chat nuevo', shortcut: 'ctrl+n' },
    { label: 'CTRL+T', desc: 'selector de temas', shortcut: 'ctrl+t' },
    { label: 'CTRL+L', desc: 'limpiar el chat', shortcut: 'ctrl+l' },
    { label: 'Re Pág / Av Pág', desc: 'desplazar el historial', shortcut: 'pgup pgdn' },
    { label: 'Rueda del ratón', desc: 'desplazar el historial', shortcut: 'wheel' },
    { label: 'Arrastrar', desc: 'seleccionar texto y copiarlo', shortcut: 'arrastrar' },
    { label: 'CTRL+Flecha arriba / abajo', desc: 'seleccionar mensaje', shortcut: 'ctrl+flechas' },
    { label: 'o', desc: 'expandir/contraer la salida de una tool', shortcut: 'o' },
    { label: 'Flecha arriba / abajo', desc: 'historial de prompts', shortcut: 'up down' },
    { label: 'Esc', desc: 'interrumpir el stream o cerrar un diálogo', shortcut: 'esc' },
  ]
}