// ---------------------------------------------------------------------------
// highlight.js — colores de sintaxis para los bloques de código.
//
// No es un resaltador completo: pinta lo que se reconoce con seguridad
// (comentarios, cadenas, números, palabras clave de cada lenguaje y llamadas a
// función) y deja el resto en el color base. Los colores son del tema
// (codeSyntax), así que un tema claro usa colores claros y uno oscuro oscuros.
// ---------------------------------------------------------------------------

/** Segment: [text, style] */
const S = (text, style) => [text, style]

/** Palabras clave por lenguaje (lo que no esté aquí va al genérico) */
const KEYWORDS = {
  js: 'const let var function return if else for while do class extends new import export from default async await try catch finally throw typeof instanceof of in delete yield switch case break continue this super static get set',
  ts: 'const let var function return if else for while do class extends implements new import export from default async await try catch finally throw typeof instanceof of in delete yield switch case break continue this super static get set interface type enum namespace readonly public private protected as satisfies keyof infer',
  jsx: 'const let var function return if else for while class extends new import export from default async await try catch finally throw typeof instanceof of in yield switch case break continue this super render',
  python: 'def class return if elif else for while import from as with try except finally raise lambda None True False and or not in is pass yield global nonlocal assert del print async await match case',
  py: 'def class return if elif else for while import from as with try except finally raise lambda None True False and or not in is pass yield global nonlocal assert del async await',
  json: 'true false null',
  yaml: 'true false null yes no on off',
  yml: 'true false null yes no on off',
  toml: 'true false',
  bash: 'if then else elif fi for while until do done case esac function return echo export local set unset read cd exit trap source alias',
  sh: 'if then else elif fi for while until do done case esac function return echo export local set unset read cd exit trap source alias',
  zsh: 'if then else elif fi for while until do done case esac function return echo export local set unset read cd exit trap source alias',
  go: 'func package import var const type struct interface return if else for range go defer chan map select switch case default break continue fallthrough',
  rust: 'fn let mut pub use mod struct impl trait enum return if else for while loop match move ref as where dyn unsafe const static crate self',
  rs: 'fn let mut pub use mod struct impl trait enum return if else for while loop match move ref as where dyn unsafe const static',
  java: 'public private protected class interface extends implements return if else for while do try catch finally throw new import package static final void int long double float boolean char String this super switch case default break continue',
  c: 'int char float double void return if else for while do struct typedef union enum switch case default break continue sizeof const static unsigned long short',
  cpp: 'int char float double void return if else for while do struct class typedef union enum switch case default break continue sizeof const static unsigned long short namespace using template typename new delete public private protected virtual override',
  css: 'important media supports keyframes import url calc var clamp minmax repeat',
  scss: 'important media supports keyframes import url calc var clamp minmax repeat mixin include extend function return if else each for while',
  html: 'DOCTYPE html head body div span script style link meta title',
  sql: 'SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE DROP ALTER ADD COLUMN JOIN LEFT RIGHT INNER OUTER ON GROUP BY ORDER HAVING LIMIT OFFSET AS AND OR NOT NULL PRIMARY KEY FOREIGN REFERENCES INDEX UNIQUE DEFAULT',
  md: '',
  diff: '',
  '': '',
}

/** ¿Empieza por aquí el lenguaje? (jsx → js, py → python…) */
function claves(lang) {
  const l = String(lang || '').toLowerCase()
  if (KEYWORDS[l]) return KEYWORDS[l].split(' ')
  // familias: jsx/tsx → js, py → python, sh/zsh → bash...
  if (/^(jsx|tsx|mjs|cjs)$/.test(l)) return KEYWORDS.js.split(' ')
  if (/^(py|python3)$/.test(l)) return KEYWORDS.python.split(' ')
  return KEYWORDS[''].split(' ') // genérico
}

/** Comentario de una línea, por lenguaje (# o //) */
function comentario(lang) {
  const l = String(lang || '').toLowerCase()
  if (/^(py|python|python3|sh|bash|zsh|yaml|yml|toml|rb|ruby)$/.test(l)) return '#'
  if (/^(sql|lua)$/.test(l)) return '--'
  return '//'
}

/** ¿Es un lenguaje en el que tiene sentido resaltar? */
export function lenguajeSoportado(lang) {
  const l = String(lang || '').toLowerCase()
  return !/^(md|markdown|text|txt|diff|json)$/.test(l)
}

/**
 * Resalta una línea de código.
 * @param {string} line
 * @param {string} lang
 * @param {object} t theme (t.codeSyntax)
 * @returns {Array<[string,object]>} segmentos
 */
export function highlightLine(line, lang, t) {
  const syn = t.codeSyntax || {}
  const base = { fg: t.code.fg, bg: t.code.bg }
  const estilos = {
    keyword: { ...base, fg: syn.keyword },
    string: { ...base, fg: syn.string },
    comment: { ...base, fg: syn.comment, italic: true },
    number: { ...base, fg: syn.number },
    fn: { ...base, fg: syn.fn },
    punct: { ...base, fg: syn.punct },
  }
  const palabras = new Set(claves(lang))
  const barra = comentario(lang)
  const out = []
  let buf = ''

  const flush = (estilo) => {
    if (!buf) return
    out.push(S(buf, estilo || base))
    buf = ''
  }

  const s = String(line)
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    // --- comentario de línea: hasta el final -------------------------------
    if (s.startsWith(barra, i) || (barra === '//' && s.startsWith('//', i)) || (barra === '#' && s.startsWith('#', i)) || (barra === '--' && s.startsWith('--', i))) {
      flush()
      const desde = i
      i = s.length
      out.push(S(s.slice(desde), estilos.comment))
      continue
    }
    // --- cadenas: "..." '...' `...` ------------------------------------------
    if (ch === '"' || ch === "'" || ch === '`') {
      flush()
      const desde = i
      i++
      while (i < s.length) {
        if (s[i] === '\\') { i += 2; continue }
        if (s[i] === ch) { i++; break }
        i++
      }
      out.push(S(s.slice(desde, i), estilos.string))
      continue
    }
    // --- números -------------------------------------------------------------
    if (/[0-9]/.test(ch) && !/[\w$]/.test(s[i - 1] || '')) {
      flush()
      const desde = i
      while (i < s.length && /[0-9a-fA-FxXoObB._]/.test(s[i])) i++
      out.push(S(s.slice(desde, i), estilos.number))
      continue
    }
    // --- palabras: clave, llamada a función o normal -------------------------
    if (/[A-Za-z_$]/.test(ch)) {
      const desde = i
      while (i < s.length && /[\w$]/.test(s[i])) i++
      const palabra = s.slice(desde, i)
      const tras = s.slice(i).match(/^\s*\(/)
      if (palabras.has(palabra)) {
        flush()
        out.push(S(palabra, estilos.keyword))
      } else if (tras) {
        flush()
        out.push(S(palabra, estilos.fn))
      } else {
        buf += palabra
      }
      continue
    }
    // --- puntuación suelta ---------------------------------------------------
    buf += ch
    i++
  }
  flush()

  // los segmentos vacíos no pintan nada
  return out.filter((seg) => seg[0])
}

/** Un código completo, línea por línea resaltada */
export function highlight(code, lang, t) {
  return String(code)
    .split('\n')
    .map((linea) => highlightLine(linea, lang, t))
}

export default highlight