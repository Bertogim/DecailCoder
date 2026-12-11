// ---------------------------------------------------------------------------
// fsdir.js — list the folders of a directory (for the /cd command)
// ---------------------------------------------------------------------------

import { readdirSync, statSync } from 'node:fs'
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

/**
 * Absolute path of what is typed: expands the `~` and resolves the relative
 * ones against `base` (or against the cwd). null when nothing is typed.
 */
export function toAbsDir(texto, base = process.cwd()) {
  let s = String(texto || '').trim()
  if (!s) return null
  if (s === '~') s = process.env.HOME || s
  else if (s.startsWith('~/')) s = (process.env.HOME || '') + s.slice(1)
  return path.resolve(base, s)
}

/** Is it a directory that exists? */
export function isDir(dir) {
  try {
    return statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/** Last segment of a path (what names a folder) */
export function baseName(dir) {
  const s = String(dir || '').replace(/\/+$/, '')
  const i = s.lastIndexOf('/')
  return i === -1 ? s : s.slice(i + 1)
}