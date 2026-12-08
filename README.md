# decail

UI de terminal para agentes de código. **Libre, abierta y sin ataduras**: cero
dependencias, cero llamadas a servicios externos, código propio de arriba abajo.

Motor de render con buffer de celdas + diff, parser de teclado y ratón propio,
temas donde **cada elemento tiene su propio color**, workspaces con color y
varios chats en pestañas.

```bash
node bin/deca.js                 # arrancar
node bin/deca.js --theme=nord    # arrancar con otro tema
node bin/deca.js --256           # para terminales sin truecolor
node scripts/test.js             # 30 pruebas de interacción
node scripts/render-test.js --overlay=themes   # ver un frame sin TTY
```

---

## Cómo se ve

```
 ▤ decail │  1. bienvenida  2. revisar tabbar  3. fix cursor +
 ───────────────────────────────────────────────────────────────────────────────────────────────────────
   ▸   decail 0.1.0 — escribe /help para ver los atajos
   ● decail-1 ▸ build   21:02
   Bienvenido a decail.
   Estructura:
   • pestañas arriba con tus chats (^n abre otra, 1…9 salta)
   • caja de entrada abajo, multi-línea
   • ^t cambia de tema en caliente
   Escribe algo para probar.
 ╭─ you ────────────────────────────────────────────────────────────21:19 ─╮
 │ hola                                                                  │
 ╰──────────────────────────────────────────────────────────────────────╯
   ● decail-1 ▸ build   21:19
   ¡Hola! Soy decail, tu TUI de agente.
   ⚙ bash  npm test
     ▸ 2 pasados, 1 fallo (o para expandir)
   Lo arreglo en src/ui/inputbox.js:
   ┌ js ────────────────────────────────────────┐
   │ const cursorRow = by + 1 + (rows - 1)      │
   └────────────────────────────────────────────┘
 ● listo
 ╭──────────────────────────────────────────────────────────────────────────────╮
 │❯ Ask anything…                                                               │
 ╰──────────────────────────────────────────────────────────────────────────────╯
  decail/decail-1    ▸ build      ~/mi/proyecto   ·   Decail Dark   ·   decail   ·   ctx 2%   ·   1.4k tok
```

Con texto seleccionado con el ratón, aparece un aviso **arriba a la derecha**
del historial (`✔ copiado: 12 palabras`, o el error si no se pudo):

```
   decail-1 ▸ build   21:02                          ✔ copiado: 12 palabras (OSC 52)
   Arriba: workspaces + pestañas de chats, teñidas con el color del workspace
(las pares más brillantes, las impares más apagadas).
Abajo: `proveedor/modelo`, el modo, y a la derecha ruta, tema, workspace,
contexto y tokens.

---

## Controles

| tecla | qué hace |
|---|---|
| `⏎` | enviar mensaje (si estás escribiendo un comando, primero lo completa) |
| `CTRL+⏎` | **poner en cola**: se envía cuando la IA acabe |
| `⇧⏎` | salto de línea (la caja crece hasta 6 filas) |
| `CTRL+J` · `⌥⏎` | salto de línea, por si tu terminal no distingue `⇧⏎` |
| `CTRL+W` | cerrar el chat actual |
| `CTRL+S` | selector de sesiones (todos los chats) |
| `CTRL+D` | selector de modelo de IA |
| `↑` `↓` | historial de prompts (o mover el cursor si hay varias líneas) |
| `1…9` | ir a la pestaña n (con la caja vacía) |
| `CTRL+←` `CTRL+→` | pestaña anterior / siguiente (del workspace visible) |
| `CTRL+SHIFT+← →` | cambiar de workspace |
| `CTRL+N` | chat nuevo |
| `CTRL+T` | selector de temas **con vista previa** |
| `CTRL+L` | vaciar el chat |
| `⇞` `⇟` · rueda | desplazar el historial |
| `CTRL+↑` `CTRL+↓` | seleccionar mensaje |
| `o` | expandir/contraer la salida de una tool |
| `esc` | interrumpir el stream / cerrar diálogo |
| `CTRL+C` (o `^q`) | salir |
| click | en las pestañas de arriba |
| arrastrar | sobre los mensajes: **selecciona y copia solo** |
| arrastrar | sobre la barra de scroll de la derecha: la mueve |
| pegar | funciona (bracketed paste) |

### Selector de workspaces (`/workspace`)

Lista los workspaces con su color, cuántos chats tienen y cuál es el actual:

```
 ╭ workspaces ─────────────────────────────── 3 ╮
 │  ❯ ■ decail              3 chats · actual    │
 │    ■ api-gateway         1 chat              │
 │    + workspace nuevo     se llamará ws-3     │
 │   ↑↓ mover   ⏎ cambiar   esc cerrar          │
 ╰──────────────────────────────────────────────╯
