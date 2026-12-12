// ---------------------------------------------------------------------------
// rawlog.js — the audit of what goes in and out of the model, in the clear.
//
// `node bin/deca.js backend settings logs true` turns it on, and from then on
// every request to a real provider leaves a trail of files on disk, with the
// same shape and the same names as the proxy this was copied from:
//
//   <dir>/2026-10-31T21-27-14-679Z-001-original.json   the request as it went
//   <dir>/2026-10-31T21-27-14-679Z-001-raw-01.txt       the answer, as text
//   <dir>/2026-10-31T21-27-14-679Z-001-raw-01.meta.json  model, level, timing
//
// One base per request and, inside it, the raw answers numbered (a turn with
// tools asks the model again: raw-02, raw-03...). NOTHING is written when the
// setting is off, and the folder is not even created: writing is opt-in, and
// what ends up there is the full prompt, so it is only written where it is
// asked for.
// ---------------------------------------------------------------------------

import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { backendSettings, ensureConfig } from '../state/config.js'
import { dataDir } from '../state/paths.js'

/** Where the raw lands: /tmp/decail-logs (DECAIL_LOG_DIR overrides it) */
export function rawLogDir() {
  const own = process.env.DECAIL_LOG_DIR?.trim()
  return own || path.join(tmpdir(), 'decail-logs')
}

/** Is the audit on? It is read on every request, so turning it on does not
 * need the daemon to be restarted (the setting is one small file read). */
export function rawLogsEnabled(dir = dataDir()) {
  try {
    ensureConfig(dir)
    return backendSettings(dir).logs === true
  } catch {
    return false
  }
}

/** Same number as the proxy: 2026-10-31T21-27-14-679Z (no : and no .) */
function stamp(d = new Date()) {
  return d.toISOString().replace(/[:.]/g, '-')
}

let seq = 0

/**
 * Opens the trail of a request: creates the folder if it is not there and
 * writes the `<base>-original.json` with what was sent (the same fields the
 * proxy writes: model, stream, tools, messages).
 * @param {object} cuerpo the request body of the chat completion
 * @returns {{dir:string, base:string}|null} null when the audit is off
 */
export function rawLogOpen(cuerpo) {
  if (!rawLogsEnabled()) return null
  try {
    const dir = rawLogDir()
    mkdirSync(dir, { recursive: true })
    seq += 1
    const base = `${stamp()}-${String(seq).padStart(3, '0')}`
    writeFileSync(path.join(dir, `${base}-original.json`), JSON.stringify({
      model: cuerpo.model,
      stream: cuerpo.stream,
      tools: cuerpo.tools ?? [],
      messages: cuerpo.messages,
    }, null, 2))
    return { dir, base }
  } catch {
    return null // the audit never breaks the turn: no folder, no log
  }
}

/** Writes one of the files of a trail (audit only: a failure is silent) */
export function rawLogWrite(target, name, text) {
  if (!target) return
  try {
    writeFileSync(path.join(target.dir, `${target.base}-${name}`), text)
  } catch {
    /* audit only */
  }
}

/**
 * The answer of a request, in the clear: `raw-NN.txt` with the text and
 * `raw-NN.meta.json` with what made it (model, level, tools, how long).
 * Nothing is written for an empty one: a run that returned nothing has
 * nothing to look at.
 */
export function rawLogTurn(target, text, meta = {}) {
  if (!target) return
  const cuerpo = String(text || '')
  if (!cuerpo) return
  target.turn = (target.turn || 0) + 1
  const suffix = String(target.turn).padStart(2, '0')
  rawLogWrite(target, `raw-${suffix}.txt`, cuerpo)
  rawLogWrite(target, `raw-${suffix}.meta.json`, JSON.stringify({
    model: meta.model ?? null,
    think: meta.think ?? 'none',
    tools: meta.tools ?? 0,
    ms: meta.ms ?? null,
  }, null, 2))
}

export default { rawLogDir, rawLogsEnabled, rawLogOpen, rawLogWrite, rawLogTurn }