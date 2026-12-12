# TODO

Se hace **paso a paso**: un paso, una marca, un commit + push con buen mensaje. Ni un paso adelanta al siguiente.

## Connect

- [x] 1. Connect — el select como tarjetas, scrolleando, con los colores típicos de cada empresa
- [x] 2. Connect — que no salten de línea las filas
- [x] 3. Connect — left border del color de la empresa en cada tarjeta
- [x] 4. Connect — tree desplegable por empresa/proveedor con su color (va en el selector de modelos: una fila ▸/▾ por proveedor, con su color, y sus modelos dentro)

## Markdown

- [x] 5. Markdown — compatibilidad full (enlaces, imágenes, autolinks, listas de tarea, listas anidadas con continuación, líneas horizontales, código sangrado, `***ambas***`; y de paso: `*cursiva*` y `~~tachado~~` ya no se comen letras)
- [x] 6. El mensaje con markdown ("¿Quieres continuar con el **tab bar renderer**") salía con los asteriscos a la vista (ahora los estilos se calculan sobre el texto entero antes de partir la línea: la frase en negrita mantiene la negrita en las dos mitades)

## Chat

- [x] 7. Placeholder del nombre del modelo cuando responde (el chat adopta el modelo elegido con `store.setModel`, y los chats nuevos empiezan con el actual: la cabecera de la respuesta dice qué modelo contestó de verdad)
- [x] 8. Mensaje tipo "switched model to" en el chat al cambiar de modelo (aviso en el chat al elegirlo desde el picker, con /model, al conectar y al desconectar; es un notice: no viaja al API como contexto)
- [x] 9. Filtrar los modelos que no son de texto (embeddings, rerank, clip, ocr, audio…: `esModeloDeTexto()` los descarta en `listModels`, antes de llegar al picker)
- [x] 10. La barra espaciadora no funciona en el chat (el parser la anuncia como `space` sin texto: ahora escribe su espacio en la caja, en la línea de path de /cd, al renombrar y al pegar una API key; de paso, ⌃u ya no deja el cursor colgando)
- [x] 11. Los errores siempre con retry (el mensaje de error acaba en "— r to retry"; `r` con la caja vacía vuelve a preguntar lo último sin duplicar el mensaje del usuario; si no hay error, la `r` se escribe normal)
- [x] 12. En una sesión nueva no salen los modelos de NVIDIA hasta darle en connect (ahora `start()` lanza la detección: los modelos de los proveedores con clave guardada están en el picker desde el primer frame)

## Menú de models

- [x] 13. Menú de models: los 5 más recientes ("recent") desplegados, y favoritos antes, también desplegados (grupos ★ favorites y recent arriba del todo, los dos abiertos por defecto; `f` marca/desmarca y se guarda en prefs.json de la carpeta de datos)
- [x] 14. Path: al seleccionar el texto se pone negro, y debería autocompletar mientras escribes (el valor se pinta con el color normal en vez del de la selección, que sobre fondo normal se veía negro; y al escribir, la lista de abajo se pone en la última carpeta existente con la que coincide marcada)
- [x] 15. Modelo por defecto QUITADO → los favoritos aparecen en el chat nuevo (cada chat nuevo abre el selector con tus favoritos para elegir con cuál se responde; esc se queda con el que había)

## Selección de modelos

- [x] 16. Al seleccionar un modelo no va y se va al decail 1; que no se elija al pasar el ratón (hover), solo al hacer clic (el hover solo MARCA la fila: ya no previsualiza ni cambia el modelo, así que no hay vuelta a decail-1; se elige con clic o con ⏎)

## /connect

- [x] 17. /connect quita las tarjetas y déjalo con el color izquierdo como en /models (filas normales con el cuadrado ■ del color de cada empresa a la izquierda; de paso: `setModel` ya viaja al daemon —si no, el snapshot devolvía el modelo a decail-1—, el refresco de /connect no pierde el scroll y la rueda de /models ya no previsualiza)

## /agent

