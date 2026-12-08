// ---------------------------------------------------------------------------
// fsdir.js — listar carpetas de un directorio (para el comando /cd)
// ---------------------------------------------------------------------------

import { readdirSync } from 'node:fs'
import path from 'node:path'

const porNombre = (a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' })

/**
 * Carpetas de un directorio. Primero las visibles y luego las ocultas,
 * ambas ordenadas alfabéticamente. nunca lanza.
 * @returns {Array<{name:string, full:string, dirs:number}>}
 */
export function listDirs(dir) {
  let entradas = []
  try {
    entradas = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const visibles = []
  const ocultas = []
  for (const e of entradas) {
    if (!e.isDirectory()) continue
    if (e.name.startsWith('.')) ocultas.push(e.name)
    else visibles.push(e.name)
  }
  const nombres = [...visibles.sort(porNombre), ...ocultas.sort(porNombre)]
  return nombres.map((name) => {
    const full = path.join(dir, name)
    let cuantos = 0
    try {
      cuantos = readdirSync(full, { withFileTypes: true }).filter((e) => e.isDirectory()).length
    } catch {
      cuantos = 0
    }
    return { name, full, dirs: cuantos }
  })
}

/** Directorio padre, o null si ya estamos en la raíz */
export function parentDir(dir) {
  const p = path.dirname(dir)
  return p === dir ? null : p
}

/** Acorta una ruta para mostrarla (~/… si empieza por home) */
export function shortPath(dir) {
  const home = process.env.HOME
  if (home && dir.startsWith(home)) return '~' + dir.slice(home.length)
  return dir
}