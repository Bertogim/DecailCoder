// ---------------------------------------------------------------------------
// clipboard.js — copy to the clipboard without depending on anything external
//
// Chain of attempts, best to worst:
//   1. system tools if present: wl-copy, xclip, xsel, pbcopy…
//   2. OSC 52: an escape sequence that writes to the terminal's own
//      clipboard (needs NO installed program).
//   3. if nothing works it returns an error -> the UI shows the failure,
//      never a fake success.
// ---------------------------------------------------------------------------

import { spawnSync } from 'node:child_process'

/** Known tools, in order of preference */
const TOOLS = [
  { cmd: 'wl-copy', args: [], name: 'wl-copy' },
  { cmd: 'xclip', args: ['-selection', 'clipboard', '-i'], name: 'xclip' },
  { cmd: 'xsel', args: ['--clipboard', '--input'], name: 'xsel' },
  { cmd: 'pbcopy', args: [], name: 'pbcopy' },
  { cmd: 'clip.exe', args: [], name: 'clip.exe' },
  { cmd: 'termux-clipboard-set', args: [], name: 'termux' },
]

/** Is the command in the PATH? (never runs it) */
export function hasCommand(cmd) {
  try {
    const r = spawnSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore', timeout: 800 })
    return r.status === 0
  } catch {
    return false
  }
}

/** First available tool, or null */
export function findClipboardTool() {
  for (const tool of TOOLS) {
    if (hasCommand(tool.cmd)) return tool
  }
  return null
}

/**
 * Does the terminal accept OSC 52? It is detected through environment
 * variables, so we never make promises terminals that ignore it cannot keep.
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
 * Writes the OSC 52 sequence to the terminal output.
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
  // in case something is pending, send the closing chunk
  if (b64.length % CHUNK === 0) out.write('\x1b]52;c;\x07')
}

/**
 * Copies text to the clipboard.
 * @param {string} text
 * @param {NodeJS.WriteStream} out terminal output (for OSC 52)
 * @param {object} [deps] injectable dependencies (for tests)
 * @returns {{ok: boolean, via?: string, reason?: string}}
 */
export function copyToClipboard(text, out = process.stdout, deps = {}) {
  const clean = String(text ?? '')
  if (!clean.trim()) return { ok: false, reason: 'nothing is selected' }

  const findTool = deps.findTool || findClipboardTool
  const runTool = deps.run || defaultRun
  const osc52Ok = deps.osc52Available || osc52Available

  // 1) system tool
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

  // 2) OSC 52 (nothing to install)
  if (osc52Ok() && out && out.write) {
    osc52Copy(clean, out)
    return { ok: true, via: 'OSC 52' }
  }

  // 3) there is no way to copy -> it is reported, no fake success
  return {
    ok: false,
    reason: tool
      ? `${tool.name} failed`
      : 'no xclip/xsel/wl-copy and the terminal does not accept OSC 52',
  }
}

function defaultRun(tool, text) {
  // timeout matters: xclip/xsel hang when there is no DISPLAY
  return spawnSync(tool.cmd, tool.args, {
    input: text,
    encoding: 'utf8',
    timeout: 1500,
    killSignal: 'SIGKILL',
    stdio: ['pipe', 'ignore', 'ignore'],
  })
}

export default copyToClipboard