- [x] 18. En la parte de abajo, el agent te lleve a /agent, no cambie sin más; cada uno con su color en /agent (el chip de modo abre el picker de agentes; cada agente lleva su color en un cuadrado ■ en su fila)
- [x] 19. Abajo no diga el workspace (ya sale arriba) (la barra de abajo se queda con modelo · modo · ruta · contexto · tokens; el workspace solo en la barra de pestañas)

## Ruta y contexto

- [x] 20. Que siempre se vea la ruta y el contexto usado, así: 234K/1M (números de ejemplo) (la barra de abajo siempre lleva la ruta y `usado/ventana`; en terminal estrecha lo que se acorta es la ruta, el uso no se cae)

## /cd

- [x] 21. En el CD haya un botón "choose" de otro color al principio; sin él no se puede elegir la ruta bien, y al clicarlo se aplica esa ruta (botón `✔ choose` arriba, en la línea de path, con el color del botón primario; clicarlo aplica la carpeta en la que está el navegador)

## Búsqueda en /models y /cd

- [x] 22. /models tenga arriba una barra de búsqueda como en /cd; al escribir no se ponga el texto negro (ARREGLALO EN AMBOS) (barra `search:` arriba del árbol, clicable para escribir; el texto va en el color normal en las dos barras —la de /cd ya estaba arreglada— y el cursor de bloque no tapa el placeholder)
- [x] 23. No haya que hacer clic en la búsqueda: si escribes, se busca ahí (la barra arranca con el foco: lo que tecleas filtra sin clicarla; el clic solo sirve para mover el cursor dentro)
- [x] 24. Al elegir un modelo, se limpie la búsqueda obviamente (al elegir se vacía la barra, y el picker siguiente abre limpio)

## Input de ruta en /cd

- [x] 25. El texto input del /cd usable: si al final pone "...." no se pueda continuar la ruta (la ventana visible sigue al cursor: una ruta larga se lee y se escribe por donde estás, sin elipse que te deja a ciegas)

## Desconectar proveedor

- [x] 26. si hago clic en un proovedor ya conectado me deje desconectarlo (el clic abre el menú del proveedor: `models` para elegir con cuál contesta, `disconnect` para olvidar su clave)

## Visión e imágenes

- [x] 27. los modelos con visión con una V brillante en /models; con la fila marcada pone "visión" (los que aceptan imágenes se detectan por su id: `vl`, `vlm`, `vision`, VILA; la V va en el color de acento del tema)
- [x] 28. soporte de imágenes: si pegas una, sale como [Image 1] en la caja y viaja con el mensaje (⌃V lee la imagen del portapapeles, la marca como [Image N] y la manda al API como parte `image_url`; si el modelo no ve, avisa y no la manda)
- [x] 29. al cambiar de modelo con una respuesta en curso, se interrumpe y queda un mensaje del sistema en el chat ("switched model to … — the answer in course was interrupted"), no solo el textito de la barra de estado
- [x] 30. que los favoritos y los recientes se guarden (viven en prefs.json de la carpeta de datos: no dependen del backend; comprobado entre sesiones) y daemon reinicializado (parado: el siguiente arranque estrena el código nuevo)

## Ajustes de modelo

- [x] 31. Quita el selector de modelo en chat nuevo y vuelve a meter el default, pero SOLO para un modelo: ese se pone en el chat nuevo (el picker deja de preguntar en cada chat; `d` marca ◆ el modelo por defecto —uno solo, marcar otro lo reemplaza— y cada chat nuevo arranca con él y lo dice)
- [x] 32. `think` si el modelo se pone a pensar y `variants` (none/low/medium/high) si existen, pero sin forzar: el chip ● think aparece solo si el modelo piensa (r1, qwq, magistral, gpt-oss, glm, kimi, nemotron, reasoning…), su selector abre none/low/medium/high, el nivel viaja al API (`chat_template_kwargs.thinking` + `reasoning_effort`) y el pensamiento que llega aparte se pinta con su 🧠 antes de la respuesta
- [x] 33. Que la ★ de favorito esté pintada de amarillo en cualquier lista (en el picker y donde aparezca: el ★ va en el color em del tema, en negrita)
- [x] 34. Un flag en los tests para probar contra la API real, preguntando permiso al usuario y sin usarse por defecto (`DECAIL_TEST_REAL_API=1 node scripts/test.js`: pregunta sí/no por la terminal, lee la clave de la carpeta real y gasta de verdad; sin el flag, o si no hay terminal o el usuario dice que no, no se toca la red)

