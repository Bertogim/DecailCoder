// ---------------------------------------------------------------------------
// themes/index.js — registro de temas
// Para añadir uno nuevo: crea el archivo en themes/ y añádelo aquí.
// ---------------------------------------------------------------------------

import decail from './decail.js'
import nord from './nord.js'
import dracula from './dracula.js'
import gruvbox from './gruvbox.js'
import light from './light.js'

export const themes = [decail, nord, dracula, gruvbox, light]

export const themeNames = themes.map((t) => t.name)

/** Devuelve un tema por nombre, con fallback al primero */
export function getTheme(name) {
  return themes.find((t) => t.name === name) || themes[0]
}

export default themes