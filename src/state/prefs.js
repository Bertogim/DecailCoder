// ---------------------------------------------------------------------------
// prefs.js — what the USER chooses and stays: favorites, the most recent
// models and the default ones.
//
// It is NOT the state of the chats (that lives in the database of the
// backend): it is the taste of the person, so it is a small json in the data
// folder of the machine. It is read once at startup and written when it
// changes, so it survives the session and does not travel with the chats.
// ---------------------------------------------------------------------------

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { dataDir } from './paths.js'

/** The file: <data dir>/prefs.json */
export function prefsPath(dir) {
  return path.join(dir || dataDir(), 'prefs.json')
}

/** The shape of an empty one (a corrupt file starts over: nothing breaks) */
export function prefsVacios() {
  return {
    // models marked as favorites: ['provider/id', …]
    favorites: [],
    // the most recent ones, most recent first (5 at most)
    recents: [],
    // the default ones: a new chat with several asks which one to use
    defaults: [],
  }
}

/** Reads them (a folder that does not exist or a broken file: empty ones) */
export function loadPrefs() {
  try {
    const data = JSON.parse(readFileSync(prefsPath(), 'utf8'))
    if (!data || typeof data !== 'object') return prefsVacios()
    return { ...prefsVacios(), ...data }
  } catch {
    return prefsVacios()
  }
}

/** Writes them (a read-only folder: they stay in memory, nothing explodes) */
export function savePrefs(prefs) {
  const limpio = prefsVacios()
  for (const k of Object.keys(limpio)) {
    if (Array.isArray(prefs?.[k])) limpio[k] = prefs[k].filter((x) => typeof x === 'string' && x)
  }
  try {
    writeFileSync(prefsPath(), JSON.stringify(limpio, null, 2))
  } catch {
    /* read-only: nothing to do */
  }
  return limpio
}

/** Adds (or removes) a value from a list of strings, keeping the order */
export function toggleEn(lista, valor) {
  const hay = lista.includes(valor)
  return {
    lista: hay ? lista.filter((x) => x !== valor) : [...lista, valor],
    dentro: !hay,
  }
}

export default { prefsPath, prefsVacios, loadPrefs, savePrefs, toggleEn }