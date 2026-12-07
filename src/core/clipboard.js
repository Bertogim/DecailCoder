// ---------------------------------------------------------------------------
// clipboard.js — copiar al portapapeles sin depender de nada externo
//
// Cadena de intentos, de mejor a peor:
//   1. herramientas del sistema si existen: wl-copy, xclip, xsel, pbcopy…
//   2. OSC 52: una secuencia de escape que escribe en el portapapeles del
//      propio terminal (no necesita NINGÚN programa instalado).
//   3. si nada funciona, devuelve error -> la UI muestra el fallo, no éxito.
// ---------------------------------------------------------------------------

import { spawnSync } from 'node:child_process'

/** Herramientas conocidas, en orden de preferencia */
const TOOLS = [
  { cmd: 'wl-copy', args: [], name: 'wl-copy' },
  { cmd: 'xclip', args: ['-selection', 'clipboard', '-i'], name: 'xclip' },
  { cmd: 'xsel', args: ['--clipboard', '--input'], name: 'xsel' },
  { cmd: 'pbcopy', args: [], name: 'pbcopy' },
  { cmd: 'clip.exe', args: [], name: 'clip.exe' },
  { cmd: 'termux-clipboard-set', args: [], name: 'termux' },
]

/** ¿Está el comando en el PATH? (nunca lanza) */
export function hasCommand(cmd) {
  try {
    const r = spawnSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore', timeout: 800 })
    return r.status === 0
  } catch {
    return false
  }
}

/** Primera herramienta disponible, o null */
export function findClipboardTool() {
  for (const tool of TOOLS) {
    if (hasCommand(tool.cmd)) return tool
  }
  return null
}

/**
 * ¿El terminal acepta OSC 52? Se detecta por variables de entorno, así no
 * hacemos promesas que no podemos cumplir en terminales que lo ignoran.
 */
export function osc52Available() {
  const env = process.env
  const term = env.TERM || ''
  const prog = env.TERM_PROGRAM || ''

  if (env.KITTY_WINDOW_ID) return true                       // kitty
  if (env.ALACRITTY_WINDOW_ID || /alacritty/i.test(term)) return true
  if (env.WEZTERM_PANE || /wezterm/i.test(prog)) return true // wezterm
  if (env.GHOSTTY_RESOURCES_DIR || /ghostty/i.test(term)) return true
  if (/iterm|wezterm|kitty|ghostty|rio|contour/i.test(prog)) return true
  if (/^(foot|contour|rio|wezterm)/i.test(term)) return true
  if (env.TMUX) return true                                  // tmux (con passthrough)
  if (env.VTE_VERSION && parseFloat(env.VTE_VERSION) >= 0.62) return true // gnome-terminal
  if (env.WT_SESSION) return true                            // Windows Terminal
  return false
}

/**
 * Escribe la secuencia OSC 52 en la salida del terminal.
 * @param {string} text
 * @param {NodeJS.WriteStream} out
 */
export function osc52Copy(text, out) {
  const b64 = Buffer.from(text, 'utf8').toString('base64')
  // los terminales trocean cadenas largas: se manda en trozos de 76 chars
  const CHUNK = 76
  for (let i = 0; i < b64.length; i += CHUNK) {
    const part = b64.slice(i, i + CHUNK)
    out.write(`\x1b]52;c;${part}${i + CHUNK >= b64.length ? '\x07' : ''}\x1b\\`)
  }
  // por si quedó algo pendiente, manda el cierre
  if (b64.length % CHUNK === 0) out.write('\x1b]52;c;\x07')
}

/**
 * Copia texto al portapapeles.
 * @param {string} text
 * @param {NodeJS.WriteStream} out salida del terminal (para OSC 52)
 * @param {object} [deps] dependencias inyectables (para pruebas)
 * @returns {{ok: boolean, via?: string, reason?: string}}
 */
export function copyToClipboard(text, out = process.stdout, deps = {}) {
  const clean = String(text ?? '')
  if (!clean.trim()) return { ok: false, reason: 'no hay nada seleccionado' }

  const findTool = deps.findTool || findClipboardTool
  const runTool = deps.run || defaultRun
  const osc52Ok = deps.osc52Available || osc52Available

  // 1) herramienta del sistema
  const tool = findTool()
  if (tool) {
    let r = null
    try {
      r = runTool(tool, clean)
    } catch {
      r = null
    }
    if (r && r.status === 0) return { ok: true, via: tool.name }
  }

  // 2) OSC 52 (sin instalar nada)
  if (osc52Ok() && out && out.write) {
    osc52Copy(clean, out)
    return { ok: true, via: 'OSC 52' }
  }

  // 3) no hay forma de copiar -> se informa, no se finge éxito
  return {
    ok: false,
    reason: tool
      ? `falló ${tool.name}`
      : 'sin xclip/xsel/wl-copy y el terminal no acepta OSC 52',
  }
}

function defaultRun(tool, text) {
  // timeout importante: xclip/xsel se quedan colgados si no hay DISPLAY
  return spawnSync(tool.cmd, tool.args, {
    input: text,
    encoding: 'utf8',
    timeout: 1500,
    killSignal: 'SIGKILL',
    stdio: ['pipe', 'ignore', 'ignore'],
  })
}

export default copyToClipboard