```

- `⏎` cambia a ese workspace; el último elemento crea uno nuevo (`ws-N`)
- `/workspace api-gateway` sigue funcionando directo, sin abrir el selector

### Selector de sesiones (`/sessions` o `CTRL+S`)

Lista **todos** los chats de todos los workspaces, no solo los de la pestaña
abierta. Cada uno pone a qué workspace pertenece y cuántos mensajes tiene.

```
 ╭ sesiones ───────────────────────────────── 5 ╮
 │  ❯ bienvenida          decail · 2 msg        │
 │    revisar tabbar      decail · 4 msg        │
 │    fix cursor          decail · 1 msg        │
 │    endpoint /v2/users  api-gateway · 2 msg   │
 │    + chat nuevo        en este workspace     │
 │   ↑↓ mover   ⏎ abrir   x cerrar   esc salir  │
 ╰──────────────────────────────────────────────╯
```

- `⏎` abre ese chat; si es de otro workspace, también cambia de workspace
- `x` cierra el chat (nunca deja la app sin ninguno)
- el último elemento crea un chat nuevo

### Cola de mensajes (`CTRL+⏎`)

Si la IA está respondiendo, lo que escribas con `CTRL+⏎` se queda **abajo del
historial** en un panel «en cola», sin mezclarse con lo ya enviado. Cuando la
IA termina, se envían en orden. Con `⏎` normal, si está ocupada, se encola igual.

```
 ╭ en cola ──────────────╮
 │ ⠧ arregla el cursor   │
 │ ⠧ y el scroll         │
 ╰───────────────────────╯
```

### Seleccionar y copiar

Arrastra con el ratón sobre el historial: al soltar, el texto se copia al
portapapeles y aparece un aviso abajo a la izquierda.

```
 ✔ copiado: 12 palabras (OSC 52)
 ✖ no se pudo copiar — sin xclip/xsel/wl-copy y el terminal no acepta OSC 52
```

El orden de intentos (`src/core/clipboard.js`) es:

1. herramientas del sistema si están: `wl-copy`, `xclip`, `xsel`, `pbcopy`,
   `clip.exe` (WSL) o `termux-clipboard-set`
2. **OSC 52**: una secuencia de escape que escribe en el portapapeles del propio
   terminal, sin instalar nada (kitty, wezterm, alacritty, ghostty, iTerm, foot,
   Windows Terminal, tmux y gnome-terminal moderno)
3. si nada de lo anterior está disponible, lo dice: nunca finge un éxito

Todo lleva timeout de 1,5 s, así `xclip`/`xsel` sin `DISPLAY` no cuelgan la app.

### Barra de scroll

La última columna del área de mensajes es la barra: el pulgar arriba = historial
antiguo, abajo = mensajes nuevos. Se puede **pulsar** para saltar y **arrastrar**
para moverse.

## Comandos de barra

```
/help                       atajos de teclado
/new  /close  /clear        pestañas e historial
/theme  /tema               selector de temas
/workspace                  selector de workspaces (crear o cambiar)
/workspace <nombre>         crea o cambia directamente
/cd                         navega a otra carpeta (empieza donde estás)
/agent build   /agent plan  modo
/model <id>                 cambia el modelo mostrado
/sessions                 selector con TODOS los chats
/status  /exit
```

`/help` abre un diálogo con **scroll** si la lista no cabe en pantalla.

En los diálogos (`^t`, `/help`, `/cd`) `↑↓`, `⇞⇟` y la rueda desplazan la lista,
y **las filas son clicables** con el ratón.

### `/cd` — navegador de carpetas

Abre la lista donde estés, con `../` para subir y las carpetas del directorio
(primero las visibles, luego las ocultas, ordenadas). Cada una pone cuántas
carpetas contiene.

```
 ╭ carpetas ~/mi/proyecto ───────────────────── 6 ╮
 │  ❯ ../                    subir un nivel       │
 │    bin/                   vacía                │
 │    scripts/               vacía                │
 │    src/                   4 carpetas           │
 │    themes/                vacía                │
 │    .git/                  6 carpetas           │
 │   ↑↓ mover   ⏎ entrar   esc cerrar             │
 ╰────────────────────────────────────────────────╯
