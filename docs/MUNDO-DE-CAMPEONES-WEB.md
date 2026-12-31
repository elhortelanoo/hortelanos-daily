# Mundo de Campeones en la web

Segunda opción junto a los dailies. No es un daily: sin intento diario, @, ranking, tarjeta, historial, Pokédex
ni logros. Está **apagado** (`catalog/extras.json`, `enabled: false`). Para publicarlo:
`docs/PUBLICAR-MUNDO-DE-CAMPEONES.md`.

## Verlo en este PC

Con el pack descomprimido en `games/mundodecampeones/` (no va al repositorio):

```
npm run probar:mundo
```

Enseña tres direcciones: menú A, menú B y la página del juego. `?mundo=1` hace visible lo apagado en esa pestaña.

## Qué hay

| Pieza | Dónde |
|---|---|
| Entrada aparte del catálogo de dailies | `catalog/extras.json`, `shared/mundo-extra.js` |
| Página del juego | `mundo/` |
| Lectura del estado del juego | `mundo/protocol.js`, `mundo/live.js` |
| Partida guardada (una) | `mundo/save-store.js`: IndexedDB `hortelano-mundo` |
| Sellos | `shared/mundo-sellos.js`: `localStorage` `hortelano:mundo:sellos` |
| Álbum | `shared/mundo-album.js`, `shared/mundo-album.css` |
| Menú (diseños A y B) | `shell/mundo-entry.js`, `shell/mundo.css` |
| Copia del progreso | `runner/progress-transfer.js`, `shell/progress-store.js`, `shell/progress-ui.js`: sección opcional `mundo` |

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

## Limitaciones conocidas

- Cerrar a mitad de un combate vuelve al punto de guardado anterior. Es a propósito, pero permite repetir un
  combate que se iba perdiendo.
- Tras perder, si se sale en la pregunta de continuar y se pulsa «Seguir», se vuelve al mapa como si no se hubiera
  perdido: así todavía se puede sacar el sello dorado.
- El navegador guarda una sola ROM de este juego para jugar sin conexión: al cambiar de idioma hay que volver a
  bajarla (igual que en los dailies).
- En una tableta táctil ancha (más de 860 px) las pestañas del diseño B ocupan una fila propia y bajan el menú 44 px.
- El dibujo del mapa que se usa de fondo en el menú sale del juego, y en `licenses.txt` del pack figura con
  **autor pendiente de identificar**.

## Decisiones de la noche

Tomadas sin preguntar; cuando había dos caminos, el más fácil de deshacer.

- **Menú por defecto: A** (tarjeta bajo «Jugar»). B está en `?menu=b`. En el móvil ninguno de los dos mueve un píxel
  la tarjeta del daily ni «Jugar» (comprobado a 360 y 390, en los dos idiomas). En el ordenador, con A, el menú
  está centrado en vertical y la tarjeta del daily queda unos 100 px más arriba.
- En B, en el móvil, el logo pequeño se va a la izquierda para dejar sitio a las pestañas.
- **«Empezar de nuevo» no borra al momento** la partida guardada: se sustituye en el siguiente punto de guardado.
- Mientras otra pestaña está jugando la partida, cambiar de idioma no pregunta ni la borra: es de la otra pestaña.
- Un combate suelto no borra un Arcade o una Liga a medias.
- En B, con la pestaña de Mundo delante, las flechas e Intro no mueven el selector tapado; Esc y U siguen valiendo.
- Las caras del álbum se sacaron de la propia pantalla de elegir campeón del juego (`mundo/img/caras.png`).
- El álbum de la portada va debajo de la pantalla.
- Los sellos se guardan solo en `localStorage` (no en el espejo en disco del escritorio).
- Importar sellos los suma a los que haya (un dorado nunca baja) y «Deshacer» también los devuelve. No se puede
  deshacer si después se ha ganado otro sello.
- Las pruebas que recorren `games/` ignoran `games/mundodecampeones/`, que no es un daily.
- `release-launcher.yml` y `tauri.conf.json` incluyen ya la carpeta `mundo/`; la versión no cambia.

## Probado

- `npm run test:web`, con `scripts/test-mundo.mjs` dentro.
- `npm run test:mundo-browser` (Chrome sin ventana, a 360, 390 y 1440, en español e inglés; necesita el pack, así que
  no corre en la CI): menús A y B con teclado; Arcade empezado con teclas y con el mando táctil; guardar, recargar y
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
