// ---------------------------------------------------------------------------
// config.js — the file of the data folder where models and agents will live.
//
// TODAY IT IS A PLACEHOLDER: it is written once, so the folder has a shape and
// whoever looks sees what goes where, but NOTHING READS IT YET. The catalogs
// are still in code (src/agents.js for the agents, src/ai/providers.js for
// the providers) and the /model and /agent pickers build from those.
//
// When it is wired up, this file becomes the source: the agents listed here
// (with their prompt) appear in the picker and new ones only need a line here.
// That is why it is created with the same two agents that exist today.
// ---------------------------------------------------------------------------

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { dataDir } from './paths.js'
import { AGENTS } from '../agents.js'

/** The file: <data dir>/config.json, created if it is not there */
export function configPath(dir) {
  return path.join(dir || dataDir(), 'config.json')
}

/** The shape of the placeholder (what the file will mean when it is read) */
export function configPlaceholder() {
  return {
    _:
      'decail config — PLACEHOLDER, not read yet. The agents and the models ' +
      'still come from the code (src/agents.js and src/ai/providers.js). ' +
      'When it is wired up, the agents listed here appear in the /agent ' +
      'picker and a new one is just another line.',
    v: 1,
    agents: AGENTS.map((a) => ({ id: a.id, name: a.name, desc: a.desc, prompt: '' })),
    models: [],
    // settings of the backend (node bin/deca.js backend settings <clave> <valor>)
    backend: { logs: false },
  }
}

/** Writes the placeholder if there is no config (it never overwrites) */
export function ensureConfig(dir) {
  const file = configPath(dir)
  if (existsSync(file)) return file
  try {
    writeFileSync(file, JSON.stringify(configPlaceholder(), null, 2))
  } catch {
    /* a read-only folder: the placeholder is optional */
  }
  return file
}

/** The config as it is on disk (an empty one if there is nothing or it is broken) */
export function readConfig(dir) {
  const file = configPath(dir)
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

/** The settings of the backend, with their defaults (nothing is forced).
 * Only an exact `true` counts as on: a weird value (something typed by hand)
 * is read as off, never as on. */
export function backendSettings(dir) {
  const cfg = readConfig(dir)
  const set = (cfg && typeof cfg.backend === 'object' && cfg.backend) || {}
  return { logs: set.logs === true }
}

/**
 * Saves one setting of the backend (`backend settings logs true`).
 * The config keeps what the user put there by hand: only the key changes.
 * @returns {boolean} the value left saved
 */
export function setBackendSetting(dir, key, value) {
  const file = configPath(dir)
  // if there is no file yet, the placeholder is written first: the setting is
  // added to it, it does not replace it (what the user put by hand stays)
  ensureConfig(dir)
  const cfg = readConfig(dir)
  const backend = cfg.backend && typeof cfg.backend === 'object' ? { ...cfg.backend } : {}
  backend[key] = value
  cfg.backend = backend
  writeFileSync(file, JSON.stringify(cfg, null, 2))
  return !!backend[key]
}

export default {
  configPath, configPlaceholder, ensureConfig, readConfig, backendSettings, setBackendSetting,
}