## Imágenes pegadas

- [x] 35. Que los `[Image x]` tengan otro color de fondo más importante, para diferenciarlos del texto (chip con el fondo del botón primario, en la caja y en el historial; y si los borras, se borra todo el segmento de una y su imagen se suelta)
- [x] 36. A la IA se le pasa la imagen de verdad (`image_url` con el `data:…;base64` real de lo que pegaste, no solo el texto del marcador; comprobado de punta a punta con test)

## Scroll e imágenes

- [x] 37. La barra de scroll prioriza snapear a mensajes, pero si en un segmento no hay borde no snapea, y sin exagerar (snap suave al borde de mensaje con una tolerancia de un tercio de la pantalla: si no hay borde cerca —un mensaje larguísimo— el scroll sigue fila a fila)
- [x] 38. "la IA dice que no puede ver la imagen": los modelos OMNI y multimodal sí se detectan como visión (`nemotron-3-nano-omni-30b-a3b-reasoning`, `multimodal`, `llava`, `fuyu`…), y cuando el modelo NO ve no se le manda la imagen ni una nota pidiendo perdón: se le manda el texto limpio de marcadores y se avisa a ti al pegar

## Nada de código ni tabla cortados

- [x] 39. En código y tablas el texto de la IA nunca acaba en `…`: una línea de código que no cabe **envuelve** a la fila siguiente dentro de la caja (conservando los colores de sintaxis y la caja cuadrada), y una celda de tabla que no cabe envuelve también (un `<br>` de la celda es un salto de línea real)

## Ruta clicable

- [x] 40. Si clicas abajo en la ruta actual, se abre /cd (la ruta de la barra de abajo es un botón: con el ratón encima se pinta como enlace y un clic abre el navegador de carpetas; el `56/1M` de al lado sigue sin ser clicable)

## Thinking

- [x] 41. El think como `⠋ Thinking…` en la barra de estado; un clic muestra el pensamiento greyed out, otro clic lo esconde; al acabar, cuánto tardó: `● Thought ● 4.4 seconds` (el guión es un círillo `●`, no un `-`)

## Imágenes de verdad

- [x] 42. **Que la imagen pegada llegue de verdad al modelo** (con el daemon el chat pintaba `[Image 1]` y el modelo decía «no has adjuntado ninguna imagen»): la imagen viaja en el `send`/`enqueue` del cliente, no se cae en el "send now", en el merge ni en el retry (`r`), se guarda en la base de datos (sobrevive al reinicio del daemon) y también viaja en el snapshot

## Barra de abajo

- [x] 43. El nivel de think va **pegado al nombre del modelo y sin la palabra "think"**: `qwen/qwq-32b-preview none ▸ build` (antes salía `● think none` después del modo; si el modelo no piensa, no sale nada, como siempre)

## Auditoría raw del backend

- [x] 44. `node bin/deca.js backend settings logs true` activa la auditoría: cada petición a un modelo real deja en `/tmp/decail-logs` sus ficheros con **el mismo formato y nombramiento que el proxy** (`<fecha>-<seq-003>-original.json` con lo enviado, `<base>-raw-01.txt` con la respuesta en crudo y `<base>-raw-01.meta.json` con modelo/nivel/ms). `backend settings` solo lista, `logs false` apaga; apagado no se crea ni la carpeta, y el cambio lo obedece el daemon que ya está corriendo (no hay que reiniciarlo)