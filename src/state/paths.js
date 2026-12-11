// ---------------------------------------------------------------------------
// paths.js — where decail keeps its data on this machine.
//
// It is NOT the repo and it is NOT /tmp: it is the folder the OPERATING SYSTEM
// gives to applications, so it survives reinstalls and it backs up with the
// rest of the user's data:
//
//   Linux    ~/.local/share/DecailCode       ($XDG_DATA_HOME moves it)
//   macOS    ~/Library/Application Support/DecailCode
//   Windows  %APPDATA%\DecailCode
//
// DECAIL_HOME overrides all of it (tests, and whoever wants it elsewhere).
// The socket and the log of the daemon live there too: everything of decail,
// in one folder per machine.
// ---------------------------------------------------------------------------

import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

/** The name of the folder, in the data directory of the system */
export const APP_DIR = 'DecailCode'
/** The folders where the data lived BEFORE this name (for the one-time move) */
export const OLD_DIR = 'decail'

/** The data folder of decail on this system (created if it is not there) */
export function dataDir() {
  const dir = process.env.DECAIL_HOME || defaultDataDir()
  if (!existsSync(dir)) moverLoViejo(dir)
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    // a read-only HOME: a folder of our own in /tmp, better than nothing
    const alt = path.join(tmpdir(), APP_DIR)
    try {
      mkdirSync(alt, { recursive: true })
      return alt
    } catch {
      return dir
    }
  }
  return dir
}

/**
 * What a previous version left in the old folder (the same place, with the old
 * name) moves ONCE to the new one: a rename is atomic, so nothing is lost and
 * nothing is duplicated. It only runs when the new folder does not exist yet.
 */
function moverLoViejo(dir) {
  if (process.env.DECAIL_HOME) return // the override chose the folder by hand
  for (const vieja of viejosDirs()) {
    if (vieja === dir || !existsSync(vieja)) continue
    try {
      renameSync(vieja, dir)
      return
    } catch {
      /* without permission it stays there: nothing is lost either */
    }
  }
}

/** The old names of the data folder, per system */
function viejosDirs() {
  const home = homedir() || tmpdir()
  const xdg = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share')
  const out = [path.join(xdg, OLD_DIR), path.join(home, '.' + OLD_DIR)]
  if (process.platform === 'darwin') {
    out.push(path.join(home, 'Library', 'Application Support', OLD_DIR))
  }
  if (process.platform === 'win32' && process.env.APPDATA) {
    out.push(path.join(process.env.APPDATA, OLD_DIR))
  }
  return out
}

/** The folder of the system, without the override */
function defaultDataDir() {
  const home = homedir() || tmpdir()
  const plataforma = process.platform
  if (plataforma === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, APP_DIR)
  }
  if (plataforma === 'darwin') {
    return path.join(home, 'Library', 'Application Support', APP_DIR)
  }
  const xdg = process.env.XDG_DATA_HOME
  return path.join(xdg || path.join(home, '.local', 'share'), APP_DIR)
}

/** The files that live in the data folder */
export function dataPaths() {
  const dir = dataDir()
  return {
    dir,
    // the database: a snapshot + an append-only log of what came after
    state: path.join(dir, 'state.json'),
    events: path.join(dir, 'events.jsonl'),
    // the API keys, encrypted with the key of the vault
    vault: path.join(dir, 'keys.vault'),
    vaultKey: path.join(dir, 'vault.key'),
    // placeholders for what is still to come (models and agents)
    config: path.join(dir, 'config.json'),
    socket: path.join(dir, 'decail.sock'),
    log: path.join(dir, 'decail.log'),
  }
}

export default { dataDir, dataPaths }