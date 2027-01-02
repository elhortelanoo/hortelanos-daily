# Mundo de Campeones en la web

Segunda opción junto a los dailies. No es un daily: sin intento diario, @, ranking, tarjeta, historial, Pokédex
ni logros. Está **apagado** (`catalog/extras.json`, `enabled: false`). Para publicarlo:
`docs/PUBLICAR-MUNDO-DE-CAMPEONES.md`.

## Verlo en este PC

Con el pack descomprimido en `games/mundodecampeones/` (no va al repositorio):

```
npm run probar:mundo
```

Enseña dos direcciones: el menú y la página del juego. `?mundo=1` hace visible lo apagado en esa pestaña.

## Qué hay

| Pieza | Dónde |
|---|---|
| Entrada aparte del catálogo de dailies | `catalog/extras.json`, `shared/mundo-extra.js` |
| Página del juego | `mundo/` |
| Lectura del estado del juego | `mundo/protocol.js`, `mundo/live.js` |
| Partida guardada (una) | `mundo/save-store.js`: IndexedDB `hortelano-mundo` |
| Sellos (21) | `shared/mundo-sellos.js`: `localStorage` `hortelano:mundo:sellos` |
| Medallas de la Liga y anunciados | `shared/mundo-medallas.js`: `hortelano:mundo:medallas` y `hortelano:mundo:vistos` |
| Lo que la web le dice al juego | `mundo/conf.js`: `MUNDOCAMP-CONF01`, en una copia de la ROM |
| Marca de cada partida | `mundo/marks.js`: `hortelano:mundo:marca` e IndexedDB, y dentro de la partida guardada |
| Combate a medias | `mundo/fight.js` sobre `runner/fight-saver.js`: IndexedDB `hortelano-mundo-combate` |
| Álbum | `shared/mundo-album.js`, `shared/mundo-album.css` |
| Nombre y cara de cada campeón que se abre | `shared/mundo-campeones/<n>.json`, `mundo/img/caras/<n>.png` |
| Menú: las dos pestañas | `shell/mundo-entry.js`, `shell/mundo.css` |
| Contenido de la pestaña, por secciones | `shell/mundo-tab.js` (`SECTIONS`) |
| Copia del progreso | `runner/progress-transfer.js`, `shell/progress-store.js`, `shell/progress-ui.js`: sección opcional `mundo` |

## El menú

Dos pestañas, «Daily's» («Dailies» en inglés) y «Mundo de Campeones», cada una con lo suyo; marca, redes, idioma y aviso de beta salen en
las dos. Siempre se abre en Dailies, salvo al volver con «← Menú» desde la página del juego. En táctil van en su fila,
bajo el logo, y se quita la frase de encima del daily. Con ratón van arriba, centradas sobre la columna del daily, y
el panel sale en esa misma columna: al cambiar no se mueve nada más. Con la pestaña de Mundo delante solo valen Intro
(jugar) y Esc; la leyenda enseña esas. Para añadir una sección, una función más en `SECTIONS`.

La página del juego tiene al pie «Basado en Hall of Legends, de amoi-builds.» y el enlace a las licencias del pack.

## Cómo se guarda

El juego avisa de cada punto de guardado (Arcade: en el mapa; Liga: en las salas). La web guarda entonces el estado
del emulador, comprimido. Al volver ofrece «Seguir» o «Empezar de nuevo». Se borra cuando esa partida tiene
resultado. Si cambia la ROM o lo guardado está estropeado, se descarta y se dice. La partida solo vale en su idioma:
antes de borrarla por cambiar de idioma se pregunta, tanto en el selector de esta página como si se llega con el idioma
cambiado desde el menú. Sin contestar, o con Escape, no se borra. Un fallo al cargarla
**no** la borra: se avisa en la portada y se puede reintentar. Con la pestaña oculta el juego está parado, así que se
espera sin contar plazos. Si un guardado falla se reintenta, y si sigue fallando se dice en pantalla. Un combate
suelto no guarda nada. Con dos pestañas solo guarda la primera. Sin sitio, con el almacén bloqueado o sin candados del
navegador, se juega sin guardar.

