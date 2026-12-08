// ---------------------------------------------------------------------------
// themes/decail.js — tema por defecto
//
// CADA elemento de la UI tiene su propio bloque de colores. Para cambiar el
// estilo de un botón, una pestaña o el borde de un mensaje, solo edita aquí.
// Valores: fg = color de texto, bg = color de fondo, bold/dim/italic/underline.
// ---------------------------------------------------------------------------

export default {
  name: 'decail',
  label: 'Decail Dark',

  // --- globales ---------------------------------------------------------
  base: {
    bg: '#0d1017',   // fondo de toda la app
    fg: '#c8d0e0',   // texto normal
    dim: '#5b6478',  // texto apagado
  },

  // --- barra de pestañas (fila 0) ---------------------------------------
  tabbar: {
    bg: '#11151f',
    label: '#7d8899',      // etiqueta "chats"
    separator: '#252b3a',  // línea inferior de la barra
  },

  // pestaña inactiva
  tab: {
    bg: '#11151f',
    fg: '#7d8899',
    border: '#252b3a',     // borde redondeado cuando no está activa
  },

  // pestaña activa (resaltada)
  tabActive: {
    bg: '#4f8ef7',
    fg: '#0d1017',
    border: '#4f8ef7',
    label: '#0d1017',
  },

  // botón "+" para chat nuevo
  tabPlus: {
    bg: '#11151f',
    fg: '#7d8899',
    hoverBg: '#1c2230',
    hoverFg: '#c8d0e0',
  },

  // indicador de streaming en la pestaña
  tabBusy: {
    fg: '#f7c66a',
  },

  // --- info a la derecha (modelo / agente) ------------------------------
  info: {
    fg: '#7d8899',
    label: '#5b6478',
    value: '#c8d0e0',
    accent: '#7ee0b8',   // agente "build"
    plan: '#b48ef7',     // agente "plan"
    mode: '#4f8ef7',
  },

  // --- línea separadora bajo las pestañas -------------------------------
  workspace: { label: '#5b6478', name: '#c8d0e0', evenDim: 0.85, oddDim: 0.94, activeDim: 0.74 },
  toast: { bg: '#0f131c', border: '#2b3448', ok: '#7ee0b8', err: '#f07178', warn: '#f7c66a' },
  separator: {
    fg: '#252b3a',
  },

  // --- área de mensajes -------------------------------------------------
  messages: {
    bg: '#0d1017',
    fg: '#c8d0e0',
    scrollbar: '#252b3a',
    scrollbarThumb: '#4f8ef7',
  },

  // mensaje del usuario
  msgUser: {
    border: '#4f8ef7',
    bg: '#131a26',
    fg: '#c8d0e0',
    title: '#7aa7f5',
    titleBg: '#11151f',
  },

  // mensaje del asistente
  msgAssistant: {
    bar: '#7ee0b8',       // barra vertical izquierda
    title: '#7ee0b8',
    model: '#5b6478',
    fg: '#c8d0e0',
    strong: '#e6ecf7',    // texto en negrita
    em: '#f7c66a',        // cursiva / destacado
  },

  // cabecera de herramienta (bash, read, edit...)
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

  // salida de herramienta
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

  // bloques de código
  code: {
    fg: '#c8d0e0',
    bg: '#0f131c',
    border: '#1b2130',
    lang: '#4f8ef7',
  },

  // --- línea de estado (sobre el input) ---------------------------------
  status: {
    bg: '#0d1017',
    fg: '#7d8899',
    accent: '#4f8ef7',
    ok: '#7ee0b8',
    warn: '#f7c66a',
    err: '#f07178',
    spinner: '#4f8ef7',
  },

  // --- caja de entrada --------------------------------------------------
  input: {
    border: '#2b3448',
    borderFocus: '#4f8ef7',
    bg: '#11151f',
    fg: '#e6ecf7',
    placeholder: '#4a5266',
    cursor: '#4f8ef7',
    prefix: '#4f8ef7',   // ">" o indicador de modo
  },

  // --- botones de acción bajo el input ---------------------------------
  actions: {
    bg: '#0d1017',
  },

  // botón genérico: cámbiale bg/fg a tu gusto
  button: {
    bg: '#1c2230',
    fg: '#a8b3c5',
    border: '#2b3448',
    hoverBg: '#2b3448',
    hoverFg: '#e6ecf7',
  },

  // botón principal (enviar)
  buttonPrimary: {
    bg: '#4f8ef7',
    fg: '#0d1017',
    hoverBg: '#7aa7f5',
    hoverFg: '#0d1017',
  },

  // interruptor de modo (build / plan)
  buttonToggle: {
    onBg: '#7ee0b8',
    onFg: '#0d1017',
    offBg: '#1c2230',
    offFg: '#7d8899',
  },

  // --- barra inferior de atajos -----------------------------------------
  footer: {
    bg: '#11151f',
    fg: '#5b6478',
    key: '#7d8899',
    keyBg: '#1c2230',
    highlight: '#4f8ef7',
  },

  // --- paletas / diálogos (comandos, temas, ayuda) -----------------------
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

  // barra de selección de mensaje
  selection: {
    bg: '#161c28',
    fg: '#e6ecf7',
    border: '#4f8ef7',
  },

  // --- glifos configurables ---------------------------------------------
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