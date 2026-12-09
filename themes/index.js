// ---------------------------------------------------------------------------
// themes/index.js — theme registry
// To add a new one: create the file in themes/ and add it here.
// ---------------------------------------------------------------------------

import decail from './decail.js'
import nord from './nord.js'
import dracula from './dracula.js'
import gruvbox from './gruvbox.js'
import light from './light.js'

export const themes = [decail, nord, dracula, gruvbox, light]

export const themeNames = themes.map((t) => t.name)

/** Returns a theme by name, falling back to the first one */
export function getTheme(name) {
  return themes.find((t) => t.name === name) || themes[0]
}

export default themes