## Combate a medias, derrotas y medallas

El contrato con el juego está en `docs/MUNDO-PARTE-2.md`. Necesita un pack con `symbols` (0.2.0); con el 0.1.5 todo
sigue como antes.

- En el Arcade y en la Liga se guarda estado y diario de pulsaciones, como en los dailies (`docs/COMBATE-A-MEDIAS.md`),
  al elegir la acción, cada 1.800 fotogramas y al pasar a segundo plano. Se sigue guardando con el combate ya acabado,
  hasta que el siguiente punto de guardado está escrito.
- Al volver se repite a x2, sin teclado ni mando. «Seguir» dice si vuelves al mapa, a la sala o a mitad del combate.
- Marca de la partida: combates empezados, jugados (elegida la primera acción) y ya guardados; en cuál se vio perder;
  si no se pudo retomar; si se cerró a medias (`reopened`); si acabó. Todo solo sube, así que de dos copias vale la
  más grave.
- Dorado y medalla: sin continuar, sin el byte 25 y sin marca de derrota. Un combate jugado que no se puede retomar
  cuenta como perdido y se dice en una frase. Con la derrota vista, el estado de ese combate no vuelve a servir.
- Un reinicio por botones no entra en el diario: si había algo a medias, o la partida llevaba el campo 28, se vuelve
  a la portada y el emulador arranca de nuevo.
- La copia del progreso lleva medallas y anunciados; un archivo sin ellos no borra los que haya.

Coste medido (`npm run test:mundo-medias-browser -- coste`, Chrome sin ventana en este PC): mayor hueco entre
fotogramas al guardar frente a sin guardar (mediana), 7/7 ms sin frenar la CPU, 15/14 ms a 4x y 26/17 ms a 6x.

Lo que tarda en estar escrito (`-- huecos`, mediana/máximo, sin frenar, 4x y 6x): estado desde que se elige la
acción, 173/184, 205/342 y 291/325 ms; diario con la última pulsación, 1/1, 2/25 y 11/12 ms; marca de derrota en
IndexedDB desde el byte 25, 42/43, 34/42 y 19/47 ms. `localStorage` no llega al disco en el acto: si el navegador
muere, cuenta IndexedDB.

Matando el árbol de procesos (`-- a-kill-damage a-kill-100 a-kill-lost …`): con el golpe ya visto se vuelve a ver el
mismo; entre 100 y 1.000 ms de elegir, el turno sigue elegido; justo tras el byte 25, o se retoma y se vuelve a
perder, o se va al mapa o sala perdida.

### Probarlo con sellos puestos

```
npm run probar:mundo -- --sellos 16
```

Solo en este PC (puerto 8790): el servidor local deja en dorado los N primeros (0 a 21) y olvida los anunciados.

## Lo que no deja volver atrás ni perder premios

- Todos los atajos del emulador van cerrados (`mundo/hotkeys.js`): menú, estados, rebobinado, pausa, avance, reinicio
  y los combos de mando. Los botones del jugador no cambian.
- Si aun así el fotograma retrocede dentro de una partida, se conserva su marca y ya no da dorado ni medalla
  (`rewound` en `mundo/marks.js`). El reinicio por botones no cuenta: el juego arranca de cero y la partida
  siguiente es limpia.
- El premio se apunta en la marca en la misma escritura que «acabada» (`mundo/prizes.js`). Si no cabe en
  `localStorage` o el navegador muere, se avisa y se repone al abrir; no se borra la partida hasta que está escrito.
- Si el pack declara sus direcciones y no se pueden descargar (tres intentos), no se empieza y se dice. Sin conexión
  vale la copia que guarda el service worker.

## Campeones que se abren

- `unlockedCount` (`shared/mundo-sellos.js`) repite la regla del juego: con los sellos 0–15 en dorado se abre el 16 y
  cada dorado abre el siguiente, hasta el 20. Un plateado no abre; un dorado suelto de una copia no salta la cadena.