```

- `⏎` (o clic) entra en la carpeta y refresca la lista, así puedes seguir bajando
- `esc` cierra el navegador; si acabas en otro sitio, te lo dice en el chat y
  cambia la ruta que se ve en la barra de abajo

### Selector de temas (`^t`)

Se ve el resultado **antes** de elegir:

- `↑↓` y `⇞⇟` **previsualizan** el tema en toda la interfaz mientras te mueves
- `⏎` deja puesto el que estás viendo
- `esc` vuelve al tema que tenías antes de abrir el selector

---

## Workspaces

Cada workspace tiene un nombre y un color (se asignan en orden desde
`WORKSPACE_COLORS` en `src/state/store.js`). La barra de pestañas solo muestra
los chats del workspace activo, y los tiñe con un **tinte suave** de ese color
(nunca un bloque saturado):

- activa → `mixHex(color, fondo, workspace.activeDim)` y texto de color + negrita
- par → `mixHex(color, fondo, workspace.evenDim)` → un poco más intenso
- impar → `mixHex(color, fondo, workspace.oddDim)` → más apagado

Las pestañas van **pegadas, sin cajas ni símbolos** entre ellas: lo que las
delimita es el cambio de tinte. Para ajustar la intensidad edita
`workspace.activeDim / evenDim / oddDim` en `themes/*.js`
(`0` = color puro, `1` = color del fondo).

---

## Archivos de estilo (colores)

Los temas son JavaScript plano en `themes/`. Cada bloque corresponde a un
elemento de la interfaz: cambia `bg` (fondo), `fg` (texto), o añade
`bold`, `dim`, `italic`, `underline`, `inverse`.

```js
// themes/decail.js
tabActive: {          // pestaña abierta
  bg: '#4f8ef7',       // fondo (se mezcla con el color del workspace)
  fg: '#0d1017',       // texto
  label: '#0d1017',
},
button: {             // botón normal
  bg: '#1c2230',       // ← tu color de fondo
  fg: '#a8b3c5',
  border: '#2b3448',
},
buttonPrimary: {      // chip "proveedor/modelo" de la barra inferior
  bg: '#4f8ef7',
  fg: '#0d1017',
},
buttonToggle: {       // chip del modo (build / plan)
  onBg: '#7ee0b8',
  onFg: '#0d1017',
},
workspace: {          // nombre del workspace y brillo de las pestañas
  label: '#5b6478',
  name: '#c8d0e0',
  evenDim: 0.62,
  oddDim: 0.82,
},
```

### Todos los bloques disponibles

| bloque | elemento |
|---|---|
| `base` | fondo y texto globales |
| `tabbar` | barra superior (fondo, separador) |
| `tab` | pestaña inactiva |
| `tabActive` | pestaña activa |
| `tabPlus` | botón `+` de chat nuevo |
| `tabBusy` | indicador de stream en una pestaña en segundo plano |
| `workspace` | nombre del workspace, etiqueta del contador, brillo par/impar |
| `separator` | línea bajo las pestañas |
| `messages` | área de mensajes y barra de scroll |
| `msgUser` | caja del mensaje del usuario (borde, fondo, título, hora) |
| `msgAssistant` | mensaje del asistente (barra, título, modelo, negrita, cursiva) |
| `msgTool` | cabecera de herramienta (icono, nombre, args, ok, err, run, meta) |
| `toolOutput` | salida de herramienta expandida |
| `diff` | líneas añadidas / borradas / contexto |
| `code` | bloques de código |
| `status` | línea de estado (spinner, listo, avisos) |
| `input` | caja de entrada (borde, foco, fondo, texto, placeholder, cursor, prefijo) |
| `actions` | fondo de la fila de acciones |
| `button` / `buttonPrimary` / `buttonToggle` | chips de la barra inferior |
| `footer` | barra inferior (fondo, textos de entorno) |
| `palette` | diálogos flotantes (temas, ayuda, comandos) |
| `selection` | mensaje seleccionado y texto seleccionado con el ratón |
| `toast` | aviso flotante de copiado (fondo, borde, ok, err, warn) |
| `glyphs` | iconos: spinner, bullet, arrow, check, cross, dot, plus, pointer, workspace… |

### Añadir un tema

1. Crea `themes/mi-tema.js` copiando `themes/decail.js` y cambiando colores.
2. Registra el tema en `themes/index.js`:
   ```js
   import miTema from './mi-tema.js'
   export const themes = [decail, miTema, nord, ...]
   ```
3. `node bin/deca.js --theme=mi-tema` (o `^t` en caliente).

Temas incluidos: `decail`, `nord`, `dracula`, `gruvbox`, `light`.

---

## Estructura

```
bin/deca.js            arranque y argumentos
src/app.js             bucle principal, teclado, ratón, orquestación
src/core/screen.js     buffer de celdas + diff (solo pinta lo que cambia)
src/core/keys.js       parser de teclado, ratón SGR y bracketed paste
src/core/ansi.js       secuencias de escape, colores, caracteres de caja
src/core/wcwidth.js    ancho visual (emoji, CJK, combinantes)
src/core/text.js       truncado, wrapping, alineado
src/core/clipboard.js  portapapeles: herramientas del sistema + OSC 52
src/ui/layout.js       rectángulo de cada zona de la pantalla
src/ui/tabbar.js       barra de workspace + pestañas
src/ui/messages.js     historial: markdown, tools, diffs, scroll
src/ui/inputbox.js     caja de entrada y popups de autocompletado
src/ui/editor.js       buffer de texto multi-línea con cursor
src/ui/status.js       línea de estado y barra inferior informativa
src/ui/overlays.js     diálogos con scroll (temas, ayuda, comandos)
src/ui/toast.js        aviso flotante (copiado / error)
src/state/*            workspaces, chats, mensajes y store observable
src/commands.js        comandos de barra
src/ai/fake.js         motor de respuesta simulado (streaming, tools, diffs)
themes/                colores por elemento
scripts/               pruebas y depuración
```

## Enchufar un modelo de verdad

`src/ai/fake.js` expone una sola función que consume el estado del chat:

```js
await runTurn(chat, userText, { emit, setStatus }, token)
```

Para usar una API real solo hay que reescribir ese archivo: crea mensajes con
`chat.assistant(partes)`, ve añadiendo texto a `part.text` y llama a `ctx.emit()`
después de cada trozo. `token.aborted` indica que el usuario pulsó `esc`.
El resto de la UI (scroll, spinner, render) ya funciona sola.

## Notas

- Sin dependencias npm. Solo Node ≥ 18.
- El render es por diff: si no cambia nada, no se escribe nada por la terminal.
- Si la terminal mide menos de 40×12, avisa en lugar de romperse.
- `⇧⏎` funciona activando el protocolo de teclado al arrancar
  (`ESC[>1u` de kitty/ghostty/wezterm/foot + `modifyOtherKeys` de xterm) y
  restaurándolo al salir. Es mejora progresiva: en terminales que no lo
  soportan la secuencia se ignora y nada cambia.