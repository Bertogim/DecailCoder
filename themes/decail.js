// ---------------------------------------------------------------------------
// themes/decail.js — default theme
//
// EVERY UI element has its own color block. To change the style of a button,
// a tab or the border of a message, just edit here.
// Values: fg = text color, bg = background color, bold/dim/italic/underline.
// ---------------------------------------------------------------------------

export default {
  name: 'decail',
  label: 'Decail Dark',

  // --- global -------------------------------------------------------------
  base: {
    bg: '#0d1017',   // fondo de toda la app
    fg: '#c8d0e0',   // texto normal
    dim: '#5b6478',  // texto apagado
  },

  // --- tab bar (row 0) ---------------------------------------------------
  tabbar: {
    bg: '#11151f',
    label: '#7d8899',      // "chats" label
    separator: '#252b3a',  // bottom line of the bar
  },

  // inactive tab
  tab: {
    bg: '#11151f',
    fg: '#7d8899',
    border: '#252b3a',     // rounded border when it is not active
  },

  // active tab (highlighted)
  tabActive: {
    bg: '#4f8ef7',
    fg: '#0d1017',
    border: '#4f8ef7',
    label: '#0d1017',
  },

  // "+" button for a new chat
  tabPlus: {
    bg: '#11151f',
    fg: '#7d8899',
    hoverBg: '#1c2230',
    hoverFg: '#c8d0e0',
  },

  // streaming indicator on the tab
  tabBusy: {
    fg: '#f7c66a',
  },

  // --- info on the right (model / agent) --------------------------------
  info: {
    fg: '#7d8899',
    label: '#5b6478',
    value: '#c8d0e0',
    accent: '#7ee0b8',   // "build" agent
    plan: '#b48ef7',     // "plan" agent
    mode: '#4f8ef7',
  },

  // --- separator line under the tabs -------------------------------------
  workspace: { label: '#5b6478', name: '#c8d0e0', evenDim: 0.85, oddDim: 0.94, activeDim: 0.74 },
  toast: { bg: '#0f131c', border: '#2b3448', ok: '#7ee0b8', err: '#f07178', warn: '#f7c66a' },
  separator: {
    fg: '#252b3a',
  },

  // --- message area ------------------------------------------------------
  messages: {
    bg: '#0d1017',
    fg: '#c8d0e0',
    scrollbar: '#252b3a',
    scrollbarThumb: '#4f8ef7',
  },

  // user message
  msgUser: {
    border: '#4f8ef7',
    bg: "#0d1017",
    fg: '#c8d0e0',
    title: '#7aa7f5',
    titleBg: "#0d1017",
  },

  // assistant message
  msgAssistant: {
    bar: '#7ee0b8',       // left vertical bar
    title: '#7ee0b8',
    model: '#5b6478',
    fg: '#c8d0e0',
    strong: '#e6ecf7',    // bold text
    em: '#f7c66a',        // italic / highlighted
  },

  // tool header (bash, read, edit...)
  msgTool: {
    icon: '#4f8ef7',
    name: '#7aa7f5',
    args: '#9fb0c9',
    ok: '#7ee0b8',
    err: '#f07178',
    run: '#f7c66a',
    meta: '#5b6478',
    bg: '#0f131c',
  },

  // tool output
  toolOutput: {
    fg: '#8b98ad',
    bg: '#0f131c',
    border: '#1b2130',
  },

  // diff
  diff: {
    add: '#7ee0b8',
    addBg: '#0f1f1a',
    del: '#f07178',
    delBg: '#24141a',
    meta: '#5b6478',
    hunk: '#4f8ef7',
  },

  // code blocks
  code: {
    fg: '#c8d0e0',
    bg: '#0f131c',
    border: '#1b2130',
    lang: '#4f8ef7',
  },
  // syntax colors inside a code block (see src/ui/highlight.js)
  codeSyntax: {
    keyword: '#c792ea', // morado: const, def, if...
    string: '#a5e075',  // verde: "una cadena"
    comment: '#5b6478', // apagado: un comentario
    number: '#f78c6c',  // naranja: 42, 0x1f
    fn: '#82aaff',      // azul: unaLlamada(
    punct: '#7ee0b8',   // verde agua: {} [] =>
  },

  // --- status line (above the input) -------------------------------------
  status: {
    bg: '#0d1017',
    fg: '#7d8899',
    accent: '#4f8ef7',
    ok: '#7ee0b8',
    warn: '#f7c66a',
    err: '#f07178',
    spinner: '#4f8ef7',
  },

  // --- input box --------------------------------------------------------
  input: {
    border: '#2b3448',
    borderFocus: '#4f8ef7',
    bg: '#11151f',
    fg: '#e6ecf7',
    placeholder: '#4a5266',
    cursor: '#4f8ef7',
    prefix: '#4f8ef7',   // ">" or mode indicator
  },

  // --- action buttons under the input -----------------------------------
  actions: {
    bg: '#0d1017',
  },

  // generic button: change its bg/fg as you like
  button: {
    bg: '#1c2230',
    fg: '#a8b3c5',
    border: '#2b3448',
    hoverBg: '#2b3448',
    hoverFg: '#e6ecf7',
  },

  // primary button (send)
  buttonPrimary: {
    bg: '#4f8ef7',
    fg: '#0d1017',
    hoverBg: '#7aa7f5',
    hoverFg: '#0d1017',
  },

  // mode toggle (build / plan)
  buttonToggle: {
    onBg: '#7ee0b8',
    onFg: '#0d1017',
    offBg: '#1c2230',
    offFg: '#7d8899',
  },

  // --- bottom shortcut bar -----------------------------------------------
  footer: {
    bg: '#11151f',
    fg: '#5b6478',
    key: '#7d8899',
    keyBg: '#1c2230',
    highlight: '#4f8ef7',
  },

  // --- palettes / dialogs (commands, themes, help) -----------------------
  palette: {
    bg: '#11151f',
    border: '#2b3448',
    title: '#7aa7f5',
    item: '#c8d0e0',
    itemDim: '#5b6478',
    selected: '#0d1017',
    selectedBg: '#4f8ef7',
    match: '#f7c66a',
    shortcut: '#5b6478',
  },

  // message selection bar
  selection: {
    bg: '#3a4a6b',
    fg: '#f2f5fb',
    border: '#6fa8ff',
  },

  // --- configurable glyphs -----------------------------------------------
  glyphs: {
    spinner: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
    bullet: '•',
    arrow: '▸',
    check: '✔',
    cross: '✖',
    dot: '●',
    user: ' you ',
    assistant: ' decail ',
    plus: '+',
    pointer: '❯',
    workspace: '▤',
  },
}