- El álbum, su contador y el de la Liga («Liga: n de m», sin el 20) solo cuentan lo abierto.
- El nombre y la cara de los números 16 a 20 van en un archivo por campeón y solo se piden con ese campeón abierto (o
  si es el de la partida guardada). No están en las listas del service worker. Los nombres van en base64 para que no
  salten a la vista; no es protección: el repositorio y la ROM son públicos.
- Sin red la primera vez, falta la cara o el nombre hasta que vuelva.
- Al cambiar la versión del pack, los sellos, las medallas y los anunciados siguen; la partida a medias se descarta
  con su aviso, como antes.

## Limitaciones conocidas

- Si el navegador muere del todo a los pocos segundos de elegir, antes de que el disco tenga el estado, se puede
  volver a un momento anterior; si ya estaba apuntado «jugado» y no hay estado, la partida cuenta como perdida.
- Quien toque el almacenamiento a mano puede borrar sus marcas, igual que puede ponerse sellos.
- Sin probar con un mando físico: el corte durante la repetición es el mismo de los dailies.
- El navegador guarda una sola ROM de este juego para jugar sin conexión: al cambiar de idioma hay que volver a
  bajarla (igual que en los dailies).
- A 360 × 640 se ve entero «Jugar», pero «Tu progreso» queda más abajo que antes y hay que desplazar.

## Decisiones de la noche

Tomadas sin preguntar; cuando había dos caminos, el más fácil de deshacer.

- **Menú: dos pestañas** (elegido por Javier). El otro diseño, la tarjeta bajo el daily, se quitó.
- Cambiar de idioma recarga el menú, así que se vuelve a abrir en Dailies.
- **«Empezar de nuevo» no borra al momento** la partida guardada: se sustituye en el siguiente punto de guardado.
- Mientras otra pestaña está jugando la partida, cambiar de idioma no pregunta ni la borra: es de la otra pestaña.
- Un combate suelto no borra un Arcade o una Liga a medias.
- Con la pestaña de Mundo delante, las teclas de los dailies (flechas y U) no actúan.
- Las caras del álbum se sacaron de la propia pantalla de elegir campeón del juego (`mundo/img/caras.png`).
- El álbum de la portada va debajo de la pantalla.
- Los sellos se guardan solo en `localStorage` (no en el espejo en disco del escritorio).
- Importar sellos los suma a los que haya (un dorado nunca baja) y «Deshacer» también los devuelve. No se puede
  deshacer si después se ha ganado otro sello.
- Las pruebas que recorren `games/` ignoran `games/mundodecampeones/`, que no es un daily.
- `release-launcher.yml` y `tauri.conf.json` incluyen ya la carpeta `mundo/`; la versión no cambia.

## Probado

- `npm run test:web`, con `scripts/test-mundo.mjs` dentro.
- `npm run test:mundo-browser` (Chrome sin ventana, de 360 a 1440, en español e inglés; necesita el pack, así que
  no corre en la CI): las dos pestañas (tamaño, eje, teclado, vuelta desde el juego) y el pie; franja de Twitch, redes y botón de compartir en las dos (y que Intro ahí no empiece a jugar); cambio de versión del pack; Arcade empezado con teclas y con el mando táctil; guardar, recargar y
  seguir en Arcade y en Liga; dos pestañas (y el cierre de la primera); cambio de idioma con partida guardada; empezar de nuevo; pestaña oculta
  de verdad al seguir (230 s) y al empezar; fallo al cargar y al guardar; reinicio con A+B+Start+Select; almacenamiento
  bloqueado o lleno; sellos; sin conexión;
  abrir y empezar los cuatro dailies; progreso idéntico con y sin `extras.json`; ninguna petición al ranking desde
  `mundo/`.

## Sin probar

- Móvil de verdad e iPhone.
- La aplicación de escritorio.
- Ganar combates sin ayuda. Un Arcade y una Liga enteros sí se han ganado en la web, recargando y siguiendo en cada
  punto de guardado, pero dejando al rival con 1 PS desde la prueba.
