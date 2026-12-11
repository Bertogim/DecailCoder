// ---------------------------------------------------------------------------
// paths.js — where decail keeps its data on this machine.
//
// It is NOT the repo and it is NOT /tmp: it is the folder the OPERATING SYSTEM
// gives to applications, so it survives reinstalls and it backs up with the
// rest of the user's data:
//
//   Linux    ~/.local/share/decail       ($XDG_DATA_HOME moves it)
//   macOS    ~/Library/Application Support/decail
//   Windows  %APPDATA%\decail
//
// DECAIL_HOME overrides all of it (tests, and whoever wants it elsewhere).
// The socket and the log of the daemon live there too: everything of decail,
// in one folder per machine.
// ---------------------------------------------------------------------------

import { mkdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

/** The data folder of decail on this system (created if it is not there) */
export function dataDir() {
  const dir = process.env.DECAIL_HOME || defaultDataDir()
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    // a read-only HOME: a folder of our own in /tmp, better than nothing
    const alt = path.join(tmpdir(), 'decail')
    try {
      mkdirSync(alt, { recursive: true })
      return alt
    } catch {
      return dir
    }
  }
  return dir
}

/** The folder of the system, without the override */
function defaultDataDir() {
  const home = homedir() || tmpdir()
  const plataforma = process.platform
  if (plataforma === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'decail')
  }
  if (plataforma === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'decail')
  }
  const xdg = process.env.XDG_DATA_HOME
  return path.join(xdg || path.join(home, '.local', 'share'), 'decail')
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