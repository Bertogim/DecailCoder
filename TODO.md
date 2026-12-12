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
- [ ] 15. Modelo por defecto (o varios: en cada chat nuevo te hace elegir entre ellos)