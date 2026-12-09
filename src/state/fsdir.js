// ---------------------------------------------------------------------------
// fsdir.js — list the folders of a directory (for the /cd command)
// ---------------------------------------------------------------------------

import { readdirSync } from 'node:fs'
import path from 'node:path'

const byName = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })

/**
 * Folders of a directory. Visible ones first, then hidden ones,
 * both sorted alphabetically. never throws.
 * @returns {Array<{name:string, full:string, dirs:number}>}
 */
export function listDirs(dir) {
  let entradas = []
  try {
    entradas = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const visible = []
  const hidden = []
  for (const e of entradas) {
    if (!e.isDirectory()) continue
    if (e.name.startsWith('.')) hidden.push(e.name)
    else visible.push(e.name)
  }
  const names = [...visible.sort(byName), ...hidden.sort(byName)]
  return names.map((name) => {
    const full = path.join(dir, name)
    let count = 0
    try {
      count = readdirSync(full, { withFileTypes: true }).filter((e) => e.isDirectory()).length
    } catch {
      count = 0
    }
    return { name, full, dirs: count }
  })
}

/** Parent directory, or null if we are already at the root */
export function parentDir(dir) {
  const p = path.dirname(dir)
  return p === dir ? null : p
}

/** Shortens a path for display (~/… when it starts at home) */
export function shortPath(dir) {
  const home = process.env.HOME
  if (home && dir.startsWith(home)) return '~' + dir.slice(home.length)
  return dir
}