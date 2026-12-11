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

import { existsSync, writeFileSync } from 'node:fs'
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

export default { configPath, configPlaceholder, ensureConfig }